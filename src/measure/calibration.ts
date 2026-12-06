/**
 * EMP-P1's measurement (spec §5.1): calibration of the five-pass arm against the token-matched
 * single-pass arm, on the same items, read from the record.
 *
 * FORECAST. Each arm emits a claim and a confidence. From a known readout, the option
 * probabilities are divided by their sum over the declared options — an explicit, recorded
 * normalisation (`normalization`), with each unit's option mass reported beside it. The claim is the
 * option of highest normalised probability, the first in declared order on a tie; the confidence is
 * that probability; the forecast is correct when the claim is the item's answer.
 *
 * FIVE-PASS ARM. M1 does not adjudicate and nothing may sit above it (spec §1.2, §7), so the arm's
 * forecast is a rule over the four E-pass readouts, and the rule is a ruling fixed in the
 * pre-registration (`five_pass_readout`):
 *   linear       p(o) = mean over passes of p̂_k(o)
 *   logarithmic  p(o) ∝ Π_k p̂_k(o)^(1/4), renormalised over the options
 * If any E readout is UNKNOWN, the arm's forecast is UNKNOWN.
 *
 * UNITS AND EXCLUSIONS. A unit is one completed five-pass run with its completed control. Counted,
 * never silently dropped: five-pass runs with no control, runs or controls cut at the day boundary,
 * and units excluded because either arm's readout is UNKNOWN — excluded from both arms, per the
 * pre-registered rule.
 *
 * METRICS. Brier = mean (confidence − correct)². ECE over the pre-registered number of equal-width
 * bins on [0, 1] (confidence 1 falls in the last bin) = Σ_b (n_b/N)·|mean correct_b − mean confidence_b|.
 * The null test is the pre-registered one and the only decision: the mean over units of
 * Brier(five-pass) − Brier(control), with a percentile bootstrap at the pre-registered resamples,
 * seed and level; the null is rejected when the interval excludes zero, and is undecided (undefined)
 * below two units, where a bootstrap has no spread. A control that differs from its paired run in
 * anything but n_predict is excluded and counted. ECE is reported as a second
 * number, descriptively, with no test.
 *
 *   bun src/measure/calibration.ts RECORD.ndjson QUESTION_SET.json
 */
import { canonicalize } from "../record/canonical.ts";
import type { KeyObject } from "node:crypto";
import { verifyChain, verifyEntrySignature } from "../record/chain.ts";
import type { Entry } from "../record/entry.ts";
import { bodyFields, CLASS_SCAFFOLD_FRAMED } from "../runner/emp5-record.ts";
import {
  EXPERIMENT,
  HYPOTHESIS,
  isCompletePreregistration,
  isPreregistration,
  isRunEntry,
} from "../runner/preregistration.ts";
import { questionSetHash, type QuestionSet } from "../runner/question-set.ts";
import type { Readout } from "../runner/readout.ts";
import {
  bootstrapMean,
  type BootstrapParams,
  type Interval,
} from "./steering.ts";

export const NORMALIZATION = "over the declared options: p(o) / Σ p(options)";

export type Distribution = Readonly<Record<string, number>>;

export type Forecast = {
  readonly claim: string;
  readonly confidence: number;
  readonly correct: boolean;
};

export type Unknown = { readonly unknown: string };

const isUnknown = (value: object): value is Unknown => "unknown" in value;

/** A known readout's probabilities, normalised over the declared options; UNKNOWN passes through. */
export function normalise(
  readout: Readout | undefined,
  options: readonly string[],
): Distribution | Unknown {
  if (readout === undefined) return { unknown: "no readout recorded" };
  if (readout.status !== "known")
    return { unknown: `readout UNKNOWN: ${readout.reason}` };
  const mass = options.reduce(
    (sum, option) => sum + (readout.probabilities[option] ?? 0),
    0,
  );
  if (!(mass > 0)) return { unknown: "no probability on any declared option" };
  const out: Record<string, number> = {};
  for (const option of options) {
    const value = readout.probabilities[option];
    if (value === undefined)
      return { unknown: `readout has no probability for ${option}` };
    out[option] = value / mass;
  }
  return out;
}

export function forecastFrom(
  distribution: Distribution,
  options: readonly string[],
  answer: string,
): Forecast {
  let claim = options[0] as string;
  for (const option of options) {
    if ((distribution[option] as number) > (distribution[claim] as number))
      claim = option;
  }
  return {
    claim,
    confidence: distribution[claim] as number,
    correct: claim === answer,
  };
}

export type PoolRule = "linear" | "logarithmic";

export function pool(
  distributions: readonly (Distribution | Unknown)[],
  rule: PoolRule,
  options: readonly string[],
): Distribution | Unknown {
  const known: Distribution[] = [];
  for (const each of distributions) {
    if (isUnknown(each))
      return { unknown: `an E-pass readout is unknown (${each.unknown})` };
    known.push(each);
  }
  if (known.length === 0) return { unknown: "no E-pass readouts" };
  const pooled: Record<string, number> = {};
  for (const option of options) {
    const values = known.map((each) => each[option] as number);
    pooled[option] =
      rule === "linear"
        ? values.reduce((sum, value) => sum + value, 0) / values.length
        : values.reduce(
            (product, value) => product * value ** (1 / values.length),
            1,
          );
  }
  const mass = options.reduce(
    (sum, option) => sum + (pooled[option] as number),
    0,
  );
  if (!(mass > 0)) return { unknown: "the pooled distribution has no mass" };
  for (const option of options)
    pooled[option] = (pooled[option] as number) / mass;
  return pooled;
}

export function brier(forecasts: readonly Forecast[]): number | undefined {
  if (forecasts.length === 0) return undefined;
  return (
    forecasts.reduce(
      (sum, f) => sum + (f.confidence - (f.correct ? 1 : 0)) ** 2,
      0,
    ) / forecasts.length
  );
}

export function ece(
  forecasts: readonly Forecast[],
  bins: number,
): number | undefined {
  if (!Number.isInteger(bins) || bins < 1)
    throw new RangeError("bins must be a positive integer");
  if (forecasts.length === 0) return undefined;
  const count = new Array<number>(bins).fill(0);
  const confidence = new Array<number>(bins).fill(0);
  const correct = new Array<number>(bins).fill(0);
  for (const f of forecasts) {
    const bin = Math.min(Math.floor(f.confidence * bins), bins - 1);
    count[bin] = (count[bin] as number) + 1;
    confidence[bin] = (confidence[bin] as number) + f.confidence;
    correct[bin] = (correct[bin] as number) + (f.correct ? 1 : 0);
  }
  let total = 0;
  for (let bin = 0; bin < bins; bin += 1) {
    const n = count[bin] as number;
    if (n === 0) continue;
    total +=
      (n / forecasts.length) *
      Math.abs((correct[bin] as number) / n - (confidence[bin] as number) / n);
  }
  return total;
}

export type Unit = {
  readonly run_id: string;
  readonly question_id: string;
  readonly five_pass: Forecast;
  readonly control: Forecast;
  readonly option_mass: {
    readonly five_pass: readonly number[];
    readonly control: number;
  };
  readonly control_tokens: {
    readonly budget: number | undefined;
    readonly realized: number | undefined;
  };
};

export type ArmSummary = {
  readonly brier: number | undefined;
  /** Descriptive; no test. */
  readonly ece: number | undefined;
  readonly accuracy: number | undefined;
  readonly mean_confidence: number | undefined;
};

export type CalibrationReport = {
  readonly hypothesis: string;
  readonly preregistration: string;
  readonly question_set: {
    readonly id: string;
    readonly version: string;
    readonly hash: string;
  };
  readonly five_pass_readout: PoolRule;
  readonly normalization: string;
  readonly ece_bins: number;
  readonly counts: {
    readonly five_pass_runs: number;
    readonly without_control: number;
    readonly five_pass_cut: number;
    readonly control_cut: number;
    readonly control_mismatch: number;
    readonly excluded_unknown: number;
    readonly included: number;
  };
  readonly exclusions: readonly {
    readonly run_id: string;
    readonly reason: string;
  }[];
  readonly arms: {
    readonly five_pass: ArmSummary;
    readonly control: ArmSummary;
  };
  readonly null_test: {
    readonly statistic: string;
    readonly bootstrap: BootstrapParams;
    readonly difference: Interval | undefined;
    /** undefined when fewer than two units: a bootstrap over one unit has no spread to read. */
    readonly null_rejected: boolean | undefined;
  };
  readonly units: readonly Unit[];
};

type Fields = Readonly<Record<string, unknown>>;
const fields = (entry: Entry): Fields =>
  (bodyFields(entry.body) ?? {}) as Fields;

function summarise(forecasts: readonly Forecast[], bins: number): ArmSummary {
  const n = forecasts.length;
  return {
    brier: brier(forecasts),
    ece: ece(forecasts, bins),
    accuracy:
      n === 0 ? undefined : forecasts.filter((f) => f.correct).length / n,
    mean_confidence:
      n === 0
        ? undefined
        : forecasts.reduce((sum, f) => sum + f.confidence, 0) / n,
  };
}

/** EMP-P1 over every run in the record that the pre-registration licenses. */
export function calibrationFromRecord(
  entries: readonly Entry[],
  questionSet: QuestionSet,
  preregistrationHash?: string,
  /** When given, every entry the measurement reads must carry a signature that verifies. */
  publicKey?: KeyObject,
): CalibrationReport {
  const check = verifyChain(entries);
  if (!check.ok) {
    throw new TypeError(
      `the record fails verification at seq ${check.seq}: ${check.reason}`,
    );
  }
  const preregs = entries.filter(isPreregistration);
  const prereg =
    preregistrationHash === undefined
      ? preregs.length === 1
        ? preregs[0]
        : undefined
      : preregs.find((entry) => entry.hash === preregistrationHash);
  if (prereg === undefined) {
    throw new TypeError(
      preregistrationHash === undefined
        ? `the record holds ${preregs.length} pre-registrations; name one`
        : "no such pre-registration",
    );
  }
  const reg = fields(prereg);
  if (!isCompletePreregistration(prereg)) {
    throw new TypeError(
      "the pre-registration is incomplete; it licenses no measurement",
    );
  }
  if (reg["question_set_hash"] !== questionSetHash(questionSet)) {
    throw new TypeError(
      "the question set is not the one the pre-registration fixes",
    );
  }
  const rule = (reg["rulings"] as Fields)["five_pass_readout"] as PoolRule;
  const bins = ((reg["metrics"] as Fields)["ece"] as Fields)["bins"] as number;
  const test = reg["null_test"] as Fields;
  const bootstrap = {
    resamples: test["resamples"] as number,
    seed: test["seed"] as number,
    level: test["level"] as number,
  };
  const items = new Map(questionSet.items.map((item) => [item.id, item]));

  // A run counts only under this pre-registration's lane and question set: a RUN that names another
  // lane or set, however it reached the record, is not this experiment.
  const setHash = questionSetHash(questionSet);
  const runs = entries.filter(
    (entry) =>
      isRunEntry(entry) &&
      entry.derived_from?.[0] === prereg.hash &&
      fields(entry)["lane_hash"] === reg["lane_hash"] &&
      (fields(entry)["question_set"] as Fields | undefined)?.["hash"] ===
        setHash,
  );
  if (publicKey !== undefined) {
    const runIds = new Set(runs.map((run) => fields(run)["run_id"]));
    const read = entries.filter(
      (entry) =>
        entry.hash === prereg.hash || runIds.has(fields(entry)["run_id"]),
    );
    const unsigned = read.find(
      (entry) => !verifyEntrySignature(entry, publicKey),
    );
    if (unsigned !== undefined) {
      throw new TypeError(
        `entry at seq ${unsigned.seq} carries no signature that verifies`,
      );
    }
  }
  const byRun = (runId: string) =>
    entries.filter(
      (entry) =>
        fields(entry)["run_id"] === runId &&
        fields(entry)["experiment"] === EXPERIMENT,
    );
  const cut = (runId: string) =>
    byRun(runId).some((entry) => entry.kind === "stop");
  const passOf = (runId: string, form: string) =>
    byRun(runId).find(
      (entry) =>
        fields(entry)["class"] === CLASS_SCAFFOLD_FRAMED &&
        fields(entry)["pass"] === form,
    );

  const counts = {
    five_pass_runs: 0,
    without_control: 0,
    five_pass_cut: 0,
    control_cut: 0,
    control_mismatch: 0,
    excluded_unknown: 0,
    included: 0,
  };
  const exclusions: { run_id: string; reason: string }[] = [];
  const units: Unit[] = [];
  for (const run of runs.filter(
    (entry) => fields(entry)["arm"] === "five-pass",
  )) {
    counts.five_pass_runs += 1;
    const runId = fields(run)["run_id"] as string;
    const item = items.get(fields(run)["question_id"] as string);
    if (item === undefined)
      throw new TypeError(
        `run ${runId} is on an item the question set does not hold`,
      );
    if (
      cut(runId) ||
      byRun(runId).every((entry) => fields(entry)["pass"] !== "M1")
    ) {
      counts.five_pass_cut += 1;
      exclusions.push({
        run_id: runId,
        reason: "five-pass run cut at the day boundary or incomplete",
      });
      continue;
    }
    const control = runs.find((entry) => fields(entry)["paired_run"] === runId);
    if (control === undefined) {
      counts.without_control += 1;
      exclusions.push({ run_id: runId, reason: "no control run" });
      continue;
    }
    const controlId = fields(control)["run_id"] as string;
    const controlPass = passOf(controlId, "S0");
    if (cut(controlId) || controlPass === undefined) {
      counts.control_cut += 1;
      exclusions.push({
        run_id: runId,
        reason: "control cut at the day boundary or incomplete",
      });
      continue;
    }
    const like = (key: string): boolean =>
      canonicalize((fields(run)[key] ?? null) as never) ===
      canonicalize((fields(control)[key] ?? null) as never);
    const samplerLike = (() => {
      const a = {
        ...((fields(run)["sampler"] ?? {}) as Record<string, unknown>),
        n_predict: 0,
      };
      const b = {
        ...((fields(control)["sampler"] ?? {}) as Record<string, unknown>),
        n_predict: 0,
      };
      return canonicalize(a as never) === canonicalize(b as never);
    })();
    if (
      !like("model_file_sha256") ||
      !like("readout") ||
      !like("lane_hash") ||
      !samplerLike
    ) {
      counts.control_mismatch += 1;
      exclusions.push({
        run_id: runId,
        reason: "control differs from its paired run beyond n_predict",
      });
      continue;
    }
    const ePasses = ["E1", "E2", "E3", "E4"].map((form) => passOf(runId, form));
    const eDistributions = ePasses.map((entry) =>
      normalise(
        entry === undefined
          ? undefined
          : (fields(entry)["readout"] as Readout | undefined),
        item.options,
      ),
    );
    const pooled = pool(eDistributions, rule, item.options);
    const controlDistribution = normalise(
      fields(controlPass)["readout"] as Readout | undefined,
      item.options,
    );
    if (isUnknown(pooled) || isUnknown(controlDistribution)) {
      counts.excluded_unknown += 1;
      const reasons = [
        ...(isUnknown(pooled) ? [`five-pass: ${pooled.unknown}`] : []),
        ...(isUnknown(controlDistribution)
          ? [`control: ${controlDistribution.unknown}`]
          : []),
      ];
      exclusions.push({ run_id: runId, reason: reasons.join("; ") });
      continue;
    }
    const mass = (entry: Entry | undefined): number => {
      const readout =
        entry === undefined
          ? undefined
          : (fields(entry)["readout"] as Readout | undefined);
      return readout?.status === "known" ? readout.option_mass : Number.NaN;
    };
    counts.included += 1;
    const matched = fields(control)["matched_budget"] as Fields | undefined;
    units.push({
      run_id: runId,
      question_id: item.id,
      five_pass: forecastFrom(pooled, item.options, item.answer),
      control: forecastFrom(controlDistribution, item.options, item.answer),
      option_mass: { five_pass: ePasses.map(mass), control: mass(controlPass) },
      control_tokens: {
        budget: matched?.["tokens"] as number | undefined,
        realized: fields(controlPass)["tokens_predicted"] as number | undefined,
      },
    });
  }

  const five = units.map((unit) => unit.five_pass);
  const single = units.map((unit) => unit.control);
  const differences = units.map(
    (unit) =>
      (unit.five_pass.confidence - (unit.five_pass.correct ? 1 : 0)) ** 2 -
      (unit.control.confidence - (unit.control.correct ? 1 : 0)) ** 2,
  );
  const difference = bootstrapMean(differences, bootstrap);
  return {
    hypothesis: HYPOTHESIS,
    preregistration: prereg.hash,
    question_set: {
      id: questionSet.id,
      version: questionSet.version,
      hash: setHash,
    },
    five_pass_readout: rule,
    normalization: NORMALIZATION,
    ece_bins: bins,
    counts,
    exclusions,
    arms: {
      five_pass: summarise(five, bins),
      control: summarise(single, bins),
    },
    null_test: {
      statistic: String(test["statistic"]),
      bootstrap,
      difference,
      null_rejected:
        units.length < 2 || difference === undefined
          ? undefined
          : difference.low > 0 || difference.high < 0,
    },
    units,
  };
}

if (import.meta.main) {
  const [recordPath, setPath] = Bun.argv.slice(2);
  if (recordPath === undefined || setPath === undefined) {
    throw new TypeError(
      "usage: bun src/measure/calibration.ts RECORD.ndjson QUESTION_SET.json",
    );
  }
  const { parseNdjson } = await import("../record/store.ts");
  const { validateQuestionSet } = await import("../runner/question-set.ts");
  const entries = parseNdjson(await Bun.file(recordPath).text());
  const set = validateQuestionSet(JSON.parse(await Bun.file(setPath).text()));
  console.log(JSON.stringify(calibrationFromRecord(entries, set), null, 2));
}
