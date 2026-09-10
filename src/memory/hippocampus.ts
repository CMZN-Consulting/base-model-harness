/**
 * Hippocampus — interface. An index over the record, and the interception point for recall
 * patterns the Model emits. What comes back is data with provenance, appended to the record as a
 * `recall` entry (DERIVED, derived_from = the hashes re-presented); it is never rendered into the
 * prompt as an instruction (invariant I3).
 */
import type { Entry, Hash, Provenance } from "../record/entry.ts";

export type RecallQuery = {
  readonly pattern: string;
  readonly limit?: number;
};

export type RecallHit = {
  readonly hash: Hash;
  readonly seq: number;
  readonly provenance: Provenance;
  readonly excerpt: string;
};

export interface Hippocampus {
  index(entry: Entry): void;
  recall(query: RecallQuery): readonly RecallHit[];
}

export type RecallDecision =
  { readonly kind: "fetch"; readonly query: RecallQuery } | { readonly kind: "pass" };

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
