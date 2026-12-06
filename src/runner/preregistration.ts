/**
 * EMP-P1's pre-registration (spec §5.1). The null is written to the record before the first run;
 * the runner refuses any run the record does not show was pre-registered, and refuses a
 * pre-registration that some run already precedes. What the entry fixes: the claim and the null
 * as the spec states them, the metrics, the test that decides the null, both arms, the question
 * set, the lane (the frames), the rulings, the token-count basis and the exclusion rule. A run whose inputs differ from any of
 * these is not the pre-registered experiment and is refused.
 */
import { canonicalize } from "../record/canonical.ts";
import type { Entry, EntryDraft } from "../record/entry.ts";
import { Emp5Refusal } from "./refusal.ts";
import { validateRulings, type Emp5Rulings } from "./rulings.ts";

export const EXPERIMENT = "EMP-5";
export const HYPOTHESIS = "EMP-P1";
export const EMP_P1_CLAIM =
  "Five-pass output is better calibrated than single-pass output on the same question set.";
export const EMP_P1_NULL = "No calibration difference between conditions.";
export const ARMS = ["five-pass", "single-pass-token-matched"] as const;
export type Arm = (typeof ARMS)[number];

/** How tokens are counted for the matched arm: non-streaming, so tokens_predicted counts tokens. */
export const TOKEN_COUNT_BASIS =
  "tokens_predicted of non-streaming /completion responses";
export const EXCLUSION_RULE =
  "an item whose readout is UNKNOWN in either arm is excluded from Brier and ECE in both arms, and the exclusions are counted";

export type PreregistrationInput = {
  /** Who registers it: a role, recorded as the entry's author. */
  readonly author: string;
  readonly questionSetHash: string;
  readonly laneHash: string;
  readonly rulings: Emp5Rulings;
  /** ECE bin count, equal-width over [0, 1]. No default. */
  readonly eceBins: number;
  /** The bootstrap that decides the null. No defaults. */
  readonly analysis: {
    readonly resamples: number;
    readonly seed: number;
    readonly level: number;
  };
};

export const NULL_TEST =
  "mean over paired runs of Brier(five-pass) − Brier(single-pass-token-matched), percentile bootstrap; the null is rejected when the interval excludes zero. This is the only decision; ECE is reported descriptively, with no test.";

export function preregistrationDraft(input: PreregistrationInput): EntryDraft {
  if (!Number.isInteger(input.eceBins) || input.eceBins < 1) {
    throw new Emp5Refusal("PREREG", "ece bins must be a positive integer");
  }
  const { resamples, seed, level } = input.analysis ?? {};
  if (
    !Number.isInteger(resamples) ||
    (resamples as number) < 1 ||
    !Number.isInteger(seed)
  ) {
    throw new Emp5Refusal(
      "PREREG",
      "the null test needs integer resamples (≥ 1) and seed",
    );
  }
  if (typeof level !== "number" || !(level > 0 && level < 1)) {
    throw new Emp5Refusal(
      "PREREG",
      "the null test's interval level must lie in (0, 1)",
    );
  }
  return {
    provenance: "SELF",
    author: input.author,
    kind: "experiment",
    body: {
      type: "PREREGISTRATION",
      experiment: EXPERIMENT,
      hypothesis: HYPOTHESIS,
      claim: EMP_P1_CLAIM,
      null: EMP_P1_NULL,
      metrics: {
        brier: { role: "decision" },
        ece: {
          bins: input.eceBins,
          binning: "equal-width",
          role: "descriptive, no test",
        },
      },
      null_test: { statistic: NULL_TEST, resamples, seed, level },
      arms: [...ARMS],
      question_set_hash: input.questionSetHash,
      lane_hash: input.laneHash,
      rulings: validateRulings(input.rulings),
      token_count_basis: TOKEN_COUNT_BASIS,
      exclusion_rule: EXCLUSION_RULE,
    },
  };
}

type Fields = { readonly [key: string]: unknown };
const fields = (entry: Entry): Fields | undefined =>
  typeof entry.body === "object" &&
  entry.body !== null &&
  !Array.isArray(entry.body)
    ? (entry.body as Fields)
    : undefined;

export function isPreregistration(entry: Entry): boolean {
  const body = fields(entry);
  return (
    entry.kind === "experiment" &&
    body?.["type"] === "PREREGISTRATION" &&
    body["experiment"] === EXPERIMENT &&
    body["hypothesis"] === HYPOTHESIS
  );
}

export function isRunEntry(entry: Entry): boolean {
  const body = fields(entry);
  return (
    entry.kind === "experiment" &&
    body?.["type"] === "RUN" &&
    body["experiment"] === EXPERIMENT
  );
}

/**
 * A pre-registration counts only when it carries everything preregistrationDraft writes: the spec's
 * claim and null verbatim, both arms, the metrics with their bins and roles, a well-formed null test,
 * the token-count basis and the exclusion rule. Anything less licenses no run.
 */
export function isCompletePreregistration(entry: Entry): boolean {
  const body = fields(entry);
  if (body === undefined || !isPreregistration(entry)) return false;
  const metrics = body["metrics"] as Fields | undefined;
  const ece = metrics?.["ece"] as Fields | undefined;
  const test = body["null_test"] as Fields | undefined;
  const arms = body["arms"];
  return (
    body["claim"] === EMP_P1_CLAIM &&
    body["null"] === EMP_P1_NULL &&
    Array.isArray(arms) &&
    arms.length === ARMS.length &&
    ARMS.every((arm, index) => arms[index] === arm) &&
    Number.isInteger(ece?.["bins"]) &&
    (ece?.["bins"] as number) >= 1 &&
    test?.["statistic"] === NULL_TEST &&
    Number.isInteger(test["resamples"]) &&
    (test["resamples"] as number) >= 1 &&
    Number.isInteger(test["seed"]) &&
    typeof test["level"] === "number" &&
    test["level"] > 0 &&
    test["level"] < 1 &&
    body["token_count_basis"] === TOKEN_COUNT_BASIS &&
    body["exclusion_rule"] === EXCLUSION_RULE &&
    typeof body["question_set_hash"] === "string" &&
    typeof body["lane_hash"] === "string"
  );
}

export type PreregistrationMatch = {
  readonly questionSetHash: string;
  readonly laneHash: string;
  readonly rulings: Emp5Rulings;
};

/**
 * The pre-registration this run is an instance of. Refuses when the record holds none, when none
 * matches the run's question set, lane and rulings, or when an EMP-5 run precedes it.
 */
export function findPreregistration(
  entries: readonly Entry[],
  match: PreregistrationMatch,
): Entry {
  const registered = entries.filter(isPreregistration);
  if (registered.length === 0) {
    throw new Emp5Refusal(
      "PREREG",
      `the record holds no pre-registered null for ${HYPOTHESIS}`,
    );
  }
  const found = registered.find((entry) => {
    const body = fields(entry);
    return (
      isCompletePreregistration(entry) &&
      body?.["question_set_hash"] === match.questionSetHash &&
      body["lane_hash"] === match.laneHash &&
      canonicalize(body["rulings"] as never) === canonicalize(match.rulings)
    );
  });
  if (found === undefined) {
    throw new Emp5Refusal(
      "PREREG",
      "no complete pre-registration matches this run's question set, lane and rulings",
    );
  }
  const firstRun = entries.find(isRunEntry);
  if (firstRun !== undefined && firstRun.seq < found.seq) {
    throw new Emp5Refusal(
      "PREREG",
      `a run at seq ${firstRun.seq} precedes the pre-registration`,
    );
  }
  return found;
}
