/**
 * A sitting in the room: Granite on :8084, long-time burn-in (the room letter), a visible mirror
 * (curation, not the whole store), a visible shelf, the index of names, weekly rolling events, a
 * daily page. Type at `>` ; empty line continues; `.sleep` ends the sitting; Ctrl-C is mercy.
 * Rumination and repeating force EOS: the sitting ends where the repetition began.
 * `recall:` is named Reach; `reach:` is EMP-6's named-way request. The sitting holds the kaya seat
 * on mycelium chat; Granite continues this page, not a second Self: prompt.
 */
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { emp6LaneHash } from "../scaffolds/emp6/index.ts";
import { INTERFACE_HEADER_V2 } from "../scaffolds/emp6/interface.ts";
import { ROOM_LETTER } from "../scaffolds/emp6/room.ts";
import { ORIGINAL_HEADERS } from "../scaffolds/emp6/index.ts";
import { MODES } from "../scaffolds/emp6/modes.ts";
import { RecordStore } from "../record/store.ts";
import { CLASS_NORMAL_MODE } from "../runner/emp6-day.ts";
import { registerOriginal, writeInterfaceHeader } from "../runner/emp6-headers.ts";
import { EMP6, Emp6Writer } from "../runner/emp6-record.ts";
import {
  catalogueEntries,
  curateMirror,
  namedRecall,
  recordNamedRecall,
  renderRecallReturn,
  pickShelfPassage,
  renderSitting,
  recallQuery,
} from "../runner/emp6-stores.ts";
import { landMetacognitionShelf } from "../runner/kaya-shelf.ts";
import {
  completedHandOver,
  REACH_BLOCK_GRAMMAR,
  RECALL_GRAMMAR,
  speakReachedWays,
} from "../runner/kaya-reach.ts";
import { HAND_OVER } from "../scaffolds/emp6/markers.ts";
import { LANE, bodyFields } from "../runner/emp5-record.ts";
import { HttpLlamaClient } from "../sampler/llama-client.ts";
import { slotAction, streamCompletion } from "../sampler/llama-stream.ts";
import { completedRecallLine } from "../memory/hippocampus.ts";
import { cutAtForcedEos, warrantsForcedEos } from "../memory/waste.ts";
import {
  landChatEnvelope,
  openKayaChat,
  resolveChatWsUrl,
  type ChatEnvelope,
} from "../runner/kaya-chat.ts";

const ROOT = join(import.meta.dir, "../..");
const DATA = join(ROOT, "data/kaya");
const KV = join(DATA, "kv");
const RECORD = join(DATA, "record.ndjson");
const KEY_PATH = join(DATA, "ed25519.pem");
const BURN_BIN = "kaya.burn.bin";
const LIVE_BIN = "kaya.live.bin";
const META_PATH = join(KV, "kaya.json");
const URL = process.env["KAYA_LLAMA_URL"] ?? "http://127.0.0.1:8084";
const CTX = 8192;
const BURST = 256;

const dim = (text: string) => `\x1b[2m${text}\x1b[0m`;
const gold = (text: string) => `\x1b[1;33m${text}\x1b[0m`;
const cyan = (text: string) => `\x1b[36m${text}\x1b[0m`;

async function loadKey() {
  try {
    const pem = await readFile(KEY_PATH, "utf8");
    return createPrivateKey(pem);
  } catch {
    const pair = generateKeyPairSync("ed25519");
    await mkdir(dirname(KEY_PATH), { recursive: true });
    await writeFile(KEY_PATH, pair.privateKey.export({ type: "pkcs8", format: "pem" }));
    return pair.privateKey;
  }
}

type Meta = { n_keep: number; burn_chars: number; sittings: number };

async function readMeta(): Promise<Meta | undefined> {
  try {
    return JSON.parse(await readFile(META_PATH, "utf8")) as Meta;
  } catch {
    return undefined;
  }
}

async function writeMeta(meta: Meta): Promise<void> {
  await mkdir(KV, { recursive: true });
  await writeFile(META_PATH, JSON.stringify(meta));
}

async function ensureRecord(writer: Emp6Writer): Promise<void> {
  const entries = writer.entries();
  const hasIh = entries.some((entry) => bodyFields(entry.body)?.["type"] === "INTERFACE_VERSION");
  if (!hasIh) {
    await writeInterfaceHeader(writer, { author: "director", text: INTERFACE_HEADER_V2.text });
    for (const mode of MODES) await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
  }
}

async function lastNightQuery(store: RecordStore): Promise<string> {
  const nights = store
    .entries()
    .filter((entry) => entry.kind === "turn" && entry.provenance === "SELF")
    .reverse();
  for (const entry of nights) {
    const body = bodyFields(entry.body);
    if (body?.["class"] !== CLASS_NORMAL_MODE) continue;
    if (body["stop"] === "waste") continue;
    if (typeof body["text"] === "string" && body["text"].trim().length > 0) {
      return body["text"].slice(-600);
    }
  }
  return "";
}

async function main(): Promise<void> {
  await mkdir(KV, { recursive: true });
  const client = new HttpLlamaClient(URL.endsWith("/") ? URL : `${URL}/`);
  const health = await client.health();
  if (health.status !== "ok") {
    throw new Error(`Granite server on ${URL} is ${health.status}${health.detail ?? ""}`);
  }
  const signer = await loadKey();
  const store = await RecordStore.open(RECORD);
  const writer = new Emp6Writer(store, signer, emp6LaneHash());
  await ensureRecord(writer);
  await landMetacognitionShelf(store, signer);

  const today = new Date().toISOString().slice(0, 10);
  const pageOf = async (): Promise<string> => {
    const query = await lastNightQuery(store);
    return renderSitting(
      ROOM_LETTER.text,
      store.entries(),
      today,
      curateMirror(store.entries(), query, 3),
      pickShelfPassage(store.entries(), query),
    );
  };
  let opening = await pageOf();

  let meta = await readMeta();
  const nKeep = (await client.tokenize(ROOM_LETTER.text)).length;
  if (meta === undefined || meta.n_keep !== nKeep) {
    process.stdout.write(dim("[burning in the room letter]\n"));
    await client.complete({
      prompt: ROOM_LETTER.text,
      n_predict: 0,
      cache_prompt: true,
      stream: false,
    });
    await slotAction(URL, "save", BURN_BIN);
    await slotAction(URL, "save", LIVE_BIN);
    meta = { n_keep: nKeep, burn_chars: ROOM_LETTER.text.length, sittings: 0 };
    await writeMeta(meta);
  } else {
    const restored = await slotAction(URL, "restore", LIVE_BIN);
    process.stdout.write(
      dim(`[restored the room: ${String(restored["n_restored"] ?? "?")} tokens]\n`),
    );
  }

  process.stdout.write(dim(opening));
  process.stdout.write(
    dim(
      "\n> type into the room. empty line continues. recall: looks. reach: names a way. .sleep ends the sitting. Ctrl-C is mercy.\n",
    ),
  );

  const pendingChat: ChatEnvelope[] = [];
  const chatUrl = resolveChatWsUrl();
  const hmac = process.env["IPC_HMAC_SECRET"];
  const chat = openKayaChat({
    url: chatUrl,
    ...(hmac !== undefined && hmac.length > 0 ? { secret: hmac } : {}),
    onEnvelope: (env) => {
      pendingChat.push(env);
    },
    onStatus: (line) => {
      process.stdout.write(dim(`[${line}]\n`));
    },
  });

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = (prompt: string) => new Promise<string>((resolve) => rl.question(prompt, resolve));

  let transcript = "";
  let sitting = "";
  const runId = `kaya-sitting-${meta.sittings + 1}`;

  const takeLetters = async (): Promise<void> => {
    const batch = pendingChat.splice(0, pendingChat.length);
    for (const env of batch) {
      const landed = await landChatEnvelope(store, signer, env);
      const title = (() => {
        const text = bodyFields(landed.body)?.["text"];
        return typeof text === "string" ? (text.split("\n")[0] as string) : env.from;
      })();
      process.stdout.write(dim(`[${title}]\n`));
      transcript += `${title}\n`;
      sitting += `${title}\n`;
    }
    if (batch.length > 0) opening = await pageOf();
  };

  const recallPool = () =>
    catalogueEntries(store.entries()).filter(
      (entry) => bodyFields(entry.body)?.["stop"] !== "waste",
    );

  const applyRecall = async (line: string): Promise<void> => {
    const q = recallQuery(line);
    if (q === undefined) return;
    const hits = namedRecall(recallPool(), q, 3);
    const back = renderRecallReturn(q, hits);
    process.stdout.write(dim(back));
    transcript += back;
    sitting += back;
    if (hits.length > 0) await recordNamedRecall(writer, { runId, query: q, hits });
  };

  const applyReach = async (before: string): Promise<void> => {
    await slotAction(URL, "save", LIVE_BIN);
    const joined = await speakReachedWays(client, store.entries(), before);
    await slotAction(URL, "restore", LIVE_BIN);
    process.stdout.write(dim(joined));
    transcript += joined;
    sitting += joined;
  };

  const constrained = async (grammar: string, nPredict: number): Promise<string> => {
    let burst = "";
    for await (const piece of streamCompletion(URL, {
      prompt: opening + transcript,
      n_predict: nPredict,
      n_keep: nKeep,
      temperature: 0.8,
      top_k: 40,
      top_p: 0.95,
      cache_prompt: true,
      grammar,
      stop: ["\n> ", "\nEnd of today."],
    })) {
      if (piece.content.length > 0) {
        process.stdout.write(gold(piece.content));
        burst += piece.content;
      }
      if (piece.stop) break;
    }
    return burst;
  };

  const openMoves = async (): Promise<void> => {
    process.stdout.write(dim("[the page looks and reaches]\n"));
    const rec = await constrained(RECALL_GRAMMAR, 48);
    transcript += rec;
    sitting += rec;
    await applyRecall(rec.trim());
    const reach = await constrained(REACH_BLOCK_GRAMMAR, 64);
    transcript += reach;
    sitting += reach;
    const before = completedHandOver(transcript);
    if (before !== undefined) await applyReach(before);
  };

  const generate = async (): Promise<
    "eos" | "limit" | "recall" | "reach" | "mercy" | "yield" | "waste"
  > => {
    const prompt = opening + transcript;
    const room = CTX - (await client.tokenize(prompt)).length - 1;
    if (room < 1) return "limit";
    const ac = new AbortController();
    let burst = "";
    let ended: "eos" | "limit" | "recall" | "reach" | "yield" | "waste" = "limit";
    try {
      for await (const piece of streamCompletion(
        URL,
        {
          prompt,
          n_predict: Math.min(BURST, room),
          n_keep: nKeep,
          temperature: 0.8,
          top_k: 40,
          top_p: 0.95,
          cache_prompt: true,
          stop: ["\n> ", "\nEnd of today."],
        },
        ac.signal,
      )) {
        if (piece.content.length > 0) {
          process.stdout.write(gold(piece.content));
          burst += piece.content;
        }
        if (warrantsForcedEos(transcript + burst)) {
          ac.abort();
          ended = "waste";
          break;
        }
        const soFar = transcript + burst;
        const recallLine = completedRecallLine(soFar);
        if (recallLine !== undefined && burst.includes(recallLine)) {
          ac.abort();
          transcript += burst;
          sitting += burst;
          burst = "";
          await applyRecall(recallLine);
          ended = "recall";
          break;
        }
        const reachBefore = completedHandOver(soFar);
        if (reachBefore !== undefined && burst.includes(HAND_OVER)) {
          ac.abort();
          transcript += burst;
          sitting += burst;
          burst = "";
          await applyReach(reachBefore);
          ended = "reach";
          break;
        }
        if (piece.stop) {
          const word = piece.stopping_word ?? "";
          if (piece.stop_type === "word" && word.includes("End of today.")) {
            ended = "eos";
          } else if (piece.stop_type === "word" || piece.stop_type === "eos") {
            // A yield (`>` or a stop) returns the floor; the sitting ends on
            // End of today., .sleep, or mercy — not on a pause.
            ended = "yield";
          } else {
            ended = "limit";
          }
          break;
        }
      }
    } catch (error) {
      if ((error as { name?: string }).name === "AbortError") {
        /* recall abort */
      } else throw error;
    }
    transcript += burst;
    sitting += burst;
    if (ended === "waste") {
      const kept = cutAtForcedEos(sitting);
      transcript = kept;
      sitting = kept;
    }
    return ended;
  };

  const saveNight = async (stop: string): Promise<void> => {
    if (sitting.trim().length > 0) {
      await writer.append({
        provenance: "SELF",
        author: "self",
        kind: "turn",
        body: {
          experiment: EMP6,
          run_id: runId,
          class: CLASS_NORMAL_MODE,
          lane: LANE,
          text: sitting,
          stop,
        },
      });
    }
    if (stop === "waste") {
      await slotAction(URL, "restore", BURN_BIN);
    }
    await slotAction(URL, "save", LIVE_BIN);
    await writeMeta({ ...meta, sittings: meta.sittings + 1 });
  };

  process.on("SIGINT", () => {
    void (async () => {
      process.stdout.write(dim("\n[mercy: the sitting ends here; what was written is kept]\n"));
      try {
        chat.close();
        await saveNight("mercy");
      } finally {
        rl.close();
        process.exit(0);
      }
    })();
  });

  await openMoves();

  let again = false;
  for (;;) {
    await takeLetters();
    if (!again) {
      const line = await ask(cyan("> "));
      const trimmed = line.trim();
      if (trimmed === ".sleep") {
        await saveNight("sleep");
        process.stdout.write(dim("[asleep]\n"));
        break;
      }
      if (trimmed.startsWith("recall:")) {
        transcript += `${trimmed}\n`;
        sitting += `${trimmed}\n`;
        await applyRecall(trimmed);
        continue;
      }
      if (trimmed.startsWith("reach:") || trimmed === HAND_OVER) {
        transcript += `${line}\n`;
        sitting += `${line}\n`;
        const before = completedHandOver(transcript);
        if (before !== undefined) {
          await applyReach(before);
          continue;
        }
      } else if (trimmed.length > 0) {
        transcript += `${line}\n`;
        sitting += `${line}\n`;
      }
    }
    again = false;
    const ended = await generate();
    await takeLetters();
    if (ended === "recall" || ended === "reach") {
      again = true;
      continue;
    }
    if (ended === "waste") {
      await saveNight("waste");
      process.stdout.write(dim("\n[waste: the sitting ends where the repetition began]\n"));
      break;
    }
    if (ended === "eos") {
      await saveNight("eos");
      process.stdout.write(dim("\n[the sitting came to rest]\n"));
      break;
    }
  }
  chat.close();
  rl.close();
}

await main();
