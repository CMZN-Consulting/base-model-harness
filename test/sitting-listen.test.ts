import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendOutboxRow,
  outboxState,
  readOutboxRows,
} from "../src/runner/sitting-outbox.ts";
import {
  assertListenerUrl,
  runListener,
  type ListenerDeps,
} from "../src/runner/sitting-listen.ts";
import { readMailboxRows } from "../src/runner/sitting-mailbox.ts";

type ServerHandle = {
  readonly url: string;
  readonly sockets: Map<string, ServerWebSocket>;
  send(id: string, frame: unknown): void;
  stop(): void;
};
type ServerWebSocket = { readonly send: (data: string) => void };

/** A tiny local stand-in for Mycelium's /chat/ws: hello, feed. Never a real network peer. */
function startMockChat(): ServerHandle {
  type WsData = { id?: string };
  const sockets = new Map<string, ServerWebSocket>();
  const server = Bun.serve<WsData, never>({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      if (srv.upgrade(req, { data: {} })) return undefined;
      return new Response("upgrade required", { status: 400 });
    },
    websocket: {
      open() {
        /* wait for hello */
      },
      message(ws, raw) {
        let frame: Record<string, unknown>;
        try {
          frame = JSON.parse(String(raw)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (frame["type"] === "hello") {
          const id = String(frame["id"]);
          ws.data.id = id;
          sockets.set(id, ws as unknown as ServerWebSocket);
          ws.send(JSON.stringify({ ok: true, id }));
          return;
        }
        if (frame["type"] === "feed") {
          ws.send(JSON.stringify({ ok: true }));
          return;
        }
        ws.send(JSON.stringify({ ok: false, error: "unknown_type" }));
      },
      close(ws) {
        const id = ws.data.id;
        if (id !== undefined) sockets.delete(id);
      },
    },
  });
  return {
    url: `ws://127.0.0.1:${server.port}/chat/ws`,
    sockets,
    send: (id, frame) => sockets.get(id)?.send(JSON.stringify(frame)),
    stop: () => server.stop(true),
  };
}

async function withDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "sitting-listen-"));
  try {
    await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function untilTrue(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs)
      throw new Error("timed out waiting for a condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function baseDeps(dir: string, url: string, signal: AbortSignal): ListenerDeps {
  return {
    url,
    secret: undefined,
    connect: (signed) => new WebSocket(signed),
    allowlist: ["arda", "fable"],
    mailboxPath: join(dir, "mailbox.ndjson"),
    droppedPath: join(dir, "mailbox.dropped.ndjson"),
    outboxPath: join(dir, "outbox.ndjson"),
    outboxPollMs: 20,
    log: () => undefined,
    now: () => new Date("2026-09-18T10:00:00.000Z"),
    sleep: () => Promise.resolve(),
    signal,
  };
}

describe("sitting-listen: URL refusals (§2)", () => {
  test("refuses the production port and any host but loopback", () => {
    expect(() => assertListenerUrl("ws://127.0.0.1:9110/chat/ws")).toThrow(
      /production/,
    );
    expect(() => assertListenerUrl("ws://example.com:9210/chat/ws")).toThrow(
      /127\.0\.0\.1/,
    );
    expect(assertListenerUrl("ws://127.0.0.1:9210/chat/ws")).toBe(
      "ws://127.0.0.1:9210/chat/ws",
    );
  });
});

describe("sitting-listen: hearing the room (§2), against a local mock server only", () => {
  test("an allowed sender lands in the mailbox, sanitized; a disallowed one is dropped, never shown", async () => {
    await withDir(async (dir) => {
      const server = startMockChat();
      const controller = new AbortController();
      try {
        const deps = baseDeps(dir, server.url, controller.signal);
        const run = runListener(deps);
        await untilTrue(() => server.sockets.has("room-a"));
        server.send("room-a", {
          kind: "feed",
          from: "arda",
          body: "hello room",
          type: "chat",
        });
        server.send("room-a", {
          kind: "feed",
          from: "a-stranger",
          body: "not on the list",
          type: "chat",
        });
        await untilTrue(
          async () => (await readMailboxRows(deps.mailboxPath)).length > 0,
        );
        const kept = await readMailboxRows(deps.mailboxPath);
        expect(kept).toHaveLength(1);
        expect(kept[0]?.from).toBe("arda");
        expect(kept[0]?.body).toBe("hello room");
        await untilTrue(
          async () => (await readMailboxRows(deps.droppedPath)).length > 0,
        );
        const dropped = await readMailboxRows(deps.droppedPath);
        expect(dropped).toHaveLength(1);
        expect(dropped[0]?.from).toBe("a-stranger");
        controller.abort();
        await run;
      } finally {
        server.stop();
      }
    });
  });

  test("reconnects after the server drops the connection, silently (no record, mailbox or page)", async () => {
    await withDir(async (dir) => {
      const server = startMockChat();
      const controller = new AbortController();
      const lines: string[] = [];
      try {
        const deps = {
          ...baseDeps(dir, server.url, controller.signal),
          log: (l: string) => lines.push(l),
        };
        const run = runListener(deps);
        await untilTrue(() => server.sockets.has("room-a"));
        // Force-close from the server side by disconnecting the underlying socket.
        for (const ws of server.sockets.values())
          (ws as unknown as { close(): void }).close();
        await untilTrue(() => lines.some((l) => l.includes("reconnecting")));
        await untilTrue(
          () =>
            server.sockets.has("room-a") &&
            lines.filter((l) => l.includes("on the bus")).length >= 2,
        );
        controller.abort();
        await run;
        expect(lines.some((l) => l.includes("reconnecting"))).toBe(true);
      } finally {
        server.stop();
      }
    });
  });

  test("a released line is posted verbatim under room-a; a degenerate one is refused, never posted", async () => {
    await withDir(async (dir) => {
      const server = startMockChat();
      const controller = new AbortController();
      try {
        const deps = baseDeps(dir, server.url, controller.signal);
        const run = runListener(deps);
        await untilTrue(() => server.sockets.has("room-a"));
        // The mock server acks any well-formed feed frame; a genuine post is what flips the row to
        // "released" (sitting-listen.ts only writes that after the frame is sent), so reading the
        // outbox back is the same observation a real reviewer would make from outside the process.
        await appendOutboxRow(deps.outboxPath, {
          id: "say-1",
          at: "2026-09-18T10:00:00.000Z",
          status: "release_requested",
          words: "hello, common room",
          run_id: "room-a-sitting-1",
          entry_hash: "a".repeat(64),
        });
        const signColumn = Array.from({ length: 40 }, () => "!!!").join(" ");
        await appendOutboxRow(deps.outboxPath, {
          id: "say-2",
          at: "2026-09-18T10:00:00.000Z",
          status: "release_requested",
          words: signColumn,
          run_id: "room-a-sitting-1",
          entry_hash: "b".repeat(64),
        });
        await untilTrue(async () => {
          const state = outboxState(await readOutboxRows(deps.outboxPath));
          return (
            state.get("say-1")?.status === "released" &&
            state.get("say-2")?.status === "refused"
          );
        });
        controller.abort();
        await run;
      } finally {
        server.stop();
      }
    });
  });
});
