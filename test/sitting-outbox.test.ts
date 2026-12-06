import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendOutboxRow,
  isDegenerateSayText,
  nextOutboxId,
  outboxState,
  readOutboxRows,
  type OutboxRow,
} from "../src/runner/sitting-outbox.ts";

async function withDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "sitting-outbox-"));
  try {
    await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const held = (id: string, words = "hello there"): OutboxRow => ({
  id,
  at: "2026-09-18T10:00:00.000Z",
  status: "held",
  words,
  run_id: "room-a-sitting-1",
  entry_hash: "a".repeat(64),
});

describe("the outbox: event-sourced, held until the typist acts", () => {
  test("the current state of an id is its last row", async () => {
    await withDir(async (dir) => {
      const path = join(dir, "outbox.ndjson");
      await appendOutboxRow(path, held("say-1"));
      await appendOutboxRow(path, {
        ...held("say-1"),
        status: "released",
        at: "2026-09-18T11:00:00.000Z",
        by: "arda",
      });
      const rows = await readOutboxRows(path);
      const state = outboxState(rows);
      expect(state.get("say-1")?.status).toBe("released");
      expect(rows).toHaveLength(2);
    });
  });

  test("ids number up from the highest say-N already seen", () => {
    expect(nextOutboxId([])).toBe("say-1");
    expect(nextOutboxId([held("say-1"), held("say-3")])).toBe("say-4");
  });

  test("the waste check: a repeated block, a column of signs, and ordinary short text", () => {
    const block = "x".repeat(200);
    expect(isDegenerateSayText(block + block + block)).toBe(true);
    expect(
      isDegenerateSayText(Array.from({ length: 40 }, () => "!!!").join(" ")),
    ).toBe(true);
    expect(
      isDegenerateSayText("a short, ordinary line for the common room"),
    ).toBe(false);
  });

  test("a malformed line never stops the read; a missing file reads as empty", async () => {
    await withDir(async (dir) => {
      const path = join(dir, "outbox.ndjson");
      await appendOutboxRow(path, held("say-1"));
      await Bun.write(path, `${await Bun.file(path).text()}not json\n`);
      const rows = await readOutboxRows(path);
      expect(rows).toHaveLength(1);
      expect(await readOutboxRows(join(dir, "missing.ndjson"))).toEqual([]);
    });
  });
});
