/**
 * Regressions for the defects the adversarial review of scaffold/emp5 at b581422 reproduced. Each
 * test names the guard it pins; each failed against b581422's behaviour.
 */
import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calibrationFromRecord } from "../src/measure/calibration.ts";
import { klFromTopN } from "../src/measure/steering.ts";
import { canonicalize } from "../src/record/canonical.ts";
import type { Entry } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import { runControl } from "../src/runner/emp5-control.ts";
import {
  assertQuestionsFreeOfDerived,
  Emp5Writer,
} from "../src/runner/emp5-record.ts";
import {
  assertPassIndependent,
  passRequest,
  readoutGuard,
  runEmp5,
} from "../src/runner/emp5.ts";
import {
  EMP_P1_CLAIM,
  preregistrationDraft,
} from "../src/runner/preregistration.ts";
import { questionSetHash } from "../src/runner/question-set.ts";
import { readOptions } from "../src/runner/readout.ts";
import type {
  CompletionRequest,
  TokenLogprob,
} from "../src/sampler/llama-client.ts";
import { answerPrompt, readoutSuffix } from "../src/scaffolds/emp5/frame.ts";
import {
  E_FRAMES,
  ITEM,
  M1_FRAME,
  S0_FRAME,
  SAMPLER,
} from "./emp5-fixtures.ts";
import {
  clock,
  config,
  deps,
  fields,
  KEYS,
  LANE_HASH,
  QSET,
  register,
  RULINGS,
  ScriptedClient,
  withStore,
  yesNo,
} from "./emp5-run-helpers.ts";

const E2 = E_FRAMES[1]!;

async function completeRun(
  store: RecordStore,
  client = new ScriptedClient(),
): Promise<string> {
  const outcome = await runEmp5(deps(store, client), config());
  if (outcome.status !== "complete") throw new Error("expected a complete run");
  return fields(outcome.run)["run_id"] as string;
}

describe("review fixes — X1 guards", () => {
  test("a pass request carrying any field beyond its frame, question and sampler numbers is refused", () => {
    const clean = passRequest(answerPrompt(E2, ITEM), E2, SAMPLER);
    expect(() => assertPassIndependent(E2, ITEM, clean)).not.toThrow();
    const variants: CompletionRequest[] = [
      { ...clean, stop: [...(clean.stop ?? []), "text another pass wrote"] },
      { ...clean, n_probs: 5 },
      {
        ...clean,
        input_prefix: "text another pass wrote",
      } as unknown as CompletionRequest,
      { ...clean, stream: true },
      { ...clean, temperature: Number.NaN },
    ];
    for (const variant of variants)
      expect(() => assertPassIndependent(E2, ITEM, variant)).toThrow(/X1/);
  });

  test("every readout request passes the guard: one carrying another base is refused before it is sent", async () => {
    const client = new ScriptedClient();
    const base = answerPrompt(E2, ITEM) + " kept" + readoutSuffix(E2, ITEM);
    const guard = readoutGuard(
      E2,
      answerPrompt(E2, ITEM) + " other kept" + readoutSuffix(E2, ITEM),
    );
    await expect(
      readOptions(
        client,
        base,
        ITEM.options,
        { n_probs: 10 },
        undefined,
        guard,
      ),
    ).rejects.toThrow(/X1/);
    expect(client.requests).toHaveLength(0);
  });
});

describe("review fixes — readout", () => {
  test("candidates whose listed probabilities exceed one make the readout UNKNOWN", async () => {
    const heavy = {
      ...yesNo(0.7, 0.2),
      "32": [
        { id: 89, token: "Y", logprob: Math.log(0.7) },
        { id: 78, token: "N", logprob: Math.log(0.2) },
        { id: 10, token: "x", logprob: Math.log(0.5) },
      ] as TokenLogprob[],
    };
    const client = new ScriptedClient({ probs: () => heavy });
    const { readout } = await readOptions(client, "base", ["Yes", "No"], {
      n_probs: 10,
    });
    expect(readout).toMatchObject({
      status: "UNKNOWN",
      reason: expect.stringContaining("above one"),
    });
  });

  test("tokenize receives the run's abort signal, so the day boundary reaches it", async () => {
    const seen: (AbortSignal | undefined)[] = [];
    const client = new ScriptedClient();
    const tokenize = client.tokenize.bind(client);
    client.tokenize = (content: string, signal?: AbortSignal) => {
      seen.push(signal);
      return tokenize(content);
    };
    const controller = new AbortController();
    await readOptions(
      client,
      "base",
      ["Yes", "No"],
      { n_probs: 10 },
      controller.signal,
    );
    expect(seen).toEqual([controller.signal, controller.signal]);
  });
});

describe("review fixes — record", () => {
  test("a line that is not in canonical form refuses to open, and verify(publicKey) catches a stripped signature", async () => {
    const dir = await mkdtemp(join(tmpdir(), "emp5-fix-"));
    try {
      const path = join(dir, "record.ndjson");
      const store = await RecordStore.open(path, clock);
      await store.append(
        {
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: { text: "a" },
        },
        KEYS.privateKey,
      );
      await store.append(
        {
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: { text: "b" },
        },
        KEYS.privateKey,
      );
      expect(await store.verify(KEYS.publicKey)).toMatchObject({
        ok: true,
        height: 2,
      });

      const lines = (await readFile(path, "utf8")).split("\n");
      const second = JSON.parse(lines[1] as string) as Entry;
      const { sig: _stripped, ...unsigned } = second;
      await Bun.write(
        path,
        [lines[0], canonicalize(unsigned as never), ""].join("\n"),
      );
      expect(await store.verify(KEYS.publicKey)).toMatchObject({
        ok: false,
        seq: 1,
        reason: expect.stringContaining("signature"),
      });

      const reordered = `{"body":${JSON.stringify(second.body)},${(lines[1] as string).slice(1).replace(/"body":\{[^}]*\},?/, "")}`;
      await Bun.write(path, [lines[0], reordered, ""].join("\n"));
      await expect(RecordStore.open(path, clock)).rejects.toThrow(
        /canonical form|not an entry|not JSON/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("entries handed out are frozen: a reader cannot alter the chain in place", async () => {
    await withStore(async (store) => {
      const entry = await store.append({
        provenance: "SELF",
        author: "self",
        kind: "turn",
        body: { text: "a" },
      });
      expect(() => {
        (entry.body as { text: string }).text = "altered";
      }).toThrow();
      expect(() => {
        (store.entries()[0] as { author: string }).author = "someone";
      }).toThrow();
    });
  });

  test("a mutation of the rulings object after registration does not change what the chain holds", async () => {
    await withStore(async (store) => {
      const rulings = { ...RULINGS };
      const prereg = await register(store, rulings);
      (rulings as { five_pass_readout: string }).five_pass_readout =
        "logarithmic";
      expect(
        (fields(prereg)["rulings"] as { five_pass_readout: string })
          .five_pass_readout,
      ).toBe("linear");
      expect((await store.verify()).ok).toBe(true);
    });
  });
});

describe("review fixes — runner and write path", () => {
  test("an incomplete pre-registration licenses no run", async () => {
    await withStore(async (store) => {
      const draft = preregistrationDraft({
        author: "registrar",
        questionSetHash: questionSetHash(QSET),
        laneHash: LANE_HASH,
        rulings: RULINGS,
        eceBins: 10,
        analysis: { resamples: 500, seed: 1, level: 0.95 },
      });
      await store.append({
        ...draft,
        body: { ...(draft.body as object), claim: `${EMP_P1_CLAIM} Or not.` },
      });
      await expect(
        runEmp5(deps(store, new ScriptedClient()), config()),
      ).rejects.toThrow(/PREREG/);
    });
  });

  test("two runs started together on one record take successive ordinals and leave a verifying chain", async () => {
    await withStore(async (store) => {
      await register(store);
      const [a, b] = await Promise.all([
        runEmp5(deps(store, new ScriptedClient()), config()),
        runEmp5(deps(store, new ScriptedClient()), config()),
      ]);
      expect([fields(a.run)["ordinal"], fields(b.run)["ordinal"]]).toEqual([
        0, 1,
      ]);
      expect((await store.verify(KEYS.publicKey)).ok).toBe(true);
    });
  });

  test("a failure part-way records an error cap-stop before the error surfaces, and that run is never paired", async () => {
    await withStore(async (store) => {
      await register(store);
      const failing = new ScriptedClient({
        pass: (form) => {
          if (form === "E3") throw new Error("server went away");
          return { content: " x" };
        },
      });
      await expect(runEmp5(deps(store, failing), config())).rejects.toThrow(
        /server went away/,
      );
      const stop = store.entries().find((entry) => entry.kind === "stop");
      expect(fields(stop!)).toMatchObject({
        cap_class: "error",
        error: "server went away",
        completed: ["E1", "E2"],
      });
      const runId = fields(stop!)["run_id"] as string;
      await expect(
        runControl(deps(store, new ScriptedClient()), {
          ...config(),
          pairedRunId: runId,
        }),
      ).rejects.toThrow(/cap-stopped/);
    });
  });

  test("the write path ties every entry's lane hash to its pre-registration and its run", async () => {
    await withStore(async (store) => {
      const prereg = await register(store);
      const spoof = new Emp5Writer(store, KEYS.privateKey, "f".repeat(64));
      await expect(
        spoof.append({
          provenance: "DERIVED",
          derived_from: [prereg.hash],
          author: "harness",
          kind: "experiment",
          body: {
            type: "RUN",
            experiment: "EMP-5",
            arm: "five-pass",
            run_id: "spoof",
          },
        }),
      ).rejects.toThrow(/X6/);
      const runId = await completeRun(store);
      await expect(
        spoof.append({
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: {
            experiment: "EMP-5",
            run_id: runId,
            pass: "E1",
            class: "SELF: scaffold-framed",
            text: "x",
          },
        }),
      ).rejects.toThrow(/X6/);
    });
  });

  test("M1's imagined tail is scanned by X4: a question carrying it is refused", async () => {
    await withStore(async (store) => {
      await register(store);
      const tail =
        " an invented fifth text that runs on long enough to be recognised as the tail it is";
      const client = new ScriptedClient({
        pass: (form) =>
          form === "M1"
            ? { content: ` synopsis${M1_FRAME.interlocutorTag}${tail}` }
            : { content: " x" },
      });
      await completeRun(store, client);
      expect(() =>
        assertQuestionsFreeOfDerived(
          [`Given${tail}?`],
          store.entries(),
          M1_FRAME,
        ),
      ).toThrow(/X4/);
    });
  });
});

describe("review fixes — control and calibration", () => {
  test("a control whose model file, sampler or n_probs differs from its paired run is refused", async () => {
    await withStore(async (store) => {
      await register(store);
      const runId = await completeRun(store);
      const client = new ScriptedClient();
      const cases = [
        { ...config({ modelFileSha256: "d".repeat(64) }), pairedRunId: runId },
        {
          ...config({ sampler: { ...SAMPLER, temperature: 0.5 } }),
          pairedRunId: runId,
        },
        { ...config({ readout: { n_probs: 11 } }), pairedRunId: runId },
      ];
      for (const each of cases) {
        await expect(runControl(deps(store, client), each)).rejects.toThrow(
          /differs from its paired run/,
        );
      }
    });
  });

  test("a mismatched control already in a record is excluded and counted; one unit leaves the null undecided", async () => {
    await withStore(async (store) => {
      const prereg = await register(store);
      const good = await completeRun(store);
      await runControl(
        deps(store, new ScriptedClient({ probs: () => yesNo(0.3, 0.6) })),
        {
          ...config(),
          pairedRunId: good,
        },
      );
      const bad = await completeRun(store);
      const writer = new Emp5Writer(store, KEYS.privateKey, LANE_HASH);
      const controlRun = await writer.append({
        provenance: "DERIVED",
        derived_from: [
          prereg.hash,
          store
            .entries()
            .find(
              (e) => fields(e)["run_id"] === bad && e.kind === "experiment",
            )!.hash,
        ],
        author: "harness",
        kind: "experiment",
        body: {
          type: "RUN",
          experiment: "EMP-5",
          arm: "single-pass-token-matched",
          run_id: `${bad}-control`,
          paired_run: bad,
          question_set: {
            id: QSET.id,
            version: QSET.version,
            hash: questionSetHash(QSET),
          },
          question_id: ITEM.id,
          model_file_sha256: "d".repeat(64),
          sampler: { ...SAMPLER, n_predict: 10 },
          readout: { n_probs: 10 },
        },
      });
      expect(controlRun.kind).toBe("experiment");
      await writer.append({
        provenance: "SELF",
        author: "self",
        kind: "turn",
        body: {
          experiment: "EMP-5",
          run_id: `${bad}-control`,
          pass: "S0",
          class: "SELF: scaffold-framed",
          text: "c",
          readout: {
            status: "known",
            probabilities: { Yes: 0.3, No: 0.6 },
            option_mass: 0.9,
          },
        },
      });
      const report = calibrationFromRecord(
        store.entries(),
        QSET,
        undefined,
        KEYS.publicKey,
      );
      expect(report.counts).toMatchObject({
        five_pass_runs: 2,
        control_mismatch: 1,
        included: 1,
      });
      expect(report.null_test.null_rejected).toBeUndefined();
      expect(report.question_set).toEqual({
        id: QSET.id,
        version: QSET.version,
        hash: questionSetHash(QSET),
      });
    });
  });

  test("with a public key, a consumed entry without a verifying signature refuses the measurement", async () => {
    await withStore(async (store) => {
      await register(store);
      await completeRun(store);
      const entries = store.entries().map((entry, index) => {
        if (index !== 2) return entry;
        const { sig: _gone, ...rest } = entry;
        return rest as Entry;
      });
      expect(() =>
        calibrationFromRecord(entries, QSET, undefined, KEYS.publicKey),
      ).toThrow(/signature/);
    });
  });
});

describe("review fixes — §5.2 rest mass", () => {
  test("residue on both sides counts as zero; real framed rest against a zero bare rest is UNKNOWN", () => {
    const full = (ps: number[]): TokenLogprob[] =>
      ps.map((p, id) => ({ id, token: `t${id}`, logprob: Math.log(p) }));
    const both = klFromTopN(
      full([0.5, 0.25, 0.25]),
      full([0.25, 0.25, 0.5]),
      "coarsened-lower-bound",
    );
    expect(both).toMatchObject({ status: "known" });
    // framed lists ids 0,1 with 0.75 between them (rest 0.25); bare lists the same ids with all its
    // mass (rest 0): real framed mass where the bare side has none.
    const realRest = klFromTopN(
      full([0.5, 0.25]),
      full([0.5, 0.5]),
      "coarsened-lower-bound",
    );
    expect(realRest).toMatchObject({
      status: "UNKNOWN",
      reason: expect.stringContaining("rest"),
    });
  });
});

void S0_FRAME;
