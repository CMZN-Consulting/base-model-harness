/**
 * Relay for the panel's dev chat bus (Mycelium WS): `listen` prints incoming envelopes, `post`
 * sends one feed message as a given panel id. For the desk lead to hand-copy into
 * ~/Workspace/sim/tools/devroom.ts — not wired into this repo. Uses the feed, not a group,
 * because a group's id is runtime-minted and unnameable across independent process runs.
 * The secret is read from a name of its own, never the fleet's IPC bus secret: the panel must
 * never hold that one, so the relay is built unable to use it, and starts working the day the
 * chat bus has a secret of its own.
 */
import { createHmac } from "node:crypto";

const PINNED_CHAT_URL = "ws://127.0.0.1:9210/chat/ws"; // hard pin — excludes the prod bus (9110) too
// Allowlist, not a denylist: only the panel may post, under its own seats — arda, opus, fable,
// grok, esda and kaya are all refused by construction, by never being in this set.
const ALLOWED_POST_IDS = new Set(["l0", "l1", "r0", "r1", "manager"]);
const OBSERVER_ID = "devroom"; // listen's hello id — an observer seat, not a speaker
const ACK_TIMEOUT_MS = 5000; // a few seconds is plenty for a same-host dev bus round-trip
const MAX_TEXT_CHARS = 400;

function flagValue(argv: readonly string[], flag: string): string | undefined {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
}

/** HMAC as mycelium_hmac:sign_ws_path/1: sig = hex(hmac-sha256(secret, decimal ts)). Unsigned when unset. */
function signChatWsUrl(url: string, secret: string | undefined): string {
  if (secret === undefined || secret.length === 0) return url;
  const parsed = new URL(url);
  const ts = String(Date.now());
  const sig = createHmac("sha256", secret).update(ts).digest("hex");
  parsed.searchParams.set("ts", ts);
  parsed.searchParams.set("sig", sig);
  return parsed.toString();
}

function parseFrame(data: unknown): Record<string, unknown> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(data));
  } catch {
    return undefined;
  }
  return typeof parsed === "object" && parsed !== null
    ? (parsed as Record<string, unknown>)
    : undefined;
}

/** Opens the pinned chat url (env override validated, never trusted) and resolves once it is live. */
function connect(): Promise<WebSocket> {
  const url = process.env["KAYA_CHAT_URL"] ?? PINNED_CHAT_URL;
  if (url !== PINNED_CHAT_URL) {
    throw new Error(
      `devroom: refused — only ${PINNED_CHAT_URL} is allowed, got "${url}"`,
    );
  }
  const secretEnvName = process.env["DEVROOM_SECRET_ENV"] ?? "CHAT_HMAC_SECRET";
  const socket = new WebSocket(signChatWsUrl(url, process.env[secretEnvName]));
  return new Promise((resolve, reject) => {
    socket.addEventListener("open", () => resolve(socket));
    socket.addEventListener("error", () =>
      reject(new Error("devroom: socket failed to open")),
    );
  });
}

type Ack = { readonly ok: boolean; readonly error?: string };

/** Waits for the next control/ack reply — any parsed frame carrying an `ok` key — within timeoutMs. */
function nextAck(socket: WebSocket, timeoutMs: number): Promise<Ack> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    const timer = setTimeout(() => {
      finish(() =>
        reject(new Error(`devroom: no reply within ${timeoutMs}ms`)),
      );
    }, timeoutMs);
    socket.addEventListener("message", (event) => {
      const row = parseFrame(event.data);
      if (row === undefined || !("ok" in row)) return;
      finish(() => {
        clearTimeout(timer);
        resolve({
          ok: row["ok"] === true,
          ...(typeof row["error"] === "string" ? { error: row["error"] } : {}),
        });
      });
    });
    socket.addEventListener("close", () => {
      finish(() => {
        clearTimeout(timer);
        reject(new Error("devroom: socket closed while waiting for a reply"));
      });
    });
  });
}

/** Sends `frame`, then throws under `label` if the reply is a refusal or never arrives in time. */
async function requireAck(
  socket: WebSocket,
  frame: Record<string, unknown>,
  label: string,
): Promise<void> {
  socket.send(JSON.stringify(frame));
  const ack = await nextAck(socket, ACK_TIMEOUT_MS);
  if (!ack.ok) {
    socket.close();
    throw new Error(
      `devroom post: ${label} refused (${ack.error ?? "no reason given"})`,
    );
  }
}

async function listen(argv: readonly string[]): Promise<number> {
  const raw = flagValue(argv, "--minutes");
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    throw new Error(
      `devroom listen: --minutes N (a positive number) is required, got "${raw}"`,
    );
  }
  const socket = await connect();
  socket.send(JSON.stringify({ type: "hello", id: OBSERVER_ID }));
  socket.addEventListener("message", (event) => {
    const row = parseFrame(event.data);
    if (row === undefined || "ok" in row) return; // control reply, not a chat envelope
    if (
      typeof row["kind"] === "string" &&
      typeof row["from"] === "string" &&
      typeof row["body"] === "string"
    ) {
      console.log(JSON.stringify(row));
    }
  });
  await new Promise((resolve) => setTimeout(resolve, minutes * 60_000));
  socket.close();
  return 0;
}

async function post(argv: readonly string[]): Promise<number> {
  const id = flagValue(argv, "--as");
  const text = flagValue(argv, "--text");
  if (id === undefined) throw new Error("devroom post: --as ID is required");
  if (text === undefined)
    throw new Error('devroom post: --text "WORDS" is required');
  if (!ALLOWED_POST_IDS.has(id)) {
    throw new Error(
      `devroom post: id "${id}" is not a panel seat (l0, l1, r0, r1, manager only)`,
    );
  }
  if (text.length > MAX_TEXT_CHARS) {
    throw new Error(
      `devroom post: --text exceeds the ${MAX_TEXT_CHARS}-character bound (got ${text.length})`,
    );
  }
  const socket = await connect();
  await requireAck(socket, { type: "hello", id }, "hello");
  await requireAck(socket, { type: "feed", body: text }, "feed post");
  socket.close();
  return 0;
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const sub = argv[0];
  const rest = argv.slice(1);
  if (sub === "listen") return listen(rest);
  if (sub === "post") return post(rest);
  throw new Error(
    'devroom: usage: bun tools/devroom.ts listen --minutes N | post --as ID --text "WORDS"',
  );
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
