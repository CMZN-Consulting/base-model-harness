/**
 * Recall policy — types only. Nothing in this file computes anything.
 *
 * Decision 18 (2026-09-17): recall is lexical only — BM25 over an inverted index built from the
 * record. No embedding model takes part, and neither do the Model's own hidden states, so a
 * recall is a pure function of (record, query, policy). The index is derived from the NDJSON, can
 * be rebuilt from it at any time, and is never authoritative. The burn-in cache is a separate
 * object.
 *
 * Decision 19 (2026-09-17): a `recall` entry carries `body.policy = {version, hash}`. The
 * tokenizer is deterministic and versioned, the BM25 parameters are fixed inside the policy, the
 * result is the top `k`, and ties are broken by `seq` ascending. The policy hash is the sha256,
 * in lowercase hex, of the policy object in canonical form v1.
 *
 * These are the policy-side shapes. `RecallQuery` and `RecallHit` are also the names of the
 * interception-side shapes in `hippocampus.ts`; the two pairs are not joined here.
 */
import type { Hash } from "../record/entry.ts";

/** A deterministic tokenizer, named by version so that a policy hash pins it. */
export type TokenizerSpec = {
  readonly version: string;
};

/** Everything that, together with the record and the query, determines a recall result. */
export type RecallPolicy = {
  readonly version: string;
  readonly tokenizer: TokenizerSpec;
  /** BM25 term-frequency saturation. */
  readonly k1: number;
  /** BM25 length normalisation. */
  readonly b: number;
  /** How many hits a recall returns. */
  readonly k: number;
};

export type RecallQuery = {
  readonly text: string;
  /** The record position the query is asked at, so the same recall can be replayed. */
  readonly at_seq: number;
};

export type RecallHit = {
  /** Hash of the entry re-presented. */
  readonly hash: Hash;
  readonly seq: number;
  readonly score: number;
};

export type RecallResult = {
  /** Ordered by `score` descending, then `seq` ascending. */
  readonly hits: readonly RecallHit[];
  /** What the `recall` entry records as `body.policy`. */
  readonly policy: {
    readonly version: string;
    readonly hash: string;
  };
};
