import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "../src/record/canonical.ts";
import type { Entry } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
} from "../src/sampler/llama-client.ts";
import type { StreamedPiece } from "../src/sampler/llama-stream.ts";
import { recallPool } from "../src/runner/emp6-stores.ts";
import {
  mailboxRow,
  type HeardRow,
  type MailboxRow,
} from "../src/runner/sitting-mailbox.ts";
import {
  appendOutboxRow,
  nextOutboxId,
  outboxState,
  readOutboxRows,
  type OutboxRow,
} from "../src/runner/sitting-outbox.ts";
import { runSittingSay } from "../src/runner/sitting-say.ts";
import {
  completedListenLine,
  completedSayLine,
  runSitting,
  sayWords,
  type Meta,
  type SittingDeps,
  type SittingOptions,
  type SittingSampler,
} from "../src/runner/sitting-session.ts";
import {
  LISTEN_EMPTY,
  LISTEN_END,
  LISTEN_HEAD,
  SAY_HELD,
  SAY_TOO_LONG,
} from "../src/scaffolds/emp6/tools.ts";
import { fields, KEYS } from "./emp6-day-helpers.ts";

type Scripted = {
  readonly pieces: readonly string[];
  readonly stop_type?: "eos" | "word" | "limit";
  readonly stopping_word?: string;
};

class ScriptSampler implements SittingSampler {
  private cursor = 0;
  readonly slots: string[] = [];
  constructor(private readonly script: readonly Scripted[]) {}
  async *stream(
    _body: Record<string, unknown>,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamedPiece> {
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
    yield {
      content: "",
      stop: true,
      stop_type: next.stop_type ?? "limit",
      ...(next.stopping_word !== undefined
        ? { stopping_word: next.stopping_word }
        : {}),
    };
  }
  complete(request: CompletionRequest): Promise<CompletionResponse> {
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
  slot(
    action: "save" | "restore",
    filename: string,
  ): Promise<Record<string, unknown>> {
    this.slots.push(`${action}:${filename}`);
    return Promise.resolve({});
  }
  props(): Promise<Record<string, unknown> | undefined> {
    return Promise.resolve({ default_generation_settings: { n_ctx: 8192 } });
  }
}

const BASE_OPTIONS: Omit<SittingOptions, "commonRoom"> = {
  typist: "Grok",
  ctx: 8192,
  burst: 256,
  sampler: { temperature: 0.8, top_k: 40, top_p: 0.95 },
  burnBin: "burn.bin",
  liveBin: "live.bin",
  interfaceWrittenBy: "fixture",
};

const LOOK: Scripted = { pieces: ["recall: cliff\n"], stop_type: "limit" };
const REACH: Scripted = {
  pieces: ["reach: empiricist\n", "(the floor passes.)\n"],
  stop_type: "limit",
};

/** An in-memory mailbox + outbox, seeded per test; a sitting reads and writes it exactly as a real one. */
function fixtureRoom(rows: readonly MailboxRow[] = []) {
  const mailbox = [...rows];
  const heard: HeardRow[] = [];
  const outboxRows: OutboxRow[] = [];
  let dmCursor = 0;
  const mailboxDeps: SittingDeps["mailbox"] = {
    readAll: () => Promise.resolve([...mailbox]),
    appendHeard: (row) => {
      heard.push(row);
      return Promise.resolve();
    },
    dmCursor: {
      read: () => Promise.resolve(dmCursor),
      write: (n) => {
        dmCursor = n;
        return Promise.resolve();
      },
    },
  };
  const outboxDeps: SittingDeps["outbox"] = {
    readAll: () => Promise.resolve([...outboxRows]),
    append: (row) => {
      outboxRows.push(row);
      return Promise.resolve();
    },
  };
  return { mailbox, heard, outboxRows, mailboxDeps, outboxDeps };
}

async function withDeps(
  script: readonly Scripted[],
  typed: readonly (string | undefined)[],
  extra: {
    readonly mailbox?: SittingDeps["mailbox"];
    readonly outbox?: SittingDeps["outbox"];
  },
  body: (ctx: {
    deps: SittingDeps;
    sampler: ScriptSampler;
    store: RecordStore;
  }) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "common-room-"));
  try {
    const store = await RecordStore.open(join(dir, "record.ndjson"));
    const sampler = new ScriptSampler(script);
    const queue = [...typed];
    let meta: Meta | undefined;
    const deps: SittingDeps = {
      sampler,
      store,
      signer: KEYS.privateKey,
      laneHash: "e".repeat(64),
      readLine: () =>
        Promise.resolve(queue.length > 0 ? queue.shift() : undefined),
      out: () => undefined,
      mercy: new AbortController().signal,
      now: () => new Date("2026-09-18T10:00:00.000Z"),
      meta: {
        read: () => Promise.resolve(meta),
        write: (m) => ((meta = m), Promise.resolve()),
      },
      model: { url: "fixture" },
      shelf: [],
      ...(extra.mailbox !== undefined ? { mailbox: extra.mailbox } : {}),
      ...(extra.outbox !== undefined ? { outbox: extra.outbox } : {}),
    };
    await body({ deps, sampler, store });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function sit(
  script: readonly Scripted[],
  typed: readonly string[],
  commonRoom: "off" | "on",
  extra: {
    readonly mailbox?: SittingDeps["mailbox"];
    readonly outbox?: SittingDeps["outbox"];
  } = {},
) {
  let outcome: Awaited<ReturnType<typeof runSitting>> | undefined;
  let entries: readonly Entry[] = [];
  await withDeps(script, typed, extra, async ({ deps, store }) => {
    outcome = await runSitting(deps, { ...BASE_OPTIONS, commonRoom });
    entries = store.entries();
  });
  return { outcome: outcome!, entries };
}

describe("the common_room switch: off is exactly today", () => {
  test('unset and "off" assemble byte-identical pages, and so does "on" left unused', async () => {
    const page = async (commonRoom: "off" | "on" | undefined) => {
      let text = "";
      await withDeps(
        [
          LOOK,
          REACH,
          { pieces: ["Same words, either way."], stop_type: "eos" },
        ],
        [],
        {},
        async ({ deps }) => {
          const outcome = await runSitting(deps, {
            ...BASE_OPTIONS,
            ...(commonRoom !== undefined ? { commonRoom } : {}),
          });
          text = outcome.page;
        },
      );
      return text;
    };
    const unset = await page(undefined);
    const off = await page("off");
    const on = await page("on");
    expect(off).toBe(unset);
    expect(on).toBe(unset);
  });
});

describe("listen: (bridge spec §3)", () => {
  test("typed listen: shows what's arrived, oldest first, bounded to 6 messages and 150 words, attributed", async () => {
    const room = fixtureRoom([
      mailboxRow({
        received_at: "t1",
        from: "arda",
        kind: "group",
        body: "hello there",
      }),
      mailboxRow({
        received_at: "t2",
        from: "fable",
        kind: "feed",
        body: "a second voice",
      }),
    ]);
    const { outcome } = await sit(
      [LOOK, REACH, { pieces: ["Words."], stop_type: "eos" }],
      ["listen:"],
      "on",
      {
        mailbox: room.mailboxDeps,
        outbox: room.outboxDeps,
      },
    );
    expect(outcome.page).toContain(
      `${LISTEN_HEAD}\narda: hello there\nfable: a second voice\n${LISTEN_END}`,
    );
    expect(room.heard.map((h) => h.speaker)).toEqual(["arda", "fable"]);
    expect(room.heard.map((h) => h.sha256)).toEqual([
      sha256Hex("hello there"),
      sha256Hex("a second voice"),
    ]);
  });

  test("nothing new since the last listen: serves the empty line, and the cursor never rewinds", async () => {
    const room = fixtureRoom([
      mailboxRow({
        received_at: "t1",
        from: "arda",
        kind: "feed",
        body: "one",
      }),
    ]);
    // Two separate generate() turns, each its own listen: — not two lines in one turn, since the
    // first listen: aborts that turn's stream before a second line in the same burst is ever read.
    const { outcome } = await sit(
      [
        LOOK,
        REACH,
        { pieces: ["listen:\n"], stop_type: "eos" },
        { pieces: ["listen:\n"], stop_type: "eos" },
      ],
      [],
      "on",
      { mailbox: room.mailboxDeps, outbox: room.outboxDeps },
    );
    expect(outcome.page).toContain("arda: one");
    expect(outcome.page.trim().endsWith(LISTEN_EMPTY)).toBe(true);
    expect(room.heard).toHaveLength(1);
  });

  test("a message over 400 characters is skipped and never cut, but the cursor moves past it", async () => {
    const long = "x".repeat(401);
    const room = fixtureRoom([
      mailboxRow({ received_at: "t1", from: "arda", kind: "feed", body: long }),
      mailboxRow({
        received_at: "t2",
        from: "fable",
        kind: "feed",
        body: "short one",
      }),
    ]);
    const { outcome } = await sit(
      [LOOK, REACH, { pieces: ["Words."], stop_type: "eos" }],
      ["listen:"],
      "on",
      {
        mailbox: room.mailboxDeps,
        outbox: room.outboxDeps,
      },
    );
    expect(outcome.page).not.toContain(long);
    expect(outcome.page).toContain("fable: short one");
    expect(room.heard.map((h) => h.speaker)).toEqual(["fable"]);
  });

  test("what listen: shows never enters recall's pool (the lead's 2026-09-18 ruling)", async () => {
    const room = fixtureRoom([
      mailboxRow({
        received_at: "t1",
        from: "arda",
        kind: "feed",
        body: "a secret word",
      }),
    ]);
    const { entries } = await sit(
      [LOOK, REACH, { pieces: ["Words."], stop_type: "eos" }],
      ["listen:"],
      "on",
      {
        mailbox: room.mailboxDeps,
        outbox: room.outboxDeps,
      },
    );
    const pool = recallPool(entries);
    expect(
      pool.some((e) => JSON.stringify(e.body).includes("a secret word")),
    ).toBe(false);
    // The listen return itself is a "recall"-kind entry — deliberately never recallable (I3 plumbing).
    const listenEntry = entries.find(
      (e) => fields(e)["type"] === "COMMON_ROOM_LISTEN",
    ) as Entry;
    expect(listenEntry.kind).toBe("recall");
    expect(pool.some((e) => e.hash === listenEntry.hash)).toBe(false);
  });

  test("a DM lands as a letter through the mailbox without listen:, unaffected by group/feed traffic", async () => {
    const room = fixtureRoom([
      mailboxRow({
        received_at: "t1",
        from: "fable",
        kind: "dm",
        body: "a private note",
      }),
      mailboxRow({
        received_at: "t2",
        from: "arda",
        kind: "group",
        body: "not private",
      }),
    ]);
    const { entries } = await sit(
      [LOOK, REACH, { pieces: ["Words."], stop_type: "eos" }],
      [],
      "on",
      {
        mailbox: room.mailboxDeps,
        outbox: room.outboxDeps,
      },
    );
    const letter = entries.find(
      (e) =>
        fields(e)["from"] === "fable" && e.provenance === "EXTERNAL_RECORD",
    );
    expect(letter).toBeDefined();
    expect(fields(letter as Entry)["text"]).toContain("a private note");
    expect(room.heard).toHaveLength(0); // never asked with listen:
  });

  test("completedListenLine matches only the exact line", () => {
    expect(completedListenLine("x\nlisten:\n")).toBe("listen:");
    expect(completedListenLine("x\nlisten: something\n")).toBeUndefined();
    expect(completedListenLine("x\nlisten:")).toBeUndefined();
  });
});

describe("say: WORDS (bridge spec §4)", () => {
  test("held under the 400-character bound; queued to the outbox with the writer's own words", async () => {
    const room = fixtureRoom();
    const { outcome, entries } = await sit(
      [
        LOOK,
        REACH,
        { pieces: ["say: hello, common room\n"], stop_type: "eos" },
      ],
      [],
      "on",
      { mailbox: room.mailboxDeps, outbox: room.outboxDeps },
    );
    expect(outcome.page).toContain(SAY_HELD);
    expect(room.outboxRows).toHaveLength(1);
    expect(room.outboxRows[0]).toMatchObject({
      status: "held",
      words: "hello, common room",
    });
    const toolReturn = entries.find(
      (e) =>
        fields(e)["type"] === "TOOL_RETURN" && fields(e)["tool"] === "say:",
    );
    expect(toolReturn).toBeDefined();
    expect(room.outboxRows[0]?.entry_hash).toBe((toolReturn as Entry).hash);
  });

  test("over 400 characters is kept on the page only, never queued", async () => {
    const words = "w".repeat(401);
    const room = fixtureRoom();
    const { outcome } = await sit(
      [LOOK, REACH, { pieces: [`say: ${words}\n`], stop_type: "eos" }],
      [],
      "on",
      { mailbox: room.mailboxDeps, outbox: room.outboxDeps },
    );
    expect(outcome.page).toContain(SAY_TOO_LONG);
    expect(room.outboxRows).toHaveLength(0);
  });

  test("typed by the typist works the same as generated by the writer", async () => {
    const room = fixtureRoom();
    const { outcome } = await sit(
      [LOOK, REACH, { pieces: ["Words."], stop_type: "eos" }],
      ["say: from the typist"],
      "on",
      { mailbox: room.mailboxDeps, outbox: room.outboxDeps },
    );
    expect(outcome.page).toContain(SAY_HELD);
    expect(room.outboxRows[0]?.words).toBe("from the typist");
  });

  test("off: say: is not a trigger at all — it is ordinary page text", async () => {
    const room = fixtureRoom();
    const { outcome } = await sit(
      [LOOK, REACH, { pieces: ["say: nothing happens"], stop_type: "eos" }],
      [],
      "off",
      {
        mailbox: room.mailboxDeps,
        outbox: room.outboxDeps,
      },
    );
    expect(outcome.page).not.toContain(SAY_HELD);
    expect(room.outboxRows).toHaveLength(0);
  });

  test("sayWords and completedSayLine", () => {
    expect(sayWords("say: hi")).toBe("hi");
    expect(sayWords("say:")).toBeUndefined();
    expect(sayWords("recall: hi")).toBeUndefined();
    expect(completedSayLine("x\nsay: hi\n")).toBe("say: hi");
    expect(completedSayLine("x\nsay: hi")).toBeUndefined();
  });
});

describe("sitting-say: release and decline (bridge spec §4)", () => {
  /** A real record with one entry (standing in for the say: tool-return) so `entry_hash` resolves. */
  async function withOutbox(
    body: (ctx: {
      outboxPath: string;
      recordPath: string;
      entryHash: string;
    }) => Promise<void>,
  ) {
    const dir = await mkdtemp(join(tmpdir(), "sitting-say-"));
    try {
      const recordPath = join(dir, "record.ndjson");
      const store = await RecordStore.open(recordPath);
      const placeholder = await store.append(
        {
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: { text: "hello, common room" },
        },
        KEYS.privateKey,
      );
      await body({
        outboxPath: join(dir, "outbox.ndjson"),
        recordPath,
        entryHash: placeholder.hash,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  const heldRow = (entryHash: string): OutboxRow => ({
    id: "say-1",
    at: "2026-09-18T10:00:00.000Z",
    status: "held",
    words: "hello, common room",
    run_id: "room-a-sitting-1",
    entry_hash: entryHash,
  });

  test("release moves a held line to release_requested and records who and when", async () => {
    await withOutbox(async ({ outboxPath, recordPath, entryHash }) => {
      await appendOutboxRow(outboxPath, heldRow(entryHash));
      const message = await runSittingSay(
        ["--release", "say-1", "--typist", "Grok"],
        {
          outboxPath,
          recordPath,
          signer: KEYS.privateKey,
          now: () => new Date("2026-09-18T11:00:00.000Z"),
        },
      );
      expect(message).toContain("released");
      const state = outboxState(await readOutboxRows(outboxPath));
      expect(state.get("say-1")?.status).toBe("release_requested");
      expect(state.get("say-1")?.by).toBe("grok");
      const store = await RecordStore.open(recordPath);
      const recorded = store
        .entries()
        .find((e) => fields(e)["type"] === "COMMON_ROOM_SAY_RELEASED");
      expect(recorded).toBeDefined();
      expect(fields(recorded as Entry)["who"]).toBe("grok");
      expect((recorded as Entry).derived_from).toEqual([entryHash]);
    });
  });

  test("decline needs a reason, and keeps it on the record", async () => {
    await withOutbox(async ({ outboxPath, recordPath, entryHash }) => {
      await appendOutboxRow(outboxPath, heldRow(entryHash));
      await expect(
        runSittingSay(["--decline", "say-1", "--typist", "Grok"], {
          outboxPath,
          recordPath,
        }),
      ).rejects.toThrow(/--why/);
      const message = await runSittingSay(
        [
          "--decline",
          "say-1",
          "--typist",
          "Grok",
          "--why",
          "reads as unfinished",
        ],
        {
          outboxPath,
          recordPath,
          signer: KEYS.privateKey,
          now: () => new Date("2026-09-18T11:00:00.000Z"),
        },
      );
      expect(message).toContain("declined");
      const state = outboxState(await readOutboxRows(outboxPath));
      expect(state.get("say-1")?.status).toBe("declined");
      expect(state.get("say-1")?.why).toBe("reads as unfinished");
      const store = await RecordStore.open(recordPath);
      const recorded = store
        .entries()
        .find((e) => fields(e)["type"] === "COMMON_ROOM_SAY_DECLINED");
      expect(fields(recorded as Entry)["why"]).toBe("reads as unfinished");
    });
  });

  test("a degenerate release is refused, never queued for posting", async () => {
    await withOutbox(async ({ outboxPath, recordPath, entryHash }) => {
      const signColumn = Array.from({ length: 40 }, () => "!!!").join(" ");
      await appendOutboxRow(outboxPath, {
        ...heldRow(entryHash),
        words: signColumn,
      });
      const message = await runSittingSay(
        ["--release", "say-1", "--typist", "Grok"],
        {
          outboxPath,
          recordPath,
          signer: KEYS.privateKey,
          now: () => new Date("2026-09-18T11:00:00.000Z"),
        },
      );
      expect(message).toContain("refused");
      const state = outboxState(await readOutboxRows(outboxPath));
      expect(state.get("say-1")?.status).toBe("refused");
    });
  });

  test("releasing an id that is not held is refused", async () => {
    await withOutbox(async ({ outboxPath, recordPath }) => {
      await expect(
        runSittingSay(["--release", "say-9", "--typist", "Grok"], {
          outboxPath,
          recordPath,
        }),
      ).rejects.toThrow(/no held line/);
    });
  });

  test("nextOutboxId numbers up across a real file", async () => {
    await withOutbox(async ({ outboxPath, entryHash }) => {
      await appendOutboxRow(outboxPath, heldRow(entryHash));
      expect(nextOutboxId(await readOutboxRows(outboxPath))).toBe("say-2");
    });
  });
});
