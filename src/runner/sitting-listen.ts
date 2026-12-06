/**
 * The always-on listener (bridge spec §2): the one process that holds `room-a` on the dev chat bus
 * while `common_room` is "on". A sitting never opens its own socket then — two connections cannot
 * both be `room-a` — so this is the harness's single point of contact with mycelium, both ways:
 * everything it hears lands in the mailbox for a sitting to read back, and a released `say:` line
 * (bridge spec §4) is posted from here, under the same identity, once `sitting-say.ts` asks for it.
 *
 * Reconnect is silent by design (§2): connection state is a stdout line, never the record, the
 * mailbox or a page. Nothing here reads a `.env` file; the secret's value is never logged.
 */
import { join } from "node:path";
import { sanitize } from "../reader/sanitize.ts";
import {
  SITTING_SEAT,
  assertNotProductionBus,
  parseChatEnvelope,
  signChatWsUrl,
} from "./sitting-chat.ts";
import {
  appendMailboxRow,
  isAllowed,
  loadAllowlist,
  mailboxRow,
  type Allowlist,
  type MailboxKind,
} from "./sitting-mailbox.ts";
import {
  appendOutboxRow,
  isDegenerateSayText,
  outboxState,
  readOutboxRows,
} from "./sitting-outbox.ts";

/** §2: refuse any host but loopback, on top of sitting-chat's own production-port refusal. */
export function assertListenerUrl(url: string): string {
  const checked = assertNotProductionBus(url);
  const parsed = new URL(checked);
  if (parsed.hostname !== "127.0.0.1") {
    throw new Error(
      `the listener connects only to 127.0.0.1, not ${parsed.hostname}`,
    );
  }
  return checked;
}

const BACKOFF_START_MS = 1000;
const BACKOFF_MAX_MS = 60000;

function mailboxKindOf(kind: string): MailboxKind {
  return kind === "group" || kind === "feed" ? kind : "dm";
}

export type ListenerDeps = {
  readonly url: string;
  readonly secret: string | undefined;
  /** WebSocket factory, injected so tests use a local mock server, never a real chat bus. */
  readonly connect: (url: string) => WebSocket;
  readonly allowlist: Allowlist;
  readonly mailboxPath: string;
  readonly droppedPath: string;
  readonly outboxPath: string;
  readonly outboxPollMs: number;
  readonly log: (line: string) => void;
  readonly now: () => Date;
  readonly sleep: (ms: number) => Promise<void>;
  readonly signal: AbortSignal;
};

/** One connection's lifetime: resolves once it closes, by any means. */
function connectOnce(deps: ListenerDeps): Promise<void> {
  return new Promise((resolve) => {
    let signed: string;
    try {
      signed = signChatWsUrl(assertListenerUrl(deps.url), deps.secret);
    } catch (error) {
      deps.log(
        `refused: ${String(error instanceof Error ? error.message : error)}`,
      );
      resolve();
      return;
    }
    const socket = deps.connect(signed);
    let helloed = false;
    let outboxTimer: ReturnType<typeof setInterval> | undefined;
    let posting = false;

    const cleanup = (): void => {
      if (outboxTimer !== undefined) clearInterval(outboxTimer);
      outboxTimer = undefined;
    };
    const onAbort = (): void => {
      cleanup();
      try {
        socket.close();
      } catch {
        /* already closed */
      }
    };
    deps.signal.addEventListener("abort", onAbort, { once: true });

    const pollOutbox = async (): Promise<void> => {
      if (posting) return;
      posting = true;
      try {
        const rows = await readOutboxRows(deps.outboxPath);
        const state = outboxState(rows);
        for (const row of state.values()) {
          if (row.status !== "release_requested") continue;
          if (isDegenerateSayText(row.words)) {
            await appendOutboxRow(deps.outboxPath, {
              ...row,
              at: deps.now().toISOString(),
              status: "refused",
              why: "the waste check",
            });
            deps.log(`refused ${row.id}: the waste check`);
            continue;
          }
          socket.send(JSON.stringify({ type: "feed", body: row.words }));
          // No ack correlation: feed_post's reply carries no request id, so this marks "released"
          // the moment the frame is sent, not once mycelium has actually accepted it.
          await appendOutboxRow(deps.outboxPath, {
            ...row,
            at: deps.now().toISOString(),
            status: "released",
          });
          deps.log(`posted ${row.id}`);
        }
      } catch (error) {
        deps.log(
          `outbox poll failed: ${String(error instanceof Error ? error.message : error)}`,
        );
      } finally {
        posting = false;
      }
    };

    socket.addEventListener("open", () => {
      deps.log("connecting as room-a");
      socket.send(JSON.stringify({ type: "hello", id: SITTING_SEAT }));
    });

    socket.addEventListener("message", (event) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (typeof parsed !== "object" || parsed === null) return;
      const frame = parsed as Record<string, unknown>;
      if (frame["ok"] === true) {
        if (!helloed && frame["id"] === SITTING_SEAT) {
          helloed = true;
          deps.log("on the bus as room-a");
          outboxTimer = setInterval(() => {
            pollOutbox().catch(() => undefined);
          }, deps.outboxPollMs);
        }
        return;
      }
      if (frame["ok"] === false) {
        deps.log(`chat error: ${String(frame["error"])}`);
        return;
      }
      const env = parseChatEnvelope(parsed);
      if (env === undefined || env.from === SITTING_SEAT) return;
      const { clean } = sanitize(env.body);
      const row = mailboxRow({
        received_at: deps.now().toISOString(),
        from: env.from,
        kind: mailboxKindOf(env.kind),
        ...(env.group_id !== undefined ? { group: env.group_id } : {}),
        body: clean,
      });
      const path = isAllowed(env.from, deps.allowlist)
        ? deps.mailboxPath
        : deps.droppedPath;
      appendMailboxRow(path, row).catch((error: unknown) => {
        deps.log(
          `mailbox write failed: ${String(error instanceof Error ? error.message : error)}`,
        );
      });
    });

    socket.addEventListener("error", () => {
      deps.log("chat bus quiet (no mycelium on this url)");
    });

    socket.addEventListener("close", () => {
      deps.signal.removeEventListener("abort", onAbort);
      cleanup();
      deps.log("chat bus closed");
      resolve();
    });
  });
}

/** Reconnect with backoff (1s doubling to 60s), silently — §2. Runs until `deps.signal` aborts. */
export async function runListener(deps: ListenerDeps): Promise<void> {
  let backoffMs = BACKOFF_START_MS;
  while (!deps.signal.aborted) {
    await connectOnce(deps);
    if (deps.signal.aborted) return;
    deps.log(`reconnecting in ${backoffMs}ms`);
    await deps.sleep(backoffMs);
    backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS);
  }
}

// ---------------------------------------------------------------------------------------------
// The command-line wrapper.

if (import.meta.main) {
  const ROOT = join(import.meta.dir, "../..");
  const DATA = join(ROOT, "data/sitting");
  const secretEnvName =
    process.env["KAYA_CHAT_SECRET_ENV"] ?? "IPC_HMAC_SECRET";
  const secret = process.env[secretEnvName];
  const url = process.env["KAYA_CHAT_URL"] ?? "ws://127.0.0.1:9210/chat/ws";
  const allowlist = await loadAllowlist(join(DATA, "room-allowlist.json"));
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  process.on("SIGTERM", () => controller.abort());
  await runListener({
    url,
    secret,
    connect: (signed) => new WebSocket(signed),
    allowlist,
    mailboxPath: join(DATA, "mailbox.ndjson"),
    droppedPath: join(DATA, "mailbox.dropped.ndjson"),
    outboxPath: join(DATA, "outbox.ndjson"),
    outboxPollMs: 5000,
    log: (line) => process.stdout.write(`[sitting-listen] ${line}\n`),
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    signal: controller.signal,
  });
}
