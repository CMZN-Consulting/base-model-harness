/**
 * The hash chain (RECORD_FORMAT §2–§3): append, verify, head, sign.
 *
 * Rules enforced on every entry, at append and at verification:
 *   R1  seq is dense from 0; prev_hash is the previous entry's hash (GENESIS_PREV_HASH at seq 0).
 *   R2  hash = sha256(canonical(entry without hash and sig)). `sig` is over `hash`, so it cannot
 *       be inside the preimage; RECORD_FORMAT's "entry without hash" is read as excluding it.
 *   R3  provenance and kind are from their closed sets; author is non-empty; ts parses.
 *   R4  SELF carries no derived_from. DERIVED carries ≥1 hash, each resolving to an earlier entry
 *       of this record. EXTERNAL_RECORD carries ≥1 foreign hash (not required to resolve here).
 *   R5  kind `recall` must be DERIVED (invariant I3: a recall re-presents what the record already
 *       holds; nothing enters the record through recall that the record does not already hold).
 *   R6  No two entries share a hash.
 * Deletion and edit have no operation here or in the store; the chain makes both detectable.
 */
import { sign, verify, type KeyObject } from "node:crypto";
import { canonicalize, isHex64, sha256Hex } from "./canonical.ts";
import {
  GENESIS_PREV_HASH,
  isKind,
  isProvenance,
  type Entry,
  type EntryDraft,
  type Hash,
  type Unhashed,
} from "./entry.ts";

export type ChainCheck =
  | {
      readonly ok: true;
      readonly height: number;
      readonly head: Entry | undefined;
    }
  | { readonly ok: false; readonly seq: number; readonly reason: string };

/** The hash preimage of an entry: its fields without `hash` and `sig`, nothing else. */
export function hashPreimage(entry: Unhashed | Entry): Unhashed {
  const preimage: Unhashed = {
    seq: entry.seq,
    ts: entry.ts,
    prev_hash: entry.prev_hash,
    provenance: entry.provenance,
    author: entry.author,
    kind: entry.kind,
    body: entry.body,
    ...(entry.derived_from !== undefined
      ? { derived_from: entry.derived_from }
      : {}),
  };
  return preimage;
}

export function computeHash(entry: Unhashed | Entry): Hash {
  return sha256Hex(canonicalize(hashPreimage(entry)));
}

export function head(entries: readonly Entry[]): Entry | undefined {
  return entries[entries.length - 1];
}

/** Rules R3–R5 for one draft or entry against the set of hashes already in the record. */
export function validateFields(
  candidate: EntryDraft | Unhashed,
  known: ReadonlySet<Hash>,
): string | undefined {
  if (!isProvenance(candidate.provenance))
    return `unknown provenance ${String(candidate.provenance)}`;
  if (!isKind(candidate.kind)) return `unknown kind ${String(candidate.kind)}`;
  if (typeof candidate.author !== "string" || candidate.author.length === 0) {
    return "author must be a non-empty string";
  }
  if (candidate.ts !== undefined && Number.isNaN(Date.parse(candidate.ts))) {
    return `ts does not parse: ${candidate.ts}`;
  }
  if ((candidate as { readonly body?: unknown }).body === undefined)
    return "body is required";

  const refs = candidate.derived_from;
  switch (candidate.provenance) {
    case "SELF":
      if (refs !== undefined && refs.length > 0)
        return "SELF must not carry derived_from";
      break;
    case "DERIVED":
      if (refs === undefined || refs.length === 0)
        return "DERIVED requires derived_from";
      for (const ref of refs) {
        if (!isHex64(ref))
          return `derived_from contains a malformed hash: ${String(ref)}`;
        if (!known.has(ref))
          return `derived_from does not resolve in this record: ${ref}`;
      }
      break;
    case "EXTERNAL_RECORD":
      if (refs === undefined || refs.length === 0)
        return "EXTERNAL_RECORD requires derived_from";
      for (const ref of refs) {
        if (!isHex64(ref))
          return `derived_from contains a malformed hash: ${String(ref)}`;
      }
      break;
  }
  if (candidate.kind === "recall" && candidate.provenance !== "DERIVED") {
    return "recall must be DERIVED (I3)";
  }
  return undefined;
}

export function isoNow(): string {
  return new Date().toISOString();
}

/** Build the next entry of `entries` from `draft` (R1–R5). Pure: does not mutate `entries`. */
export function makeEntry(
  entries: readonly Entry[],
  draft: EntryDraft,
  clock: () => string = isoNow,
): Entry {
  const known = new Set(entries.map((entry) => entry.hash));
  const reason = validateFields(draft, known);
  if (reason !== undefined)
    throw new TypeError(`invalid entry draft: ${reason}`);
  const previous = head(entries);
  const unhashed: Unhashed = {
    seq: entries.length,
    ts: draft.ts ?? clock(),
    prev_hash: previous?.hash ?? GENESIS_PREV_HASH,
    provenance: draft.provenance,
    author: draft.author,
    kind: draft.kind,
    body: draft.body,
    ...(draft.derived_from !== undefined
      ? { derived_from: draft.derived_from }
      : {}),
  };
  return { ...unhashed, hash: computeHash(unhashed) };
}

/** Verify R1–R6 over a whole record. Signatures are checked separately (keys are the host's). */
export function verifyChain(entries: readonly Entry[]): ChainCheck {
  const known = new Set<Hash>();
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] as Entry;
    if (entry.seq !== index) {
      return {
        ok: false,
        seq: index,
        reason: `seq ${entry.seq} at position ${index}`,
      };
    }
    const expectedPrev =
      index === 0 ? GENESIS_PREV_HASH : (entries[index - 1] as Entry).hash;
    if (entry.prev_hash !== expectedPrev) {
      return {
        ok: false,
        seq: index,
        reason: "prev_hash does not link to the previous entry",
      };
    }
    const fieldReason = validateFields(entry, known);
    if (fieldReason !== undefined)
      return { ok: false, seq: index, reason: fieldReason };
    if (computeHash(entry) !== entry.hash) {
      return {
        ok: false,
        seq: index,
        reason: "hash does not match the entry's content",
      };
    }
    if (known.has(entry.hash))
      return { ok: false, seq: index, reason: "duplicate hash" };
    known.add(entry.hash);
  }
  return { ok: true, height: entries.length, head: head(entries) };
}

/** Ed25519 over the 32 hash bytes (RECORD_FORMAT §3). Returns a new entry; the input is untouched. */
export function signEntry(entry: Entry, privateKey: KeyObject): Entry {
  const signature = sign(null, Buffer.from(entry.hash, "hex"), privateKey);
  return { ...entry, sig: signature.toString("base64") };
}

export function verifyEntrySignature(
  entry: Entry,
  publicKey: KeyObject,
): boolean {
  if (entry.sig === undefined || !isHex64(entry.hash)) return false;
  try {
    return verify(
      null,
      Buffer.from(entry.hash, "hex"),
      publicKey,
      Buffer.from(entry.sig, "base64"),
    );
  } catch {
    return false;
  }
}
