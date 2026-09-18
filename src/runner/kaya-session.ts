/**
 * A sitting in the room: Granite behind a llama.cpp server, long-time burn-in (the room letter,
 * n_keep), a visible mirror (curation, not the whole store), a visible shelf, the index of names,
 * the week's events, a daily page. Type at `>`; an empty line continues; `.sleep` ends the sitting
 * from outside; Ctrl-C is mercy. Repetition closes the page where it began. `recall:` is Reach;
 * `reach:` is EMP-6's named-way request. The sitting holds the kaya seat on a chat bus, listening.
 *
 * Rebuilt 2026-09-18 around `SittingWriter` (kaya-writer.ts): every burst is recorded the moment it
 * ends, typed lines are the typist's under the typist's name, the page's provenance is kept beside
 * its bytes, every sitting opens with a RUN entry and closes with one stop entry. `runSitting` is
 * exported so a scripted sampler and a scripted typist can drive a whole sitting under test; the
 * command-line wrapper at the bottom binds the real server, stdin and Ctrl-C.
 */
import { createHash, createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { sha256Hex, type JsonValue } from "../record/canonical.ts";
import type { Entry, Hash } from "../record/entry.ts";
import { RecordStore } from "../record/store.ts";
import { fill } from "../scaffolds/emp5/frame.ts";
import { emp6LaneHash, ORIGINAL_HEADERS } from "../scaffolds/emp6/index.ts";
import { INTERFACE_HEADER_V5 } from "../scaffolds/emp6/interface.ts";
import { HAND_OVER } from "../scaffolds/emp6/markers.ts";
import { MODES } from "../scaffolds/emp6/modes.ts";
import { ROOM_LETTER_V4, VOICE_MARK_OPEN } from "../scaffolds/emp6/room.ts";
import { TOOL_END, TOOL_RECREATION, TOOL_UNANSWERED, TOOL_WORK } from "../scaffolds/emp6/tools.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
  LlamaClient,
} from "../sampler/llama-client.ts";
import { HttpLlamaClient } from "../sampler/llama-client.ts";
import { slotAction, streamCompletion, type StreamedPiece } from "../sampler/llama-stream.ts";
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
  renderSitting,
} from "./emp6-stores.ts";
import { landMetacognitionShelf, landSharedShelf, type ShelfChunk } from "./kaya-shelf.ts";
import {
  completedHandOver,
  REACH_BLOCK_GRAMMAR,
  RECALL_GRAMMAR,
  speakReachedWaysDetailed,
} from "./kaya-reach.ts";
import {
  landChatEnvelopeDetailed,
  openKayaChat,
  resolveChatWsUrl,
  type ChatBus,
  type ChatEnvelope,
} from "./kaya-chat.ts";
import { lastPageText, nextSittingNumber, runIdOf } from "./kaya-pages.ts";
import { SittingWriter, type SittingConfig } from "./kaya-writer.ts";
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

export const DEFAULT_SAMPLER = { temperature: 0.8, top_k: 40, top_p: 0.95 } as const;

export type SittingSampler = LlamaClient & {
  stream(body: Record<string, unknown>, signal?: AbortSignal): AsyncGenerator<StreamedPiece>;
  slot(action: "save" | "restore", filename: string): Promise<Record<string, unknown>>;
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
  /** What is known of the model file, gathered by the wrapper; recorded in the RUN entry. */
  readonly model?: Readonly<Record<string, string | number>>;
  /** The shelf's chunks to land when the record has none; undefined reads the corpus file. */
  readonly shelf?: readonly ShelfChunk[];
  /** The shared shelf's pages, given in tests; the sitting reads SHARED_SHELF_DIR when absent. */
  readonly sharedShelf?: readonly ShelfChunk[];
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

type Ended = "eos" | "yield" | "recall" | "reach" | "waste" | "imagined" | "mercy" | "tool";

/** The record carries IH v3 and the original private headers before any sitting opens. */
async function ensureRecord(writer: Emp6Writer, writtenBy: string): Promise<void> {
  const entries = writer.entries();
  const latest = [...entries].reverse().find((entry) => {
    const body = bodyFields(entry.body);
    return body?.["experiment"] === EMP6 && body["type"] === "INTERFACE_VERSION";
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
      throw new Emp5Refusal("R1", "the interface header could not be registered");
    }
  }
  for (const mode of MODES) {
    const registered = entries.some((entry) => {
      const body = bodyFields(entry.body);
      return (
        body?.["experiment"] === EMP6 && body["type"] === "HEADER_VERSION" && body["mode"] === mode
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
  const health = await sampler.health();
  if (health.status !== "ok") {
    throw new Error(`the model server is ${health.status}${health.detail ?? ""}`);
  }
  const props = await sampler.props();
  const serverCtx = ((props?.["default_generation_settings"] as
    Record<string, unknown> | undefined) ?? props)?.["n_ctx"];
  if (typeof serverCtx === "number" && serverCtx !== options.ctx) {
    throw new Error(`the server's context is ${serverCtx}, not the stated ${options.ctx}`);
  }

  const writer = new Emp6Writer(store, signer, deps.laneHash);
  await ensureRecord(writer, options.interfaceWrittenBy);
  await landMetacognitionShelf(store, signer, deps.shelf);
  await landSharedShelf(store, signer, deps.sharedShelf);   // the shared shelf: what the record does not hold yet lands, by hash

  const letter = fill(ROOM_LETTER_V4.text, { typist: options.typist });
  const nKeep = (await sampler.tokenize(letter)).length;
  const letterHash = sha256Hex(letter);
  const meta = await deps.meta.read();
  if (meta === undefined || meta.n_keep !== nKeep || meta.room_sha256 !== letterHash) {
    out(dim("[burning in the room letter]\n"));
    await sampler.complete({ prompt: letter, n_predict: 0, cache_prompt: true, stream: false });
    await sampler.slot("save", options.burnBin);
    await sampler.slot("save", options.liveBin);
    await deps.meta.write({ n_keep: nKeep, room_sha256: letterHash, burn_chars: letter.length });
  } else {
    const restored = await sampler.slot("restore", options.liveBin);
    out(dim(`[restored the room: ${String(restored["n_restored"] ?? "?")} tokens of cache]\n`));
  }

  const today = deps.now().toISOString().slice(0, 10);
  const openingOf = (): {
    readonly text: string;
    readonly shelf: string | undefined;
    readonly mirror: readonly string[];
  } => {
    const entries = store.entries();
    const query = lastPageText(entries);
    const mirror = curateMirror(entries, query, 3);
    const shelf = pickShelfEntry(entries, query);
    return {
      text: renderSitting(letter, entries, today, mirror, shelf),
      shelf: shelf?.entry.hash,
      mirror: mirror.map((frag) => frag.hash).filter((h): h is string => typeof h === "string"),
    };
  };
  const first = openingOf();
  let opening = first.text;
  const ordinal = nextSittingNumber(store.entries());
  const sitting = new SittingWriter(store, signer, writer, ordinal, options.typist);
  const modelProps: Record<string, string | number> = {};
  const modelPath = props?.["model_path"];
  if (typeof modelPath === "string") modelProps["path"] = modelPath;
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
    opening: { ...(first.shelf !== undefined ? { shelf: first.shelf } : {}), mirror: first.mirror },
    bound: { bytes: HEADER_BOUND_BYTES },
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

  const takeLetters = async (): Promise<void> => {
    const batch = pendingChat.splice(0, pendingChat.length);
    for (const env of batch) {
      const landed = await landChatEnvelopeDetailed(store, signer, env);
      const title = sitting.letterTitle(landed.letter);
      out(dim(`[${title.trimEnd()}]\n`));
    }
    if (batch.length > 0) opening = openingOf().text;
  };

  const applyRecall = async (line: string): Promise<void> => {
    const q = recallQuery(line);
    if (q === undefined) return;
    // The page in front of the writer is not what recall: searches: the sitting's own entries stay out.
    const pool = recallPool(store.entries()).filter((entry) => runIdOf(entry) !== sitting.runId);
    const hits = namedRecall(pool, q, 3);
    const entry = await sitting.recallReturn(q, hits);
    out(dim(String(bodyFields(entry.body)?.["text"] ?? "")));
  };

  const applyReach = async (before: string, reachedBy: Hash | "typed"): Promise<void> => {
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
        const soFar = sitting.transcript + burst;
        if (grammar === undefined && burst.length > 0 && warrantsForcedEos(soFar)) {
          controller.abort();
          ended = "waste";
          break;
        }
        const recallLine = completedRecallLine(soFar);
        if (recallLine !== undefined && burst.includes(recallLine)) {
          controller.abort();
          ended = "recall";
          break;
        }
        const reachBefore = completedHandOver(soFar);
        if (reachBefore !== undefined && burst.includes(HAND_OVER)) {
          controller.abort();
          ended = "reach";
          break;
        }
        const toolLine = grammar === undefined ? completedToolLine(soFar) : undefined;
        if (toolLine !== undefined && burst.includes(toolLine.line)) {
          controller.abort();
          ended = "tool";
          break;
        }
        if (piece.stop) {
          stopType = piece.stop_type;
          stoppingWord = piece.stopping_word;
          const word = piece.stopping_word ?? "";
          if (piece.stop_type === "eos") ended = "eos";
          else if (piece.stop_type === "word" && word.includes(END_OF_TODAY)) ended = "eos";
          else if (piece.stop_type === "word" && word.includes(TOOL_END)) ended = "eos";
          else if (piece.stop_type === "word" && word.includes(VOICE_MARK_OPEN)) ended = "imagined";
          else ended = "yield";
          break;
        }
      }
    } catch (error) {
      if ((error as { name?: string }).name !== "AbortError" && !merciful()) throw error;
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
      const onset = wasteOnsetFrom(sitting.transcript, burstStart);
      await sitting.closeOnRepetition(onset);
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
    const looked = await generate({ text: RECALL_GRAMMAR, nPredict: 48, name: "recall" });
    if (looked.ended === "mercy") return await finish(await sitting.close("mercy"));
    if (looked.ended === "limit") return await finish(await sitting.close("context_full"));
    await applyRecall(looked.burst.trim());
    const reached = await generate({ text: REACH_BLOCK_GRAMMAR, nPredict: 64, name: "reach" });
    if (reached.ended === "mercy") return await finish(await sitting.close("mercy"));
    if (reached.ended === "limit") return await finish(await sitting.close("context_full"));
    const before = completedHandOver(sitting.transcript);
    if (before !== undefined) await applyReach(before, reached.entry?.hash ?? "typed");

    let again = false;
    for (;;) {
      if (merciful()) return await finish(await sitting.close("mercy"));
      await takeLetters();
      if (!again) {
        const line = await deps.readLine();
        if (merciful()) return await finish(await sitting.close("mercy"));
        const trimmed = (line ?? "").trim();
        if (trimmed === ".sleep" || trimmed.toLowerCase().startsWith(TOOL_END)) {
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
        if (trimmed.startsWith("reach:") || trimmed === HAND_OVER) {
          await sitting.typed(line as string);
          const handed = completedHandOver(sitting.transcript);
          if (handed !== undefined) {
            await applyReach(handed, "typed");
            continue;
          }
        } else if (trimmed.length > 0) {
          await sitting.typed(line as string);
        }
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
          out(dim("\n[the page was closed where the repetition began; all of it is kept]\n"));
          return await finish(await sitting.close("repetition"));
        case "eos":
          out(dim("\n[the page came to rest]\n"));
          return await finish(await sitting.close("sleep"));
        case "imagined":
          await sitting.imagined(`\n${VOICE_MARK_OPEN}`, turn.entry?.hash);
          continue;
        case "recall": {
          const line = completedRecallLine(sitting.transcript);
          if (line !== undefined) await applyRecall(line);
          again = true;
          continue;
        }
        case "reach": {
          const handed = completedHandOver(sitting.transcript);
          if (handed !== undefined) await applyReach(handed, turn.entry?.hash ?? "typed");
          again = true;
          continue;
        }
        case "tool": {
          const found = completedToolLine(sitting.transcript);
          if (found !== undefined) await applyTool(found.tool, found.line);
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
        .close("error", { error: String(error instanceof Error ? error.message : error) })
        .catch(() => undefined);
    }
    chat?.close();
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// The command-line wrapper: the real server, stdin, Ctrl-C, the record on disk.

const ROOT = join(import.meta.dir, "../..");
const DATA = join(ROOT, "data/kaya");
const KV = join(DATA, "kv");
const RECORD = join(DATA, "record.ndjson");
const KEY_PATH = join(DATA, "ed25519.pem");
const META_PATH = join(KV, "kaya.json");
const BURN_BIN = "kaya.burn.bin";
const LIVE_BIN = "kaya.live.bin";
const CTX = 8192;
const BURST = 256;

async function loadKey(): Promise<KeyObject> {
  try {
    return createPrivateKey(await readFile(KEY_PATH, "utf8"));
  } catch {
    const pair = generateKeyPairSync("ed25519");
    await mkdir(dirname(KEY_PATH), { recursive: true });
    await writeFile(KEY_PATH, pair.privateKey.export({ type: "pkcs8", format: "pem" }));
    return pair.privateKey;
  }
}

function typistFromArgs(argv: readonly string[]): string {
  const at = argv.indexOf("--typist");
  const name = at === -1 ? undefined : argv[at + 1];
  if (name === undefined || name.trim().length === 0) {
    throw new Error(
      "a sitting names its typist: bun run kaya -- --typist NAME (nobody is not a name)",
    );
  }
  return name.trim();
}

async function fileDigest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** What is known of the model file: its path from /props, its size, time and digest (cached). */
async function modelFacts(
  props: Record<string, unknown> | undefined,
): Promise<Record<string, string | number>> {
  const path = props?.["model_path"];
  if (typeof path !== "string") return { file: "NOT FOUND: the server reported no model_path" };
  try {
    const info = await stat(path);
    const cachePath = join(KV, "model-digest.json");
    let cached: Record<string, JsonValue> = {};
    try {
      cached = JSON.parse(await readFile(cachePath, "utf8")) as Record<string, JsonValue>;
    } catch {
      /* no cache yet */
    }
    const key = `${path}|${info.size}|${info.mtimeMs}`;
    let digest = typeof cached[key] === "string" ? (cached[key] as string) : undefined;
    if (digest === undefined) {
      digest = await fileDigest(path);
      await writeFile(cachePath, JSON.stringify({ ...cached, [key]: digest }));
    }
    return { path, size: info.size, mtime: new Date(info.mtimeMs).toISOString(), sha256: digest };
  } catch (error) {
    return { path, file: `NOT FOUND: ${String(error instanceof Error ? error.message : error)}` };
  }
}

function httpSampler(url: string): SittingSampler {
  const base = url.endsWith("/") ? url : `${url}/`;
  const client = new HttpLlamaClient(base);
  return {
    complete: (request: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> =>
      client.complete(request, signal),
    tokenize: (content: string, signal?: AbortSignal) => client.tokenize(content, signal),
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

async function main(): Promise<void> {
  const typist = typistFromArgs(process.argv.slice(2));
  const url = process.env["KAYA_LLAMA_URL"] ?? "http://127.0.0.1:8084";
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
    process.stdout.write(dim("\n[mercy: the sitting ends here; what was written is kept]\n"));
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
  const chatUrl = resolveChatWsUrl();
  const hmac = process.env["IPC_HMAC_SECRET"];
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
    chat: {
      url: chatUrl,
      target: process.env["CHAT_TARGET"]?.trim().toLowerCase() === "host" ? "host" : "local",
      open: (onEnvelope, onStatus) =>
        openKayaChat({
          url: chatUrl,
          ...(hmac !== undefined && hmac.length > 0 ? { secret: hmac } : {}),
          onEnvelope,
          onStatus,
        }),
    },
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
      interfaceWrittenBy:
        "fable (the ethics authority), 2026-09-18, on the Director's word; registered under the director's hand (R1)",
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
