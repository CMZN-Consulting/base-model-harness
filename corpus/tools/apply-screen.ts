import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { INDEX_PATH, PRISMA_DIR, SCREEN_DIR } from "./desk-paths.ts";
import { CORPUS_ROOT } from "./hash-manifest.ts";
import { readIndex, writeIndex } from "./index-io.ts";
import { buildPrisma } from "./prisma.ts";
import { applyDualScreen, parseScreenVote } from "./screen.ts";
import type { IndexRow, ScreenVote } from "./schema.ts";

export type VoteLine = {
  readonly id: string;
  readonly decision: "include" | "exclude" | "unsure";
  readonly claim: string | null;
  readonly reason: string | null;
  readonly note: string;
};

export function parseVoteLine(raw: unknown): { id: string; vote: ScreenVote } {
  if (typeof raw !== "object" || raw === null)
    throw new Error("vote line is not an object");
  const row = raw as Record<string, unknown>;
  const id = row["id"];
  if (typeof id !== "string" || id.length === 0)
    throw new Error("vote line missing id");
  return { id, vote: parseScreenVote(raw) };
}

export function parseVoteFile(text: string): Map<string, ScreenVote> {
  const out = new Map<string, ScreenVote>();
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) continue;
    const parsed = parseVoteLine(JSON.parse(line) as unknown);
    out.set(parsed.id, parsed.vote);
  }
  return out;
}

export function mergeVoteMaps(
  maps: readonly Map<string, ScreenVote>[],
): Map<string, ScreenVote> {
  const out = new Map<string, ScreenVote>();
  for (const map of maps) {
    for (const [id, vote] of map) out.set(id, vote);
  }
  return out;
}

export function applyVotes(
  rows: readonly IndexRow[],
  votesA: ReadonlyMap<string, ScreenVote>,
  votesB: ReadonlyMap<string, ScreenVote>,
  force = false,
): { rows: IndexRow[]; applied: number; skipped: number } {
  let applied = 0;
  let skipped = 0;
  const next = rows.map((row) => {
    const a = votesA.get(row.id);
    const b = votesB.get(row.id);
    if (a === undefined || b === undefined) return row;
    if (!force && row.screen_a !== null && row.screen_b !== null) {
      skipped += 1;
      return row;
    }
    applied += 1;
    return applyDualScreen(row, a, b, row.human);
  });
  return { rows: next, applied, skipped };
}

async function loadVoteDir(dir: string): Promise<Map<string, ScreenVote>> {
  const maps: Map<string, ScreenVote>[] = [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return new Map();
  }
  for (const name of names.sort()) {
    if (!name.endsWith(".jsonl")) continue;
    maps.push(parseVoteFile(await readFile(join(dir, name), "utf8")));
  }
  return mergeVoteMaps(maps);
}

if (import.meta.main) {
  const force = process.argv.includes("--force");
  const indexPath = INDEX_PATH;
  const rows = await readIndex(indexPath);
  const votesA = await loadVoteDir(join(SCREEN_DIR, "votes", "A"));
  const votesB = await loadVoteDir(join(SCREEN_DIR, "votes", "B"));
  const result = applyVotes(rows, votesA, votesB, force);
  await writeIndex(indexPath, result.rows);
  await mkdir(PRISMA_DIR, { recursive: true });
  const table = buildPrisma(result.rows, "wave-1");
  await writeFile(
    join(CORPUS_ROOT, "prisma", "wave-1.json"),
    `${JSON.stringify(table, null, 2)}\n`,
  );
  console.log(
    JSON.stringify({
      votes_a: votesA.size,
      votes_b: votesB.size,
      applied: result.applied,
      skipped: result.skipped,
      pending: table.pending,
      include: table.include,
      exclude: table.exclude,
      dual_agree: table.dual_agree,
      dual_disagree: table.dual_disagree,
      awaiting_human: table.awaiting_human,
    }),
  );
}
