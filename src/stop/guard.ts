/**
 * Stop-loop guard (invariant I10) in level and derivative form, and the 24-hour human-review
 * clock for classifier stops.
 *
 * Over a window W ending at `now`:
 *   level      = number of stops in (now − W, now]
 *   previous   = number of stops in (now − 2W, now − W]
 *   derivative = level − previous
 * The guard trips when level exceeds `levelMax` (level form) or when derivative exceeds
 * `derivativeMax` (derivative form). The derivative form catches a loop that is accelerating
 * before it reaches the level ceiling. A trip is a hold, to be reviewed by a human (I10).
 */

export const REVIEW_WINDOW_MS = 24 * 60 * 60 * 1000;

export type GuardConfig = {
  readonly windowMs: number;
  readonly levelMax: number;
  readonly derivativeMax: number;
};

export type GuardForm = "level" | "derivative";

export type GuardVerdict = {
  readonly trip: boolean;
  readonly forms: readonly GuardForm[];
  readonly level: number;
  readonly previous: number;
  readonly derivative: number;
};

function countIn(
  times: readonly number[],
  afterExclusive: number,
  untilInclusive: number,
): number {
  let count = 0;
  for (const time of times)
    if (time > afterExclusive && time <= untilInclusive) count += 1;
  return count;
}

/** Evaluate the guard over the stop timestamps (ms) of one class of stop — typically the classifier's. */
export function evaluateStopLoop(
  stopTimesMs: readonly number[],
  nowMs: number,
  config: GuardConfig,
): GuardVerdict {
  if (!(config.windowMs > 0)) throw new RangeError("windowMs must be positive");
  const level = countIn(stopTimesMs, nowMs - config.windowMs, nowMs);
  const previous = countIn(
    stopTimesMs,
    nowMs - 2 * config.windowMs,
    nowMs - config.windowMs,
  );
  const derivative = level - previous;
  const forms: GuardForm[] = [];
  if (level > config.levelMax) forms.push("level");
  if (derivative > config.derivativeMax) forms.push("derivative");
  return { trip: forms.length > 0, forms, level, previous, derivative };
}

/** When a classifier stop must have been reviewed by a human (I10). */
export function reviewDeadline(stopTsMs: number): number {
  return stopTsMs + REVIEW_WINDOW_MS;
}

export function isReviewOverdue(
  stopTsMs: number,
  nowMs: number,
  reviewedAtMs?: number,
): boolean {
  if (reviewedAtMs !== undefined)
    return reviewedAtMs > reviewDeadline(stopTsMs);
  return nowMs > reviewDeadline(stopTsMs);
}
