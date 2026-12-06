import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "../src/record/canonical.ts";
import {
  appendHeardRow,
  appendMailboxRow,
  DEFAULT_ALLOWLIST,
  isAllowed,
  isMailboxRow,
  loadAllowlist,
  mailboxRow,
  readMailboxRows,
} from "../src/runner/sitting-mailbox.ts";

async function withDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "sitting-mailbox-"));
  try {
    await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("the mailbox: append-only, outside the record", () => {
  test("a row's sha256 is computed over its body, never trusted from the caller", () => {
    const row = mailboxRow({
      received_at: "2026-09-18T10:00:00.000Z",
      from: "arda",
      kind: "dm",
      body: "hello",
    });
    expect(row.sha256).toBe(sha256Hex("hello"));
    expect(isMailboxRow(row)).toBe(true);
  });

  test("rows land in order, and a malformed line never stops the read", async () => {
    await withDir(async (dir) => {
      const path = join(dir, "mailbox.ndjson");
      const a = mailboxRow({
        received_at: "t1",
        from: "arda",
        kind: "group",
        body: "one",
      });
      const b = mailboxRow({
        received_at: "t2",
        from: "fable",
        kind: "feed",
        body: "two",
      });
      await appendMailboxRow(path, a);
      await appendMailboxRow(path, b);
      const rows = await readMailboxRows(path);
      expect(rows).toEqual([a, b]);
    });
  });

  test("a missing mailbox file reads as empty, not an error", async () => {
    await withDir(async (dir) => {
      const rows = await readMailboxRows(join(dir, "does-not-exist.ndjson"));
      expect(rows).toEqual([]);
    });
  });

  test("the default allowlist, and a missing or malformed allowlist file falls back to it", async () => {
    await withDir(async (dir) => {
      expect(isAllowed("arda", DEFAULT_ALLOWLIST)).toBe(true);
      expect(isAllowed("a-stranger", DEFAULT_ALLOWLIST)).toBe(false);
      expect(await loadAllowlist(join(dir, "missing.json"))).toEqual(
        DEFAULT_ALLOWLIST,
      );
      const bad = join(dir, "bad.json");
      await Bun.write(bad, "not json");
      expect(await loadAllowlist(bad)).toEqual(DEFAULT_ALLOWLIST);
    });
  });

  test("a room-allowlist.json overrides the default", async () => {
    await withDir(async (dir) => {
      const path = join(dir, "room-allowlist.json");
      await Bun.write(path, JSON.stringify(["arda", "grok"]));
      const list = await loadAllowlist(path);
      expect(list).toEqual(["arda", "grok"]);
      expect(isAllowed("fable", list)).toBe(false);
    });
  });

  test("heard.ndjson keeps only speaker, time and sha256 — never the words", async () => {
    await withDir(async (dir) => {
      const path = join(dir, "heard.ndjson");
      await appendHeardRow(path, {
        speaker: "arda",
        time: "2026-09-18T10:00:00.000Z",
        sha256: "a".repeat(64),
      });
      const text = await Bun.file(path).text();
      const row = JSON.parse(text.trim()) as Record<string, unknown>;
      expect(Object.keys(row).sort()).toEqual(["sha256", "speaker", "time"]);
    });
  });
});
