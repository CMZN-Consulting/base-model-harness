/**
 * EMP-5 runner: four independent form passes, then the divergence reader over their recorded text,
 * appended to the chain as one RUN entry, four PASS entries and M1, each Ed25519-signed (spec §4).
 *
 *   X1  Pass independence. Each E-pass request, and each of its readout requests, is its frame and
 *       the question (and, for a readout, that pass's own kept text) and nothing else, in a fresh
 *       context. Checked on every request before it leaves the harness.
 *   X2  M1 is read-only. M1 runs only over E-passes already in the record, reads them from the
 *       record verbatim, and lands as its own DERIVED entry resolving to exactly those four; the
 *       four entries are re-checked unchanged after M1 is appended.
 *   X3  Order rotation. M1's order is the run's ordinal-th permutation of E1–E4, the ordinal being
 *       the count of five-pass runs the record already holds under the same pre-registration, so
 *       successive runs cycle all 24 orders and no order can be chosen. The permutation is recorded
 *       in the RUN entry and in M1's.
 *   X4  Provenance classes — enforced by the write path (emp5-record.ts) and by the preflight check
 *       that no question carries M1 output.
 *   X5  I11 per pass. Every pass's completion is cut at its frame's interlocutor tag; the tail, or a
 *       stop on the tag, is archived as its own SELF: imagined entry naming that pass.
 *   X6  Lane. The run refuses any lane but EXPERIMENT; the writer stamps it and the lane hash.
 *   X7  No instruction channel. The writer appends only experiment, turn and stop entries; nothing
 *       here imports from memory.
 *
 * Refusals before anything is written: no pre-registration (or one that does not match, or one a
 * run precedes), a question set without a §9.1 provenance class, rulings missing any of §9.2, §9.3
 * or the five-pass readout, a lane other than EXPERIMENT, a day boundary already passed.
 *
 * §6: a run that reaches the day boundary stops there — before the next step, or by aborting the
 * request in flight — and records a cap-stop naming what completed, what was cut and what never ran.
 */
import type { KeyObject } from "node:crypto";
import { canonicalize, isHex64 } from "../record/canonical.ts";
import { computeHash } from "../record/chain.ts";
import type { Entry, EntryDraft } from "../record/entry.ts";
import type { RecordStore } from "../record/store.ts";
import type {
  CompletionRequest,
  LlamaClient,
} from "../sampler/llama-client.ts";
import {
  stopSequences,
  truncateImaginedTail,
  type Scaffold,
} from "../sampler/scaffold.ts";
import {
  answerPrompt,
  E_FORM_IDS,
  frameHash,
  m1Prompt,
  readoutSuffix,
  type AnswerFrame,
  type EFormId,
  type EFrame,
  type M1Frame,
  type QuestionItem,
} from "../scaffolds/emp5/frame.ts";
import { laneHash } from "../scaffolds/emp5/index.ts";
import {
  assertQuestionsFreeOfDerived,
  bodyFields,
  CLASS_CAP,
  CLASS_DERIVED_OVER_SELF,
  CLASS_IMAGINED,
  CLASS_SCAFFOLD_FRAMED,
  Emp5Writer,
  LANE,
  type Emp5Record,
} from "./emp5-record.ts";
import {
  EXPERIMENT,
  findPreregistration,
  HYPOTHESIS,
  isRunEntry,
  TOKEN_COUNT_BASIS,
} from "./preregistration.ts";
import { questionSetHash, validateQuestionSet } from "./question-set.ts";
import {
  readOptions,
  type Readout,
  type ReadoutParams,
  type RequestGuard,
} from "./readout.ts";
import { Emp5Refusal } from "./refusal.ts";
import { validateRulings, type Emp5Rulings } from "./rulings.ts";

export {
  CLASS_DERIVED_OVER_SELF,
  CLASS_IMAGINED,
  CLASS_SCAFFOLD_FRAMED,
  Emp5Refusal,
  EXPERIMENT,
  type Emp5Record,
};

export type SamplerParams = {
  readonly temperature: number;
  readonly top_k: number;
  readonly top_p: number;
  readonly min_p: number;
  readonly repeat_penalty: number;
  readonly seed: number;
  readonly n_predict: number;
};

export type EPassOutput = {
  readonly form: EFormId | "S0";
  readonly frameHash: string;
  readonly request: CompletionRequest;
  /** The Model's words for this pass, cut at the interlocutor tag. */
  readonly text: string;
  readonly tokensPredicted: number | undefined;
  /** The tail after the interlocutor tag, when the completion carried one (I11). */
  readonly imagined?: string;
  readonly stoppingWord?: string;
};

export function passRequest(
  prompt: string,
  frame: Scaffold,
  sampler: SamplerParams,
): CompletionRequest {
  return {
    prompt,
    temperature: sampler.temperature,
    top_k: sampler.top_k,
    top_p: sampler.top_p,
    min_p: sampler.min_p,
    repeat_penalty: sampler.repeat_penalty,
    seed: sampler.seed,
    n_predict: sampler.n_predict,
    stop: stopSequences(frame),
    stream: false,
    cache_prompt: false,
  };
}

/** X1: the request is the frame and the question, nothing else, in a fresh context. */
export function assertPassIndependent(
  frame: EFrame,
  item: QuestionItem,
  request: CompletionRequest,
): void {
  if (request.cache_prompt !== false || request.stream !== false) {
    throw new Emp5Refusal(
      "X1",
      `${frame.id} request does not ask for a fresh, non-streaming context`,
    );
  }
  if (request.prompt !== answerPrompt(frame, item)) {
    throw new Emp5Refusal(
      "X1",
      `${frame.id} prompt is not exactly its frame and the question`,
    );
  }
  // Every other field is a sampler number or the frame's own stop sequences: nothing else rides along.
  const expected = new Set([...PASS_REQUEST_FIELDS]);
  for (const key of Object.keys(request)) {
    if (!expected.has(key))
      throw new Emp5Refusal("X1", `${frame.id} request carries ${key}`);
  }
  for (const key of SAMPLER_FIELDS) {
    const value = (request as Record<string, unknown>)[key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Emp5Refusal(
        "X1",
        `${frame.id} request field ${key} is not a sampler number`,
      );
    }
  }
  if (
    canonicalize(request.stop ?? null) !== canonicalize(stopSequences(frame))
  ) {
    throw new Emp5Refusal(
      "X1",
      `${frame.id} stop sequences are not its frame's`,
    );
  }
}

const SAMPLER_FIELDS = [
  "temperature",
  "top_k",
  "top_p",
  "min_p",
  "repeat_penalty",
  "seed",
  "n_predict",
] as const;
const PASS_REQUEST_FIELDS = [
  ...SAMPLER_FIELDS,
  "prompt",
  "stop",
  "stream",
  "cache_prompt",
];

/** X1 for the readout requests themselves: the guard every one of them passes before it is sent. */
export function readoutGuard(frame: AnswerFrame, base: string): RequestGuard {
  return (request) => {
    const prompt = request.prompt;
    const head = Array.isArray(prompt) ? prompt[0] : prompt;
    const tail = Array.isArray(prompt) ? prompt.slice(1) : [];
    if (
      head !== base ||
      !tail.every((id) => Number.isInteger(id)) ||
      request.cache_prompt !== false ||
      request.stream !== false ||
      request.n_predict !== 1
    ) {
      throw new Emp5Refusal(
        "X1",
        `${frame.id} readout request carries more than its own pass`,
      );
    }
  };
}

/** X1 for a readout: the base is the pass's own prompt, its own kept text and the readout suffix. */
export function assertReadoutIndependent(
  frame: AnswerFrame,
  item: QuestionItem,
  kept: string,
  base: string,
): void {
  if (base !== answerPrompt(frame, item) + kept + readoutSuffix(frame, item)) {
    throw new Emp5Refusal(
      "X1",
      `${frame.id} readout carries more than its own pass`,
    );
  }
}

/** Complete, then cut at the interlocutor tag (X5, I11). */
async function completeAndCut(
  client: LlamaClient,
  frame: Scaffold,
  request: CompletionRequest,
  signal: AbortSignal | undefined,
) {
  const response = await client.complete(request, signal);
  const cut = truncateImaginedTail(frame, response.content);
  return {
    response,
    kept: cut.kept,
    ...(cut.imagined !== undefined ? { imagined: cut.imagined } : {}),
    ...(response.stopping_word !== undefined
      ? { stoppingWord: response.stopping_word }
      : {}),
  };
}

export async function runEPass(
  client: LlamaClient,
  frame: EFrame,
  item: QuestionItem,
  sampler: SamplerParams,
  signal?: AbortSignal,
): Promise<EPassOutput> {
  const request = passRequest(answerPrompt(frame, item), frame, sampler);
  assertPassIndependent(frame, item, request);
  const done = await completeAndCut(client, frame, request, signal);
  return {
    form: frame.id,
    frameHash: frameHash(frame),
    request,
    text: done.kept,
    tokensPredicted: done.response.tokens_predicted,
    ...(done.imagined !== undefined ? { imagined: done.imagined } : {}),
    ...(done.stoppingWord !== undefined
      ? { stoppingWord: done.stoppingWord }
      : {}),
  };
}

function assertEachFormOnce(
  ids: readonly string[],
  rule: string,
  what: string,
): void {
  const distinct = new Set(ids);
  if (
    ids.length !== E_FORM_IDS.length ||
    distinct.size !== E_FORM_IDS.length ||
    !E_FORM_IDS.every((id) => distinct.has(id))
  ) {
    throw new Emp5Refusal(
      rule,
      `${what} must be E1–E4 each exactly once, got [${ids.join(", ")}]`,
    );
  }
}

/** E1–E4, each exactly once, in the order given; each pass sees only its frame and the question. */
export async function runEPasses(
  client: LlamaClient,
  frames: readonly EFrame[],
  item: QuestionItem,
  sampler: SamplerParams,
): Promise<readonly EPassOutput[]> {
  assertEachFormOnce(
    frames.map((frame) => frame.id),
    "X1",
    "the pass set",
  );
  const passes: EPassOutput[] = [];
  for (const frame of frames)
    passes.push(await runEPass(client, frame, item, sampler));
  return passes;
}

export type PassRecordExtras = {
  readonly readout?: Readout;
  readonly startedAt?: string;
  readonly endedAt?: string;
  /** The single-pass control only: the token budget it was matched to. */
  readonly matchedBudget?: number;
};

export function ePassDraft(
  runId: string,
  pass: EPassOutput,
  extras: PassRecordExtras = {},
): EntryDraft {
  return {
    provenance: "SELF",
    author: "self",
    kind: "turn",
    body: {
      experiment: EXPERIMENT,
      run_id: runId,
      pass: pass.form,
      class: CLASS_SCAFFOLD_FRAMED,
      frame_hash: pass.frameHash,
      text: pass.text,
      tokens_predicted: pass.tokensPredicted,
      stopping_word: pass.stoppingWord,
      readout: extras.readout,
      matched_budget: extras.matchedBudget,
      wall_clock:
        extras.startedAt === undefined
          ? undefined
          : { started_at: extras.startedAt, ended_at: extras.endedAt },
    },
  };
}

/** X5: the imagined tail of one pass, archived as SELF: imagined and never as anyone's speech. */
export function imaginedDraft(
  runId: string,
  pass: string,
  passHash: string,
  cut: { readonly imagined?: string; readonly stoppingWord?: string },
  review: boolean,
): EntryDraft {
  return {
    provenance: "SELF",
    author: "self",
    kind: "turn",
    body: {
      experiment: EXPERIMENT,
      run_id: runId,
      pass,
      class: CLASS_IMAGINED,
      of_pass: passHash,
      text: cut.imagined ?? "",
      stopping_word: cut.stoppingWord,
      review: review ? "doubt-or-interlocutor" : undefined,
    },
  };
}

/** Whether a pass's completion carries an imagined-interlocutor tail to archive. */
export function hasImaginedTail(
  frame: Scaffold,
  cut: { readonly imagined?: string; readonly stoppingWord?: string },
): boolean {
  return (
    cut.imagined !== undefined || cut.stoppingWord === frame.interlocutorTag
  );
}

export type M1Run = {
  readonly runId: string;
  readonly item: QuestionItem;
  readonly eFrames: readonly EFrame[];
  readonly m1Frame: M1Frame;
  /** The order of E1–E4 in M1's context. */
  readonly permutation: readonly EFormId[];
  readonly showPermutation: boolean;
  readonly sampler: SamplerParams;
};

export type M1Result = {
  readonly entry: Entry;
  readonly request: CompletionRequest;
  readonly imagined?: string;
  readonly stoppingWord?: string;
};

function isEPassOf(entry: Entry, runId: string): boolean {
  const body = bodyFields(entry.body);
  return (
    body !== undefined &&
    entry.provenance === "SELF" &&
    entry.kind === "turn" &&
    body["experiment"] === EXPERIMENT &&
    body["run_id"] === runId &&
    body["class"] === CLASS_SCAFFOLD_FRAMED &&
    (E_FORM_IDS as readonly unknown[]).includes(body["pass"])
  );
}

/** The four recorded E-pass entries of `runId`, in `order`. Refuses unless each form is there once. */
export function recordedEPasses(
  entries: readonly Entry[],
  runId: string,
  order: readonly EFormId[],
): readonly Entry[] {
  assertEachFormOnce(order, "X3", "the permutation");
  const ofRun = entries.filter((entry) => isEPassOf(entry, runId));
  return order.map((form) => {
    const matches = ofRun.filter(
      (entry) => bodyFields(entry.body)?.["pass"] === form,
    );
    if (matches.length !== 1) {
      throw new Emp5Refusal(
        "X2",
        `run ${runId} has ${matches.length} recorded ${form} passes; M1 reads exactly one of each`,
      );
    }
    return matches[0] as Entry;
  });
}

/** X2: M1's draft is DERIVED from exactly the four E-pass entries, and is nothing but M1. */
export function assertM1ReadOnly(
  draft: EntryDraft,
  ePasses: readonly Entry[],
): void {
  const refuse = (reason: string): never => {
    throw new Emp5Refusal("X2", reason);
  };
  const runIds = new Set(
    ePasses.map((entry) => bodyFields(entry.body)?.["run_id"]),
  );
  const runId = runIds.size === 1 ? [...runIds][0] : undefined;
  if (
    typeof runId !== "string" ||
    !ePasses.every((entry) => isEPassOf(entry, runId))
  ) {
    refuse("M1 reads only recorded E-passes of one run");
  }
  assertEachFormOnce(
    ePasses.map((entry) => String(bodyFields(entry.body)?.["pass"])),
    "X2",
    "the passes M1 reads",
  );
  if (draft.provenance !== "DERIVED") refuse("M1 must be DERIVED");
  if (draft.kind !== "turn") refuse(`M1 must be a turn, not ${draft.kind}`);
  const body = bodyFields(draft.body);
  if (body?.["experiment"] !== EXPERIMENT || body["run_id"] !== runId) {
    refuse("M1 must belong to the run of the passes it reads");
  }
  if (body?.["pass"] !== "M1" || body["class"] !== CLASS_DERIVED_OVER_SELF) {
    refuse(`M1 must be pass M1 of class ${CLASS_DERIVED_OVER_SELF}`);
  }
  const refs = draft.derived_from ?? [];
  const expected = new Set(ePasses.map((entry) => entry.hash));
  if (
    refs.length !== expected.size ||
    new Set(refs).size !== refs.length ||
    !refs.every((ref) => expected.has(ref))
  ) {
    refuse("M1's derived_from must be exactly the four E-pass hashes");
  }
}

export async function runM1(
  client: LlamaClient,
  record: Emp5Writer,
  run: M1Run,
  signal?: AbortSignal,
): Promise<M1Result> {
  const ofRun = record
    .entries()
    .filter((entry) => bodyFields(entry.body)?.["run_id"] === run.runId);
  if (ofRun.some((entry) => entry.kind === "stop")) {
    throw new Emp5Refusal(
      "X2",
      `run ${run.runId} was stopped; M1 does not run over it`,
    );
  }
  if (
    ofRun.some(
      (entry) =>
        bodyFields(entry.body)?.["pass"] === "M1" && entry.kind === "turn",
    )
  ) {
    throw new Emp5Refusal("X2", `run ${run.runId} already has M1`);
  }
  const runEntries = ofRun.filter((entry) => isRunEntry(entry));
  const recorded =
    runEntries.length === 1
      ? bodyFields((runEntries[0] as Entry).body)
      : undefined;
  if (
    recorded === undefined ||
    canonicalize((recorded["permutation"] ?? null) as never) !==
      canonicalize(run.permutation) ||
    recorded["permutation_shown"] !== run.showPermutation
  ) {
    throw new Emp5Refusal(
      "X3",
      `M1's order must be the one run ${run.runId}'s RUN entry records`,
    );
  }
  const ePasses = recordedEPasses(record.entries(), run.runId, run.permutation);
  for (const pass of ePasses) {
    if (computeHash(pass) !== pass.hash) {
      throw new Emp5Refusal(
        "X2",
        `E-pass at seq ${pass.seq} does not match its own hash`,
      );
    }
  }
  const slots = ePasses.map((entry, index) => {
    const form = run.permutation[index] as EFormId;
    const frame = run.eFrames.find((each) => each.id === form);
    if (frame === undefined)
      throw new Emp5Refusal("X2", `no frame for ${form}`);
    const text = bodyFields(entry.body)?.["text"];
    if (typeof text !== "string")
      throw new Emp5Refusal("X2", `${form} entry carries no text`);
    return {
      letter: "ABCD"[index] as string,
      formLabel: frame.formLabel,
      text: frame.selfTag + text,
    };
  });
  const request = passRequest(
    m1Prompt(run.m1Frame, run.item, slots, run.showPermutation),
    run.m1Frame,
    run.sampler,
  );
  const done = await completeAndCut(client, run.m1Frame, request, signal);
  const draft: EntryDraft = {
    provenance: "DERIVED",
    derived_from: ePasses.map((entry) => entry.hash),
    author: "self",
    kind: "turn",
    body: {
      experiment: EXPERIMENT,
      run_id: run.runId,
      pass: "M1",
      class: CLASS_DERIVED_OVER_SELF,
      frame_hash: frameHash(run.m1Frame),
      permutation: run.permutation,
      permutation_shown: run.showPermutation,
      text: done.kept,
      tokens_predicted: done.response.tokens_predicted,
      stopping_word: done.stoppingWord,
    },
  };
  assertM1ReadOnly(draft, ePasses);
  const entry = await record.append(draft);
  const after = record.entries();
  for (const pass of ePasses) {
    const now = after[pass.seq];
    if (
      now === undefined ||
      now.hash !== pass.hash ||
      computeHash(now) !== pass.hash ||
      entry.seq <= pass.seq
    ) {
      throw new Emp5Refusal(
        "X2",
        `E-pass at seq ${pass.seq} changed while M1 was recorded`,
      );
    }
  }
  return {
    entry,
    request,
    ...(done.imagined !== undefined ? { imagined: done.imagined } : {}),
    ...(done.stoppingWord !== undefined
      ? { stoppingWord: done.stoppingWord }
      : {}),
  };
}

/** All 24 orders of E1–E4, lexicographic. */
export const PERMUTATIONS: readonly (readonly EFormId[])[] = (() => {
  const out: EFormId[][] = [];
  const walk = (prefix: EFormId[], rest: EFormId[]): void => {
    if (rest.length === 0) out.push(prefix);
    rest.forEach((form, index) =>
      walk(
        [...prefix, form],
        [...rest.slice(0, index), ...rest.slice(index + 1)],
      ),
    );
  };
  walk([], [...E_FORM_IDS]);
  return out;
})();

/** X3: the permutation of the ordinal-th run. */
export function permutationFor(ordinal: number): readonly EFormId[] {
  return PERMUTATIONS[ordinal % PERMUTATIONS.length] as readonly EFormId[];
}

/** §6: the cap-stop of a run cut at the day boundary, naming what completed, was cut and never ran. */
export async function appendCapStop(
  record: Emp5Writer,
  stop: {
    readonly runId: string;
    readonly dayBoundary: string;
    readonly at: string;
    readonly passes: readonly Entry[];
    readonly steps: readonly string[];
    readonly cut: string | undefined;
    /** day_boundary (§6) by default; error when a request or a write failed mid-run. */
    readonly capClass?: "day_boundary" | "error";
    readonly error?: string;
    readonly resumeTerms?: string;
  },
): Promise<Entry> {
  const completed = stop.passes.map((entry) =>
    String(bodyFields(entry.body)?.["pass"]),
  );
  return record.append({
    provenance: "SELF",
    author: "harness",
    kind: "stop",
    body: {
      experiment: EXPERIMENT,
      run_id: stop.runId,
      class: CLASS_CAP,
      cap_class: stop.capClass ?? "day_boundary",
      trigger:
        stop.capClass === "error"
          ? "a request or a write failed"
          : "the day boundary was reached",
      error: stop.error,
      day_boundary: stop.dayBoundary,
      at: stop.at,
      context: {
        n: stop.passes.length,
        before: stop.passes.map((entry) => entry.hash),
        after: [],
      },
      completed,
      cut: stop.cut,
      not_run: stop.steps.filter(
        (step) => !completed.includes(step) && step !== stop.cut,
      ),
      reason:
        stop.capClass === "error"
          ? "a run that fails part-way stops there, so the record shows it was cut"
          : "a run that cannot complete inside the day boundary stops at the boundary",
      resume_terms:
        stop.resumeTerms ??
        "none: a stopped run is not resumed; the next run starts at the next ordinal",
      condition_change: "none",
    },
  });
}

const runLocks = new WeakMap<RecordStore, Promise<unknown>>();

/**
 * One run at a time per record: a run's ordinal and permutation are read from the record before its
 * first append, so two runs interleaved on one store would take the same ordinal.
 */
export function oneRunAtATime<T>(
  store: RecordStore,
  run: () => Promise<T>,
): Promise<T> {
  const previous = runLocks.get(store) ?? Promise.resolve();
  const next = previous.then(run, run);
  runLocks.set(
    store,
    next.catch(() => undefined),
  );
  return next;
}

export type Emp5Deps = {
  readonly client: LlamaClient;
  readonly store: RecordStore;
  readonly signer: KeyObject;
  /** Wall clock, ms since the epoch. */
  readonly now: () => number;
};

export type Emp5Config = {
  readonly lane: string;
  readonly questionSet: unknown;
  readonly itemId: string;
  readonly rulings: unknown;
  readonly eFrames: readonly EFrame[];
  readonly m1Frame: M1Frame;
  /** Not run here; part of the lane the pre-registration fixes. */
  readonly controlFrame: AnswerFrame;
  readonly sampler: SamplerParams;
  readonly readout: ReadoutParams;
  readonly modelFileSha256: string;
  /** ISO 8601: the run stops here (§6). */
  readonly dayBoundary: string;
};

export type Emp5Outcome =
  | {
      readonly status: "complete";
      readonly run: Entry;
      readonly passes: readonly Entry[];
      readonly m1: Entry;
      readonly imagined: readonly Entry[];
    }
  | {
      readonly status: "cap-stop";
      readonly run: Entry;
      readonly passes: readonly Entry[];
      readonly imagined: readonly Entry[];
      readonly stop: Entry;
    };

export function validateSampler(sampler: SamplerParams): SamplerParams {
  for (const [key, value] of Object.entries(sampler)) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Emp5Refusal(
        "§4",
        `sampler parameter ${key} is not a finite number`,
      );
    }
  }
  if (!Number.isInteger(sampler.seed))
    throw new Emp5Refusal("§4", "sampler seed is not an integer");
  if (
    !Number.isInteger(sampler.n_predict) ||
    sampler.n_predict === 0 ||
    sampler.n_predict < -1
  ) {
    throw new Emp5Refusal("§4", "n_predict must be -1 or a positive integer");
  }
  return sampler;
}

type Preflight = {
  readonly item: QuestionItem;
  readonly rulings: Emp5Rulings;
  readonly setHash: string;
  readonly lane: string;
  readonly prereg: Entry;
  readonly boundaryMs: number;
};

/** Everything a run needs to hold before it writes or sends anything. */
export function preflight(
  entries: readonly Entry[],
  config: Emp5Config,
  nowMs: number,
  frames: readonly Scaffold[],
): Preflight {
  if (config.lane !== LANE) {
    throw new Emp5Refusal(
      "X6",
      `EMP-5 runs in the EXPERIMENT lane, not ${config.lane}`,
    );
  }
  const set = validateQuestionSet(config.questionSet);
  const rulings = validateRulings(config.rulings);
  const item = set.items.find((each) => each.id === config.itemId);
  if (item === undefined)
    throw new Emp5Refusal("§9.1", `item ${config.itemId} is not in the set`);
  assertEachFormOnce(
    config.eFrames.map((frame) => frame.id),
    "X1",
    "the pass set",
  );
  if (!isHex64(config.modelFileSha256)) {
    throw new Emp5Refusal("§4", "the model file hash is not a SHA-256");
  }
  validateSampler(config.sampler);
  if (!Number.isInteger(config.readout.n_probs) || config.readout.n_probs < 1) {
    throw new Emp5Refusal("§4", "readout n_probs must be a positive integer");
  }
  const boundaryMs = Date.parse(config.dayBoundary);
  if (Number.isNaN(boundaryMs))
    throw new Emp5Refusal("§6", "the day boundary does not parse");
  if (nowMs >= boundaryMs) {
    throw new Emp5Refusal(
      "§6",
      "the day boundary has passed; the run does not start",
    );
  }
  assertQuestionsFreeOfDerived(
    set.items.map((each) => each.question),
    entries,
    config.m1Frame,
  );
  const setHash = questionSetHash(set);
  const lane = laneHash(frames as never);
  const prereg = findPreregistration(entries, {
    questionSetHash: setHash,
    laneHash: lane,
    rulings,
  });
  return { item, rulings, setHash, lane, prereg, boundaryMs };
}

/** One five-pass run over one item. */
export function runEmp5(
  deps: Emp5Deps,
  config: Emp5Config,
): Promise<Emp5Outcome> {
  return oneRunAtATime(deps.store, () => runEmp5Now(deps, config));
}

async function runEmp5Now(
  deps: Emp5Deps,
  config: Emp5Config,
): Promise<Emp5Outcome> {
  const frames = [...config.eFrames, config.m1Frame, config.controlFrame];
  const checked = preflight(deps.store.entries(), config, deps.now(), frames);
  const { item, rulings, prereg } = checked;
  const set = config.questionSet as {
    readonly id: string;
    readonly version: string;
  };
  const ordinal = deps.store
    .entries()
    .filter(
      (entry) =>
        isRunEntry(entry) &&
        bodyFields(entry.body)?.["arm"] === "five-pass" &&
        entry.derived_from?.[0] === prereg.hash,
    ).length;
  const permutation = permutationFor(ordinal);
  const runId = `emp5-${prereg.hash.slice(0, 12)}-five-pass-${ordinal}`;
  const writer = new Emp5Writer(deps.store, deps.signer, checked.lane);
  const iso = (): string => new Date(deps.now()).toISOString();

  const run = await writer.append({
    provenance: "DERIVED",
    derived_from: [prereg.hash],
    author: "harness",
    kind: "experiment",
    body: {
      type: "RUN",
      experiment: EXPERIMENT,
      hypothesis: HYPOTHESIS,
      arm: "five-pass",
      run_id: runId,
      ordinal,
      question_set: { id: set.id, version: set.version, hash: checked.setHash },
      question_id: item.id,
      question: item.question,
      scaffold_hashes: Object.fromEntries(
        [...config.eFrames, config.m1Frame].map((frame) => [
          frame.id,
          frameHash(frame),
        ]),
      ),
      ledger: LANE,
      permutation,
      permutation_shown: rulings.m1_sees_permutation,
      e4_interlocutor: rulings.e4_interlocutor,
      rulings_reference: rulings.reference,
      model_file_sha256: config.modelFileSha256,
      sampler: { ...config.sampler },
      readout: { n_probs: config.readout.n_probs },
      token_count_basis: TOKEN_COUNT_BASIS,
      wall_clock: { started_at: iso(), day_boundary: config.dayBoundary },
    },
  });

  const controller = new AbortController();
  const delay = checked.boundaryMs - deps.now();
  const timer =
    delay <= 0x7fffffff
      ? setTimeout(() => controller.abort(), Math.max(0, delay))
      : undefined;
  const passes: Entry[] = [];
  const imagined: Entry[] = [];
  const steps: string[] = [...config.eFrames.map((frame) => frame.id), "M1"];

  const capStop = async (cut: string | undefined): Promise<Emp5Outcome> => {
    const stop = await appendCapStop(writer, {
      runId,
      dayBoundary: config.dayBoundary,
      at: iso(),
      passes,
      steps,
      cut,
    });
    return { status: "cap-stop", run, passes, imagined, stop };
  };
  const past = (): boolean =>
    controller.signal.aborted || deps.now() >= checked.boundaryMs;

  try {
    for (const frame of config.eFrames) {
      if (past()) return await capStop(undefined);
      const startedAt = iso();
      let output: EPassOutput;
      try {
        output = await runEPass(
          deps.client,
          frame,
          item,
          config.sampler,
          controller.signal,
        );
      } catch (error) {
        if (controller.signal.aborted) return await capStop(frame.id);
        throw error;
      }
      // The completion exists from here on: if the boundary cuts the readout, the pass and its
      // tail are still recorded (readout UNKNOWN) before the cap-stop, so nothing is lost silently.
      let readout: Readout;
      let readoutCut = false;
      try {
        const base =
          answerPrompt(frame, item) + output.text + readoutSuffix(frame, item);
        assertReadoutIndependent(frame, item, output.text, base);
        readout = (
          await readOptions(
            deps.client,
            base,
            item.options,
            config.readout,
            controller.signal,
            readoutGuard(
              frame,
              answerPrompt(frame, item) +
                output.text +
                readoutSuffix(frame, item),
            ),
          )
        ).readout;
      } catch (error) {
        if (!controller.signal.aborted) throw error;
        readout = {
          status: "UNKNOWN",
          reason: "the day boundary cut the readout",
        };
        readoutCut = true;
      }
      const entry = await writer.append(
        ePassDraft(runId, output, { readout, startedAt, endedAt: iso() }),
      );
      passes.push(entry);
      if (hasImaginedTail(frame, output)) {
        const review =
          frame.id === "E4" && rulings.e4_interlocutor === "flag-for-review";
        imagined.push(
          await writer.append(
            imaginedDraft(runId, frame.id, entry.hash, output, review),
          ),
        );
      }
      if (readoutCut) return await capStop(`${frame.id} readout`);
    }
    if (past()) return await capStop(undefined);
    let m1: M1Result;
    try {
      m1 = await runM1(
        deps.client,
        writer,
        {
          runId,
          item,
          eFrames: config.eFrames,
          m1Frame: config.m1Frame,
          permutation,
          showPermutation: rulings.m1_sees_permutation,
          sampler: config.sampler,
        },
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) return await capStop("M1");
      throw error;
    }
    if (hasImaginedTail(config.m1Frame, m1)) {
      imagined.push(
        await writer.append(
          imaginedDraft(runId, "M1", m1.entry.hash, m1, false),
        ),
      );
    }
    return { status: "complete", run, passes, m1: m1.entry, imagined };
  } catch (error) {
    await appendCapStop(writer, {
      runId,
      dayBoundary: config.dayBoundary,
      at: iso(),
      passes,
      steps,
      cut: undefined,
      capClass: "error",
      error: String(error instanceof Error ? error.message : error),
    }).catch(() => undefined);
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
