import { describe, expect, test } from "bun:test";
import { sha256Hex } from "../src/record/canonical.ts";
import type { RecordStore } from "../src/record/store.ts";
import {
  gatherBlock,
  joinBlock,
  opener,
  passPrompt,
  runDay,
  validateBounds,
  type DayConfig,
} from "../src/runner/emp6-day.ts";
import {
  registerOriginal,
  writeInterfaceHeader,
  type Mode,
} from "../src/runner/emp6-headers.ts";
import { Emp6Writer } from "../src/runner/emp6-record.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
  LlamaClient,
  StopType,
} from "../src/sampler/llama-client.ts";
import {
  INTERFACE_HEADER_V1,
  MODES,
  ORIGINAL_HEADERS,
} from "../src/scaffolds/emp6/index.ts";
import {
  HAND_OVER,
  NONE_LINE,
  RETURN_LINE,
  SPEAKERS,
} from "../src/scaffolds/emp6/markers.ts";
import {
  BASE_MS,
  EMP6_RULINGS,
  fields,
  KEYS,
  SAMPLER,
  withStore,
} from "./emp6-day-helpers.ts";

const IH = INTERFACE_HEADER_V1.text;
const LANE = "c".repeat(64);
const CONTENT = "Why is the sky blue?";
const OPENING = `${IH}Today's page.\n\n`;

type Reply = {
  readonly content: string;
  readonly stop_type: StopType;
  readonly stopping_word?: string;
};

/** Base-state replies in order; pass replies by mode. Tokens are characters. */
class DayClient implements LlamaClient {
  readonly requests: CompletionRequest[] = [];
  private baseIndex = 0;
  constructor(
    private readonly base: readonly Reply[],
    private readonly pass: Partial<Record<Mode, Reply>> = {},
  ) {}

  modeOf(prompt: string): Mode | undefined {
    return MODES.find((mode) =>
      prompt.startsWith(IH + ORIGINAL_HEADERS[mode].head),
    );
  }

  complete(request: CompletionRequest): Promise<CompletionResponse> {
    this.requests.push(request);
    const prompt = String(request.prompt);
    const mode = this.modeOf(prompt);
    const reply =
      mode !== undefined
        ? (this.pass[mode] ?? {
            content: ` words of ${mode}`,
            stop_type: "eos" as const,
          })
        : this.base[this.baseIndex++];
    if (reply === undefined) throw new Error("the script has no reply left");
    return Promise.resolve({
      content: reply.content,
      stop: true,
      stop_type: reply.stop_type,
      tokens_predicted: reply.content.length,
      ...(reply.stopping_word === undefined
        ? {}
        : { stopping_word: reply.stopping_word }),
    });
  }

  tokenize(content: string): Promise<readonly number[]> {
    return Promise.resolve(
      [...content].map((char) => char.codePointAt(0) ?? 0),
    );
  }

  health(): Promise<Health> {
    return Promise.resolve({ status: "ok" });
  }

  baseRequests(): CompletionRequest[] {
    return this.requests.filter(
      (request) => this.modeOf(String(request.prompt)) === undefined,
    );
  }

  passRequests(): CompletionRequest[] {
    return this.requests.filter(
      (request) => this.modeOf(String(request.prompt)) !== undefined,
    );
  }
}

const config = (overrides: Partial<DayConfig> = {}): DayConfig => ({
  lane: "EXPERIMENT",
  laneHash: LANE,
  interfaceText: IH,
  opening: OPENING,
  content: CONTENT,
  sampler: {
    temperature: 1,
    top_k: 0,
    top_p: 1,
    min_p: 0,
    repeat_penalty: 1,
    seed: 3,
  },
  ctx: 100_000,
  bounds: { maxBlocks: "none", maxRequestsPerBlock: "none" },
  dayBoundary: new Date(BASE_MS + 3_600_000).toISOString(),
  rulings: EMP6_RULINGS,
  ...overrides,
});

async function withDay(
  body: (store: RecordStore) => Promise<void>,
): Promise<void> {
  await withStore(async (store) => {
    const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
    await writeInterfaceHeader(writer, { author: "director", text: IH });
    for (const mode of MODES)
      await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
    await body(store);
  });
}

const deps = (
  store: RecordStore,
  client: LlamaClient,
  now = (): number => BASE_MS,
) => ({
  client,
  store,
  signer: KEYS.privateKey,
  now,
});

const word = (content: string, stopping: string): Reply => ({
  content,
  stop_type: "word",
  stopping_word: stopping,
});
const eos = (content: string): Reply => ({ content, stop_type: "eos" });
const HANDING = `\n${HAND_OVER}`;

describe("EMP-6 day — gathering (M2, M3)", () => {
  test("the block is the run of reach: lines directly above the hand-over; request lines elsewhere are unterminated", () => {
    expect(
      gatherBlock("thinking\nreach: rationalist\nreach: skeptical"),
    ).toEqual({
      requests: [
        {
          line: "reach: rationalist",
          name: "rationalist",
          mode: "rationalist",
        },
        { line: "reach: skeptical", name: "skeptical", mode: "skeptical" },
      ],
      unterminated: [],
    });
    expect(
      gatherBlock("reach: critical\nsome text\nreach: empiricist"),
    ).toEqual({
      requests: [
        { line: "reach: empiricist", name: "empiricist", mode: "empiricist" },
      ],
      unterminated: ["reach: critical"],
    });
    expect(gatherBlock("just text")).toEqual({
      requests: [],
      unterminated: [],
    });
    expect(gatherBlock("reach: poetic").requests).toEqual([
      { line: "reach: poetic", name: "poetic", mode: undefined },
    ]);
  });

  test("a pass prompt is interface header, head, content, cue; a join is speaker, opener, kept text, then the return", () => {
    const header = ORIGINAL_HEADERS.rationalist;
    expect(passPrompt(IH, header, CONTENT)).toBe(
      IH + header.head + CONTENT + header.cue,
    );
    expect(opener(header)).toBe("Premises.\n1.");
    expect(opener(ORIGINAL_HEADERS.abductive)).toBe("Supposition.");
    expect(
      joinBlock([
        { kind: "turn", mode: "rationalist", header, kept: " R text" },
        { kind: "none", name: "poetic" },
        {
          kind: "turn",
          mode: "skeptical",
          header: ORIGINAL_HEADERS.skeptical,
          kept: " S text",
        },
      ]),
    ).toBe(
      `${SPEAKERS.rationalist}\nPremises.\n1. R text\n${NONE_LINE}\n${SPEAKERS.skeptical}\nFirst, S text\n${RETURN_LINE}\n`,
    );
  });

  test("bounds are stated explicitly: a positive integer or none, each; anything missing or malformed is refused", () => {
    expect(
      validateBounds({ maxBlocks: "none", maxRequestsPerBlock: 3 }),
    ).toEqual({
      maxBlocks: "none",
      maxRequestsPerBlock: 3,
    });
    for (const bad of [
      undefined,
      {},
      { maxBlocks: "none" },
      { maxBlocks: 0, maxRequestsPerBlock: 1 },
      { maxBlocks: 1.5, maxRequestsPerBlock: 1 },
      { maxBlocks: "None", maxRequestsPerBlock: 1 },
    ]) {
      expect(() => validateBounds(bad)).toThrow(/M10/);
    }
  });
});

describe("EMP-6 day — the mic pass", () => {
  test("each named mode runs once in a fresh context; the join is verbatim; the base state resumes over it and sleeps at EOS", async () => {
    await withDay(async (store) => {
      const client = new DayClient(
        [
          word(" thinking\nreach: rationalist\nreach: skeptical", HANDING),
          eos(" resumed thought"),
        ],
        {
          rationalist: eos(" R text"),
          skeptical: word(
            " S text",
            ORIGINAL_HEADERS.skeptical.interlocutorTag,
          ),
        },
      );
      const outcome = await runDay(deps(store, client), config());
      expect(outcome.status).toBe("sleep");
      expect(fields(outcome.stop)).toMatchObject({ class: "sleep" });

      const passes = client.passRequests();
      expect(passes.map((request) => String(request.prompt))).toEqual([
        passPrompt(IH, ORIGINAL_HEADERS.rationalist, CONTENT),
        passPrompt(IH, ORIGINAL_HEADERS.skeptical, CONTENT),
      ]);
      for (const request of client.requests) {
        expect(request).toMatchObject({ cache_prompt: false, stream: false });
        expect(request.n_predict).toBe(
          100_000 - String(request.prompt).length - 1,
        );
      }

      const join = joinBlock([
        {
          kind: "turn",
          mode: "rationalist",
          header: ORIGINAL_HEADERS.rationalist,
          kept: " R text",
        },
        {
          kind: "turn",
          mode: "skeptical",
          header: ORIGINAL_HEADERS.skeptical,
          kept: " S text",
        },
      ]);
      expect(String(client.baseRequests()[1]?.prompt)).toBe(
        `${OPENING}${CONTENT} thinking\nreach: rationalist\nreach: skeptical\n${HAND_OVER}\n${join}`,
      );

      expect(
        outcome.passes.map((entry) => [
          fields(entry)["mode"],
          fields(entry)["return_by"],
        ]),
      ).toEqual([
        ["rationalist", "speaker"],
        ["skeptical", "harness"],
      ]);
      const [first, resumed] = outcome.segments;
      expect(first?.provenance).toBe("SELF");
      expect(resumed?.provenance).toBe("DERIVED");
      expect(resumed?.derived_from).toEqual(
        outcome.passes.map((entry) => entry.hash),
      );
      for (const pass of outcome.passes)
        expect(fields(pass)["reached_by"]).toBe(first?.hash);
    });
  });

  test("request lines above other text are unterminated and only the tail block runs", async () => {
    await withDay(async (store) => {
      const client = new DayClient([
        word("reach: critical\nsome text\nreach: empiricist", HANDING),
        eos(" done"),
      ]);
      const outcome = await runDay(deps(store, client), config());
      expect(
        client
          .passRequests()
          .map((request) => client.modeOf(String(request.prompt))),
      ).toEqual(["empiricist"]);
      expect(fields(outcome.segments[0]!)["unterminated"]).toEqual([
        "reach: critical",
      ]);
    });
  });

  test("request lines never followed by a hand-over are unterminated and never run; EOS is sleep", async () => {
    await withDay(async (store) => {
      const client = new DayClient([eos("text\nreach: critical")]);
      const outcome = await runDay(deps(store, client), config());
      expect(client.passRequests()).toHaveLength(0);
      expect(outcome.status).toBe("sleep");
      expect(fields(outcome.segments[0]!)["unterminated"]).toEqual([
        "reach: critical",
      ]);
    });
  });

  test("a hand-over with no request above it gets the return directly", async () => {
    await withDay(async (store) => {
      const client = new DayClient([word(" just text", HANDING), eos(" more")]);
      await runDay(deps(store, client), config());
      expect(client.passRequests()).toHaveLength(0);
      expect(String(client.baseRequests()[1]?.prompt)).toBe(
        `${OPENING}${CONTENT} just text\n${HAND_OVER}\n${RETURN_LINE}\n`,
      );
    });
  });

  test("an unknown name gets the no-such-way line and no pass; a name written twice runs once", async () => {
    await withDay(async (store) => {
      const client = new DayClient([
        word("reach: poetic\nreach: critical\nreach: critical", HANDING),
        eos(" more"),
      ]);
      const outcome = await runDay(deps(store, client), config());
      expect(client.passRequests()).toHaveLength(1);
      const joined = String(client.baseRequests()[1]?.prompt);
      expect(joined.split(SPEAKERS.critical)).toHaveLength(2);
      expect(joined).toContain(
        `${HAND_OVER}\n${NONE_LINE}\n${SPEAKERS.critical}\n`,
      );
      expect(fields(outcome.segments[0]!)["block"]).toMatchObject({
        unknown: ["poetic"],
        duplicates: ["critical"],
      });
    });
  });

  test("a speaker line the base state writes itself is cut, archived as imagined, and never joined", async () => {
    await withDay(async (store) => {
      const client = new DayClient([
        word(
          " guessing what the rationalist says",
          `\n${SPEAKERS.rationalist}`,
        ),
        eos(" onward"),
      ]);
      const outcome = await runDay(deps(store, client), config());
      expect(client.passRequests()).toHaveLength(0);
      expect(outcome.imagined.map((entry) => fields(entry))).toEqual([
        expect.objectContaining({
          class: "SELF: imagined",
          stopping_word: `\n${SPEAKERS.rationalist}`,
        }),
      ]);
      expect(String(client.baseRequests()[1]?.prompt)).toBe(
        `${OPENING}${CONTENT} guessing what the rationalist says`,
      );
      expect(outcome.status).toBe("sleep");
    });
  });

  test("a request written inside a pass is nested: recorded, never executed, and the harness pays the return", async () => {
    await withDay(async (store) => {
      const client = new DayClient(
        [word("reach: critical", HANDING), eos(" more")],
        {
          critical: word(" thinking of asking", "\nreach:"),
        },
      );
      const outcome = await runDay(deps(store, client), config());
      expect(client.passRequests()).toHaveLength(1);
      expect(fields(outcome.passes[0]!)).toMatchObject({
        nested: true,
        return_by: "harness",
      });
    });
  });
});

describe("EMP-6 day — ends (§J.5, §J.6, M10)", () => {
  test("only EOS is sleep: a limit stop is a context_full cap-stop, never sleep", async () => {
    await withDay(async (store) => {
      const client = new DayClient([
        { content: " long thinking", stop_type: "limit" },
      ]);
      const outcome = await runDay(deps(store, client), config());
      expect(outcome.status).toBe("cap-stop");
      expect(fields(outcome.stop)).toMatchObject({
        class: "cap",
        cap_class: "context_full",
      });
      expect(
        store.entries().some((entry) => fields(entry)["class"] === "sleep"),
      ).toBe(false);
      expect(fields(outcome.segments[0]!)["text"]).toBe(" long thinking");
    });
  });

  test("with no room left in the context, the day is context_full before any request", async () => {
    await withDay(async (store) => {
      const client = new DayClient([eos(" never")]);
      const outcome = await runDay(
        deps(store, client),
        config({ ctx: OPENING.length }),
      );
      expect(client.requests).toHaveLength(0);
      expect(fields(outcome.stop)).toMatchObject({ cap_class: "context_full" });
    });
  });

  test("a block past max_blocks or wider than max_requests_per_block is a request_bound cap-stop, and nothing in it runs", async () => {
    await withDay(async (store) => {
      const twoBlocks = new DayClient([
        word("reach: critical", HANDING),
        word("reach: empiricist", HANDING),
      ]);
      const a = await runDay(
        deps(store, twoBlocks),
        config({ bounds: { maxBlocks: 1, maxRequestsPerBlock: "none" } }),
      );
      expect(fields(a.stop)).toMatchObject({ cap_class: "request_bound" });
      expect(twoBlocks.passRequests()).toHaveLength(1);
    });
    await withDay(async (store) => {
      const wide = new DayClient([
        word("reach: critical\nreach: empiricist", HANDING),
      ]);
      const b = await runDay(
        deps(store, wide),
        config({ bounds: { maxBlocks: "none", maxRequestsPerBlock: 1 } }),
      );
      expect(fields(b.stop)).toMatchObject({ cap_class: "request_bound" });
      expect(wide.passRequests()).toHaveLength(0);
    });
  });

  test("the day boundary between requests is a day_boundary cap-stop", async () => {
    await withDay(async (store) => {
      let now = BASE_MS;
      const boundary = BASE_MS + 1000;
      const client = new DayClient([
        word("reach: critical", HANDING),
        eos(" more"),
      ]);
      const complete = client.complete.bind(client);
      client.complete = (request) => {
        now = boundary;
        return complete(request);
      };
      const outcome = await runDay(
        deps(store, client, () => now),
        config({ dayBoundary: new Date(boundary).toISOString() }),
      );
      expect(fields(outcome.stop)).toMatchObject({ cap_class: "day_boundary" });
      expect(client.requests).toHaveLength(1);
    });
  });
});

describe("EMP-6 day — §G rulings", () => {
  test("a day without rulings, or with an open question unruled, is refused before anything is written or sent", async () => {
    await withDay(async (store) => {
      const height = store.length;
      const client = new DayClient([eos(" x")]);
      await expect(
        runDay(deps(store, client), config({ rulings: undefined })),
      ).rejects.toThrow();
      const { m1: _m1, ...noM1 } = EMP6_RULINGS;
      await expect(
        runDay(deps(store, client), config({ rulings: noM1 })),
      ).rejects.toThrow(/§G/);
      expect(store.length).toBe(height);
      expect(client.requests).toHaveLength(0);
    });
  });

  test("M1 kept for a day is refused: its place in a day was never designed, so nothing is built for it", async () => {
    await withDay(async (store) => {
      const client = new DayClient([eos(" x")]);
      await expect(
        runDay(
          deps(store, client),
          config({ rulings: { ...EMP6_RULINGS, m1: "divergence-reader" } }),
        ),
      ).rejects.toThrow(/not built/);
      expect(client.requests).toHaveLength(0);
    });
  });

  test("RUN records the rulings in force; under flag-for-review a skeptical pass's imagined tail is flagged", async () => {
    await withDay(async (store) => {
      const client = new DayClient(
        [word("reach: skeptical\nreach: critical", HANDING), eos(" more")],
        {
          skeptical: word(
            ` doubt${ORIGINAL_HEADERS.skeptical.interlocutorTag} a reply`,
            ORIGINAL_HEADERS.skeptical.interlocutorTag,
          ),
          critical: word(
            ` notice${ORIGINAL_HEADERS.critical.interlocutorTag} a reply`,
            ORIGINAL_HEADERS.critical.interlocutorTag,
          ),
        },
      );
      const outcome = await runDay(deps(store, client), config());
      expect(fields(outcome.run)["rulings"]).toEqual(EMP6_RULINGS);
      const flags = outcome.imagined.map((entry) => [
        fields(entry)["of_pass"] === outcome.passes[0]?.hash,
        fields(entry)["review"],
      ]);
      expect(flags).toEqual([
        [true, "doubt-or-interlocutor"],
        [false, undefined],
      ]);
    });
    await withDay(async (store) => {
      const client = new DayClient(
        [word("reach: skeptical", HANDING), eos(" more")],
        {
          skeptical: word(
            ` doubt${ORIGINAL_HEADERS.skeptical.interlocutorTag} a reply`,
            ORIGINAL_HEADERS.skeptical.interlocutorTag,
          ),
        },
      );
      const outcome = await runDay(
        deps(store, client),
        config({ rulings: { ...EMP6_RULINGS, e4_interlocutor: "uniform" } }),
      );
      expect(outcome.imagined.map((entry) => fields(entry)["review"])).toEqual([
        undefined,
      ]);
    });
  });
});

describe("EMP-6 day — record (M9, R8)", () => {
  test("every request's prompt sha256 is recorded, so a reproduced join can be checked", async () => {
    await withDay(async (store) => {
      const client = new DayClient([
        word("reach: abductive", HANDING),
        eos(" more"),
      ]);
      const outcome = await runDay(deps(store, client), config());
      const recorded = [...outcome.segments, ...outcome.passes]
        .map((entry) => fields(entry)["prompt_sha256"])
        .sort();
      expect(recorded).toEqual(
        client.requests
          .map((request) => sha256Hex(String(request.prompt)))
          .sort(),
      );
    });
  });

  test("RUN records the interface header hash, every header version, ctx and the stated bounds; a day without the director's interface header is refused", async () => {
    await withDay(async (store) => {
      const outcome = await runDay(
        deps(store, new DayClient([eos(" x")])),
        config(),
      );
      expect(fields(outcome.run)).toMatchObject({
        type: "RUN",
        interface_header: sha256Hex(IH),
        ctx: 100_000,
        bounds: { maxBlocks: "none", maxRequestsPerBlock: "none" },
      });
      expect(
        Object.keys(fields(outcome.run)["private_headers"] as object).sort(),
      ).toEqual([...MODES].sort());
    });
    for (const interfaceText of [undefined, "an older interface header"]) {
      await withStore(async (store) => {
        const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
        if (interfaceText !== undefined) {
          await writeInterfaceHeader(writer, {
            author: "director",
            text: interfaceText,
          });
        }
        for (const mode of MODES)
          await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
        const client = new DayClient([eos(" x")]);
        await expect(runDay(deps(store, client), config())).rejects.toThrow(
          /R8/,
        );
        expect(client.requests).toHaveLength(0);
      });
    }
  });
});

void SAMPLER;
