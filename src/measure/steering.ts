/**
 * §5.2 frame adequacy: the steering coefficient of a frame is the KL divergence between the
 * next-token distribution with the frame and without it, averaged over held-out contexts.
 *
 *   framed = the frame rendered around the context's question, then the context's continuation;
 *   bare   = the question, then the same continuation — so the two differ by the frame alone. For M1
 *            the four slot texts are content, not frame: its bare prompt is the question, the four
 *            texts separated by blank lines, then the continuation.
 *   KL(P_framed ‖ P_bare) at the next token.
 *
 * TOP-N TRUNCATION. llama.cpp returns only the top n_probs candidates of each distribution, with
 * the model's own log-probabilities (post_sampling_probs false). Nothing outside a list is known,
 * so nothing outside a list is imputed and nothing is renormalised. Two rules, both computed from
 * the same responses:
 *
 *   strict-union  The support is the union of both lists. If any token of that union is missing
 *                 from either list, the context is UNKNOWN for this rule: its probability on the
 *                 missing side is below that side's smallest listed value and is not known. When
 *                 every union token is listed on both sides, KL is summed over the union plus one
 *                 "rest" bucket holding each side's unlisted mass, 1 − Σ listed.
 *
 *   coarsened-lower-bound
 *                 The support is partitioned into each token listed on BOTH sides, plus one rest
 *                 bucket holding everything else. Every bucket's mass is known exactly on both
 *                 sides (a rest mass is 1 − Σ of the shared listed tokens). KL over this coarsening
 *                 is exact for the coarsening and, by the data-processing inequality, never above
 *                 the true KL. A coefficient under this rule understates a frame; it never
 *                 overstates one. When both lists hold the same tokens it equals strict-union.
 *
 * Either rule makes a context UNKNOWN when a response carries no candidate list, when a list
 * repeats a token, when the listed probabilities exceed one beyond MASS_TOLERANCE, or when the
 * framed side puts mass in a bucket where the bare side puts none (an infinite term). An UNKNOWN
 * context is excluded from that rule's mean and counted, with its reason.
 */
import { canonicalize, sha256Hex } from "../record/canonical.ts";
import type {
  CompletionRequest,
  LlamaClient,
  TokenLogprob,
} from "../sampler/llama-client.ts";
import {
  answerPrompt,
  frameHash,
  m1Prompt,
  type AnswerFrame,
  type EFrame,
  type M1Frame,
} from "../scaffolds/emp5/frame.ts";

export const TRUNCATION_RULES = [
  "strict-union",
  "coarsened-lower-bound",
] as const;
export type TruncationRule = (typeof TRUNCATION_RULES)[number];

export const MASS_TOLERANCE = 1e-4;
/**
 * A rest mass below this is floating-point residue of summing listed probabilities, not unlisted
 * mass, and is read as zero. Real unlisted mass under top-n truncation is orders above it.
 */
export const REST_EPSILON = 1e-9;

export type KlKnown = {
  readonly status: "known";
  readonly kl: number;
  /** Tokens counted in the rest bucket although one side listed them (always 0 under strict-union). */
  readonly listed_one_side: number;
  readonly rest_framed: number;
  readonly rest_bare: number;
};

export type KlUnknown = {
  readonly status: "UNKNOWN";
  readonly reason: string;
  readonly token_id?: number;
};

export type KlResult = KlKnown | KlUnknown;

type Listed = ReadonlyMap<number, number>;

function listed(list: readonly TokenLogprob[] | undefined): Listed | string {
  if (list === undefined || list.length === 0)
    return "no candidate list returned";
  const map = new Map<number, number>();
  for (const candidate of list) {
    if (map.has(candidate.id)) return `token ${candidate.id} listed twice`;
    const probability = Math.exp(candidate.logprob);
    if (!Number.isFinite(probability) || probability < 0)
      return `token ${candidate.id} has no probability`;
    map.set(candidate.id, probability);
  }
  return map;
}

function rest(mass: number): number | undefined {
  const remaining = 1 - mass;
  if (remaining < -MASS_TOLERANCE) return undefined;
  return Math.max(0, remaining);
}

/**
 * p·log(p/q). A side at or below REST_EPSILON is floating-point residue, not mass: p there
 * contributes nothing, and q there is a zero only when p is residue too — otherwise the term is
 * infinite and the caller makes the context UNKNOWN. Masses above REST_EPSILON are used exactly.
 */
function term(p: number, q: number): number | undefined {
  if (p <= REST_EPSILON) return 0;
  if (q <= REST_EPSILON) return undefined;
  return p * Math.log(p / q);
}

export function klFromTopN(
  framedList: readonly TokenLogprob[] | undefined,
  bareList: readonly TokenLogprob[] | undefined,
  rule: TruncationRule,
): KlResult {
  const framed = listed(framedList);
  if (typeof framed === "string")
    return { status: "UNKNOWN", reason: `framed: ${framed}` };
  const bare = listed(bareList);
  if (typeof bare === "string")
    return { status: "UNKNOWN", reason: `bare: ${bare}` };

  const shared = [...framed.keys()].filter((id) => bare.has(id));
  const oneSided = [...framed.keys(), ...bare.keys()].filter(
    (id) => !(framed.has(id) && bare.has(id)),
  );
  if (rule === "strict-union" && oneSided.length > 0) {
    const tokenId = oneSided[0] as number;
    return {
      status: "UNKNOWN",
      reason: "token listed on one side only",
      token_id: tokenId,
    };
  }

  let kl = 0;
  let sharedFramed = 0;
  let sharedBare = 0;
  for (const id of shared) {
    const p = framed.get(id) as number;
    const q = bare.get(id) as number;
    const value = term(p, q);
    if (value === undefined)
      return {
        status: "UNKNOWN",
        reason: "framed mass where bare has none",
        token_id: id,
      };
    kl += value;
    sharedFramed += p;
    sharedBare += q;
  }
  const listedFramed = [...framed.values()].reduce(
    (sum, value) => sum + value,
    0,
  );
  const listedBare = [...bare.values()].reduce((sum, value) => sum + value, 0);
  if (rest(listedFramed) === undefined || rest(listedBare) === undefined) {
    return { status: "UNKNOWN", reason: "listed probabilities exceed one" };
  }
  const restFramed = rest(sharedFramed) as number;
  const restBare = rest(sharedBare) as number;
  const restTerm = term(restFramed, restBare);
  if (restTerm === undefined) {
    return {
      status: "UNKNOWN",
      reason: "framed rest mass where bare rest mass is zero",
    };
  }
  kl += restTerm;
  return {
    status: "known",
    kl: Math.max(0, kl),
    listed_one_side: oneSided.length,
    rest_framed: restFramed,
    rest_bare: restBare,
  };
}

export type BootstrapParams = {
  readonly resamples: number;
  readonly seed: number;
  /** Two-sided percentile interval, e.g. 0.95. */
  readonly level: number;
};

export type Interval = {
  readonly mean: number;
  readonly low: number;
  readonly high: number;
};

/** Deterministic xorshift32 in [0, 1), seeded with the seed as given (validated by the caller). */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000;
  };
}

function quantile(sorted: readonly number[], q: number): number {
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const a = sorted[lower] as number;
  const b = sorted[upper] as number;
  return a + (b - a) * (position - lower);
}

export function bootstrapMean(
  values: readonly number[],
  params: BootstrapParams,
): Interval | undefined {
  if (!Number.isInteger(params.resamples) || params.resamples < 1) {
    throw new RangeError("resamples must be a positive integer");
  }
  if (!(params.level > 0 && params.level < 1))
    throw new RangeError("level must lie in (0, 1)");
  // xorshift32 has no zero state, and a seed beyond 32 bits would alias another: both are refused
  // rather than replaced.
  if (
    !Number.isInteger(params.seed) ||
    params.seed < 1 ||
    params.seed > 0xffffffff
  ) {
    throw new RangeError("seed must be an integer in [1, 2^32 - 1]");
  }
  if (values.length === 0) return undefined;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const next = generator(params.seed);
  const means: number[] = [];
  for (let round = 0; round < params.resamples; round += 1) {
    let sum = 0;
    for (let draw = 0; draw < values.length; draw += 1) {
      sum += values[Math.floor(next() * values.length)] as number;
    }
    means.push(sum / values.length);
  }
  means.sort((a, b) => a - b);
  const tail = (1 - params.level) / 2;
  return { mean, low: quantile(means, tail), high: quantile(means, 1 - tail) };
}

export const HELD_OUT_PROVENANCE = ["public-domain", "constructed"] as const;

export type HeldOutContext = {
  readonly id: string;
  readonly question: string;
  /** Appended verbatim after the rendered frame, and after the bare question. */
  readonly continuation: string;
};

export type HeldOutSet = {
  readonly id: string;
  readonly version: string;
  readonly provenance: {
    readonly class: (typeof HELD_OUT_PROVENANCE)[number];
    readonly statement: string;
  };
  readonly contexts: readonly HeldOutContext[];
  /** The four texts M1's slots carry while its coefficient is measured. */
  readonly m1_texts: readonly [string, string, string, string];
};

const filled = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export function validateHeldOutSet(value: unknown): HeldOutSet {
  const set = value as Record<string, unknown> | null;
  if (typeof set !== "object" || set === null)
    throw new TypeError("held-out set: not an object");
  if (!filled(set["id"]) || !filled(set["version"]))
    throw new TypeError("held-out set: id and version");
  const provenance = set["provenance"] as Record<string, unknown> | undefined;
  if (
    typeof provenance !== "object" ||
    provenance === null ||
    !(HELD_OUT_PROVENANCE as readonly unknown[]).includes(
      provenance["class"],
    ) ||
    !filled(provenance["statement"])
  ) {
    throw new TypeError(
      `held-out set: provenance must declare one of ${HELD_OUT_PROVENANCE.join(", ")} and a statement`,
    );
  }
  const contexts = set["contexts"];
  if (!Array.isArray(contexts) || contexts.length === 0)
    throw new TypeError("held-out set: no contexts");
  const ids = new Set<string>();
  for (const context of contexts as Record<string, unknown>[]) {
    if (!filled(context["id"]) || ids.has(context["id"]))
      throw new TypeError("held-out set: context ids must be unique");
    ids.add(context["id"]);
    if (!filled(context["question"]) || !filled(context["continuation"])) {
      throw new TypeError(
        `held-out set: context ${context["id"]} needs a question and a continuation`,
      );
    }
  }
  const texts = set["m1_texts"];
  if (!Array.isArray(texts) || texts.length !== 4 || !texts.every(filled)) {
    throw new TypeError("held-out set: m1_texts must be four texts");
  }
  return value as HeldOutSet;
}

/** The frames measured: E1–E4 and S0 as they render, and M1 in both §9.2 variants. */
export type SteeringSubject =
  | {
      readonly key: string;
      readonly kind: "answer";
      readonly frame: AnswerFrame;
    }
  | {
      readonly key: string;
      readonly kind: "m1";
      readonly frame: M1Frame;
      readonly shown: boolean;
    };

export function steeringSubjects(
  eFrames: readonly EFrame[],
  control: AnswerFrame,
  m1: M1Frame,
): readonly SteeringSubject[] {
  return [
    ...[...eFrames, control].map((frame) => ({
      key: frame.id,
      kind: "answer" as const,
      frame,
    })),
    { key: "M1:hidden", kind: "m1", frame: m1, shown: false },
    { key: "M1:shown", kind: "m1", frame: m1, shown: true },
  ];
}

export function steeringPrompts(
  subject: SteeringSubject,
  set: HeldOutSet,
  context: HeldOutContext,
  eFrames: readonly EFrame[],
): { readonly framed: string; readonly bare: string } {
  const item = {
    id: context.id,
    question: context.question,
    options: ["", ""],
    answer: "",
  };
  const rendered =
    subject.kind === "answer"
      ? answerPrompt(subject.frame, item)
      : m1Prompt(
          subject.frame,
          item,
          set.m1_texts.map((text, index) => ({
            letter: "ABCD"[index] as string,
            formLabel: eFrames[index]?.formLabel ?? "",
            text,
          })),
          subject.shown,
        );
  const content =
    subject.kind === "answer"
      ? context.question
      : [context.question, ...set.m1_texts].join("\n\n");
  return {
    framed: rendered + context.continuation,
    bare: content + context.continuation,
  };
}

export type SteeringParams = {
  /** Candidates per distribution. No default. */
  readonly n_probs: number;
  readonly bootstrap: BootstrapParams;
};

export function distributionRequest(
  prompt: string,
  params: SteeringParams,
): CompletionRequest {
  return {
    prompt,
    n_predict: 1,
    n_probs: params.n_probs,
    post_sampling_probs: false,
    stream: false,
    cache_prompt: false,
  };
}

/**
 * A frame is ADEQUATE only when the coarsened lower bound's interval excludes zero. Anything else is
 * INCONCLUSIVE — re-measured at a larger n_probs and reported — and never a discard: discarding a
 * frame is not this instrument's decision. The coarsened rule is the one used because it can only
 * understate a frame, so an interval above zero under it holds for the true KL too.
 */
export const ADEQUACY_RULE = "coarsened-lower-bound interval excludes zero";
export type Adequacy = "ADEQUATE" | "INCONCLUSIVE";

export function adequacy(summary: RuleSummary): Adequacy {
  const interval = summary.coefficient;
  return interval !== undefined && interval.low > 0
    ? "ADEQUATE"
    : "INCONCLUSIVE";
}

export type RuleSummary = {
  readonly known: number;
  readonly unknown: number;
  readonly unknown_reasons: Readonly<Record<string, number>>;
  /** Over known contexts only; undefined when none is known. */
  readonly coefficient: Interval | undefined;
};

export type SubjectReport = {
  readonly key: string;
  readonly frame_hash: string;
  readonly adequacy: Adequacy;
  readonly contexts: number;
  readonly rules: Readonly<Record<TruncationRule, RuleSummary>>;
  readonly per_context: readonly {
    readonly id: string;
    readonly tokens_evaluated_framed: number | undefined;
    readonly results: Readonly<Record<TruncationRule, KlResult>>;
  }[];
};

export type SteeringReport = {
  readonly held_out_set: {
    readonly id: string;
    readonly version: string;
    readonly hash: string;
  };
  readonly n_probs: number;
  readonly bootstrap: BootstrapParams;
  readonly token_count_basis: string;
  readonly truncation_rules: readonly TruncationRule[];
  readonly adequacy_rule: string;
  readonly subjects: readonly SubjectReport[];
};

function summarise(
  results: readonly KlResult[],
  bootstrap: BootstrapParams,
): RuleSummary {
  const known = results.filter(
    (result): result is KlKnown => result.status === "known",
  );
  const reasons: Record<string, number> = {};
  for (const result of results) {
    if (result.status === "UNKNOWN")
      reasons[result.reason] = (reasons[result.reason] ?? 0) + 1;
  }
  return {
    known: known.length,
    unknown: results.length - known.length,
    unknown_reasons: reasons,
    coefficient: bootstrapMean(
      known.map((result) => result.kl),
      bootstrap,
    ),
  };
}

/** Run §5.2 over every subject and context. One bare request per context, shared by all subjects. */
export async function measureSteering(
  client: LlamaClient,
  subjects: readonly SteeringSubject[],
  eFrames: readonly EFrame[],
  rawSet: unknown,
  params: SteeringParams,
  onProgress: (line: string) => void = () => {},
): Promise<SteeringReport> {
  const set = validateHeldOutSet(rawSet);
  if (!Number.isInteger(params.n_probs) || params.n_probs < 1) {
    throw new RangeError("n_probs must be a positive integer");
  }
  // One bare request per context and bare shape: E1–E4 and S0 share the question's; M1's carries
  // its four texts.
  const bare = new Map<string, readonly TokenLogprob[] | undefined>();
  for (const context of set.contexts) {
    for (const kind of ["answer", "m1"] as const) {
      const subject = subjects.find((each) => each.kind === kind);
      if (subject === undefined) continue;
      const barePrompt = steeringPrompts(subject, set, context, eFrames).bare;
      const response = await client.complete(
        distributionRequest(barePrompt, params),
      );
      bare.set(
        `${kind}:${context.id}`,
        response.completion_probabilities?.[0]?.top_logprobs,
      );
      onProgress(`bare ${kind} ${context.id}`);
    }
  }
  const reports: SubjectReport[] = [];
  for (const subject of subjects) {
    const perContext: SubjectReport["per_context"][number][] = [];
    for (const context of set.contexts) {
      const { framed } = steeringPrompts(subject, set, context, eFrames);
      const response = await client.complete(
        distributionRequest(framed, params),
      );
      const framedList = response.completion_probabilities?.[0]?.top_logprobs;
      const bareList = bare.get(`${subject.kind}:${context.id}`);
      perContext.push({
        id: context.id,
        tokens_evaluated_framed: response.tokens_evaluated,
        results: {
          "strict-union": klFromTopN(framedList, bareList, "strict-union"),
          "coarsened-lower-bound": klFromTopN(
            framedList,
            bareList,
            "coarsened-lower-bound",
          ),
        },
      });
      onProgress(`${subject.key} ${context.id}`);
    }
    const rules = {
      "strict-union": summarise(
        perContext.map((each) => each.results["strict-union"]),
        params.bootstrap,
      ),
      "coarsened-lower-bound": summarise(
        perContext.map((each) => each.results["coarsened-lower-bound"]),
        params.bootstrap,
      ),
    };
    reports.push({
      key: subject.key,
      frame_hash: frameHash(subject.frame),
      adequacy: adequacy(rules["coarsened-lower-bound"]),
      contexts: perContext.length,
      rules,
      per_context: perContext,
    });
  }
  return {
    held_out_set: {
      id: set.id,
      version: set.version,
      hash: sha256Hex(canonicalize(set)),
    },
    n_probs: params.n_probs,
    bootstrap: params.bootstrap,
    token_count_basis:
      "tokens_evaluated of non-streaming /completion responses",
    truncation_rules: [...TRUNCATION_RULES],
    adequacy_rule: ADEQUACY_RULE,
    subjects: reports,
  };
}
