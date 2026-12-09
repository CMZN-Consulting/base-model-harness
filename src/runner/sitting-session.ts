/**
 * A sitting in the room: Granite behind a llama.cpp server, long-time burn-in (the room letter,
 * n_keep), a visible mirror (curation, not the whole store), a visible shelf, the index of names,
 * the week's events, a daily page. Type at `>`; an empty line continues; `.sleep` ends the sitting
 * from outside; Ctrl-C is mercy. Repetition closes the page where it began. `recall:` is Reach;
 * `reach:` is EMP-6's named-way request. The sitting holds the room-a seat on a chat bus, listening.
 *
 * Rebuilt 2026-09-18 around `SittingWriter` (sitting-writer.ts): every burst is recorded the moment it
 * ends, typed lines are the typist's under the typist's name, the page's provenance is kept beside
 * its bytes, every sitting opens with a RUN entry and closes with one stop entry. `runSitting` is
 * exported so a scripted sampler and a scripted typist can drive a whole sitting under test; the
 * command-line wrapper at the bottom binds the real server, stdin and Ctrl-C.
 */
import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  type KeyObject,
} from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { basename, dirname, join } from "node:path";
import { sha256Hex, type JsonValue } from "../record/canonical.ts";
import type { Entry, Hash } from "../record/entry.ts";
import { RecordStore } from "../record/store.ts";
import { fill } from "../scaffolds/emp5/frame.ts";
import { emp6LaneHash, ORIGINAL_HEADERS } from "../scaffolds/emp6/index.ts";
import { INTERFACE_HEADER_V5 } from "../scaffolds/emp6/interface.ts";
import { MODES } from "../scaffolds/emp6/modes.ts";
import { ROOM_LETTER_V4, VOICE_MARK_OPEN } from "../scaffolds/emp6/room.ts";
import {
  SAY_HELD,
  SAY_MAX_CHARS,
  SAY_TOO_LONG,
  TOOL_END,
  TOOL_LISTEN,
  TOOL_RECREATION,
  TOOL_SAY,
  TOOL_UNANSWERED,
  TOOL_WORK,
} from "../scaffolds/emp6/tools.ts";
import { RECALL_LINE } from "../scaffolds/emp6/recall.ts";
import type { ExamplePages } from "../scaffolds/emp6/example-pages.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
  LlamaClient,
} from "../sampler/llama-client.ts";
import { HttpLlamaClient } from "../sampler/llama-client.ts";
import {
  slotAction,
  streamCompletion,
  type StreamedPiece,
} from "../sampler/llama-stream.ts";
import { completedRecallLine } from "../memory/hippocampus.ts";
import { warrantsForcedEos, wasteOnsetFrom } from "../memory/waste.ts";
import { bodyFields } from "./emp5-record.ts";
import { registerOriginal, writeInterfaceHeader } from "./emp6-headers.ts";
import { EMP6, Emp6Writer } from "./emp6-record.ts";
import {
  curateMirror,
  namedRecall,
  pickShelfEntry,
  recallPool,
  recallQuery,
  renderListenReturn,
  renderSitting,
  type HeardMessage,
} from "./emp6-stores.ts";
import {
  appendHeardRow,
  readMailboxRows,
  type HeardRow,
  type MailboxRow,
} from "./sitting-mailbox.ts";
import {
  appendOutboxRow,
  nextOutboxId,
  readOutboxRows,
  type OutboxRow,
} from "./sitting-outbox.ts";
import {
  landMetacognitionShelf,
  landSharedShelf,
  type ShelfChunk,
} from "./sitting-shelf.ts";
import {
  completedHandOver,
  REACH_BLOCK_GRAMMAR,
  RECALL_GRAMMAR,
  speakReachedWaysDetailed,
} from "./sitting-reach.ts";
import {
  landChatEnvelopeDetailed,
  openRoomAChat,
  resolveChatWsUrl,
  type ChatBus,
  type ChatEnvelope,
} from "./sitting-chat.ts";
import { lastPageText, nextSittingNumber, runIdOf } from "./sitting-pages.ts";
import {
  exampleRunRecord,
  hideExamplePages,
  isWritersOwn,
  loadExampleSet,
  resolveExampleSetting,
  rotates,
  rotationFor,
  standExamplePages,
  type Rotation,
} from "./sitting-examples.ts";
import type { ShelfPassage } from "./emp6-stores.ts";
import { SittingWriter, type SittingConfig } from "./sitting-writer.ts";
import { Emp5Refusal } from "./refusal.ts";

export const END_OF_TODAY = "End of today.";
/** The writer's turn ends where it would start another's voice (I11) or its own day's end. */
export const BURST_STOPS: readonly string[] = [
  `\n${END_OF_TODAY}`,
  `\n${VOICE_MARK_OPEN}`,
  `\n${TOOL_END}`,
];
/** R6: the size a rewritten page of method may not exceed, stated for every sitting. */
export const HEADER_BOUND_BYTES = 4096;

/** The last complete work:/recreation: line in a growing text, if any. */
export function completedToolLine(
  text: string,
): { readonly tool: string; readonly line: string } | undefined {
  const lines = text.split("\n");
  if (lines.length < 2) return undefined;
  for (let i = lines.length - 2; i >= 0; i -= 1) {
    const line = (lines[i] as string).trim();
    for (const tool of [TOOL_WORK, TOOL_RECREATION]) {
      if (line.toLowerCase().startsWith(tool)) return { tool, line };
    }
  }
  return undefined;
}

/**
 * The one test for a line the sitting acts on (the reviewer's ruling 4, F4): where the last complete line
 * of `view` that `test` accepts begins, when it begins at or after `from`. With `view` the writer's
 * view of the page (sitting-writer.ts) and `from` the start of the writer's burst, a line is acted on
 * only in the burst that wrote it: never inside a return, a joined block, a typed line or a letter,
 * and never a second time.
 */
export function writersLineFrom(
  view: string,
  from: number,
  test: (line: string) => boolean,
): number | undefined {
  const lines = view.split("\n");
  let start = view.length - (lines[lines.length - 1] as string).length;
  for (let i = lines.length - 2; i >= 0; i -= 1) {
    const line = lines[i] as string;
    start -= line.length + 1;
    if (start < from) return undefined;
    if (test(line)) return start;
  }
  return undefined;
}

/** The writer's view up to its own completed hand-over, when that line begins at or after `from`. */
export function writersHandOver(
  view: string,
  from: number,
): string | undefined {
  const before = completedHandOver(view);
  return before !== undefined && before.length + 1 >= from ? before : undefined;
}

const isRecallLine = (line: string): boolean => RECALL_LINE.test(line);
const isToolLine = (line: string): boolean =>
  [TOOL_WORK, TOOL_RECREATION].some((tool) =>
    line.trim().toLowerCase().startsWith(tool),
  );
const isListenLine = (line: string): boolean =>
  line.trim().toLowerCase() === TOOL_LISTEN;
const isSayLine = (line: string): boolean => sayWords(line) !== undefined;

/** The last complete `listen:` line in a growing text, if any (bridge spec §3: exactly `listen:`). */
export function completedListenLine(text: string): string | undefined {
  const lines = text.split("\n");
  if (lines.length < 2) return undefined;
  for (let i = lines.length - 2; i >= 0; i -= 1) {
    const line = (lines[i] as string).trim();
    if (line.toLowerCase() === TOOL_LISTEN) return line;
  }
  return undefined;
}

/** A `say:` line's words, or undefined when the line carries none (bridge spec §4). */
export function sayWords(line: string): string | undefined {
  const trimmed = line.trim();
  if (!trimmed.toLowerCase().startsWith(TOOL_SAY)) return undefined;
  const words = trimmed.slice(TOOL_SAY.length).trim();
  return words.length === 0 ? undefined : words;
}

/** The last complete `say: WORDS` line in a growing text, if any. */
export function completedSayLine(text: string): string | undefined {
  const lines = text.split("\n");
  if (lines.length < 2) return undefined;
  for (let i = lines.length - 2; i >= 0; i -= 1) {
    const line = (lines[i] as string).trim();
    if (sayWords(line) !== undefined) return line;
  }
  return undefined;
}

export const DEFAULT_SAMPLER = {
  temperature: 0.8,
  top_k: 40,
  top_p: 0.95,
} as const;

export type SittingSampler = LlamaClient & {
  stream(
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamedPiece>;
  slot(
    action: "save" | "restore",
    filename: string,
  ): Promise<Record<string, unknown>>;
  /** The server's /props, or undefined when it has none. */
  props(): Promise<Record<string, unknown> | undefined>;
};

export type Meta = {
  readonly n_keep: number;
  readonly room_sha256: string;
  readonly burn_chars: number;
};

export type SittingDeps = {
  readonly sampler: SittingSampler;
  readonly store: RecordStore;
  readonly signer: KeyObject;
  readonly laneHash: Hash;
  /** The next typed line; undefined once the typist has left (stdin closed). */
  readonly readLine: () => Promise<string | undefined>;
  readonly out: (text: string) => void;
  /** Mercy: aborted by a hand from outside. */
  readonly mercy: AbortSignal;
  readonly now: () => Date;
  readonly meta: {
    readonly read: () => Promise<Meta | undefined>;
    readonly write: (meta: Meta) => Promise<void>;
  };
  readonly chat?: {
    readonly url: string;
    readonly target: string;
    readonly open: (
      onEnvelope: (env: ChatEnvelope) => void,
      onStatus: (line: string) => void,
    ) => ChatBus;
  };
  /**
   * The common room's mailbox (bridge spec §2), present only when `common_room` is "on" — a
   * sitting never opens its own chat socket then (two connections cannot both be `room-a`), so
   * `deps.chat` and `deps.mailbox` are mutually exclusive in practice.
   */
  readonly mailbox?: {
    readonly readAll: () => Promise<readonly MailboxRow[]>;
    readonly appendHeard: (row: HeardRow) => Promise<void>;
    readonly dmCursor: {
      readonly read: () => Promise<number>;
      readonly write: (n: number) => Promise<void>;
    };
  };
  /** `say:`'s outbox (bridge spec §4), present only when `common_room` is "on". */
  readonly outbox?: {
    readonly readAll: () => Promise<readonly OutboxRow[]>;
    readonly append: (row: OutboxRow) => Promise<void>;
  };
  /** What is known of the model file, gathered by the wrapper; recorded in the RUN entry. */
  readonly model?: Readonly<Record<string, string | number>>;
  /** The shelf's chunks to land when the record has none; undefined reads the corpus file. */
  readonly shelf?: readonly ShelfChunk[];
  /** The shared shelf's pages, given in tests; the sitting reads SHARED_SHELF_DIR when absent. */
  readonly sharedShelf?: readonly ShelfChunk[];
  /** The example pages' directory, given in tests; EXAMPLE_PAGES_DIR when absent. */
  readonly examplePagesDir?: string;
};

export type SittingOptions = {
  readonly typist: string;
  readonly ctx: number;
  readonly burst: number;
  readonly sampler: {
    readonly temperature: number;
    readonly top_k: number;
    readonly top_p: number;
  };
  readonly burnBin: string;
  readonly liveBin: string;
  /** The author under whose hand the interface header is registered when the record lacks it. */
  readonly interfaceWrittenBy: string;
  /**
   * The example-pages switch of this room (sitting-examples.ts): `off` when absent. Set by the seat's
   * hand, never by anything written on a page; an invalid value refuses the sitting.
   */
  readonly example_pages?: ExamplePages;
  /** How many pages stand a day by rotation under `beside` or `instead`: 1 when absent. */
  readonly example_pages_per_day?: number;
  /**
   * The line for outside material under the switch (spec §5 as amended, ruling D29): the shelf,
   * letters and typed lines come back through it and never through `recall:`. Still to be named by
   * the reviewer; unset, nothing brings them back. Ignored under `off`.
   */
  readonly example_pages_lookup?: string;
  /** Bridge spec §1: the common-room switch. Absent reads as "off" — byte-identical to before it existed. */
  readonly commonRoom?: "off" | "on";
};

export type SittingOutcome = {
  readonly runId: string;
  readonly run: Entry;
  readonly stop: Entry;
  readonly parts: number;
  readonly page: string;
};

const dim = (text: string) => `\x1b[2m${text}\x1b[0m`;
const gold = (text: string) => `\x1b[1;33m${text}\x1b[0m`;
const cyan = (text: string) => `\x1b[36m${text}\x1b[0m`;

type Ended =
  | "eos"
  | "yield"
  | "recall"
  | "reach"
  | "waste"
  | "imagined"
  | "mercy"
  | "tool"
  | "lookup"
  | "listen"
  | "say";

/** The record carries IH v3 and the original private headers before any sitting opens. */
async function ensureRecord(
  writer: Emp6Writer,
  writtenBy: string,
): Promise<void> {
  const entries = writer.entries();
  const latest = [...entries].reverse().find((entry) => {
    const body = bodyFields(entry.body);
    return (
      body?.["experiment"] === EMP6 && body["type"] === "INTERFACE_VERSION"
    );
  });
  const wanted = sha256Hex(INTERFACE_HEADER_V5.text);
  if (latest === undefined || bodyFields(latest.body)?.["hash"] !== wanted) {
    const written = await writeInterfaceHeader(writer, {
      author: "director",
      text: INTERFACE_HEADER_V5.text,
      version: INTERFACE_HEADER_V5.version,
      written_by: writtenBy,
    });
    if (written.status !== "accepted") {
      throw new Emp5Refusal(
        "R1",
        "the interface header could not be registered",
      );
    }
  }
  for (const mode of MODES) {
    const registered = entries.some((entry) => {
      const body = bodyFields(entry.body);
      return (
        body?.["experiment"] === EMP6 &&
        body["type"] === "HEADER_VERSION" &&
        body["mode"] === mode
      );
    });
    if (!registered) await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
  }
}

export async function runSitting(
  deps: SittingDeps,
  options: SittingOptions,
): Promise<SittingOutcome> {
  const { sampler, store, signer, out } = deps;
  // The switch is checked, and its pages verified against the manifest, before anything is
  // assembled or written; under `off` no page is read.
  const examples = resolveExampleSetting(
    options.example_pages,
    options.example_pages_per_day,
    options.example_pages_lookup,
  );
  const exampleSet =
    examples.value === "off"
      ? undefined
      : await loadExampleSet(deps.examplePagesDir);
  if (
    exampleSet !== undefined &&
    examples.perDay > exampleSet.rotation.length
  ) {
    throw new TypeError(
      `example_pages_per_day ${examples.perDay} is more than the ${exampleSet.rotation.length} pages of the rotation`,
    );
  }
  /** Under the switch recall: returns only the writer's own words (ruling D29). */
  const splitPools = examples.value !== "off";
  /** The line for outside material; it exists only under the switch, and only once named. */
  const lookupVerb = splitPools ? examples.lookup : undefined;
  // The verb is a word and a colon (checked above), so it needs no escaping in a pattern.
  const lookupLine =
    lookupVerb === undefined
      ? undefined
      : new RegExp(`^${lookupVerb}\\s*(.+?)\\s*$`, "i");
  const isLookupLine = (line: string): boolean =>
    lookupLine?.test(line) === true;
  const health = await sampler.health();
  if (health.status !== "ok") {
    throw new Error(
      `the model server is ${health.status}${health.detail ?? ""}`,
    );
  }
  const props = await sampler.props();
  const serverCtx = ((props?.["default_generation_settings"] as
    Record<string, unknown> | undefined) ?? props)?.["n_ctx"];
  if (typeof serverCtx === "number" && serverCtx !== options.ctx) {
    throw new Error(
      `the server's context is ${serverCtx}, not the stated ${options.ctx}`,
    );
  }

  const writer = new Emp6Writer(store, signer, deps.laneHash);
  await ensureRecord(writer, options.interfaceWrittenBy);
  await landMetacognitionShelf(store, signer, deps.shelf);
  await landSharedShelf(store, signer, deps.sharedShelf); // the shared shelf: what the record does not hold yet lands, by hash

  const letter = fill(ROOM_LETTER_V4.text, { typist: options.typist });
  const nKeep = (await sampler.tokenize(letter)).length;
  const letterHash = sha256Hex(letter);
  const meta = await deps.meta.read();
  if (
    meta === undefined ||
    meta.n_keep !== nKeep ||
    meta.room_sha256 !== letterHash
  ) {
    out(dim("[burning in the room letter]\n"));
    await sampler.complete({
      prompt: letter,
      n_predict: 0,
      cache_prompt: true,
      stream: false,
    });
    await sampler.slot("save", options.burnBin);
    await sampler.slot("save", options.liveBin);
    await deps.meta.write({
      n_keep: nKeep,
      room_sha256: letterHash,
      burn_chars: letter.length,
    });
  } else {
    const restored = await sampler.slot("restore", options.liveBin);
    out(
      dim(
        `[restored the room: ${String(restored["n_restored"] ?? "?")} tokens of cache]\n`,
      ),
    );
  }

  const today = deps.now().toISOString().slice(0, 10);
  // Today's pages by rotation, landed on the day they first stand (beside, instead).
  let rotation: Rotation | undefined;
  let standing: readonly ShelfPassage[] = [];
  if (exampleSet !== undefined && rotates(examples.value)) {
    rotation = rotationFor(
      exampleSet.rotation,
      store.entries(),
      today,
      examples.perDay,
    );
    standing = await standExamplePages(store, signer, exampleSet, rotation.ids);
  }
  const openingOf = (): {
    readonly text: string;
    readonly shelf: string | undefined;
    readonly mirror: readonly string[];
    readonly examples: readonly string[];
  } => {
    const entries = store.entries();
    const visible =
      examples.value === "off" ? hideExamplePages(entries) : entries;
    const query = lastPageText(entries);
    const mirror = curateMirror(entries, query, 3);
    // Under `instead` the rotation's pages take the ordinary passage's place.
    const shelf =
      examples.value === "instead" ? undefined : pickShelfEntry(entries, query);
    // The shared page stands once, when the ordinary selection has already stood it today.
    const shown = standing.filter(
      (passage) => passage.entry.hash !== shelf?.entry.hash,
    );
    return {
      text: renderSitting(letter, visible, today, mirror, shelf, shown),
      shelf: shelf?.entry.hash,
      mirror: mirror
        .map((frag) => frag.hash)
        .filter((h): h is string => typeof h === "string"),
      examples: standing.map((passage) => passage.entry.hash),
    };
  };
  const first = openingOf();
  let opening = first.text;
  const ordinal = nextSittingNumber(store.entries());
  const sitting = new SittingWriter(
    store,
    signer,
    writer,
    ordinal,
    options.typist,
  );
  const modelProps: Record<string, string | number> = {};
  const modelPath = props?.["model_path"];
  if (typeof modelPath === "string")
    modelProps["basename"] = basename(modelPath);
  const commonRoom = options.commonRoom ?? "off";
  const config: SittingConfig = {
    typist: options.typist,
    ctx: options.ctx,
    burst: options.burst,
    sampler: { ...options.sampler },
    n_keep: nKeep,
    room: {
      version: ROOM_LETTER_V4.version,
      template_sha256: sha256Hex(ROOM_LETTER_V4.text),
      filled_sha256: letterHash,
    },
    interface: {
      version: INTERFACE_HEADER_V5.version,
      sha256: sha256Hex(INTERFACE_HEADER_V5.text),
    },
    model: { ...modelProps, ...(deps.model ?? {}) },
    chat:
      deps.chat === undefined
        ? "none"
        : { target: deps.chat.target, port: new URL(deps.chat.url).port },
    started_at: deps.now().toISOString(),
    opening: {
      ...(first.shelf !== undefined ? { shelf: first.shelf } : {}),
      mirror: first.mirror,
      ...(rotation !== undefined ? { examples: first.examples } : {}),
    },
    bound: { bytes: HEADER_BOUND_BYTES },
    ...(exampleSet !== undefined
      ? { example_pages: exampleRunRecord(examples, exampleSet, rotation) }
      : {}),
    common_room: commonRoom,
  };
  const run = await sitting.open(config);
  out(dim(`[${sitting.runId} opened: RUN ${run.hash.slice(0, 16)}]\n`));

  out(dim(opening));
  out(
    dim(
      "\n> type into the room. empty line continues. recall: looks. reach: names a way. .sleep ends the sitting. Ctrl-C is mercy.\n",
    ),
  );

  const pendingChat: ChatEnvelope[] = [];
  const chat: ChatBus | undefined = deps.chat?.open(
    (env) => {
      pendingChat.push(env);
    },
    (line) => out(dim(`[${line}]\n`)),
  );

  /** The last `listen:` return's mailbox cursor, or 0 before the writer has ever asked (bridge spec §3). */
  const listenCursorOf = (entries: readonly Entry[]): number => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i] as Entry;
      const body = bodyFields(entry.body);
      if (entry.kind === "recall" && body?.["type"] === "COMMON_ROOM_LISTEN") {
        const cursor = body["mailbox_cursor"];
        return typeof cursor === "number" ? cursor : 0;
      }
    }
    return 0;
  };

  const takeLetters = async (): Promise<void> => {
    if (deps.mailbox !== undefined) {
      const rows = await deps.mailbox.readAll();
      const dms = rows.filter((row) => row.kind === "dm");
      const already = await deps.mailbox.dmCursor.read();
      const fresh = dms.slice(already);
      for (const row of fresh) {
        const landed = await landChatEnvelopeDetailed(store, signer, {
          kind: "dm",
          from: row.from,
          body: row.body,
          body_sha256: row.sha256,
        });
        const title = sitting.letterTitle(landed.letter);
        out(dim(`[${title.trimEnd()}]\n`));
      }
      if (fresh.length > 0) {
        await deps.mailbox.dmCursor.write(already + fresh.length);
        opening = openingOf().text;
      }
      return;
    }
    const batch = pendingChat.splice(0, pendingChat.length);
    for (const env of batch) {
      const landed = await landChatEnvelopeDetailed(store, signer, env);
      const title = sitting.letterTitle(landed.letter);
      out(dim(`[${title.trimEnd()}]\n`));
    }
    if (batch.length > 0) opening = openingOf().text;
  };

  const wordsOf = (text: string): number =>
    text.split(/\s+/).filter((word) => word.length > 0).length;

  /** `listen:` (bridge spec §3): bounded, attributed, oldest first; what is never pulled never enters the record. */
  const applyListen = async (): Promise<void> => {
    if (deps.mailbox === undefined) return;
    const rows = await deps.mailbox.readAll();
    const eligible = rows.filter(
      (row) => row.kind === "group" || row.kind === "feed",
    );
    const cursor = listenCursorOf(store.entries());
    const rest = eligible.slice(cursor);
    const shown: HeardMessage[] = [];
    let consumed = 0;
    let words = 0;
    for (const row of rest) {
      if (shown.length >= 6) break;
      if (row.body.length > 400) {
        consumed += 1;
        out(
          dim(
            `[listen: a message from ${row.from} over 400 characters was skipped]\n`,
          ),
        );
        continue;
      }
      const rowWords = wordsOf(row.body);
      // The very first eligible message is always shown whole, even alone over budget (never cut).
      if (shown.length > 0 && words + rowWords > 150) break;
      consumed += 1;
      words += rowWords;
      shown.push({ who: row.from, words: row.body });
      await deps.mailbox.appendHeard({
        speaker: row.from,
        time: deps.now().toISOString(),
        sha256: row.sha256,
      });
    }
    const text = renderListenReturn(shown);
    await sitting.listenReturn(text, cursor + consumed);
    out(dim(text));
  };

  /** `say: WORDS` (bridge spec §4): held for the common room until the typist releases it. */
  const applySay = async (line: string): Promise<void> => {
    const words = sayWords(line);
    if (words === undefined) return;
    const tooLong = words.length > SAY_MAX_CHARS;
    const served = `${tooLong ? SAY_TOO_LONG : SAY_HELD}\n`;
    const entry = await sitting.toolReturn(TOOL_SAY, line.trim(), served);
    if (!tooLong && deps.outbox !== undefined) {
      const existing = await deps.outbox.readAll();
      await deps.outbox.append({
        id: nextOutboxId(existing),
        at: deps.now().toISOString(),
        status: "held",
        words,
        run_id: sitting.runId,
        entry_hash: entry.hash,
      });
    }
    out(dim(served));
  };

  const applyRecall = async (line: string): Promise<void> => {
    const q = recallQuery(line);
    if (q === undefined) return;
    // The page in front of the writer is not what recall: searches: the sitting's own entries stay out.
    const entries =
      examples.value === "off"
        ? hideExamplePages(store.entries())
        : store.entries();
    // Under the switch recall: returns only what the writer itself wrote (ruling D29).
    const pool = recallPool(entries).filter(
      (entry) =>
        runIdOf(entry) !== sitting.runId &&
        (!splitPools || isWritersOwn(entry)),
    );
    const hits = namedRecall(pool, q, 3);
    const entry = await sitting.recallReturn(q, hits);
    out(dim(String(bodyFields(entry.body)?.["text"] ?? "")));
  };

  /** The lookup for outside material: what has stood here and is not the writer's own. */
  const applyLookup = async (line: string): Promise<void> => {
    if (lookupLine === undefined || lookupVerb === undefined) return;
    const q = lookupLine.exec(line.trim())?.[1]?.trim();
    if (q === undefined || q.length === 0) return;
    const pool = recallPool(store.entries()).filter(
      (entry) => runIdOf(entry) !== sitting.runId && !isWritersOwn(entry),
    );
    const hits = namedRecall(pool, q, 3);
    const entry = await sitting.recallReturn(q, hits, lookupVerb);
    out(dim(String(bodyFields(entry.body)?.["text"] ?? "")));
  };

  /** `view` is the writer's view of the page up to the hand-over; `before` the page itself. */
  const applyReach = async (
    view: string,
    reachedBy: Hash | "typed",
  ): Promise<void> => {
    const before = sitting.transcript.slice(0, view.length);
    await sampler.slot("save", options.liveBin);
    const outcome = await speakReachedWaysDetailed(
      {
        client: sampler,
        entries: () => store.entries(),
        writer,
        bound: { bytes: HEADER_BOUND_BYTES },
        dayHashes: () =>
          sitting.manifest
            .map((segment) => segment.entry)
            .filter((h): h is string => typeof h === "string"),
        ctx: options.ctx,
        sampler: options.sampler,
      },
      before,
      view,
    );
    await sampler.slot("restore", options.liveBin);
    await sitting.reach(outcome, reachedBy);
    out(dim(outcome.joined));
  };

  const applyTool = async (tool: string, line: string): Promise<void> => {
    const text = `${fill(TOOL_UNANSWERED, { tool })}\n`;
    await sitting.toolReturn(tool, line, text);
    out(dim(text));
  };

  const merciful = (): boolean => deps.mercy.aborted;

  /** One completion, streamed; the burst is recorded whole the moment it ends, whatever ended it. */
  const generate = async (grammar?: {
    readonly text: string;
    readonly nPredict: number;
    readonly name: string;
  }): Promise<{
    readonly ended: Ended | "limit";
    readonly entry?: Entry;
    readonly burst: string;
  }> => {
    const prompt = opening + sitting.transcript;
    const room = options.ctx - (await sampler.tokenize(prompt)).length - 1;
    if (room < 1) return { ended: "limit", burst: "" };
    const controller = new AbortController();
    const onMercy = () => controller.abort();
    deps.mercy.addEventListener("abort", onMercy, { once: true });
    const burstStart = sitting.transcript.length;
    // What the sitting reads while the writer writes (ruling 4): the writer's view of the page, and
    // the writer's own words; returned and typed text is in neither.
    const viewBefore = sitting.writersView;
    const wordsBefore = sitting.writersWords;
    let burst = "";
    let pieces = 0;
    let ended: Ended = "yield";
    let stopType: string | undefined;
    let stoppingWord: string | undefined;
    try {
      for await (const piece of sampler.stream(
        {
          prompt,
          n_predict: Math.min(grammar?.nPredict ?? options.burst, room),
          n_keep: nKeep,
          temperature: options.sampler.temperature,
          top_k: options.sampler.top_k,
          top_p: options.sampler.top_p,
          cache_prompt: true,
          ...(grammar !== undefined ? { grammar: grammar.text } : {}),
          stop: [...BURST_STOPS],
        },
        controller.signal,
      )) {
        if (piece.content.length > 0) {
          out(gold(piece.content));
          burst += piece.content;
          pieces += 1;
        }
        if (merciful()) {
          ended = "mercy";
          break;
        }
        const view = viewBefore + burst;
        if (
          grammar === undefined &&
          burst.length > 0 &&
          warrantsForcedEos(wordsBefore + burst)
        ) {
          controller.abort();
          ended = "waste";
          break;
        }
        if (writersLineFrom(view, burstStart, isRecallLine) !== undefined) {
          controller.abort();
          ended = "recall";
          break;
        }
        if (writersHandOver(view, burstStart) !== undefined) {
          controller.abort();
          ended = "reach";
          break;
        }
        if (
          grammar === undefined &&
          writersLineFrom(view, burstStart, isLookupLine) !== undefined
        ) {
          controller.abort();
          ended = "lookup";
          break;
        }
        if (
          grammar === undefined &&
          writersLineFrom(view, burstStart, isToolLine) !== undefined
        ) {
          controller.abort();
          ended = "tool";
          break;
        }
        if (
          commonRoom === "on" &&
          grammar === undefined &&
          writersLineFrom(view, burstStart, isListenLine) !== undefined
        ) {
          controller.abort();
          ended = "listen";
          break;
        }
        if (
          commonRoom === "on" &&
          grammar === undefined &&
          writersLineFrom(view, burstStart, isSayLine) !== undefined
        ) {
          controller.abort();
          ended = "say";
          break;
        }
        if (piece.stop) {
          stopType = piece.stop_type;
          stoppingWord = piece.stopping_word;
          const word = piece.stopping_word ?? "";
          if (piece.stop_type === "eos") ended = "eos";
          else if (piece.stop_type === "word" && word.includes(END_OF_TODAY))
            ended = "eos";
          else if (piece.stop_type === "word" && word.includes(TOOL_END))
            ended = "eos";
          else if (piece.stop_type === "word" && word.includes(VOICE_MARK_OPEN))
            ended = "imagined";
          else ended = "yield";
          break;
        }
      }
    } catch (error) {
      if ((error as { name?: string }).name !== "AbortError" && !merciful())
        throw error;
      if (merciful()) ended = "mercy";
    } finally {
      deps.mercy.removeEventListener("abort", onMercy);
    }
    const entry = await sitting.burst(burst, {
      pieces,
      prompt_sha256: sha256Hex(prompt),
      ...(stopType !== undefined ? { stop_type: stopType } : {}),
      ...(stoppingWord !== undefined ? { stopping_word: stoppingWord } : {}),
      ...(grammar !== undefined ? { grammar: grammar.name } : {}),
    });
    if (ended === "waste") {
      // The onset is found in the writer's own words (its bursts, this one last) and lands in this burst.
      const words = sitting.writersWords;
      const from = words.length - burst.length;
      await sitting.closeOnRepetition(
        burstStart + (wasteOnsetFrom(words, from) - from),
      );
    }
    return { ended, burst, ...(entry !== undefined ? { entry } : {}) };
  };

  const finish = async (stop: Entry): Promise<SittingOutcome> => {
    chat?.close();
    const cls = bodyFields(stop.body)?.["cap_class"];
    if (cls === "repetition") await sampler.slot("restore", options.burnBin);
    await sampler.slot("save", options.liveBin);
    return {
      runId: sitting.runId,
      run,
      stop,
      parts: sitting.partCount,
      page: sitting.transcript,
    };
  };

  try {
    // The page looks and reaches before it copies: a recall: line and a reach block, under grammar.
    out(dim("[the page looks and reaches]\n"));
    if (merciful()) return await finish(await sitting.close("mercy"));
    const looked = await generate({
      text: RECALL_GRAMMAR,
      nPredict: 48,
      name: "recall",
    });
    if (looked.ended === "mercy")
      return await finish(await sitting.close("mercy"));
    if (looked.ended === "limit")
      return await finish(await sitting.close("context_full"));
    await applyRecall(looked.burst.trim());
    const reachFrom = sitting.transcript.length;
    const reached = await generate({
      text: REACH_BLOCK_GRAMMAR,
      nPredict: 64,
      name: "reach",
    });
    if (reached.ended === "mercy")
      return await finish(await sitting.close("mercy"));
    if (reached.ended === "limit")
      return await finish(await sitting.close("context_full"));
    // Only a hand-over the reach burst itself wrote.
    const before = writersHandOver(sitting.writersView, reachFrom);
    if (before !== undefined)
      await applyReach(before, reached.entry?.hash ?? "typed");

    let again = false;
    for (;;) {
      if (merciful()) return await finish(await sitting.close("mercy"));
      await takeLetters();
      if (!again) {
        const line = await deps.readLine();
        if (merciful()) return await finish(await sitting.close("mercy"));
        const trimmed = (line ?? "").trim();
        if (
          trimmed === ".sleep" ||
          trimmed.toLowerCase().startsWith(TOOL_END)
        ) {
          out(dim("[asleep, by the typist]\n"));
          return await finish(await sitting.close("sleep_typed"));
        }
        const typedTool = [TOOL_WORK, TOOL_RECREATION].find((tool) =>
          trimmed.toLowerCase().startsWith(tool),
        );
        if (typedTool !== undefined) {
          await sitting.typed(line as string);
          await applyTool(typedTool, trimmed);
          continue;
        }
        if (trimmed.startsWith("recall:")) {
          await sitting.typed(line as string);
          await applyRecall(trimmed);
          continue;
        }
        if (commonRoom === "on" && trimmed.toLowerCase() === TOOL_LISTEN) {
          await sitting.typed(line as string);
          await applyListen();
          continue;
        }
        if (commonRoom === "on" && sayWords(trimmed) !== undefined) {
          await sitting.typed(line as string);
          await applySay(trimmed);
          continue;
        }
        if (isLookupLine(trimmed)) {
          await sitting.typed(line as string);
          await applyLookup(trimmed);
          continue;
        }
        // A typed reach: or floor line is the typist's, marked on the page, and runs nothing: a line
        // is acted on only in the writer's burst that wrote it (ruling 4). Before, it re-ran whatever
        // block last stood above a floor line on the page, a returned one included.
        if (trimmed.length > 0) await sitting.typed(line as string);
      }
      again = false;
      const turn = await generate();
      await takeLetters();
      switch (turn.ended) {
        case "mercy":
          return await finish(await sitting.close("mercy"));
        case "limit":
          out(dim("\n[the room is full]\n"));
          return await finish(await sitting.close("context_full"));
        case "waste":
          out(
            dim(
              "\n[the page was closed where the repetition began; all of it is kept]\n",
            ),
          );
          return await finish(await sitting.close("repetition"));
        case "eos":
          out(dim("\n[the page came to rest]\n"));
          return await finish(await sitting.close("sleep"));
        case "imagined":
          await sitting.imagined(`\n${VOICE_MARK_OPEN}`, turn.entry?.hash);
          continue;
        case "recall": {
          const line = completedRecallLine(sitting.writersView);
          if (line !== undefined) await applyRecall(line);
          again = true;
          continue;
        }
        case "reach": {
          const handed = completedHandOver(sitting.writersView);
          if (handed !== undefined)
            await applyReach(handed, turn.entry?.hash ?? "typed");
          again = true;
          continue;
        }
        case "tool": {
          const found = completedToolLine(sitting.writersView);
          if (found !== undefined) await applyTool(found.tool, found.line);
          again = true;
          continue;
        }
        case "lookup": {
          const view = sitting.writersView;
          const at = writersLineFrom(view, 0, isLookupLine);
          if (at !== undefined)
            await applyLookup(view.slice(at, view.indexOf("\n", at)));
          again = true;
          continue;
        }
        case "listen": {
          await applyListen();
          again = true;
          continue;
        }
        case "say": {
          const line = completedSayLine(sitting.writersView);
          if (line !== undefined) await applySay(line);
          again = true;
          continue;
        }
        default:
          continue;
      }
    }
  } catch (error) {
    if (!sitting.closed) {
      await sitting
        .close("error", {
          error: String(error instanceof Error ? error.message : error),
        })
        .catch(() => undefined);
    }
    chat?.close();
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// The command-line wrapper: the real server, stdin, Ctrl-C, the record on disk.

export const ROOT = join(import.meta.dir, "../..");
const DATA = join(ROOT, "data/sitting");
const KV = join(DATA, "kv");
export const RECORD = join(DATA, "record.ndjson");
export const KEY_PATH = join(DATA, "ed25519.pem");
const META_PATH = join(KV, "room-a.json");
const BURN_BIN = "room-a.burn.bin";
const LIVE_BIN = "room-a.live.bin";
const CTX = 8192;
const BURST = 256;
/**
 * The example-pages switch of this room (the reviewer's spec of 2026-09-18): `off` until the flip, which is
 * the seat's hand (Arda's, at a week start). The per-day count is decided at the flip.
 */
const EXAMPLE_PAGES: ExamplePages = "off";
const EXAMPLE_PAGES_PER_DAY = 1;
/** The line for outside material: to be named by the reviewer (spec §5 as amended); unset until then. */
const EXAMPLE_PAGES_LOOKUP: string | undefined = undefined;
const MAILBOX_PATH = join(DATA, "mailbox.ndjson");
const HEARD_PATH = join(DATA, "heard.ndjson");
export const OUTBOX_PATH = join(DATA, "outbox.ndjson");
const DM_CURSOR_PATH = join(KV, "mailbox-dm-cursor.json");

async function readDmCursor(path: string): Promise<number> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as { n?: unknown };
    return typeof parsed.n === "number" ? parsed.n : 0;
  } catch {
    return 0;
  }
}

async function writeDmCursor(path: string, n: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ n }));
}

export async function loadKey(): Promise<KeyObject> {
  try {
    return createPrivateKey(await readFile(KEY_PATH, "utf8"));
  } catch {
    const pair = generateKeyPairSync("ed25519");
    await mkdir(dirname(KEY_PATH), { recursive: true });
    await writeFile(
      KEY_PATH,
      pair.privateKey.export({ type: "pkcs8", format: "pem" }),
    );
    return pair.privateKey;
  }
}

export function typistFromArgs(argv: readonly string[]): string {
  const at = argv.indexOf("--typist");
  const name = at === -1 ? undefined : argv[at + 1];
  if (name === undefined || name.trim().length === 0) {
    throw new Error(
      "a sitting names its typist: bun run sitting -- --typist NAME (nobody is not a name)",
    );
  }
  return name.trim();
}

async function fileDigest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path))
    hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** What is known of the model file: its path from /props, its size, time and digest (cached). */
async function modelFacts(
  props: Record<string, unknown> | undefined,
): Promise<Record<string, string | number>> {
  const path = props?.["model_path"];
  if (typeof path !== "string")
    return { file: "NOT FOUND: the server reported no model_path" };
  try {
    const info = await stat(path);
    const cachePath = join(KV, "model-digest.json");
    let cached: Record<string, JsonValue> = {};
    try {
      cached = JSON.parse(await readFile(cachePath, "utf8")) as Record<
        string,
        JsonValue
      >;
    } catch {
      /* no cache yet */
    }
    const key = `${path}|${info.size}|${info.mtimeMs}`;
    let digest =
      typeof cached[key] === "string" ? (cached[key] as string) : undefined;
    if (digest === undefined) {
      digest = await fileDigest(path);
      await writeFile(cachePath, JSON.stringify({ ...cached, [key]: digest }));
    }
    return {
      basename: basename(path),
      size: info.size,
      mtime: new Date(info.mtimeMs).toISOString(),
      sha256: digest,
    };
  } catch (error) {
    return {
      basename: basename(path),
      file: `NOT FOUND: ${String(error instanceof Error ? error.message : error)}`,
    };
  }
}

function httpSampler(url: string): SittingSampler {
  const base = url.endsWith("/") ? url : `${url}/`;
  const client = new HttpLlamaClient(base);
  return {
    complete: (
      request: CompletionRequest,
      signal?: AbortSignal,
    ): Promise<CompletionResponse> => client.complete(request, signal),
    tokenize: (content: string, signal?: AbortSignal) =>
      client.tokenize(content, signal),
    health: (): Promise<Health> => client.health(),
    stream: (body, signal) => streamCompletion(base, body, signal),
    slot: (action, filename) => slotAction(base, action, filename),
    props: async () => {
      try {
        const response = await fetch(new URL("/props", base));
        if (!response.ok) return undefined;
        return (await response.json()) as Record<string, unknown>;
      } catch {
        return undefined;
      }
    },
  };
}

export const DEFAULT_SITTING_LLAMA_URL = "http://127.0.0.1:8084";

export function assertLoopbackLlamaUrl(url: string): string {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    throw new Error(
      `Invalid llama URL "${url}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `KAYA_LLAMA_URL protocol must be http: or https:, got "${parsed.protocol}"`,
    );
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error("KAYA_LLAMA_URL must not contain embedded credentials");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host !== "127.0.0.1" &&
    host !== "localhost" &&
    host !== "[::1]" &&
    host !== "::1"
  ) {
    throw new Error(
      `KAYA_LLAMA_URL must target a loopback host (127.0.0.1, localhost, [::1]), got "${parsed.hostname}"`,
    );
  }
  return trimmed;
}

export function resolveSittingLlamaUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const raw = env["KAYA_LLAMA_URL"]?.trim();
  const url =
    raw !== undefined && raw.length > 0 ? raw : DEFAULT_SITTING_LLAMA_URL;
  return assertLoopbackLlamaUrl(url);
}

export function isCommonRoomEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env["KAYA_COMMON_ROOM"]?.trim().toLowerCase() === "on";
}

async function main(): Promise<void> {
  const typist = typistFromArgs(process.argv.slice(2));
  const url = resolveSittingLlamaUrl(process.env);
  const sampler = httpSampler(url);
  await mkdir(KV, { recursive: true });
  const signer = await loadKey();
  const store = await RecordStore.open(RECORD);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const mercy = new AbortController();
  let pending: ((line: string | undefined) => void) | undefined;
  let closed = false;
  rl.on("close", () => {
    closed = true;
    pending?.(undefined);
  });
  process.on("SIGINT", () => {
    process.stdout.write(
      dim("\n[mercy: the sitting ends here; what was written is kept]\n"),
    );
    mercy.abort();
    pending?.(undefined);
  });
  const readLine = (): Promise<string | undefined> =>
    new Promise((resolve) => {
      if (closed || mercy.signal.aborted) {
        resolve(undefined);
        return;
      }
      pending = (line) => {
        pending = undefined;
        resolve(line);
      };
      rl.question(cyan("> "), (line) => pending?.(line));
    });
  const props = await sampler.props();
  const model = { url, ...(await modelFacts(props)) };
  // Bridge spec §1: the switch. Off is byte-identical to before it existed — the sitting opens its
  // own chat socket exactly as today. On, the always-on listener (sitting-listen.ts) holds `room-a` on
  // the bus instead (two connections cannot both be room-a), and this sitting reads its mailbox.
  const commonRoomOn = isCommonRoomEnabled(process.env);
  const chat: SittingDeps["chat"] = commonRoomOn
    ? undefined
    : (() => {
        const chatUrl = resolveChatWsUrl();
        const hmac = process.env["IPC_HMAC_SECRET"];
        return {
          url: chatUrl,
          target:
            process.env["CHAT_TARGET"]?.trim().toLowerCase() === "host"
              ? "host"
              : "local",
          open: (
            onEnvelope: (env: ChatEnvelope) => void,
            onStatus: (line: string) => void,
          ) =>
            openRoomAChat({
              url: chatUrl,
              ...(hmac !== undefined && hmac.length > 0
                ? { secret: hmac }
                : {}),
              onEnvelope,
              onStatus,
            }),
        };
      })();
  const mailbox: SittingDeps["mailbox"] = commonRoomOn
    ? {
        readAll: () => readMailboxRows(MAILBOX_PATH),
        appendHeard: (row) => appendHeardRow(HEARD_PATH, row),
        dmCursor: {
          read: () => readDmCursor(DM_CURSOR_PATH),
          write: (n) => writeDmCursor(DM_CURSOR_PATH, n),
        },
      }
    : undefined;
  const outbox: SittingDeps["outbox"] = commonRoomOn
    ? {
        readAll: () => readOutboxRows(OUTBOX_PATH),
        append: (row) => appendOutboxRow(OUTBOX_PATH, row),
      }
    : undefined;
  const deps: SittingDeps = {
    sampler,
    store,
    signer,
    laneHash: emp6LaneHash(),
    readLine,
    out: (text) => process.stdout.write(text),
    mercy: mercy.signal,
    now: () => new Date(),
    meta: {
      read: async () => {
        try {
          return JSON.parse(await readFile(META_PATH, "utf8")) as Meta;
        } catch {
          return undefined;
        }
      },
      write: async (meta) => {
        await writeFile(META_PATH, JSON.stringify(meta));
      },
    },
    ...(chat !== undefined ? { chat } : {}),
    ...(mailbox !== undefined ? { mailbox } : {}),
    ...(outbox !== undefined ? { outbox } : {}),
    model,
  };
  try {
    const outcome = await runSitting(deps, {
      typist,
      ctx: CTX,
      burst: BURST,
      sampler: { ...DEFAULT_SAMPLER },
      burnBin: BURN_BIN,
      liveBin: LIVE_BIN,
      example_pages: EXAMPLE_PAGES,
      example_pages_per_day: EXAMPLE_PAGES_PER_DAY,
      ...(EXAMPLE_PAGES_LOOKUP !== undefined
        ? { example_pages_lookup: EXAMPLE_PAGES_LOOKUP }
        : {}),
      interfaceWrittenBy:
        "fable (the ethics authority), 2026-09-18, on the Director's word; registered under the director's hand (R1)",
      commonRoom: commonRoomOn ? "on" : "off",
    });
    process.stdout.write(
      dim(
        `[${outcome.runId} closed: ${outcome.parts} parts, stop ${outcome.stop.hash.slice(0, 16)}]\n`,
      ),
    );
  } finally {
    rl.close();
  }
}

if (import.meta.main) {
  await main();
}
