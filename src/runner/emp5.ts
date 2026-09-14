/**
 * EMP-5 runner: four independent form passes, then the divergence reader over their recorded text.
 *
 *   X1  each E-pass request is its frame and the question and nothing else, in a fresh context;
 *       checked on every request before it leaves the harness (`assertPassIndependent`).
 *   X2  M1 runs only over E-passes already in the record, reads them from the record verbatim, and
 *       lands as its own DERIVED entry resolving to exactly those four (`assertM1ReadOnly`); the
 *       four entries are re-checked unchanged after M1 is appended.
 */
import type { JsonValue } from "../record/canonical.ts";
import type { Entry, EntryDraft } from "../record/entry.ts";
import type { RecordStore } from "../record/store.ts";
import type { CompletionRequest, LlamaClient } from "../sampler/llama-client.ts";
import { stopSequences, type Scaffold } from "../sampler/scaffold.ts";
import {
  answerPrompt,
  E_FORM_IDS,
  frameHash,
  m1Prompt,
  type EFormId,
  type EFrame,
  type M1Frame,
  type QuestionItem,
} from "../scaffolds/emp5/frame.ts";

export const EXPERIMENT = "EMP-5";
export const CLASS_SCAFFOLD_FRAMED = "SELF: scaffold-framed";
export const CLASS_DERIVED_OVER_SELF = "SELF: derived-over-self";
export const CLASS_IMAGINED = "SELF: imagined";

/** A run the harness will not make, or a record it will not write. `rule` names the invariant. */
export class Emp5Refusal extends Error {
  override readonly name = "Emp5Refusal";
  constructor(
    readonly rule: string,
    readonly reason: string,
  ) {
    super(`EMP-5 refused (${rule}): ${reason}`);
  }
}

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
  readonly form: EFormId;
  readonly frameHash: string;
  readonly request: CompletionRequest;
  /** The Model's words for this pass. */
  readonly text: string;
  readonly tokensPredicted: number | undefined;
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
    cache_prompt: false,
  };
}

/** X1: the request is the frame and the question, nothing else, in a fresh context. */
export function assertPassIndependent(
  frame: EFrame,
  item: QuestionItem,
  request: CompletionRequest,
): void {
  if (request.cache_prompt !== false) {
    throw new Emp5Refusal("X1", `${frame.id} request does not ask for a fresh context`);
  }
  if (request.prompt !== answerPrompt(frame, item)) {
    throw new Emp5Refusal("X1", `${frame.id} prompt is not exactly its frame and the question`);
  }
}

export async function runEPass(
  client: LlamaClient,
  frame: EFrame,
  item: QuestionItem,
  sampler: SamplerParams,
): Promise<EPassOutput> {
  const request = passRequest(answerPrompt(frame, item), frame, sampler);
  assertPassIndependent(frame, item, request);
  const response = await client.complete(request);
  return {
    form: frame.id,
    frameHash: frameHash(frame),
    request,
    text: response.content,
    tokensPredicted: response.tokens_predicted,
  };
}

function assertEachFormOnce(ids: readonly string[], rule: string, what: string): void {
  const distinct = new Set(ids);
  if (
    ids.length !== E_FORM_IDS.length ||
    distinct.size !== E_FORM_IDS.length ||
    !E_FORM_IDS.every((id) => distinct.has(id))
  ) {
    throw new Emp5Refusal(rule, `${what} must be E1–E4 each exactly once, got [${ids.join(", ")}]`);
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
  for (const frame of frames) passes.push(await runEPass(client, frame, item, sampler));
  return passes;
}

export function ePassDraft(runId: string, pass: EPassOutput): EntryDraft {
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
    },
  };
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
};

type BodyFields = { readonly [key: string]: JsonValue | undefined };

/** The body of an entry as an object, or undefined when it is not one. */
export function bodyFields(body: JsonValue): BodyFields | undefined {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as BodyFields)
    : undefined;
}

function isEPassOf(entry: Entry, runId: string): boolean {
  const body = bodyFields(entry.body);
  return (
    body !== undefined &&
    entry.provenance === "SELF" &&
    entry.kind === "turn" &&
    body["experiment"] === EXPERIMENT &&
    body["run_id"] === runId &&
    body["class"] === CLASS_SCAFFOLD_FRAMED &&
    (E_FORM_IDS as readonly JsonValue[]).includes(body["pass"] ?? null)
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
    const matches = ofRun.filter((entry) => bodyFields(entry.body)?.["pass"] === form);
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
export function assertM1ReadOnly(draft: EntryDraft, ePasses: readonly Entry[]): void {
  const refuse = (reason: string): never => {
    throw new Emp5Refusal("X2", reason);
  };
  const runIds = new Set(ePasses.map((entry) => bodyFields(entry.body)?.["run_id"]));
  const runId = runIds.size === 1 ? [...runIds][0] : undefined;
  if (typeof runId !== "string" || !ePasses.every((entry) => isEPassOf(entry, runId))) {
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
  store: RecordStore,
  run: M1Run,
): Promise<M1Result> {
  const ePasses = recordedEPasses(store.entries(), run.runId, run.permutation);
  const slots = ePasses.map((entry, index) => {
    const form = run.permutation[index] as EFormId;
    const frame = run.eFrames.find((each) => each.id === form);
    if (frame === undefined) throw new Emp5Refusal("X2", `no frame for ${form}`);
    const text = bodyFields(entry.body)?.["text"];
    if (typeof text !== "string") throw new Emp5Refusal("X2", `${form} entry carries no text`);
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
  const response = await client.complete(request);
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
      text: response.content,
      tokens_predicted: response.tokens_predicted,
    },
  };
  assertM1ReadOnly(draft, ePasses);
  const entry = await store.append(draft);
  const after = store.entries();
  for (const pass of ePasses) {
    if (after[pass.seq]?.hash !== pass.hash || entry.seq <= pass.seq) {
      throw new Emp5Refusal("X2", `E-pass at seq ${pass.seq} changed while M1 was recorded`);
    }
  }
  return { entry, request };
}
