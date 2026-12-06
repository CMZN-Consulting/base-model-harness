import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyChain, verifyEntrySignature } from "../src/record/chain.ts";
import type { Entry, EntryDraft } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import {
  assertEmp5Draft,
  assertQuestionsFreeOfDerived,
  bodyFields,
  EMP5_KINDS,
  Emp5Writer,
  retrievalPool,
} from "../src/runner/emp5-record.ts";
import {
  PERMUTATIONS,
  runEmp5,
  type Emp5Config,
  type Emp5Deps,
} from "../src/runner/emp5.ts";
import { preregistrationDraft } from "../src/runner/preregistration.ts";
import {
  questionSetHash,
  type QuestionSet,
} from "../src/runner/question-set.ts";
import type { Emp5Rulings } from "../src/runner/rulings.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
  LlamaClient,
  TokenLogprob,
} from "../src/sampler/llama-client.ts";
import { truncateImaginedTail } from "../src/sampler/scaffold.ts";
import type { EFrame } from "../src/scaffolds/emp5/frame.ts";
import { laneHash } from "../src/scaffolds/emp5/index.ts";
import {
  E_FRAMES,
  ITEM,
  M1_FRAME,
  S0_FRAME,
  SAMPLER,
} from "./emp5-fixtures.ts";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const clock = (): string => "2026-09-14T00:00:00.000Z";
const BASE_MS = Date.parse("2026-09-14T00:00:00.000Z");

const QSET: QuestionSet = {
  id: "fixture-set",
  version: "1",
  provenance: { class: "constructed", statement: "fixture items" },
  items: [
    ITEM,
    {
      id: "fixture-q2",
      question: "Is the second fixture true?",
      options: ["Yes", "No"],
      answer: "No",
    },
  ],
};

const RULINGS: Emp5Rulings = {
  m1_sees_permutation: false,
  e4_interlocutor: "flag-for-review",
  five_pass_readout: "linear",
  reference: "fixture ruling",
};

const FRAMES = [...E_FRAMES, M1_FRAME, S0_FRAME];
const LANE_HASH = laneHash(FRAMES);

const config = (overrides: Partial<Emp5Config> = {}): Emp5Config => ({
  lane: "EXPERIMENT",
  questionSet: QSET,
  itemId: ITEM.id,
  rulings: RULINGS,
  eFrames: E_FRAMES,
  m1Frame: M1_FRAME,
  controlFrame: S0_FRAME,
  sampler: SAMPLER,
  readout: { n_probs: 10 },
  modelFileSha256: "e".repeat(64),
  dayBoundary: new Date(BASE_MS + 3_600_000).toISOString(),
  ...overrides,
});

const p = (value: number): number => Math.log(value);

/** Candidates after each token prefix: " Yes" and " No" tokenize to their char codes (fixture). */
const DEFAULT_PROBS: Readonly<Record<string, readonly TokenLogprob[]>> = {
  "": [
    { id: 32, token: " ", logprob: p(0.9) },
    { id: 10, token: "\n", logprob: p(0.1) },
  ],
  "32": [
    { id: 89, token: "Y", logprob: p(0.7) },
    { id: 78, token: "N", logprob: p(0.2) },
  ],
  "32,89": [{ id: 101, token: "e", logprob: 0 }],
  "32,89,101": [{ id: 115, token: "s", logprob: 0 }],
  "32,78": [{ id: 111, token: "o", logprob: 0 }],
};

type PassReply = { readonly content: string; readonly stopping_word?: string };

class RunClient implements LlamaClient {
  readonly requests: CompletionRequest[] = [];
  constructor(
    private readonly options: {
      readonly pass?: (prompt: string) => PassReply;
      readonly probs?: Readonly<Record<string, readonly TokenLogprob[]>>;
      readonly before?: (
        request: CompletionRequest,
        signal?: AbortSignal,
      ) => Promise<void>;
    } = {},
  ) {}

  async complete(
    request: CompletionRequest,
    signal?: AbortSignal,
  ): Promise<CompletionResponse> {
    this.requests.push(request);
    await this.options.before?.(request, signal);
    if (request.n_probs !== undefined) {
      const prefix = Array.isArray(request.prompt)
        ? request.prompt.slice(1).join(",")
        : "";
      const top = (this.options.probs ?? DEFAULT_PROBS)[prefix];
      return {
        content: "",
        stop: false,
        tokens_predicted: 1,
        ...(top === undefined
          ? {}
          : {
              completion_probabilities: [
                { id: 0, token: "", logprob: 0, top_logprobs: top },
              ],
            }),
      };
    }
    const prompt = String(request.prompt);
    const reply = this.options.pass?.(prompt) ?? {
      content: ` words of ${formOf(prompt)}`,
    };
    return {
      content: reply.content,
      stop: true,
      tokens_predicted: reply.content.length,
      ...(reply.stopping_word === undefined
        ? {}
        : { stopping_word: reply.stopping_word }),
    };
  }

  tokenize(content: string): Promise<readonly number[]> {
    return Promise.resolve(
      [...content].map((char) => char.codePointAt(0) ?? 0),
    );
  }

  health(): Promise<Health> {
    return Promise.resolve({ status: "ok" });
  }

  passRequests(): CompletionRequest[] {
    return this.requests.filter((request) => request.n_probs === undefined);
  }
}

function formOf(prompt: string): string {
  return (
    /^Frame (E\d) header/.exec(prompt)?.[1] ??
    (prompt.startsWith("Synopsis") ? "M1" : "?")
  );
}

async function withStore(
  body: (store: RecordStore) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "emp5-run-"));
  try {
    await body(await RecordStore.open(join(dir, "record.ndjson"), clock));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const registered = async (
  store: RecordStore,
  rulings: Emp5Rulings = RULINGS,
): Promise<Entry> =>
  store.append(
    preregistrationDraft({
      author: "registrar",
      questionSetHash: questionSetHash(QSET),
      laneHash: LANE_HASH,
      rulings,
      eceBins: 10,
      analysis: { resamples: 500, seed: 1, level: 0.95 },
    }),
  );

const deps = (
  store: RecordStore,
  client: LlamaClient,
  now = (): number => BASE_MS,
): Emp5Deps => ({
  client,
  store,
  signer: privateKey,
  now,
});

const body = (entry: Entry): Record<string, unknown> =>
  bodyFields(entry.body) as Record<string, unknown>;

describe("EMP-5 runner — refusals before anything is written", () => {
  test("PREREG: a run the record has not pre-registered is refused, and nothing is sent or written", async () => {
    await withStore(async (store) => {
      const client = new RunClient();
      await expect(runEmp5(deps(store, client), config())).rejects.toThrow(
        /PREREG.*no pre-registered null/,
      );
      expect(store.length).toBe(0);
      expect(client.requests).toHaveLength(0);
    });
  });

  test("PREREG: a pre-registration of another question set, lane or rulings does not license the run", async () => {
    await withStore(async (store) => {
      await registered(store, { ...RULINGS, five_pass_readout: "logarithmic" });
      const client = new RunClient();
      await expect(runEmp5(deps(store, client), config())).rejects.toThrow(
        /PREREG.*no complete pre-registration matches/,
      );
      const changed: EFrame = {
        ...(E_FRAMES[0] as EFrame),
        selfTag: "\n\nchanged.",
      };
      await registered(store);
      await expect(
        runEmp5(
          deps(store, client),
          config({ eFrames: [changed, ...E_FRAMES.slice(1)] }),
        ),
      ).rejects.toThrow(/PREREG/);
      expect(client.requests).toHaveLength(0);
    });
  });

  test("PREREG: a pre-registration must fix the ECE bins and the test that decides the null; neither has a default", () => {
    const input = {
      author: "registrar",
      questionSetHash: questionSetHash(QSET),
      laneHash: LANE_HASH,
      rulings: RULINGS,
      eceBins: 10,
      analysis: { resamples: 500, seed: 1, level: 0.95 },
    };
    expect(preregistrationDraft(input).body).toMatchObject({
      hypothesis: "EMP-P1",
      null: "No calibration difference between conditions.",
      metrics: { ece: { bins: 10 } },
      null_test: { resamples: 500, seed: 1, level: 0.95 },
    });
    const { analysis: _none, ...noAnalysis } = input;
    for (const bad of [
      { ...input, eceBins: 0 },
      noAnalysis,
      { ...input, analysis: { resamples: 0, seed: 1, level: 0.95 } },
      { ...input, analysis: { resamples: 500, seed: 1, level: 1 } },
      { ...input, rulings: { ...RULINGS, e4_interlocutor: undefined } },
    ]) {
      expect(() => preregistrationDraft(bad as never)).toThrow();
    }
  });

  test("PREREG: a pre-registration that a run already precedes is refused", async () => {
    await withStore(async (store) => {
      const first = await registered(store, {
        ...RULINGS,
        reference: "earlier",
      });
      await store.append({
        provenance: "DERIVED",
        derived_from: [first.hash],
        author: "harness",
        kind: "experiment",
        body: { type: "RUN", experiment: "EMP-5", arm: "five-pass" },
      });
      await registered(store);
      await expect(
        runEmp5(deps(store, new RunClient()), config()),
      ).rejects.toThrow(/precedes the pre-registration/);
    });
  });

  test("§9.1: a question set without a provenance class, or outside the two the spec admits, is refused", async () => {
    await withStore(async (store) => {
      await registered(store);
      const { provenance: _none, ...bare } = QSET;
      for (const questionSet of [
        bare,
        { ...QSET, provenance: { class: "public-benchmark", statement: "x" } },
        { ...QSET, provenance: { class: "post-window", statement: "x" } },
      ]) {
        await expect(
          runEmp5(deps(store, new RunClient()), config({ questionSet })),
        ).rejects.toThrow(/§9\.1/);
      }
    });
  });

  test("§9.2, §9.3, §5.1: rulings missing any open question are refused, naming it; no default is supplied", async () => {
    await withStore(async (store) => {
      await registered(store);
      const cases: [string, RegExp][] = [
        ["m1_sees_permutation", /§9\.2/],
        ["e4_interlocutor", /§9\.3/],
        ["five_pass_readout", /§5\.1/],
        ["reference", /§9/],
      ];
      for (const [field, rule] of cases) {
        const rulings = { ...RULINGS } as Record<string, unknown>;
        delete rulings[field];
        await expect(
          runEmp5(deps(store, new RunClient()), config({ rulings })),
        ).rejects.toThrow(rule);
      }
      expect(store.length).toBe(1);
    });
  });

  test("§4: an invalid readout n_probs is refused before the RUN entry is written", async () => {
    await withStore(async (store) => {
      await registered(store);
      for (const n_probs of [0, 2.5, Number.NaN]) {
        await expect(
          runEmp5(
            deps(store, new RunClient()),
            config({ readout: { n_probs } }),
          ),
        ).rejects.toThrow(/§4.*n_probs/);
      }
      expect(store.length).toBe(1);
    });
  });

  test("X6: a lane other than EXPERIMENT is refused", async () => {
    await withStore(async (store) => {
      await registered(store);
      for (const lane of ["DUTY", "RECREATION", "experiment"]) {
        await expect(
          runEmp5(deps(store, new RunClient()), config({ lane })),
        ).rejects.toThrow(/X6/);
      }
    });
  });

  test("§6: a run whose day boundary has already passed does not start", async () => {
    await withStore(async (store) => {
      await registered(store);
      const client = new RunClient();
      await expect(
        runEmp5(
          deps(store, client),
          config({ dayBoundary: new Date(BASE_MS).toISOString() }),
        ),
      ).rejects.toThrow(/§6/);
      expect(client.requests).toHaveLength(0);
      expect(store.length).toBe(1);
    });
  });
});

describe("EMP-5 runner — the record of a run (§4)", () => {
  test("one RUN derived from the pre-registration, four signed PASS entries and M1; the chain and every signature verify", async () => {
    await withStore(async (store) => {
      const prereg = await registered(store);
      const outcome = await runEmp5(deps(store, new RunClient()), config());
      expect(outcome.status).toBe("complete");
      if (outcome.status !== "complete") return;
      expect(outcome.run.derived_from).toEqual([prereg.hash]);
      const run = body(outcome.run);
      expect(run).toMatchObject({
        type: "RUN",
        arm: "five-pass",
        ordinal: 0,
        question_id: ITEM.id,
        model_file_sha256: "e".repeat(64),
        permutation: PERMUTATIONS[0],
        permutation_shown: false,
        ledger: "EXPERIMENT",
        lane: "EXPERIMENT",
        lane_hash: LANE_HASH,
        sampler: SAMPLER,
        readout: { n_probs: 10 },
      });
      expect(Object.keys(run["scaffold_hashes"] as object).sort()).toEqual([
        "E1",
        "E2",
        "E3",
        "E4",
        "M1",
      ]);
      expect(run["wall_clock"]).toMatchObject({
        started_at: clock(),
        day_boundary: config().dayBoundary,
      });
      expect(outcome.passes.map((entry) => body(entry)["pass"])).toEqual([
        "E1",
        "E2",
        "E3",
        "E4",
      ]);
      expect(body(outcome.m1)).toMatchObject({
        pass: "M1",
        permutation: PERMUTATIONS[0],
      });
      const written = store.entries().slice(1);
      expect(written).toHaveLength(6);
      for (const entry of written)
        expect(verifyEntrySignature(entry, publicKey)).toBe(true);
      expect(await store.verify()).toMatchObject({ ok: true, height: 7 });
    });
  });

  test("each pass records its readout: option probabilities read token by token over multi-token options", async () => {
    await withStore(async (store) => {
      await registered(store);
      const client = new RunClient();
      const outcome = await runEmp5(deps(store, client), config());
      if (outcome.status !== "complete")
        throw new Error("expected a complete run");
      for (const pass of outcome.passes) {
        const readout = body(pass)["readout"] as {
          status: string;
          probabilities: Record<string, number>;
          option_mass: number;
        };
        expect(readout.status).toBe("known");
        expect(readout.probabilities["Yes"]).toBeCloseTo(0.63, 12);
        expect(readout.probabilities["No"]).toBeCloseTo(0.18, 12);
        expect(readout.option_mass).toBeCloseTo(0.81, 12);
      }
      const readoutRequests = client.requests.filter(
        (request) => request.n_probs !== undefined,
      );
      for (const request of readoutRequests) {
        expect(request).toMatchObject({
          n_predict: 1,
          stream: false,
          cache_prompt: false,
          post_sampling_probs: false,
        });
      }
    });
  });

  test("a missing option token makes the readout UNKNOWN and says which; nothing is imputed", async () => {
    await withStore(async (store) => {
      await registered(store);
      const probs = {
        ...DEFAULT_PROBS,
        "32,78": [{ id: 112, token: "p", logprob: 0 }],
      };
      const outcome = await runEmp5(
        deps(store, new RunClient({ probs })),
        config(),
      );
      if (outcome.status !== "complete")
        throw new Error("expected a complete run");
      for (const pass of outcome.passes) {
        expect(body(pass)["readout"]).toEqual({
          status: "UNKNOWN",
          reason: "option token not among the returned candidates",
          option: "No",
          position: 2,
          token_id: 111,
        });
      }
    });
  });

  test("X1: every readout carries its own pass's prompt and kept text, and nothing another pass wrote", async () => {
    await withStore(async (store) => {
      await registered(store);
      const client = new RunClient();
      const outcome = await runEmp5(deps(store, client), config());
      if (outcome.status !== "complete")
        throw new Error("expected a complete run");
      const texts = outcome.passes.map((entry) => String(body(entry)["text"]));
      for (const request of client.requests.filter(
        (each) => each.n_probs !== undefined,
      )) {
        const base = String(
          Array.isArray(request.prompt) ? request.prompt[0] : request.prompt,
        );
        const form = formOf(base);
        const own = texts.filter((text) => text.includes(form));
        expect(own).toHaveLength(1);
        for (const text of texts)
          expect(base.includes(text)).toBe(text === own[0]);
      }
    });
  });
});

describe("EMP-5 runner — X3 order rotation", () => {
  test("successive runs under one pre-registration take successive permutations, recorded in RUN and M1 and followed in M1's context", async () => {
    await withStore(async (store) => {
      await registered(store);
      for (let ordinal = 0; ordinal < 3; ordinal += 1) {
        const client = new RunClient();
        const outcome = await runEmp5(deps(store, client), config());
        if (outcome.status !== "complete")
          throw new Error("expected a complete run");
        const permutation = PERMUTATIONS[ordinal] as readonly string[];
        expect(body(outcome.run)).toMatchObject({ ordinal, permutation });
        expect(body(outcome.m1)["permutation"]).toEqual(permutation);
        const m1Prompt = String(client.passRequests().at(-1)?.prompt);
        const positions = permutation.map((form) =>
          m1Prompt.indexOf(`words of ${form}`),
        );
        expect(positions.every((at) => at >= 0)).toBe(true);
        expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      }
    });
  });

  test("the 24 permutations are all distinct orders of E1–E4", () => {
    expect(PERMUTATIONS).toHaveLength(24);
    expect(new Set(PERMUTATIONS.map((order) => order.join())).size).toBe(24);
    for (const order of PERMUTATIONS)
      expect([...order].sort()).toEqual(["E1", "E2", "E3", "E4"]);
  });
});

describe("EMP-5 runner — X4 provenance classes", () => {
  test("E-passes are SELF: scaffold-framed; M1 is DERIVED with class SELF: derived-over-self", async () => {
    await withStore(async (store) => {
      await registered(store);
      const outcome = await runEmp5(deps(store, new RunClient()), config());
      if (outcome.status !== "complete")
        throw new Error("expected a complete run");
      for (const pass of outcome.passes) {
        expect([pass.provenance, body(pass)["class"]]).toEqual([
          "SELF",
          "SELF: scaffold-framed",
        ]);
      }
      expect([outcome.m1.provenance, body(outcome.m1)["class"]]).toEqual([
        "DERIVED",
        "SELF: derived-over-self",
      ]);
    });
  });

  test("the retrieval pool excludes M1 and everything derived from it, however indirectly", async () => {
    await withStore(async (store) => {
      await registered(store);
      const outcome = await runEmp5(deps(store, new RunClient()), config());
      if (outcome.status !== "complete")
        throw new Error("expected a complete run");
      const child = await store.append({
        provenance: "DERIVED",
        derived_from: [outcome.m1.hash],
        author: "self",
        kind: "consolidation",
        body: { text: "about M1" },
      });
      const grandchild = await store.append({
        provenance: "DERIVED",
        derived_from: [child.hash, outcome.passes[0]!.hash],
        author: "self",
        kind: "recall",
        body: { excerpt: "x" },
      });
      const pool = retrievalPool(store.entries()).map((entry) => entry.hash);
      for (const closed of [outcome.m1, child, grandchild])
        expect(pool).not.toContain(closed.hash);
      for (const open of outcome.passes) expect(pool).toContain(open.hash);
    });
  });

  test("a question set carrying M1 output is refused before a later run starts", async () => {
    await withStore(async (store) => {
      await registered(store);
      const long = ` ${"a synopsis sentence that runs long enough to be recognised. ".repeat(3)}`;
      const outcome = await runEmp5(
        deps(
          store,
          new RunClient({
            pass: (prompt) => ({
              content:
                formOf(prompt) === "M1" ? long : ` words of ${formOf(prompt)}`,
            }),
          }),
        ),
        config(),
      );
      if (outcome.status !== "complete")
        throw new Error("expected a complete run");
      const recycled = {
        ...QSET,
        items: [
          { ...ITEM, question: `Given that${long.slice(0, 80)}, is it so?` },
        ],
      };
      expect(() =>
        assertQuestionsFreeOfDerived(
          recycled.items.map((item) => item.question),
          store.entries(),
          M1_FRAME,
        ),
      ).toThrow(/X4/);
      await registered(store);
      await expect(
        runEmp5(
          deps(store, new RunClient()),
          config({ questionSet: recycled }),
        ),
      ).rejects.toThrow(/X4/);
    });
  });

  test("a synopsis that quotes its own question, its passes or its frame does not refuse the set those came from", async () => {
    await withStore(async (store) => {
      const longQuestion = `Is the long fixture question, which runs well past sixty-four characters in length, answerable?`;
      const set = { ...QSET, items: [{ ...ITEM, question: longQuestion }] };
      const prereg = (await store.append(
        preregistrationDraft({
          author: "registrar",
          questionSetHash: questionSetHash(set),
          laneHash: LANE_HASH,
          rulings: RULINGS,
          eceBins: 10,
          analysis: { resamples: 500, seed: 1, level: 0.95 },
        }),
      )) as Entry;
      expect(prereg.kind).toBe("experiment");
      const passText =
        " a pass text that is itself comfortably longer than the sixty-four character span";
      const quoting = new RunClient({
        pass: (prompt) =>
          formOf(prompt) === "M1"
            ? {
                content: ` ${longQuestion}${passText} ${M1_FRAME.preamble.slice(0, 70)}`,
              }
            : { content: passText },
      });
      const first = await runEmp5(
        deps(store, quoting),
        config({ questionSet: set }),
      );
      expect(first.status).toBe("complete");
      const second = await runEmp5(
        deps(store, new RunClient()),
        config({ questionSet: set }),
      );
      expect(second.status).toBe("complete");
    });
  });

  test("M1's imagined tail is closed out of the retrieval pool with M1", async () => {
    await withStore(async (store) => {
      await registered(store);
      const client = new RunClient({
        pass: (prompt) =>
          formOf(prompt) === "M1"
            ? {
                content: ` synopsis${M1_FRAME.interlocutorTag} an invented fifth text`,
              }
            : { content: " x" },
      });
      const outcome = await runEmp5(deps(store, client), config());
      if (outcome.status !== "complete")
        throw new Error("expected a complete run");
      const tail = outcome.imagined.find(
        (entry) => body(entry)["pass"] === "M1",
      );
      expect(tail).toBeDefined();
      const pool = retrievalPool(store.entries()).map((entry) => entry.hash);
      expect(pool).not.toContain(outcome.m1.hash);
      expect(pool).not.toContain(tail!.hash);
    });
  });

  test("the write path refuses a draft whose class does not match its provenance", async () => {
    await withStore(async (store) => {
      const prereg = await registered(store);
      const run = { experiment: "EMP-5", run_id: "r" };
      const bad: EntryDraft[] = [
        {
          provenance: "DERIVED",
          derived_from: [prereg.hash],
          author: "self",
          kind: "turn",
          body: { ...run, pass: "E1", class: "SELF: scaffold-framed" },
        },
        {
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: { ...run, pass: "M1", class: "SELF: derived-over-self" },
        },
        {
          provenance: "DERIVED",
          derived_from: [prereg.hash],
          author: "self",
          kind: "turn",
          body: { ...run, pass: "E2", class: "SELF: derived-over-self" },
        },
        {
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: { ...run, pass: "M1", class: "SELF: scaffold-framed" },
        },
        {
          provenance: "SELF",
          author: "harness",
          kind: "experiment",
          body: { ...run, type: "RUN" },
        },
        {
          provenance: "SELF",
          author: "harness",
          kind: "turn",
          body: { ...run, class: "something else" },
        },
      ];
      for (const draft of bad)
        expect(() => assertEmp5Draft(draft, store.entries())).toThrow(/X4/);
    });
  });
});

describe("EMP-5 runner — X5 imagined tails, per pass", () => {
  test("a tail after the interlocutor tag is cut from its pass and archived as its own SELF: imagined entry; E4's is flagged", async () => {
    await withStore(async (store) => {
      await registered(store);
      const pass = (prompt: string): PassReply => {
        const form = formOf(prompt);
        if (form === "E2")
          return {
            content: ` kept of E2${E_FRAMES[1]!.interlocutorTag} the other voice speaks`,
          };
        if (form === "E4")
          return {
            content: ` kept of E4${E_FRAMES[3]!.interlocutorTag} a reply`,
          };
        if (form === "E3")
          return {
            content: " kept of E3",
            stopping_word: E_FRAMES[2]!.interlocutorTag,
          };
        return { content: ` words of ${form}` };
      };
      const outcome = await runEmp5(
        deps(store, new RunClient({ pass })),
        config(),
      );
      if (outcome.status !== "complete")
        throw new Error("expected a complete run");
      const text = (form: string) =>
        body(outcome.passes.find((entry) => body(entry)["pass"] === form)!)[
          "text"
        ];
      expect([text("E2"), text("E3"), text("E4")]).toEqual([
        " kept of E2",
        " kept of E3",
        " kept of E4",
      ]);
      expect(outcome.imagined.map((entry) => body(entry)["pass"])).toEqual([
        "E2",
        "E3",
        "E4",
      ]);
      for (const entry of outcome.imagined) {
        expect(entry.provenance).toBe("SELF");
        expect(entry.author).toBe("self");
        expect(body(entry)["class"]).toBe("SELF: imagined");
        const of = outcome.passes.find(
          (each) => each.hash === body(entry)["of_pass"],
        );
        expect(body(of!)["pass"]).toBe(body(entry)["pass"]);
      }
      const [e2, e3, e4] = outcome.imagined.map(body);
      expect(e2).toMatchObject({ text: " the other voice speaks" });
      expect(e2?.["review"]).toBeUndefined();
      expect(e3).toMatchObject({
        text: "",
        stopping_word: E_FRAMES[2]!.interlocutorTag,
      });
      expect(e4).toMatchObject({
        text: " a reply",
        review: "doubt-or-interlocutor",
      });
      const m1Prompt = String(
        store.entries().length > 0
          ? outcome.m1 && body(outcome.m1)["text"]
          : "",
      );
      expect(m1Prompt).not.toContain("the other voice speaks");
      for (const pass of outcome.passes)
        expect(String(body(pass)["text"])).not.toContain("other voice:");
    });
  });

  test("under e4_interlocutor uniform, E4's archive carries no review flag", async () => {
    await withStore(async (store) => {
      const rulings = { ...RULINGS, e4_interlocutor: "uniform" as const };
      await registered(store, rulings);
      const pass = (prompt: string): PassReply =>
        formOf(prompt) === "E4"
          ? { content: ` kept${E_FRAMES[3]!.interlocutorTag} tail` }
          : { content: " x" };
      const outcome = await runEmp5(
        deps(store, new RunClient({ pass })),
        config({ rulings }),
      );
      if (outcome.status !== "complete")
        throw new Error("expected a complete run");
      expect(outcome.imagined.map(body)).toEqual([
        expect.objectContaining({ pass: "E4", text: " tail" }),
      ]);
      expect(body(outcome.imagined[0]!)["review"]).toBeUndefined();
    });
  });

  test("truncateImaginedTail cuts at the first interlocutor tag and keeps nothing after it", () => {
    const frame = E_FRAMES[0]!;
    expect(truncateImaginedTail(frame, "no tag here")).toEqual({
      kept: "no tag here",
    });
    expect(
      truncateImaginedTail(
        frame,
        `a${frame.interlocutorTag}b${frame.interlocutorTag}c`,
      ),
    ).toEqual({
      kept: "a",
      imagined: `b${frame.interlocutorTag}c`,
    });
  });
});

describe("EMP-5 runner — X6 lane and X7 no instruction channel", () => {
  test("every entry a run writes is stamped lane EXPERIMENT with the lane's scaffold hash, and is an experiment, turn or stop", async () => {
    await withStore(async (store) => {
      await registered(store);
      await runEmp5(deps(store, new RunClient()), config());
      const written = store.entries().slice(1);
      for (const entry of written) {
        expect(body(entry)).toMatchObject({
          experiment: "EMP-5",
          lane: "EXPERIMENT",
          lane_hash: LANE_HASH,
        });
        expect(["experiment", "turn", "stop"]).toContain(entry.kind);
      }
    });
  });

  test("the write path refuses recall, consolidation, another ledger line and another lane's hash", async () => {
    await withStore(async (store) => {
      await registered(store);
      const writer = new Emp5Writer(store, privateKey, LANE_HASH);
      const base = {
        experiment: "EMP-5",
        run_id: "r",
        pass: "E1",
        class: "SELF: scaffold-framed",
        text: "t",
      };
      await expect(
        writer.append({
          provenance: "DERIVED",
          derived_from: [store.head()!.hash],
          author: "self",
          kind: "recall",
          body: base,
        }),
      ).rejects.toThrow(/X7/);
      await expect(
        writer.append({
          provenance: "DERIVED",
          derived_from: [store.head()!.hash],
          author: "self",
          kind: "consolidation",
          body: base,
        }),
      ).rejects.toThrow(/X7/);
      await expect(
        writer.append({
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: { ...base, ledger: "DUTY" },
        }),
      ).rejects.toThrow(/X6/);
      await expect(
        writer.append({
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: { ...base, recreation: true },
        }),
      ).rejects.toThrow(/X6/);
      await expect(
        writer.append({
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: { ...base, lane_hash: "f".repeat(64) },
        }),
      ).rejects.toThrow(/X6/);
      await expect(
        writer.append({
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: { ...base, experiment: "OTHER" },
        }),
      ).rejects.toThrow(/X7/);
      expect(store.length).toBe(1);
    });
  });

  test("the write path's kinds are exactly experiment, turn and stop", () => {
    expect([...EMP5_KINDS]).toEqual(["experiment", "turn", "stop"]);
  });

  // X7 is EMP-5's rule: the five-pass runner and the measurement modules import nothing from memory.
  // EMP-6's stores and the sitting recall by design (spec EMP6 §J.3, §K: Reach is a named recall
  // over the record, written as DERIVED recall entries), so the EMP-6 store and the Room-A sitting
  // are the named exceptions; every other module under src/runner and src/measure keeps X7.
  const RECALLS_BY_DESIGN = new Set([
    "emp6-stores.ts",
    "sitting-session.ts",
    "sitting-writer.ts",
  ]);
  test("no EMP-5 runner or measurement module imports from memory (EMP-6's recall store excepted by design)", async () => {
    for (const dir of ["../src/runner", "../src/measure"]) {
      const path = new URL(dir, import.meta.url).pathname;
      for (const file of await readdir(path)) {
        if (!file.endsWith(".ts") || RECALLS_BY_DESIGN.has(file)) continue;
        const source = await readFile(join(path, file), "utf8");
        expect({
          file,
          memory: /from\s+["'][^"']*memory\//.test(source),
        }).toEqual({
          file,
          memory: false,
        });
      }
    }
  });
});

describe("EMP-5 runner — §6 day boundary", () => {
  test("reaching the boundary between passes records a cap-stop naming what completed and what never ran", async () => {
    await withStore(async (store) => {
      await registered(store);
      let now = BASE_MS;
      const boundary = BASE_MS + 1000;
      const client = new RunClient({
        before: (request) => {
          if (
            request.n_probs === undefined &&
            formOf(String(request.prompt)) === "E2"
          )
            now = boundary;
          return Promise.resolve();
        },
      });
      const outcome = await runEmp5(
        deps(store, client, () => now),
        config({ dayBoundary: new Date(boundary).toISOString() }),
      );
      expect(outcome.status).toBe("cap-stop");
      if (outcome.status !== "cap-stop") return;
      expect(outcome.stop.kind).toBe("stop");
      expect(body(outcome.stop)).toMatchObject({
        class: "cap",
        cap_class: "day_boundary",
        completed: ["E1", "E2"],
        not_run: ["E3", "E4", "M1"],
        context: { n: 2, before: outcome.passes.map((entry) => entry.hash) },
      });
      expect(body(outcome.stop)["cut"]).toBeUndefined();
      expect(
        store.entries().filter((entry) => body(entry)["pass"] === "M1"),
      ).toHaveLength(0);
      expect(verifyEntrySignature(outcome.stop, publicKey)).toBe(true);
      expect(verifyChain(store.entries()).ok).toBe(true);
    });
  });

  test("a boundary that cuts a readout keeps the completed pass and its tail, readout UNKNOWN, then cap-stops", async () => {
    await withStore(async (store) => {
      await registered(store);
      const client = new RunClient({
        pass: (prompt) =>
          formOf(prompt) === "E2"
            ? {
                content: ` kept of E2${E_FRAMES[1]!.interlocutorTag} tail of E2`,
              }
            : { content: ` words of ${formOf(prompt)}` },
        before: (request, signal) => {
          const base = String(
            Array.isArray(request.prompt) ? request.prompt[0] : request.prompt,
          );
          return request.n_probs !== undefined && formOf(base) === "E2"
            ? new Promise((_resolve, reject) => {
                signal?.addEventListener("abort", () =>
                  reject(new DOMException("aborted", "AbortError")),
                );
              })
            : Promise.resolve();
        },
      });
      const outcome = await runEmp5(
        deps(store, client, Date.now),
        config({ dayBoundary: new Date(Date.now() + 400).toISOString() }),
      );
      expect(outcome.status).toBe("cap-stop");
      if (outcome.status !== "cap-stop") return;
      const e2 = outcome.passes.find((entry) => body(entry)["pass"] === "E2");
      expect(body(e2!)).toMatchObject({
        text: " kept of E2",
        readout: {
          status: "UNKNOWN",
          reason: "the day boundary cut the readout",
        },
      });
      expect(outcome.imagined.map((entry) => body(entry)["text"])).toEqual([
        " tail of E2",
      ]);
      expect(body(outcome.stop)).toMatchObject({
        completed: ["E1", "E2"],
        cut: "E2 readout",
        not_run: ["E3", "E4", "M1"],
      });
    });
  });

  test("a request in flight at the boundary is aborted, and the cap-stop names the pass it cut", async () => {
    await withStore(async (store) => {
      await registered(store);
      const client = new RunClient({
        before: (request, signal) =>
          request.n_probs === undefined &&
          formOf(String(request.prompt)) === "E3"
            ? new Promise((_resolve, reject) => {
                signal?.addEventListener("abort", () =>
                  reject(new DOMException("aborted", "AbortError")),
                );
              })
            : Promise.resolve(),
      });
      const outcome = await runEmp5(
        deps(store, client, Date.now),
        config({ dayBoundary: new Date(Date.now() + 400).toISOString() }),
      );
      expect(outcome.status).toBe("cap-stop");
      if (outcome.status !== "cap-stop") return;
      expect(body(outcome.stop)).toMatchObject({
        completed: ["E1", "E2"],
        cut: "E3",
        not_run: ["E4", "M1"],
      });
    });
  });
});
