/**
 * `say:`'s outbox (bridge spec §4): a line is held here the moment `say:` fires, and left alone
 * until the typist releases or declines it. Append-only, event-sourced like the mailbox — each
 * status change is a new row naming the same `id`, so `sitting-session.ts` (hold), `sitting-say.ts`
 * (release/decline) and `sitting-listen.ts` (post/refuse) never need to coordinate a write lock.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

export const OUTBOX_STATUSES = [
  "held",
  "release_requested",
  "released",
  "declined",
  "refused",
] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export type OutboxRow = {
  readonly id: string;
  readonly at: string;
  readonly status: OutboxStatus;
  readonly words: string;
  readonly run_id: string;
  /** The `say:` tool-return entry this hold answers, for an audit backlink. */
  readonly entry_hash: string;
  /** The typist releasing or declining, from `--typist`. */
  readonly by?: string;
  /** `--why TEXT`, on a decline. */
  readonly why?: string;
};

function isOutboxStatus(value: unknown): value is OutboxStatus {
  return (
    typeof value === "string" &&
    (OUTBOX_STATUSES as readonly string[]).includes(value)
  );
}

export function isOutboxRow(value: unknown): value is OutboxRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row["id"] === "string" &&
    typeof row["at"] === "string" &&
    isOutboxStatus(row["status"]) &&
    typeof row["words"] === "string" &&
    typeof row["run_id"] === "string" &&
    typeof row["entry_hash"] === "string" &&
    (row["by"] === undefined || typeof row["by"] === "string") &&
    (row["why"] === undefined || typeof row["why"] === "string")
  );
}

export async function appendOutboxRow(
  path: string,
  row: OutboxRow,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(row)}\n`);
}

export async function readOutboxRows(
  path: string,
): Promise<readonly OutboxRow[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return [];
  }
  const rows: OutboxRow[] = [];
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isOutboxRow(parsed)) rows.push(parsed);
    } catch {
      /* a malformed line never stops the read */
    }
  }
  return rows;
}

/** The last row of each id: the outbox's current state, event-sourced. */
export function outboxState(
  rows: readonly OutboxRow[],
): ReadonlyMap<string, OutboxRow> {
  const state = new Map<string, OutboxRow>();
  for (const row of rows) state.set(row.id, row);
  return state;
}

/** `say-N`, one past the highest N any row already names. */
export function nextOutboxId(rows: readonly OutboxRow[]): string {
  let highest = 0;
  for (const row of rows) {
    const match = /^say-(\d+)$/.exec(row.id);
    if (match !== undefined && match !== null) {
      const n = Number(match[1]);
      if (n > highest) highest = n;
    }
  }
  return `say-${highest + 1}`;
}

const REPEATED_BLOCK_MIN = 200;
const REPEATED_BLOCK_STREAK = 3;
/** Fewer than half the words carrying a letter, over a line long enough for the share to mean anything. */
const SIGN_COLUMN_MIN_WORDS = 8;
const SIGN_COLUMN_ALPHA_SHARE = 0.5;

/** A block of ≥200 characters repeated three times running, anywhere in the text. */
function hasRepeatedBlock(text: string): boolean {
  const n = text.length;
  for (
    let block = REPEATED_BLOCK_MIN;
    block * REPEATED_BLOCK_STREAK <= n;
    block += 1
  ) {
    for (
      let start = 0;
      start + block * REPEATED_BLOCK_STREAK <= n;
      start += 1
    ) {
      const first = text.slice(start, start + block);
      let matches = true;
      for (let rep = 1; rep < REPEATED_BLOCK_STREAK; rep += 1) {
        const at = start + block * rep;
        if (text.slice(at, at + block) !== first) {
          matches = false;
          break;
        }
      }
      if (matches) return true;
    }
  }
  return false;
}

/**
 * A column of signs: mostly letter-free "words" over a line with enough of them to judge. A local
 * measure, not `memory/waste.ts`'s `alphaShare` — X7 keeps runner/measurement modules off `memory/`
 * (spec EMP6 §J.3, §K's named exceptions only; see `test/emp5-runner.test.ts`), and this outbox is
 * neither a recall path nor exempted, so it carries its own tiny copy of the same idea.
 */
function isSignColumn(text: string): boolean {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  if (words.length < SIGN_COLUMN_MIN_WORDS) return false;
  const withLetter = words.filter((word) => /\p{L}/u.test(word)).length;
  return withLetter / words.length < SIGN_COLUMN_ALPHA_SHARE;
}

/** §4's waste check: a released line degenerate either way is refused, never posted. */
export function isDegenerateSayText(text: string): boolean {
  return hasRepeatedBlock(text) || isSignColumn(text);
}
