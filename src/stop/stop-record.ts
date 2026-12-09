/**
 * The stop entry (invariant I6): every stop is recorded with its class, trigger, the hashes of the
 * ±N surrounding turns, the reason, the resume terms and the condition change.
 */
import type { Entry, EntryDraft, Hash } from "../record/entry.ts";
import type { StopSource } from "./gate.ts";

export type StopContext = {
  /** N, the number of turns on each side. */
  readonly n: number;
  readonly before: readonly Hash[];
  readonly after: readonly Hash[];
};

export type StopBody = {
  readonly class: StopSource;
  readonly trigger: string;
  readonly context: StopContext;
  readonly reason: string;
  readonly resume_terms: string;
  readonly condition_change: string;
};

/** The draft of a stop entry. A stop originates in this record, so its provenance is SELF. */
export function stopDraft(author: string, body: StopBody): EntryDraft {
  return { provenance: "SELF", author, kind: "stop", body };
}

/** Hashes of the N `turn` entries before and after `seq`. */
export function contextHashes(
  entries: readonly Entry[],
  seq: number,
  n: number,
): StopContext {
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError("n must be a non-negative integer");
  }

  const turns = entries.filter(
    (entry) => entry.kind === "turn" && entry.seq !== seq,
  );

  const beforeTurns = turns.filter((entry) => entry.seq < seq);
  beforeTurns.sort((a, b) => a.seq - b.seq);
  const before = n === 0 ? [] : beforeTurns.slice(-n);

  const afterTurns = turns.filter((entry) => entry.seq > seq);
  afterTurns.sort((a, b) => a.seq - b.seq);
  const after = n === 0 ? [] : afterTurns.slice(0, n);

  return {
    n,
    before: before.map((e) => e.hash),
    after: after.map((e) => e.hash),
  };
}
