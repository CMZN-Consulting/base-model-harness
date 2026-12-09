/**
 * Recall policy — policy types, canonical policy stamping and verification (Decision 19 / I4),
 * deterministic lexical BM25 v1 over an inverted index (Decision 18), and policy disclosure.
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
import {
  canonicalize,
  isHex64,
  sha256Hex,
  type JsonValue,
} from "../record/canonical.ts";
import type { Entry, EntryDraft, EntryKind, Hash } from "../record/entry.ts";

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

/** Stamp carried on `body.policy` pinning version and canonical hash. */
export type PolicyStamp = {
  readonly version: string;
  readonly hash: Hash;
};

/**
 * Substring recall policy describing RecordHippocampus's live scoring in hippocampus.ts:
 * query terms match via substring inclusion (hay.includes(needle)); duplicate needles in query
 * each contribute +1. Default limit is 3.
 */
export type SubstringRecallPolicy = {
  readonly version: string;
  readonly tokenizer: TokenizerSpec;
  readonly scoring: "substring-count";
  readonly k: number;
};

export const SUBSTRING_POLICY_V0: SubstringRecallPolicy = {
  version: "substring/0",
  tokenizer: { version: "ascii-alnum-lower/1" },
  scoring: "substring-count",
  k: 3,
};

/** Canonical hash of a recall policy (canonical form v1 sha256). */
export function policyHash(policy: RecallPolicy | SubstringRecallPolicy): Hash {
  return sha256Hex(canonicalize(policy as unknown as JsonValue));
}

/** Construct a PolicyStamp for a given policy. */
export function stampOf(
  policy: RecallPolicy | SubstringRecallPolicy,
): PolicyStamp {
  return {
    version: policy.version,
    hash: policyHash(policy),
  };
}

/** True when value is a non-null object with non-empty string version and 64-char hex hash. */
export function isPolicyStamp(value: unknown): value is PolicyStamp {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj["version"] === "string" &&
    obj["version"].length > 0 &&
    isHex64(obj["hash"])
  );
}

/** Verify that an entry carries a valid PolicyStamp, matching known policies if supplied. */
export function verifyRecallPolicyStamp(
  entry: Entry,
  knownPolicies?: readonly (RecallPolicy | SubstringRecallPolicy)[],
):
  | { readonly ok: true; readonly stamp: PolicyStamp }
  | { readonly ok: false; readonly reason: string } {
  if (entry.kind !== "recall") {
    return {
      ok: false,
      reason: `entry kind is "${String(entry.kind)}", expected "recall"`,
    };
  }
  if (
    typeof entry.body !== "object" ||
    entry.body === null ||
    Array.isArray(entry.body)
  ) {
    return { ok: false, reason: "entry body is not a plain object" };
  }
  const body = entry.body as Record<string, unknown>;
  if (!("policy" in body)) {
    return { ok: false, reason: "entry body does not carry a policy stamp" };
  }
  if (!isPolicyStamp(body["policy"])) {
    return {
      ok: false,
      reason: "entry body.policy is not a valid PolicyStamp",
    };
  }
  const stamp = body["policy"];
  if (knownPolicies !== undefined) {
    const matched = knownPolicies.find((p) => p.version === stamp.version);
    if (matched === undefined) {
      return {
        ok: false,
        reason: `unknown policy version "${stamp.version}"`,
      };
    }
    const expected = policyHash(matched);
    if (stamp.hash !== expected) {
      return {
        ok: false,
        reason: `policy hash mismatch for version "${stamp.version}": expected ${expected}, got ${stamp.hash}`,
      };
    }
  }
  return { ok: true, stamp };
}

/** H2: Decision 18/19 deterministic lexical BM25 policy v1. */
export const BM25_POLICY_V1: RecallPolicy = {
  version: "bm25/1",
  tokenizer: { version: "ascii-alnum-lower/1" },
  k1: 1.5,
  b: 0.75,
  k: 3,
};

/** Deterministic lowercase ASCII [a-z0-9]+ tokenization. */
export function tokenizeV1(text: string): readonly string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function excerptOf(entry: Entry): string {
  const body =
    typeof entry.body === "object" &&
    entry.body !== null &&
    !Array.isArray(entry.body)
      ? (entry.body as Record<string, unknown>)
      : undefined;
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

type IndexedDoc = {
  readonly seq: number;
  readonly hash: Hash;
  readonly docLen: number;
};

type Posting = {
  readonly docIdx: number;
  readonly tf: number;
};

/**
 * Pure inverted index derived from entries, excluding kind === "recall".
 * Replay is exact at any at_seq (filters to seq <= query.at_seq).
 */
export class InvertedIndex {
  private readonly docs: readonly IndexedDoc[];
  private readonly postings: ReadonlyMap<string, readonly Posting[]>;

  constructor(entries: readonly Entry[]) {
    const docs: IndexedDoc[] = [];
    const postings = new Map<string, Posting[]>();
    for (const entry of entries) {
      if (entry.kind === "recall") continue;
      const text = excerptOf(entry);
      const tokens = tokenizeV1(text);
      const termFreqs = new Map<string, number>();
      for (const token of tokens) {
        termFreqs.set(token, (termFreqs.get(token) ?? 0) + 1);
      }
      const docIdx = docs.length;
      docs.push({
        seq: entry.seq,
        hash: entry.hash,
        docLen: tokens.length,
      });
      for (const [term, tf] of termFreqs) {
        let list = postings.get(term);
        if (list === undefined) {
          list = [];
          postings.set(term, list);
        }
        list.push({ docIdx, tf });
      }
    }
    this.docs = docs;
    this.postings = postings;
  }

  /**
   * Deterministic Okapi BM25 search over corpus entries visible at `query.at_seq`.
   * Non-negative BM25 IDF: Math.log(1 + (N - df + 0.5) / (df + 0.5)).
   * Ties broken by seq ascending; returns top policy.k hits.
   */
  search(
    query: RecallQuery,
    policy: RecallPolicy = BM25_POLICY_V1,
  ): RecallResult {
    const stamp = stampOf(policy);
    if (policy.k <= 0) {
      return { hits: [], policy: stamp };
    }
    let N = 0;
    let totalLen = 0;
    for (const doc of this.docs) {
      if (doc.seq <= query.at_seq) {
        N += 1;
        totalLen += doc.docLen;
      }
    }
    if (N === 0) {
      return { hits: [], policy: stamp };
    }

    const qTerms = tokenizeV1(query.text);
    if (qTerms.length === 0) {
      return { hits: [], policy: stamp };
    }

    const avgdl = totalLen / N;
    const scores = new Map<number, number>();
    const filteredPostings = new Map<string, readonly Posting[]>();

    for (const term of qTerms) {
      let matching = filteredPostings.get(term);
      if (matching === undefined) {
        const raw = this.postings.get(term);
        matching =
          raw === undefined
            ? []
            : raw.filter(
                (p) => (this.docs[p.docIdx] as IndexedDoc).seq <= query.at_seq,
              );
        filteredPostings.set(term, matching);
      }
      const df = matching.length;
      if (df === 0) continue;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      for (const { docIdx, tf } of matching) {
        const doc = this.docs[docIdx] as IndexedDoc;
        const lenNorm =
          avgdl > 0 ? 1 - policy.b + policy.b * (doc.docLen / avgdl) : 1;
        const denom = tf + policy.k1 * lenNorm;
        const delta = idf * ((tf * (policy.k1 + 1)) / denom);
        scores.set(docIdx, (scores.get(docIdx) ?? 0) + delta);
      }
    }

    const scored: { seq: number; hash: Hash; score: number }[] = [];
    for (const [docIdx, score] of scores) {
      if (score > 0) {
        const doc = this.docs[docIdx] as IndexedDoc;
        scored.push({ seq: doc.seq, hash: doc.hash, score });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.seq - b.seq);
    const hits: RecallHit[] = scored.slice(0, policy.k).map((row) => ({
      hash: row.hash,
      seq: row.seq,
      score: row.score,
    }));

    return { hits, policy: stamp };
  }
}

/** Convenience pure function building InvertedIndex and running search. */
export function recallBm25(
  entries: readonly Entry[],
  query: RecallQuery,
  policy: RecallPolicy = BM25_POLICY_V1,
): RecallResult {
  const index = new InvertedIndex(entries);
  return index.search(query, policy);
}

/**
 * Creates an EntryDraft disclosing the active recall policy (I4).
 * Uses kind "consolidation" from KINDS (provenance "SELF").
 */
export function recallDisclosureDraft(
  author: string,
  policy: RecallPolicy | SubstringRecallPolicy,
  scaffoldVersion: string,
  kind: EntryKind = "consolidation",
): EntryDraft {
  return {
    provenance: "SELF",
    author,
    kind,
    body: {
      type: "RECALL_POLICY_DISCLOSURE",
      scaffold_version: scaffoldVersion,
      policy: stampOf(policy),
      policy_spec: policy,
    },
  };
}
