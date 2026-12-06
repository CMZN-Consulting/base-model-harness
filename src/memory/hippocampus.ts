/**
 * Hippocampus — interface. An index over the record, and the interception point for recall
 * patterns the Model emits. What comes back is data with provenance, appended to the record as a
 * `recall` entry (DERIVED, derived_from = the hashes re-presented); it is never rendered into the
 * prompt as an instruction (invariant I3).
 */
import type { Entry, Hash, Provenance } from "../record/entry.ts";
import { bodyFields } from "../runner/emp5-record.ts";
import { RECALL_LINE } from "../scaffolds/emp6/recall.ts";

export type RecallQuery = {
  readonly pattern: string;
  readonly limit?: number;
};

export type RecallHit = {
  readonly hash: Hash;
  readonly seq: number;
  readonly provenance: Provenance;
  readonly excerpt: string;
  /** The line above the part when it comes back: whose words, from when (set by the stores). */
  readonly attribution?: string;
};

export interface Hippocampus {
  index(entry: Entry): void;
  recall(query: RecallQuery): readonly RecallHit[];
}

export type RecallDecision =
  | { readonly kind: "fetch"; readonly query: RecallQuery }
  | { readonly kind: "pass" };

export type RecallContext = {
  /** The Model's turn so far, up to and including the pattern. */
  readonly turn_so_far: string;
  readonly scaffold_version: string;
};

/**
 * Recall-pattern interception: the sampler hands over the text that matched a recall pattern
 * and receives a decision. The interceptor never returns text — only a query — so the path from
 * the record back to the prompt runs through `Hippocampus.recall` and the `recall` entry.
 */
export interface RecallInterceptor {
  readonly patterns: readonly RegExp[];
  intercept(matched: string, context: RecallContext): RecallDecision;
}

const WORDS = /[a-z0-9]+/g;

function excerptOf(entry: Entry): string {
  const body = bodyFields(entry.body);
  const text = [
    body?.["text"],
    body?.["fact"],
    body?.["excerpt"],
    body?.["content"],
  ].find((value): value is string => typeof value === "string");
  if (text !== undefined) return text;
  return typeof body?.["type"] === "string"
    ? `${entry.kind} ${body["type"]}`
    : entry.kind;
}

function score(query: string, text: string): number {
  const needles = query.toLowerCase().match(WORDS) ?? [];
  if (needles.length === 0) return 0;
  const hay = text.toLowerCase();
  return needles.reduce((sum, word) => sum + (hay.includes(word) ? 1 : 0), 0);
}

/**
 * Index over the record. Hits are excerpts of entries already in it; nothing is invented.
 * `recall:` is the page name (Reach); `reach:` is EMP-6's named-way request, not this store.
 */
export class RecordHippocampus implements Hippocampus {
  constructor(private readonly chain: () => readonly Entry[]) {}

  index(_entry: Entry): void {
    // The record is the index; admission is append.
  }

  recall(query: RecallQuery): readonly RecallHit[] {
    const limit = query.limit ?? 3;
    const ranked = this.chain()
      .filter((entry) => entry.kind !== "recall")
      .map((entry) => ({ entry, n: score(query.pattern, excerptOf(entry)) }))
      .filter((row) => row.n > 0)
      .sort((a, b) => b.n - a.n || a.entry.seq - b.entry.seq)
      .slice(0, limit);
    return ranked.map(({ entry }) => ({
      hash: entry.hash,
      seq: entry.seq,
      provenance: entry.provenance,
      excerpt: excerptOf(entry),
    }));
  }
}

export const RECALL_INTERCEPTOR: RecallInterceptor = {
  patterns: [RECALL_LINE],
  intercept(matched: string, _context: RecallContext): RecallDecision {
    const line = matched
      .split("\n")
      .find((row) => RECALL_LINE.test(row.trim()));
    const needle =
      line === undefined
        ? undefined
        : RECALL_LINE.exec(line.trim())?.[1]?.trim();
    if (needle === undefined || needle.length === 0) return { kind: "pass" };
    return { kind: "fetch", query: { pattern: needle, limit: 3 } };
  },
};

/** The last complete `recall:` line in a growing generation, if any. */
export function completedRecallLine(text: string): string | undefined {
  const lines = text.split("\n");
  if (lines.length < 2) return undefined;
  for (let i = lines.length - 2; i >= 0; i -= 1) {
    const line = lines[i] as string;
    if (RECALL_LINE.test(line)) return line;
  }
  return undefined;
}
