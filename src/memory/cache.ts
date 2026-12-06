/**
 * Burn-in cache. The weekly rolling window of the record held close to the sampler (the material
 * a consolidation is written from). Long-time burn-in — the room letter, n_keep — is not this window.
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

/** The weekly rolling window: seven days ending at `end` (exclusive). */
export function windowEndingAt(end: string): BurnInWindow {
  const endMs = Date.parse(end);
  if (Number.isNaN(endMs))
    throw new TypeError(`burn-in window end does not parse: ${end}`);
  return { start: new Date(endMs - BURN_IN_WINDOW_MS).toISOString(), end };
}

function inWindow(entry: Entry, window: BurnInWindow): boolean {
  return entry.ts >= window.start && entry.ts < window.end;
}

/** In-memory weekly burn-in. Long-time burn-in is the room letter at n_keep, not this window. */
export class RollingBurnInCache implements BurnInCache {
  private held: Entry[];
  private span: BurnInWindow;

  constructor(end: string, seed: readonly Entry[] = []) {
    this.span = windowEndingAt(end);
    this.held = seed.filter((entry) => inWindow(entry, this.span));
  }

  window(): BurnInWindow {
    return this.span;
  }

  entries(): readonly Entry[] {
    return this.held.slice();
  }

  contains(hash: Hash): boolean {
    return this.held.some((entry) => entry.hash === hash);
  }

  admit(entry: Entry): boolean {
    if (!inWindow(entry, this.span) || this.contains(entry.hash)) return false;
    this.held = [...this.held, entry].sort((a, b) => a.seq - b.seq);
    return true;
  }

  roll(now: string): readonly Entry[] {
    const next = windowEndingAt(now);
    const left = this.held.filter((entry) => entry.ts < next.start);
    this.held = this.held.filter((entry) => inWindow(entry, next));
    this.span = next;
    return left;
  }
}
