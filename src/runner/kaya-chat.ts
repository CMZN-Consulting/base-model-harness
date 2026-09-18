/**
 * The sitting's seat on mycelium chat. Kaya holds this id; Granite continues the room rather than
 * answering a second Self: prompt. Incoming envelopes land as EXTERNAL_RECORD (titles on the index,
 * bodies via recall:). EventChain is mycelium's emit path, not a feed this process reads.
 *
 * Talks through CHAT_TARGET: `local` (default) is the laptop mycelium core on :9210;
 * `host` requires CHAT_WS_URL_HOST and is the same protocol against the node. No fleet
 * hostname lives in this file.
 */
import { createHmac } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { isHex64, sha256Hex } from "../record/canonical.ts";
import type { Entry } from "../record/entry.ts";
import type { RecordStore } from "../record/store.ts";

export const DEFAULT_CHAT_WS_URL = "ws://127.0.0.1:9210/chat/ws";
export const KAYA_SEAT = "kaya";

export type ChatTarget = "local" | "host";

export function chatTarget(env: Record<string, string | undefined> = process.env): ChatTarget {
  return env["CHAT_TARGET"]?.trim().toLowerCase() === "host" ? "host" : "local";
}

/** Local core by default. Host mycelium only when CHAT_TARGET=host and CHAT_WS_URL_HOST is set. */
export function resolveChatWsUrl(env: Record<string, string | undefined> = process.env): string {
  if (chatTarget(env) === "host") {
    const host = env["CHAT_WS_URL_HOST"]?.trim();
    if (host === undefined || host.length === 0) {
      throw new Error("CHAT_TARGET=host requires CHAT_WS_URL_HOST (kept out of git)");
    }
    return host;
  }
  const local = env["CHAT_WS_URL"]?.trim();
  return local !== undefined && local.length > 0 ? local : DEFAULT_CHAT_WS_URL;
}

export type ChatEnvelope = {
  readonly kind: string;
  readonly from: string;
  readonly body: string;
  readonly body_sha256?: string;
  readonly to?: string;
  readonly group_id?: string;
  readonly seq?: number;
  readonly ts?: number;
};

export function chatTitle(kind: string, from: string): string {
  if (kind === "group") return `${from}, in a group.`;
  if (kind === "feed") return `${from}, on the feed.`;
  return `${from}, a letter.`;
}

export function chatPageText(env: ChatEnvelope): string {
  return `${chatTitle(env.kind, env.from)}\n${env.body}`;
}

export function parseChatEnvelope(value: unknown): ChatEnvelope | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (row["ok"] === false) return undefined;
  const kind = row["kind"];
  const from = row["from"];
  const body = row["body"];
  if (typeof kind !== "string" || typeof from !== "string" || typeof body !== "string") {
    return undefined;
  }
  if (kind.length === 0 || from.length === 0 || body.length === 0) return undefined;
  const hash = row["body_sha256"];
  const to = row["to"];
  const groupId = row["group_id"];
  const seq = row["seq"];
  const ts = row["ts"];
  return {
    kind,
    from,
    body,
    ...(typeof hash === "string" ? { body_sha256: hash } : {}),
    ...(typeof to === "string" ? { to } : {}),
    ...(typeof groupId === "string" ? { group_id: groupId } : {}),
    ...(typeof seq === "number" ? { seq } : {}),
    ...(typeof ts === "number" ? { ts } : {}),
  };
}

export function foreignHashOf(env: ChatEnvelope): string {
  if (env.body_sha256 !== undefined && isHex64(env.body_sha256)) return env.body_sha256;
  return sha256Hex(env.body);
}

/** Land a chat envelope as a foreign record: title on the index, full text for recall:. */
export async function landChatEnvelope(
  store: RecordStore,
  signer: KeyObject,
  env: ChatEnvelope,
): Promise<Entry> {
  const text = chatPageText(env);
  return store.append(
    {
      provenance: "EXTERNAL_RECORD",
      derived_from: [foreignHashOf(env)],
      author: env.from,
      kind: "turn",
      body: {
        text,
        from: env.from,
        kind: env.kind,
        ...(env.to !== undefined ? { to: env.to } : {}),
        ...(env.group_id !== undefined ? { group_id: env.group_id } : {}),
        ...(env.seq !== undefined ? { seq: env.seq } : {}),
      },
    },
    signer,
  );
}

/** HMAC as mycelium_hmac:sign_ws_path/1: sig = hex(hmac-sha256(secret, decimal ts)). */
export function signChatWsUrl(url: string, secret: string | undefined): string {
  if (secret === undefined || secret.length === 0) return url;
  const parsed = new URL(url);
  const ts = String(Date.now());
  const sig = createHmac("sha256", secret).update(ts).digest("hex");
  parsed.searchParams.set("ts", ts);
  parsed.searchParams.set("sig", sig);
  return parsed.toString();
}

export type ChatBus = {
  readonly close: () => void;
};

export function openKayaChat(opts: {
  readonly url: string;
  readonly secret?: string;
  readonly onEnvelope: (env: ChatEnvelope) => void;
  readonly onStatus: (line: string) => void;
}): ChatBus {
  const signed = signChatWsUrl(opts.url, opts.secret);
  let socket: WebSocket;
  try {
    socket = new WebSocket(signed);
  } catch (error) {
    opts.onStatus(`chat did not open: ${String(error)}`);
    return { close: () => undefined };
  }

  socket.addEventListener("open", () => {
    socket.send(JSON.stringify({ type: "hello", id: KAYA_SEAT }));
  });
  socket.addEventListener("message", (event) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (typeof parsed === "object" && parsed !== null && (parsed as { ok?: unknown }).ok === true) {
      const id = (parsed as { id?: unknown }).id;
      if (id === KAYA_SEAT) opts.onStatus("on the bus as kaya");
      return;
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { ok?: unknown }).ok === false
    ) {
      opts.onStatus(`chat hello failed: ${String((parsed as { error?: unknown }).error)}`);
      return;
    }
    const env = parseChatEnvelope(parsed);
    if (env !== undefined && env.from !== KAYA_SEAT) opts.onEnvelope(env);
  });
  socket.addEventListener("error", () => {
    opts.onStatus("chat bus quiet (no mycelium on this url)");
  });
  socket.addEventListener("close", () => {
    opts.onStatus("chat bus closed");
  });

  return {
    close: () => {
      try {
        socket.close();
      } catch {
        /* already closed */
      }
    },
  };
}
