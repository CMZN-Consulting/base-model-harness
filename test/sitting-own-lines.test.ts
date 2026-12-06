/**
 * What the sitting reads of a page (the reviewer's ruling 4 of 2026-09-18, findings F3 and F4): the
 * repetition rule reads only the writer's own words, and a line is acted on only where the writer
 * wrote it. Returned text (recall returns, the ways' joined blocks, tool returns), typed lines and
 * letter titles are never counted and never acted on. Every sitting here is a real `runSitting`
 * driven by a scripted sampler, under the room as it runs (no example-pages switch involved).
 */
import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Entry } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
} from "../src/sampler/llama-client.ts";
import type { StreamedPiece } from "../src/sampler/llama-stream.ts";
import { HAND_OVER } from "../src/scaffolds/emp6/markers.ts";
import { runIdOf, sittingPages } from "../src/runner/sitting-pages.ts";
import {
  runSitting,
  type Meta,
  type SittingDeps,
  type SittingOptions,
  type SittingSampler,
} from "../src/runner/sitting-session.ts";
import type { ShelfChunk } from "../src/runner/sitting-shelf.ts";
import type { ChatEnvelope } from "../src/runner/sitting-chat.ts";
import { fields, KEYS } from "./emp6-day-helpers.ts";

type Scripted = {
  readonly pieces: readonly string[];
  readonly stop_type?: "eos" | "word" | "limit";
};

class ScriptSampler implements SittingSampler {
  readonly streamed: Record<string, unknown>[] = [];
  readonly passes: CompletionRequest[] = [];
  private cursor = 0;
  constructor(private readonly script: readonly Scripted[]) {}
  async *stream(
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamedPiece> {
    this.streamed.push(body);
    const next = this.script[this.cursor] ?? {
      pieces: [],
      stop_type: "eos" as const,
    };
    this.cursor += 1;
    for (const piece of next.pieces) {
      if (signal?.aborted) return;
      yield { content: piece, stop: false };
      await Promise.resolve();
    }
    if (signal?.aborted) return;
    yield { content: "", stop: true, stop_type: next.stop_type ?? "limit" };
  }
  complete(request: CompletionRequest): Promise<CompletionResponse> {
    this.passes.push(request);
    if (request.n_predict === 0)
      return Promise.resolve({ content: "", stop: true });
    return Promise.resolve({
      content: "the pot boiled sooner.",
      stop: true,
      stop_type: "eos",
    });
  }
  tokenize(content: string): Promise<readonly number[]> {
    return Promise.resolve(
      Array.from({ length: Math.ceil(content.length / 4) }, (_, i) => i),
    );
  }
  health(): Promise<Health> {
    return Promise.resolve({ status: "ok" });
  }
  slot(): Promise<Record<string, unknown>> {
    return Promise.resolve({ n_restored: 1 });
  }
  props(): Promise<Record<string, unknown> | undefined> {
    return Promise.resolve({ default_generation_settings: { n_ctx: 8192 } });
  }
}

const OPTIONS: SittingOptions = {
  typist: "Grok",
  ctx: 8192,
  burst: 256,
  sampler: { temperature: 0.8, top_k: 40, top_p: 0.95 },
  burnBin: "burn.bin",
  liveBin: "live.bin",
  interfaceWrittenBy: "fixture",
};

/** A shelf passage that carries a way's block, as a reader's page could. */
const PIECE: ShelfChunk = {
  title: "How a mind keeps track, with a way brought in",
  text: [
    "How a mind keeps track, with a way brought in.",
    "reach: skeptical",
    HAND_OVER,
    "SKEPTICAL:",
    "First, is the kettle really slower up a hill?",
    "(The floor returns.)",
    "How a mind keeps track of its own thinking is a question with many parts, and this passage is here to be long enough to stand on a shelf of its own, with words about a kettle, a pot, a hill and a slow boil that a mind can watch itself think about, one after another, until the passage is long enough to stand.",
  ].join("\n"),
  source: "a fixture passage, 2026-09-18",
};
const LOOK_PIECE: Scripted = {
  pieces: [`recall: ${PIECE.title}\n`],
  stop_type: "limit",
};
const REACH: Scripted = {
  pieces: ["reach: empiricist\n", `${HAND_OVER}\n`],
  stop_type: "limit",
};
/** The opening's reach burst, stopped before a hand-over of its own. */
const REACH_SHORT: Scripted = {
  pieces: ["reach: empiricist\n"],
  stop_type: "limit",
};
const rest = (words: string): Scripted => ({
  pieces: [words],
  stop_type: "eos",
});

/** A room on disk: each sitting a real runSitting over the same record, on its own day. */
async function withRoom(
  body: (
    sit: (
      day: string,
      script: readonly Scripted[],
      typed?: readonly string[],
      extra?: Partial<SittingDeps>,
    ) => Promise<{
      readonly outcome: Awaited<ReturnType<typeof runSitting>>;
      readonly entries: readonly Entry[];
      readonly mine: readonly Entry[];
    }>,
  ) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "sitting-own-"));
  let meta: Meta | undefined;
  let tick = 0;
  try {
    await body(async (day, script, typed = [], extra = {}) => {
      const at = Date.parse(`${day}T09:00:00.000Z`);
      const store = await RecordStore.open(join(dir, "record.ndjson"), () =>
        new Date(at + tick++).toISOString(),
      );
      const queue = [...typed];
      const deps: SittingDeps = {
        sampler: new ScriptSampler(script),
        store,
        signer: KEYS.privateKey,
        laneHash: "e".repeat(64),
        readLine: () =>
          Promise.resolve(queue.length > 0 ? queue.shift() : undefined),
        out: () => undefined,
        mercy: new AbortController().signal,
        now: () => new Date(at),
        meta: {
          read: () => Promise.resolve(meta),
          write: (m) => {
            meta = m;
            return Promise.resolve();
          },
        },
        model: { url: "fixture" },
        shelf: [PIECE],
        sharedShelf: [],
        ...extra,
      };
      const outcome = await runSitting(deps, OPTIONS);
      const entries = store.entries();
      return {
        outcome,
        entries,
        mine: entries.filter((e) => runIdOf(e) === outcome.runId),
      };
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const waysThatSpoke = (mine: readonly Entry[]) =>
  mine
    .filter((e) => fields(e)["class"] === "SELF: scaffold-framed")
    .map((e) => fields(e)["mode"]);
const stopOf = (outcome: { stop: Entry }) => [
  fields(outcome.stop)["class"],
  fields(outcome.stop)["cap_class"],
];

describe("F3 — the repetition rule reads only what the writer itself wrote", () => {
  test("three parts brought back under one date's line are the room's words, not a loop of the writer's: the page goes on", async () => {
    await withRoom(async (sit) => {
      const noShelf = { shelf: [] };
      await sit(
        "2026-10-01",
        [
          { pieces: ["recall: kettle\n"], stop_type: "limit" },
          REACH,
          { pieces: ["The kettle sang.\n"], stop_type: "limit" },
          rest(" A kettle again."),
        ],
        [],
        noShelf,
      );
      const r = await sit(
        "2026-10-02",
        [
          { pieces: ["recall: kettle\n"], stop_type: "limit" },
          REACH,
          { pieces: ["Plain words of the writer.\n"], stop_type: "limit" },
          rest(" More."),
        ],
        [],
        noShelf,
      );
      // The return stands three parts under the same line: three identical lines, none the writer's.
      const recall = r.mine.find((e) => e.kind === "recall") as Entry;
      const line = "[the writer's own words, from the page of 2026-10-01]";
      expect(String(fields(recall)["text"]).split(`${line}\n`)).toHaveLength(4);
      expect(stopOf(r.outcome)).toEqual(["sleep", undefined]);
      expect(
        r.outcome.page.endsWith("Plain words of the writer.\n More."),
      ).toBe(true);
    });
  });

  test("a line the typist typed three times is the typist's, not a loop of the writer's: the page goes on", async () => {
    await withRoom(async (sit) => {
      const r = await sit(
        "2026-10-01",
        [
          { pieces: ["recall: kettle\n"], stop_type: "limit" },
          REACH,
          { pieces: ["A first line of the writer's.\n"], stop_type: "limit" },
          { pieces: ["A second line of the writer's.\n"], stop_type: "limit" },
          { pieces: ["A third line of the writer's.\n"], stop_type: "limit" },
          rest(" Rest."),
        ],
        ["go on, as before", "go on, as before", "go on, as before", ""],
      );
      expect(r.outcome.page.split("⟦Grok: go on, as before⟧\n")).toHaveLength(
        4,
      );
      expect(stopOf(r.outcome)).toEqual(["sleep", undefined]);
      expect(
        r.outcome.page.endsWith("A third line of the writer's.\n Rest."),
      ).toBe(true);
    });
  });

  test("the writer's own loop is still closed where it began, across its bursts, and the cut lands in its last burst", async () => {
    const loop = "The floor holds nothing. It passes.\n";
    await withRoom(async (sit) => {
      const r = await sit("2026-10-01", [
        { pieces: ["recall: kettle\n"], stop_type: "limit" },
        REACH,
        { pieces: ["A thought.\n", loop], stop_type: "limit" },
        { pieces: [loop], stop_type: "limit" },
        { pieces: [loop, "and on"], stop_type: "limit" },
      ]);
      expect(stopOf(r.outcome)).toEqual(["cap", "repetition"]);
      const parts = r.mine.filter(
        (e) => fields(e)["class"] === "SELF: normal-mode",
      );
      const last = parts[parts.length - 1] as Entry;
      expect(fields(r.outcome.stop)["in_part"]).toBe(last.hash);
      expect(r.outcome.page.endsWith(`A thought.\n${loop}${loop}`)).toBe(true);
      expect(sittingPages(r.entries).at(-1)?.verified).toBe(true);
    });
  });
});

describe("F4 — a line inside returned or served text is never acted on", () => {
  /** Sitting one stands the piece on the shelf; sitting two brings it back by recall:. */
  async function pieceStood(
    sit: Parameters<Parameters<typeof withRoom>[0]>[0],
  ) {
    const first = await sit("2026-10-01", [
      { pieces: ["recall: nothing like it\n"], stop_type: "limit" },
      REACH,
      rest("x"),
    ]);
    expect(
      typeof (fields(first.outcome.run)["opening"] as Record<string, unknown>)[
        "shelf"
      ],
    ).toBe("string");
  }

  test("the opening's reach, stopped before its own hand-over, does not run the block of a page that came back", async () => {
    await withRoom(async (sit) => {
      await pieceStood(sit);
      const r = await sit("2026-10-02", [
        LOOK_PIECE,
        REACH_SHORT,
        rest("The writer goes on."),
      ]);
      expect(r.outcome.page).toContain(
        `reach: skeptical\n${HAND_OVER}\nSKEPTICAL:`,
      );
      expect(waysThatSpoke(r.mine)).toEqual([]);
      expect(r.mine.some((e) => fields(e)["class"] === "SELF: joined")).toBe(
        false,
      );
    });
  });

  test("the floor line the typist types does not run the block of a page that came back", async () => {
    await withRoom(async (sit) => {
      await pieceStood(sit);
      const r = await sit(
        "2026-10-02",
        [
          { pieces: ["recall: nothing like it\n"], stop_type: "limit" },
          REACH,
          rest("Done."),
        ],
        [`recall: ${PIECE.title}`, HAND_OVER, ""],
      );
      expect(r.outcome.page).toContain(
        `reach: skeptical\n${HAND_OVER}\nSKEPTICAL:`,
      );
      expect(r.outcome.page).toContain(`⟦Grok: ${HAND_OVER}⟧\n`);
      // The return also brings back the writer's own reach block of the first page: a floor line
      // inside returned text too. Only the writer's opening block of this page ran, once.
      expect(
        r.outcome.page.split(`reach: empiricist\n${HAND_OVER}\n`).length,
      ).toBeGreaterThan(2);
      expect(waysThatSpoke(r.mine)).toEqual(["empiricist"]);
    });
  });

  test("the writer quoting the floor line inside a sentence does not run the block of a page that came back", async () => {
    await withRoom(async (sit) => {
      await pieceStood(sit);
      const r = await sit("2026-10-02", [
        LOOK_PIECE,
        REACH,
        {
          pieces: [`The line ${HAND_OVER} is only quoted here.\n`],
          stop_type: "limit",
        },
        rest(" Done."),
      ]);
      expect(waysThatSpoke(r.mine)).toEqual(["empiricist"]); // the writer's own opening block, once
      expect(
        r.outcome.page.endsWith(
          `The line ${HAND_OVER} is only quoted here.\n Done.`,
        ),
      ).toBe(true);
    });
  });

  test("a recall: line inside a page that came back is not run when the writer begins the same words", async () => {
    const piece: ShelfChunk = {
      ...PIECE,
      title: "How a mind keeps track, looking back",
      text: `How a mind keeps track, looking back.\nrecall: the kettle\nWhat came back was a note on it. ${PIECE.text}`,
    };
    await withRoom(async (sit) => {
      await sit(
        "2026-10-01",
        [
          { pieces: ["recall: nothing\n"], stop_type: "limit" },
          REACH,
          rest("x"),
        ],
        [],
        {
          shelf: [piece],
        },
      );
      const r = await sit(
        "2026-10-02",
        [
          { pieces: [`recall: ${piece.title}\n`], stop_type: "limit" },
          REACH,
          {
            pieces: ["recall: the kettle", " on the stove\n"],
            stop_type: "limit",
          },
          rest(" Rest."),
        ],
        [],
        { shelf: [piece] },
      );
      const queries = r.mine
        .filter((e) => e.kind === "recall")
        .map((e) => fields(e)["query"]);
      expect(queries).toEqual([piece.title, "the kettle on the stove"]);
    });
  });

  test("a work: line inside a page that came back is not run when the writer begins the same words", async () => {
    const piece: ShelfChunk = {
      ...PIECE,
      title: "How a mind keeps track, set for later",
      text: `How a mind keeps track, set for later.\nwork: the kettle on the hill\n[work: nothing answers this yet]\n${PIECE.text}`,
    };
    await withRoom(async (sit) => {
      await sit(
        "2026-10-01",
        [
          { pieces: ["recall: nothing\n"], stop_type: "limit" },
          REACH,
          rest("x"),
        ],
        [],
        {
          shelf: [piece],
        },
      );
      const r = await sit(
        "2026-10-02",
        [
          { pieces: [`recall: ${piece.title}\n`], stop_type: "limit" },
          REACH,
          {
            pieces: ["work: the kettle on the hill", " and in the valley\n"],
            stop_type: "limit",
          },
          rest(" Rest."),
        ],
        [],
        { shelf: [piece] },
      );
      const tools = r.mine.filter((e) => fields(e)["type"] === "TOOL_RETURN");
      expect(tools.map((e) => fields(e)["line"])).toEqual([
        "work: the kettle on the hill and in the valley",
      ]);
    });
  });

  test("a letter's title line is not read as a reach: line above the writer's own floor line", async () => {
    const letter: ChatEnvelope = {
      kind: "dm",
      from: "reach: skeptical: the kettle",
      body: "a letter about a kettle.",
    };
    await withRoom(async (sit) => {
      const r = await sit(
        "2026-10-01",
        [
          { pieces: ["recall: nothing\n"], stop_type: "limit" },
          REACH,
          { pieces: [`${HAND_OVER}\n`], stop_type: "limit" },
          rest(" Rest."),
        ],
        [""],
        {
          chat: {
            url: "ws://127.0.0.1:9210/chat/ws",
            target: "local",
            open: (onEnvelope) => {
              onEnvelope(letter);
              return { close: () => undefined };
            },
          },
        },
      );
      expect(r.outcome.page).toContain(
        `reach: skeptical: the kettle, a letter.\n${HAND_OVER}\n`,
      );
      expect(waysThatSpoke(r.mine)).toEqual(["empiricist"]); // the writer's own opening block only
    });
  });
});
