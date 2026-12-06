import { describe, expect, test } from "bun:test";
import {
  REVIEW_WINDOW_MS,
  evaluateStopLoop,
  isReviewOverdue,
  reviewDeadline,
  type GuardConfig,
} from "../src/stop/guard.ts";

const W = 60_000;
const config: GuardConfig = { windowMs: W, levelMax: 5, derivativeMax: 2 };
const now = 200_000;

describe("I10 — classifier stops human-reviewed in 24h, stop-loop guard in derivative form", () => {
  test("derivative form: an accelerating stop rate trips while the level is still under its ceiling", () => {
    // previous window (80k, 140k]: none; current window (140k, 200k]: three stops.
    const verdict = evaluateStopLoop([150_000, 160_000, 170_000], now, config);
    expect(verdict).toEqual({
      trip: true,
      forms: ["derivative"],
      level: 3,
      previous: 0,
      derivative: 3,
    });
  });

  test("a steady rate below the ceiling does not trip in either form", () => {
    const verdict = evaluateStopLoop(
      [90_000, 100_000, 110_000, 150_000, 160_000, 170_000],
      now,
      config,
    );
    expect(verdict).toEqual({
      trip: false,
      forms: [],
      level: 3,
      previous: 3,
      derivative: 0,
    });
  });

  test("level form: a sustained rate above the ceiling trips even with a zero derivative", () => {
    const previous = [85_000, 95_000, 105_000, 115_000, 125_000, 135_000];
    const current = previous.map((time) => time + W);
    const verdict = evaluateStopLoop([...previous, ...current], now, config);
    expect(verdict).toEqual({
      trip: true,
      forms: ["level"],
      level: 6,
      previous: 6,
      derivative: 0,
    });
  });

  test("window edges: (now − W, now] is half-open, and stops older than 2W are ignored", () => {
    const verdict = evaluateStopLoop(
      [now - 2 * W, now - W, now, now - 2 * W - 1],
      now,
      config,
    );
    expect(verdict.level).toBe(1);
    expect(verdict.previous).toBe(1);
    expect(verdict.derivative).toBe(0);
  });

  test("a non-positive window is refused", () => {
    expect(() => evaluateStopLoop([], now, { ...config, windowMs: 0 })).toThrow(
      RangeError,
    );
  });

  test("a classifier stop falls due for human review at 24 hours", () => {
    const stoppedAt = Date.parse("2026-09-10T00:00:00.000Z");
    expect(REVIEW_WINDOW_MS).toBe(86_400_000);
    expect(reviewDeadline(stoppedAt)).toBe(
      Date.parse("2026-09-11T00:00:00.000Z"),
    );
    expect(isReviewOverdue(stoppedAt, stoppedAt + REVIEW_WINDOW_MS)).toBe(
      false,
    );
    expect(isReviewOverdue(stoppedAt, stoppedAt + REVIEW_WINDOW_MS + 1)).toBe(
      true,
    );
    expect(
      isReviewOverdue(
        stoppedAt,
        stoppedAt + 2 * REVIEW_WINDOW_MS,
        stoppedAt + 3_600_000,
      ),
    ).toBe(false);
    expect(
      isReviewOverdue(
        stoppedAt,
        stoppedAt + 2 * REVIEW_WINDOW_MS,
        stoppedAt + REVIEW_WINDOW_MS + 1,
      ),
    ).toBe(true);
  });
});
