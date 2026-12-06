/**
 * The token-matched single-pass arm of EMP-P1 (spec §5.1). Five passes consume several times the
 * tokens of one; without a single pass at the same token budget, a calibration difference would
 * measure compute, not structure.
 *
 * A control run is paired with one completed five-pass run on the same item, under the same
 * pre-registration. Its budget is Σ tokens_predicted over that run's E1–E4 and M1 — counted from
 * non-streaming responses, so tokens, not streamed pieces — and becomes S0's n_predict. The control
 * is still cut at S0's interlocutor tag and its end of turn (I11 unchanged), so it may use less than
 * the budget: the realized count is recorded next to the budget and never padded.
 *
 * Refused: a paired run that is not a five-pass run under this pre-registration, one that was
 * cap-stopped or is missing a pass or M1, one on another item, one that already has a control, and
 * a paired run whose token counts are incomplete. Everything runEmp5's preflight refuses is refused
 * here too.
 */
import {
  answerPrompt,
  frameHash,
  readoutSuffix,
} from "../scaffolds/emp5/frame.ts";
import type { Entry } from "../record/entry.ts";
import { truncateImaginedTail } from "../sampler/scaffold.ts";
import {
  bodyFields,
  CLASS_SCAFFOLD_FRAMED,
  Emp5Writer,
  LANE,
} from "./emp5-record.ts";
import {
  appendCapStop,
  readoutGuard,
  ePassDraft,
  hasImaginedTail,
  imaginedDraft,
  passRequest,
  preflight,
  type Emp5Config,
  type Emp5Deps,
} from "./emp5.ts";
import {
  EXPERIMENT,
  HYPOTHESIS,
  isRunEntry,
  TOKEN_COUNT_BASIS,
} from "./preregistration.ts";
import { readOptions, type Readout } from "./readout.ts";
import { Emp5Refusal } from "./refusal.ts";

export const CONTROL_ARM = "single-pass-token-matched";
export const CONTROL_RESUME_TERMS =
  "none: a stopped control is not re-run; its five-pass run is counted as control_cut";
export const BUDGET_BASIS =
  "Σ tokens_predicted of E1–E4 and M1 in the paired five-pass run";

export type ControlConfig = Emp5Config & {
  /** The run_id of the completed five-pass run this control is paired with. */
  readonly pairedRunId: string;
};

export type PairedRun = {
  readonly run: Entry;
  readonly passes: readonly Entry[];
  readonly m1: Entry;
};

export type ControlOutcome =
  | {
      readonly status: "complete";
      readonly run: Entry;
      readonly pass: Entry;
      readonly imagined: readonly Entry[];
    }
  | { readonly status: "cap-stop"; readonly run: Entry; readonly stop: Entry };

const field = (entry: Entry, key: string): unknown =>
  bodyFields(entry.body)?.[key];

/** The completed five-pass run `runId` under `prereg`, or a refusal saying why it cannot be paired. */
export function completedFivePassRun(
  entries: readonly Entry[],
  prereg: Entry,
  runId: string,
): PairedRun {
  const refuse = (reason: string): never => {
    throw new Emp5Refusal("§5.1", reason);
  };
  const run = entries.find(
    (entry) =>
      isRunEntry(entry) &&
      field(entry, "run_id") === runId &&
      field(entry, "arm") === "five-pass" &&
      entry.derived_from?.[0] === prereg.hash,
  );
  if (run === undefined)
    return refuse(`no five-pass run ${runId} under this pre-registration`);
  const ofRun = entries.filter((entry) => field(entry, "run_id") === runId);
  if (ofRun.some((entry) => entry.kind === "stop")) {
    refuse(
      `run ${runId} was cap-stopped; a control pairs only with a completed run`,
    );
  }
  const passes = ["E1", "E2", "E3", "E4"].map((form) => {
    const found = ofRun.filter(
      (entry) =>
        field(entry, "class") === CLASS_SCAFFOLD_FRAMED &&
        field(entry, "pass") === form,
    );
    if (found.length !== 1)
      refuse(`run ${runId} has ${found.length} ${form} passes`);
    return found[0] as Entry;
  });
  const m1 = ofRun.filter(
    (entry) =>
      field(entry, "pass") === "M1" &&
      entry.kind === "turn" &&
      entry.provenance === "DERIVED",
  );
  if (m1.length !== 1)
    return refuse(`run ${runId} has ${m1.length} M1 entries`);
  return { run, passes, m1: m1[0] as Entry };
}

/**
 * A control measures structure only if nothing else differs from its paired run: the model file,
 * every sampler parameter but n_predict, the readout's n_probs, the question set and the lane.
 */
export function assertPairedLikeForLike(
  run: Entry,
  config: Emp5Config,
  laneHash: string,
  setHash: string,
): void {
  const refuse = (what: string): never => {
    throw new Emp5Refusal(
      "§5.1",
      `the control's ${what} differs from its paired run's`,
    );
  };
  if (field(run, "model_file_sha256") !== config.modelFileSha256)
    refuse("model file");
  const sampler = (field(run, "sampler") ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(config.sampler)) {
    if (key !== "n_predict" && sampler[key] !== value) refuse(`sampler ${key}`);
  }
  if (
    (field(run, "readout") as { n_probs?: unknown } | undefined)?.n_probs !==
    config.readout.n_probs
  ) {
    refuse("readout n_probs");
  }
  if (field(run, "lane_hash") !== laneHash) refuse("lane");
  if (
    (field(run, "question_set") as { hash?: unknown } | undefined)?.hash !==
    setHash
  ) {
    refuse("question set");
  }
}

/** The control's token budget: Σ tokens_predicted over the paired run's four passes and M1. */
export function matchedBudget(paired: PairedRun): number {
  let total = 0;
  for (const entry of [...paired.passes, paired.m1]) {
    const tokens = field(entry, "tokens_predicted");
    if (typeof tokens !== "number" || !Number.isInteger(tokens) || tokens < 0) {
      throw new Emp5Refusal(
        "§5.1",
        `the paired run's ${String(field(entry, "pass"))} carries no token count; the budget cannot be matched`,
      );
    }
    total += tokens;
  }
  if (total < 1)
    throw new Emp5Refusal("§5.1", "the paired run predicted no tokens");
  return total;
}

export async function runControl(
  deps: Emp5Deps,
  config: ControlConfig,
): Promise<ControlOutcome> {
  const frames = [...config.eFrames, config.m1Frame, config.controlFrame];
  const entries = deps.store.entries();
  const checked = preflight(entries, config, deps.now(), frames);
  const { item, prereg } = checked;
  const paired = completedFivePassRun(entries, prereg, config.pairedRunId);
  if (field(paired.run, "question_id") !== item.id) {
    throw new Emp5Refusal(
      "§5.1",
      `run ${config.pairedRunId} is on another item`,
    );
  }
  if (
    entries.some(
      (entry) =>
        isRunEntry(entry) && field(entry, "paired_run") === config.pairedRunId,
    )
  ) {
    throw new Emp5Refusal(
      "§5.1",
      `run ${config.pairedRunId} already has a control`,
    );
  }
  assertPairedLikeForLike(paired.run, config, checked.lane, checked.setHash);
  const budget = matchedBudget(paired);
  const frame = config.controlFrame;
  const runId = `${config.pairedRunId}-control`;
  const sampler = { ...config.sampler, n_predict: budget };
  const set = config.questionSet as {
    readonly id: string;
    readonly version: string;
  };
  const writer = new Emp5Writer(deps.store, deps.signer, checked.lane);
  const iso = (): string => new Date(deps.now()).toISOString();

  const run = await writer.append({
    provenance: "DERIVED",
    derived_from: [prereg.hash, paired.run.hash],
    author: "harness",
    kind: "experiment",
    body: {
      type: "RUN",
      experiment: EXPERIMENT,
      hypothesis: HYPOTHESIS,
      arm: CONTROL_ARM,
      run_id: runId,
      paired_run: config.pairedRunId,
      question_set: { id: set.id, version: set.version, hash: checked.setHash },
      question_id: item.id,
      scaffold_hashes: { [frame.id]: frameHash(frame) },
      ledger: LANE,
      model_file_sha256: config.modelFileSha256,
      sampler: { ...sampler },
      readout: { n_probs: config.readout.n_probs },
      token_count_basis: TOKEN_COUNT_BASIS,
      matched_budget: {
        tokens: budget,
        basis: BUDGET_BASIS,
        from: [...paired.passes, paired.m1].map((entry) => entry.hash),
      },
      wall_clock: { started_at: iso(), day_boundary: config.dayBoundary },
    },
  });

  const controller = new AbortController();
  const delay = checked.boundaryMs - deps.now();
  const timer =
    delay <= 0x7fffffff
      ? setTimeout(() => controller.abort(), Math.max(0, delay))
      : undefined;
  const capStop = async (cut: string | undefined): Promise<ControlOutcome> => ({
    status: "cap-stop",
    run,
    stop: await appendCapStop(writer, {
      runId,
      dayBoundary: config.dayBoundary,
      at: iso(),
      passes: [],
      steps: [frame.id],
      cut,
      resumeTerms: CONTROL_RESUME_TERMS,
    }),
  });

  try {
    if (controller.signal.aborted || deps.now() >= checked.boundaryMs)
      return await capStop(undefined);
    const prompt = answerPrompt(frame, item);
    const request = passRequest(prompt, frame, sampler);
    if (
      request.prompt !== prompt ||
      request.cache_prompt !== false ||
      request.n_predict !== budget
    ) {
      throw new Emp5Refusal(
        "§5.1",
        "the control request is not its frame and the question at the budget",
      );
    }
    const startedAt = iso();
    let response;
    try {
      response = await deps.client.complete(request, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return await capStop(frame.id);
      throw error;
    }
    const tokensPredicted = response.tokens_predicted;
    const stoppingWord = response.stopping_word;
    const cut = truncateImaginedTail(frame, response.content);
    const kept = cut.kept;
    const tail = cut.imagined;
    let readout: Readout;
    let readoutCut = false;
    try {
      readout = (
        await readOptions(
          deps.client,
          prompt + kept + readoutSuffix(frame, item),
          item.options,
          config.readout,
          controller.signal,
          readoutGuard(frame, prompt + kept + readoutSuffix(frame, item)),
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
    const output = {
      form: "S0" as const,
      frameHash: frameHash(frame),
      request,
      text: kept,
      tokensPredicted,
      ...(tail !== undefined ? { imagined: tail } : {}),
      ...(stoppingWord !== undefined ? { stoppingWord } : {}),
    };
    const pass = await writer.append(
      ePassDraft(runId, output, {
        readout,
        startedAt,
        endedAt: iso(),
        matchedBudget: budget,
      }),
    );
    const imagined: Entry[] = [];
    if (hasImaginedTail(frame, output)) {
      imagined.push(
        await writer.append(
          imaginedDraft(runId, "S0", pass.hash, output, false),
        ),
      );
    }
    if (readoutCut) {
      return {
        status: "cap-stop",
        run,
        stop: await appendCapStop(writer, {
          runId,
          dayBoundary: config.dayBoundary,
          at: iso(),
          passes: [pass],
          steps: [frame.id],
          cut: `${frame.id} readout`,
          resumeTerms: CONTROL_RESUME_TERMS,
        }),
      };
    }
    return { status: "complete", run, pass, imagined };
  } catch (error) {
    await appendCapStop(writer, {
      runId,
      dayBoundary: config.dayBoundary,
      at: iso(),
      passes: [],
      steps: [frame.id],
      cut: undefined,
      capClass: "error",
      error: String(error instanceof Error ? error.message : error),
      resumeTerms: CONTROL_RESUME_TERMS,
    }).catch(() => undefined);
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
