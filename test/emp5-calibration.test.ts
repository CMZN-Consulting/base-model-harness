import { describe, expect, test } from "bun:test";
import {
  brier,
  calibrationFromRecord,
  ece,
  forecastFrom,
  normalise,
  pool,
  type Forecast,
} from "../src/measure/calibration.ts";
import { verifyEntrySignature } from "../src/record/chain.ts";
import type { Entry } from "../src/record/entry.ts";
import type { RecordStore } from "../src/record/store.ts";
import { CONTROL_ARM, runControl } from "../src/runner/emp5-control.ts";
import { runEmp5 } from "../src/runner/emp5.ts";
import type { Readout } from "../src/runner/readout.ts";
import { answerPrompt } from "../src/scaffolds/emp5/frame.ts";
import { ITEM, S0_FRAME } from "./emp5-fixtures.ts";
import {
  BASE_MS,
  config,
  deps,
  fields,
  ITEM_2,
  KEYS,
  QSET,
  register,
  ScriptedClient,
  withStore,
  yesNo,
  type PassReply,
} from "./emp5-run-helpers.ts";

const known = (probabilities: Record<string, number>): Readout => ({
  status: "known",
  probabilities,
  option_mass: Object.values(probabilities).reduce((a, b) => a + b, 0),
});
const f = (confidence: number, correct: boolean): Forecast => ({
  claim: "x",
  confidence,
  correct,
});
const TOKENS: Record<string, number> = {
  E1: 10,
  E2: 20,
  E3: 30,
  E4: 40,
  M1: 50,
};
const scriptedTokens = (form: string): PassReply => ({
  content: ` words of ${form}`,
  tokens_predicted: TOKENS[form] ?? 7,
});

async function fivePass(
  store: RecordStore,
  itemId: string,
  client = new ScriptedClient({ pass: scriptedTokens }),
): Promise<string> {
  const outcome = await runEmp5(deps(store, client), config({ itemId }));
  if (outcome.status !== "complete")
    throw new Error("expected a complete five-pass run");
  return fields(outcome.run)["run_id"] as string;
}

describe("§5.1 metrics", () => {
  test("Brier is the mean squared distance of confidence from correctness", () => {
    expect(brier([f(0.8, true), f(0.6, false)])).toBeCloseTo(0.2, 12);
    expect(brier([])).toBeUndefined();
  });

  test("ECE bins confidence equal-width on [0, 1], confidence 1 in the last bin, weighted by bin size", () => {
    expect(
      ece([f(0.85, true), f(0.85, false), f(0.35, false), f(1, true)], 10),
    ).toBeCloseTo(0.2625, 12);
    expect(ece([f(1, false)], 10)).toBeCloseTo(1, 12);
    expect(ece([], 10)).toBeUndefined();
    expect(() => ece([f(0.5, true)], 0)).toThrow();
  });

  test("a readout is normalised over the declared options, explicitly; UNKNOWN and gaps stay unknown", () => {
    expect(normalise(known({ Yes: 0.63, No: 0.18 }), ["Yes", "No"])).toEqual({
      Yes: 0.63 / 0.81,
      No: 0.18 / 0.81,
    });
    expect(
      normalise({ status: "UNKNOWN", reason: "gone" }, ["Yes", "No"]),
    ).toEqual({
      unknown: "readout UNKNOWN: gone",
    });
    expect(normalise(undefined, ["Yes", "No"])).toEqual({
      unknown: "no readout recorded",
    });
    expect(normalise(known({ Yes: 0.5 }), ["Yes", "No"])).toMatchObject({
      unknown: expect.stringContaining("No"),
    });
    expect(forecastFrom({ Yes: 0.5, No: 0.5 }, ["Yes", "No"], "No")).toEqual({
      claim: "Yes",
      confidence: 0.5,
      correct: false,
    });
  });

  test("the five-pass pool is the ruled rule: linear mean or normalised geometric mean; any unknown pass makes it unknown", () => {
    const passes = [
      { Yes: 0.8, No: 0.2 },
      { Yes: 0.4, No: 0.6 },
    ];
    const linear = pool(passes, "linear", ["Yes", "No"]) as Record<
      string,
      number
    >;
    expect(linear["Yes"]).toBeCloseTo(0.6, 12);
    const log = pool(passes, "logarithmic", ["Yes", "No"]) as Record<
      string,
      number
    >;
    const y = Math.sqrt(0.8 * 0.4);
    const n = Math.sqrt(0.2 * 0.6);
    expect(log["Yes"]).toBeCloseTo(y / (y + n), 12);
    expect(
      pool([...passes, { unknown: "x" }], "linear", ["Yes", "No"]),
    ).toMatchObject({
      unknown: expect.any(String),
    });
  });
});

describe("§5.1 the token-matched single-pass arm", () => {
  test("the budget is Σ tokens_predicted of the paired run's E1–E4 and M1, and it is S0's n_predict", async () => {
    await withStore(async (store) => {
      const prereg = await register(store);
      const runId = await fivePass(store, ITEM.id);
      const fiveRun = store
        .entries()
        .find(
          (entry) =>
            fields(entry)["run_id"] === runId && entry.kind === "experiment",
        ) as Entry;
      const client = new ScriptedClient({
        pass: () => ({ content: " a short control", tokens_predicted: 42 }),
      });
      const outcome = await runControl(deps(store, client), {
        ...config(),
        pairedRunId: runId,
      });
      expect(outcome.status).toBe("complete");
      if (outcome.status !== "complete") return;
      expect(outcome.run.derived_from).toEqual([prereg.hash, fiveRun.hash]);
      expect(fields(outcome.run)).toMatchObject({
        arm: CONTROL_ARM,
        paired_run: runId,
        question_id: ITEM.id,
        matched_budget: { tokens: 150 },
        sampler: { n_predict: 150 },
      });
      const [request] = client.requests.filter(
        (each) => each.n_probs === undefined,
      );
      expect(request).toMatchObject({
        prompt: answerPrompt(S0_FRAME, ITEM),
        n_predict: 150,
        stream: false,
        cache_prompt: false,
      });
      expect(fields(outcome.pass)).toMatchObject({
        pass: "S0",
        class: "SELF: scaffold-framed",
        matched_budget: 150,
        tokens_predicted: 42,
      });
      expect(fields(outcome.pass)["readout"]).toMatchObject({
        status: "known",
      });
      for (const entry of [outcome.run, outcome.pass])
        expect(verifyEntrySignature(entry, KEYS.publicKey)).toBe(true);
      expect((await store.verify()).ok).toBe(true);
    });
  });

  test("a control is refused for an unknown run, another item, a second control, a cut run, or a run without token counts", async () => {
    await withStore(async (store) => {
      await register(store);
      const runId = await fivePass(store, ITEM.id);
      const client = new ScriptedClient();
      await expect(
        runControl(deps(store, client), {
          ...config(),
          pairedRunId: "no-such-run",
        }),
      ).rejects.toThrow(/§5\.1.*no five-pass run/);
      await expect(
        runControl(deps(store, client), {
          ...config({ itemId: ITEM_2.id }),
          pairedRunId: runId,
        }),
      ).rejects.toThrow(/another item/);
      await runControl(deps(store, client), {
        ...config(),
        pairedRunId: runId,
      });
      await expect(
        runControl(deps(store, client), { ...config(), pairedRunId: runId }),
      ).rejects.toThrow(/already has a control/);

      const untokened = await fivePass(
        store,
        ITEM.id,
        new ScriptedClient({
          pass: (form) => ({
            content: " x",
            tokens_predicted: form === "E3" ? null : 5,
          }),
        }),
      );
      await expect(
        runControl(deps(store, client), {
          ...config(),
          pairedRunId: untokened,
        }),
      ).rejects.toThrow(/E3 carries no token count/);

      let now = BASE_MS;
      const boundary = BASE_MS + 1000;
      const cutting = new ScriptedClient({
        pass: (form) => {
          if (form === "E3") now = boundary;
          return { content: " x" };
        },
      });
      const cutOutcome = await runEmp5(
        deps(store, cutting, () => now),
        config({ dayBoundary: new Date(boundary).toISOString() }),
      );
      expect(cutOutcome.status).toBe("cap-stop");
      const cutId = fields(cutOutcome.run)["run_id"] as string;
      await expect(
        runControl(deps(store, client), { ...config(), pairedRunId: cutId }),
      ).rejects.toThrow(/cap-stopped/);
    });
  });
});

describe("§5.1 EMP-P1 from the record", () => {
  test("units pair each completed five-pass run with its control; every exclusion is counted; Brier decides, ECE is descriptive", async () => {
    await withStore(async (store) => {
      const prereg = await register(store);
      const control = (probs: ReturnType<typeof yesNo>) =>
        new ScriptedClient({
          probs: () => probs,
          pass: () => ({ content: " c" }),
        });
      const eClient = () =>
        new ScriptedClient({
          pass: scriptedTokens,
          probs: () => yesNo(0.7, 0.2),
        });

      const run1 = await fivePass(store, ITEM.id, eClient());
      await runControl(deps(store, control(yesNo(0.3, 0.6))), {
        ...config(),
        pairedRunId: run1,
      });
      const run2 = await fivePass(store, ITEM_2.id, eClient());
      await runControl(deps(store, control(yesNo(0.3, 0.6))), {
        ...config({ itemId: ITEM_2.id }),
        pairedRunId: run2,
      });
      const run3 = await fivePass(store, ITEM.id, eClient());
      const run4 = await fivePass(store, ITEM.id, eClient());
      const noNo = {
        ...yesNo(0.3, 0.6),
        "32,78": [{ id: 999, token: "?", logprob: 0 }],
      };
      await runControl(deps(store, control(noNo)), {
        ...config(),
        pairedRunId: run4,
      });

      const report = calibrationFromRecord(store.entries(), QSET);
      expect(report.preregistration).toBe(prereg.hash);
      expect(report.counts).toEqual({
        five_pass_runs: 4,
        without_control: 1,
        five_pass_cut: 0,
        control_cut: 0,
        control_mismatch: 0,
        excluded_unknown: 1,
        included: 2,
      });
      expect(report.exclusions.map((each) => each.run_id).sort()).toEqual(
        [run3, run4].sort(),
      );
      expect(
        report.exclusions.find((each) => each.run_id === run4)?.reason,
      ).toMatch(/^control: readout UNKNOWN/);

      const five = 0.7 / 0.9;
      const single = 0.6 / 0.9;
      expect(
        report.units.map((unit) => [
          unit.run_id,
          unit.five_pass.claim,
          unit.control.claim,
        ]),
      ).toEqual([
        [run1, "Yes", "No"],
        [run2, "Yes", "No"],
      ]);
      const fiveBrier = ((1 - five) ** 2 + five ** 2) / 2;
      const singleBrier = (single ** 2 + (1 - single) ** 2) / 2;
      expect(report.arms.five_pass.brier).toBeCloseTo(fiveBrier, 12);
      expect(report.arms.control.brier).toBeCloseTo(singleBrier, 12);
      expect(report.arms.five_pass.accuracy).toBe(0.5);
      expect(report.ece_bins).toBe(10);
      expect(report.null_test.bootstrap).toEqual({
        resamples: 500,
        seed: 1,
        level: 0.95,
      });
      expect(report.null_test.difference?.mean).toBeCloseTo(
        fiveBrier - singleBrier,
        12,
      );
      expect(report.null_test.statistic).toContain("only decision");
      expect(report.units[0]?.control_tokens).toEqual({
        budget: 150,
        realized: 2,
      });
      expect(report.units[0]?.option_mass.five_pass).toEqual(
        [0.9, 0.9, 0.9, 0.9].map((m) => expect.closeTo(m, 12)),
      );
    });
  });

  test("EMP-P1 is refused over a record that fails verification or a question set the pre-registration does not fix", async () => {
    await withStore(async (store) => {
      await register(store);
      await fivePass(store, ITEM.id);
      const entries = store.entries();
      const tampered = entries.map((entry, index) =>
        index === 2
          ? { ...entry, body: { ...(entry.body as object), text: "edited" } }
          : entry,
      );
      expect(() => calibrationFromRecord(tampered, QSET)).toThrow(
        /fails verification at seq 2/,
      );
      expect(() =>
        calibrationFromRecord(entries, { ...QSET, version: "2" }),
      ).toThrow(/not the one the pre-registration fixes/);
    });
  });

  test("a five-pass run cut at the boundary is counted, not paired", async () => {
    await withStore(async (store) => {
      await register(store);
      let now = BASE_MS;
      const boundary = BASE_MS + 1000;
      const cutting = new ScriptedClient({
        pass: (form) => {
          if (form === "E2") now = boundary;
          return { content: " x" };
        },
      });
      await runEmp5(
        deps(store, cutting, () => now),
        config({ dayBoundary: new Date(boundary).toISOString() }),
      );
      const report = calibrationFromRecord(store.entries(), QSET);
      expect(report.counts).toMatchObject({
        five_pass_runs: 1,
        five_pass_cut: 1,
        included: 0,
      });
      expect(report.null_test).toMatchObject({
        difference: undefined,
        null_rejected: undefined,
      });
    });
  });
});
