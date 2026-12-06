/**
 * The paired reading of a §5.2 report: whether a frame's coarsened KL exceeds the single-pass control
 * S0's on the same contexts. KL is never negative and is above zero for almost any prefix, so a
 * coefficient's interval against zero separates nothing; a comparison with S0 is the reading that can
 * say more, within the limit stated below.
 *
 *   For each E-frame k and each context c known under the coarsened lower bound in BOTH k and S0:
 *     d_c = KL_k(c) − KL_S0(c)
 *   The mean of d over those contexts, with the report's own bootstrap parameters.
 *   COARSENED ABOVE S0 when the interval lies above zero; NOT ABOVE S0 otherwise. A context UNKNOWN in either
 *   subject drops out of that pair and is counted. Nothing is discarded on either label.
 *
 * What d is: a difference of two coarsened LOWER bounds, each on its own coarsening. It is not a
 * bound on the difference of the true KLs, and its sign can differ from theirs when one subject's
 * truncation hides more mass than the other's. The labels say exactly that — the frame's coarsened value against S0's — and
 * a form effect is not claimed until raw top-n lists, a larger n_probs and a length-matched control
 * can support one.
 *
 * Each subject's mean framed prompt length (tokens_evaluated) stands beside it: the contexts are
 * identical across subjects, so a difference in length is a difference in prefix, and a longer frame
 * can beat S0 on length alone.
 *
 *   bun src/measure/steering-paired.ts REPORT.json
 */
import {
  bootstrapMean,
  type Interval,
  type SteeringReport,
  type SubjectReport,
} from "./steering.ts";

export const PAIRED_RULE = "coarsened-lower-bound";
export const PAIRED_BASIS =
  "difference of two coarsened lower bounds; not a bound on the difference of the true KLs";
export type PairedLabel = "COARSENED ABOVE S0" | "NOT ABOVE S0";

export type PairedReading = {
  readonly key: string;
  readonly literal: SubjectReport["adequacy"];
  readonly coefficient: Interval | undefined;
  readonly mean_tokens_framed: number | undefined;
  readonly paired?: {
    readonly against: string;
    readonly basis: string;
    readonly pairs: number;
    readonly dropped: number;
    readonly difference: Interval | undefined;
    readonly label: PairedLabel;
  };
};

function knownKl(subject: SubjectReport): Map<string, number> {
  const values = new Map<string, number>();
  for (const context of subject.per_context) {
    const result = context.results[PAIRED_RULE];
    if (result.status === "known") values.set(context.id, result.kl);
  }
  return values;
}

function meanTokens(subject: SubjectReport): number | undefined {
  const counts = subject.per_context
    .map((context) => context.tokens_evaluated_framed)
    .filter((count): count is number => count !== undefined);
  return counts.length === 0
    ? undefined
    : counts.reduce((a, b) => a + b, 0) / counts.length;
}

export function pairedReadings(
  report: SteeringReport,
  control = "S0",
  forms: readonly string[] = ["E1", "E2", "E3", "E4"],
): readonly PairedReading[] {
  const byKey = new Map(
    report.subjects.map((subject) => [subject.key, subject]),
  );
  const reference = byKey.get(control);
  if (reference === undefined)
    throw new TypeError(`the report has no ${control} subject`);
  const controlKl = knownKl(reference);
  return report.subjects.map((subject) => {
    const reading = {
      key: subject.key,
      literal: subject.adequacy,
      coefficient: subject.rules[PAIRED_RULE].coefficient,
      mean_tokens_framed: meanTokens(subject),
    };
    if (!forms.includes(subject.key)) return reading;
    const own = knownKl(subject);
    const differences: number[] = [];
    for (const context of subject.per_context) {
      const a = own.get(context.id);
      const b = controlKl.get(context.id);
      if (a !== undefined && b !== undefined) differences.push(a - b);
    }
    const difference = bootstrapMean(differences, report.bootstrap);
    return {
      ...reading,
      paired: {
        against: control,
        basis: PAIRED_BASIS,
        pairs: differences.length,
        dropped: subject.per_context.length - differences.length,
        difference,
        label:
          difference !== undefined && difference.low > 0
            ? "COARSENED ABOVE S0"
            : "NOT ABOVE S0",
      },
    };
  });
}

if (import.meta.main) {
  const path = Bun.argv[2];
  if (path === undefined)
    throw new TypeError(
      "usage: bun src/measure/steering-paired.ts REPORT.json",
    );
  const parsed = JSON.parse(await Bun.file(path).text()) as {
    readonly report: SteeringReport;
  };
  console.log(JSON.stringify(pairedReadings(parsed.report), null, 2));
}
