/**
 * Burn-in cache — interface. The weekly window of the record that is held close to the sampler
 * (the material a consolidation is written from). Interfaces only; the window arithmetic and the
 * eviction policy are implemented after review.
 */
import type { Entry, Hash } from "../record/entry.ts";

export const BURN_IN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type BurnInWindow = {
  /** ISO 8601, inclusive. */
  readonly start: string;
  /** ISO 8601, exclusive. */
  readonly end: string;
};

export interface BurnInCache {
  window(): BurnInWindow;
  /** Entries in the window, in seq order. */
  entries(): readonly Entry[];
  contains(hash: Hash): boolean;
  /** Admit an entry appended to the record; entries outside the window are not admitted. */
  admit(entry: Entry): boolean;
  /** Advance the window to end at `now`; returns the entries that left it (rollover input). */
  roll(now: string): readonly Entry[];
}
