/**
 * The stop entry (invariant I6): every stop is recorded with its class, trigger, the hashes of the
 * ±N surrounding turns, the reason, the resume terms and the condition change.
 */
import { notImplemented } from "../errors.ts";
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
  _entries: readonly Entry[],
  _seq: number,
  _n: number,
): StopContext {
  return notImplemented("stop/stop-record.contextHashes");
}
