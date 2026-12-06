/**
 * Entry types per covenant RECORD_FORMAT §1:
 *   {seq, ts, prev_hash, hash, provenance: SELF | DERIVED | EXTERNAL_RECORD, derived_from?, author,
 *    kind: turn | recall | stop | consolidation | night_q | night_a | strip_log | moderation | tombstone
 *          | experiment (not in the covenant's set; see KINDS),
 *    body, sig?}
 */
import { isHex64, type JsonValue } from "./canonical.ts";

export const PROVENANCES = ["SELF", "DERIVED", "EXTERNAL_RECORD"] as const;
export type Provenance = (typeof PROVENANCES)[number];

export const KINDS = [
  "turn",
  "recall",
  "stop",
  "consolidation",
  "night_q",
  "night_a",
  "strip_log",
  "moderation",
  "tombstone",
  // Not in covenant RECORD_FORMAT §1: an experiment's run and pre-registration entries. Pending
  // confirmation at review; the divergence is local to this line.
  "experiment",
] as const;
export type EntryKind = (typeof KINDS)[number];

/** SHA-256 as 64 lowercase hex characters. */
export type Hash = string;

/** `prev_hash` of the first entry (seq 0). */
export const GENESIS_PREV_HASH: Hash = "0".repeat(64);

/** What a writer supplies. seq, prev_hash and hash are computed by the chain; ts defaults to now. */
export type EntryDraft = {
  readonly ts?: string;
  readonly provenance: Provenance;
  /**
   * Hashes of the entries this one derives from. Required and locally resolvable for DERIVED;
   * required (foreign hashes) for EXTERNAL_RECORD; absent for SELF. Hashes rather than seqs so
   * that a reference survives export and stays unambiguous across records.
   */
  readonly derived_from?: readonly Hash[];
  readonly author: string;
  readonly kind: EntryKind;
  readonly body: JsonValue;
};

/** The hash preimage: every field of an entry except `hash` and `sig`. */
export type Unhashed = {
  readonly seq: number;
  /** ISO 8601, UTC. */
  readonly ts: string;
  readonly prev_hash: Hash;
  readonly provenance: Provenance;
  readonly derived_from?: readonly Hash[];
  readonly author: string;
  readonly kind: EntryKind;
  readonly body: JsonValue;
};

export type Entry = Unhashed & {
  readonly hash: Hash;
  /** Ed25519 over the 32 hash bytes, base64 (RECORD_FORMAT §3). */
  readonly sig?: string;
};

export function isProvenance(value: unknown): value is Provenance {
  return (
    typeof value === "string" &&
    (PROVENANCES as readonly string[]).includes(value)
  );
}

export function isKind(value: unknown): value is EntryKind {
  return (
    typeof value === "string" && (KINDS as readonly string[]).includes(value)
  );
}

/** The only top-level fields an entry has. Any other field would sit outside the hash preimage. */
export const ENTRY_FIELDS: ReadonlySet<string> = new Set([
  "seq",
  "ts",
  "prev_hash",
  "hash",
  "provenance",
  "derived_from",
  "author",
  "kind",
  "body",
  "sig",
]);

/** Structural check of a parsed NDJSON line. Chain validity is checked by `verifyChain`. */
export function isEntryShape(value: unknown): value is Entry {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const candidate = value as Record<string, unknown>;
  if (Object.keys(candidate).some((key) => !ENTRY_FIELDS.has(key)))
    return false;
  if (!Number.isInteger(candidate["seq"]) || (candidate["seq"] as number) < 0)
    return false;
  if (typeof candidate["ts"] !== "string") return false;
  if (!isHex64(candidate["prev_hash"]) || !isHex64(candidate["hash"]))
    return false;
  if (!isProvenance(candidate["provenance"]) || !isKind(candidate["kind"]))
    return false;
  if (typeof candidate["author"] !== "string") return false;
  if (!("body" in candidate) || candidate["body"] === undefined) return false;
  const derived = candidate["derived_from"];
  if (
    derived !== undefined &&
    !(Array.isArray(derived) && derived.every(isHex64))
  )
    return false;
  const sig = candidate["sig"];
  if (sig !== undefined && typeof sig !== "string") return false;
  return true;
}
