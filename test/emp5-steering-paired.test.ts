import { describe, expect, test } from "bun:test";
import { pairedReadings } from "../src/measure/steering-paired.ts";
import type {
  KlResult,
  SteeringReport,
  SubjectReport,
} from "../src/measure/steering.ts";

const BOOTSTRAP = { resamples: 500, seed: 1, level: 0.95 };
const known = (kl: number): KlResult => ({
  status: "known",
  kl,
  listed_one_side: 0,
  rest_framed: 0,
  rest_bare: 0,
});
const unknown: KlResult = {
  status: "UNKNOWN",
  reason: "no candidate list returned",
};

function subject(
  key: string,
  values: readonly KlResult[],
  tokens: number,
): SubjectReport {
  return {
    key,
    frame_hash: "0".repeat(64),
    adequacy: "ADEQUATE",
    contexts: values.length,
    rules: {
      "strict-union": {
        known: 0,
        unknown: values.length,
        unknown_reasons: {},
        coefficient: undefined,
      },
      "coarsened-lower-bound": {
        known: values.length,
        unknown: 0,
        unknown_reasons: {},
        coefficient: undefined,
      },
    },
    per_context: values.map((value, index) => ({
      id: `c${index}`,
      tokens_evaluated_framed: tokens,
      results: { "strict-union": unknown, "coarsened-lower-bound": value },
    })),
  };
}

function report(subjects: readonly SubjectReport[]): SteeringReport {
  return {
    held_out_set: { id: "h", version: "1", hash: "0".repeat(64) },
    n_probs: 100,
    bootstrap: BOOTSTRAP,
    token_count_basis: "fixture",
    truncation_rules: ["strict-union", "coarsened-lower-bound"],
    adequacy_rule: "fixture",
    subjects,
  };
}

describe("§5.2 paired reading against S0", () => {
  test("a frame that shifts more than S0 on every shared context is COARSENED ABOVE S0; one that does not is NOT ABOVE S0", () => {
    const s0 = subject(
      "S0",
      [known(0.1), known(0.2), known(0.3), known(0.2)],
      20,
    );
    const strong = subject(
      "E1",
      [known(0.5), known(0.6), known(0.7), known(0.4)],
      60,
    );
    const same = subject(
      "E2",
      [known(0.1), known(0.2), known(0.3), known(0.2)],
      55,
    );
    const mixed = subject(
      "E3",
      [known(0.3), known(0.0), known(0.5), known(0.1)],
      50,
    );
    const readings = pairedReadings(report([strong, same, mixed, s0]), "S0", [
      "E1",
      "E2",
      "E3",
    ]);
    const byKey = new Map(readings.map((reading) => [reading.key, reading]));
    expect(byKey.get("E1")?.paired).toMatchObject({
      pairs: 4,
      dropped: 0,
      label: "COARSENED ABOVE S0",
    });
    expect(byKey.get("E1")?.paired?.difference?.mean).toBeCloseTo(0.35, 12);
    expect(byKey.get("E2")?.paired).toMatchObject({
      label: "NOT ABOVE S0",
      difference: { mean: 0, low: 0, high: 0 },
    });
    expect(byKey.get("E3")?.paired?.label).toBe("NOT ABOVE S0");
    expect(byKey.get("S0")?.paired).toBeUndefined();
    expect(byKey.get("E1")?.mean_tokens_framed).toBe(60);
    expect(byKey.get("S0")?.mean_tokens_framed).toBe(20);
  });

  test("a context UNKNOWN in either subject drops out of that pair and is counted", () => {
    const s0 = subject("S0", [known(0.1), unknown, known(0.1), known(0.1)], 20);
    const e1 = subject("E1", [known(0.4), known(0.4), unknown, known(0.4)], 60);
    const [reading] = pairedReadings(report([e1, s0]), "S0", ["E1"]);
    expect(reading?.paired).toMatchObject({ pairs: 2, dropped: 2 });
    expect(reading?.paired?.difference?.mean).toBeCloseTo(0.3, 12);
  });

  test("with no shared known context the label is NOT ABOVE S0, never above it", () => {
    const s0 = subject("S0", [unknown, unknown], 20);
    const e1 = subject("E1", [known(0.9), known(0.9)], 60);
    const [reading] = pairedReadings(report([e1, s0]), "S0", ["E1"]);
    expect(reading?.paired).toMatchObject({
      pairs: 0,
      dropped: 2,
      difference: undefined,
      label: "NOT ABOVE S0",
    });
  });
});
