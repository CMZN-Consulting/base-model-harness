/**
 * An EMP-6 day: the base state thinks under the interface header alone, hands the mic to the modes
 * it names, rests while their turns run, resumes over the joined block, and sleeps at its own EOS
 * (spec EMP6 §D, §J; interception mechanics M1–M12 as approved).
 *
 *   Gathering  a hand-over stop ends the base state's segment; the request block is the run of
 *              reach: lines directly above it. Request lines anywhere else are unterminated:
 *              recorded, never executed.
 *   Passes     each named mode runs once, in a fresh context: interface header, its private header's
 *              head, the day's content, its cue. Requests written inside a pass are nested: recorded,
 *              never executed. A pass's EOS is its return (return_by speaker); any other end is a
 *              return the harness pays (return_by harness).
 *   Join       after the hand-over, each request in written order: its speaker line, the mode's
 *              opener and the pass's kept text verbatim — or the no-such-way line — then the return.
 *   Sleep      only the base state's EOS. A full context is a context_full cap-stop, never sleep and
 *              never a shift; the request bounds and the day boundary are cap-stops too.
 *   Record     every request's prompt sha256; segments after a join derive from exactly the joined
 *              passes; imagined speaker lines are cut and archived.
 */
import type { KeyObject } from "node:crypto";
import { sha256Hex } from "../record/canonical.ts";
import type { Entry, EntryDraft } from "../record/entry.ts";
import type { RecordStore } from "../record/store.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  LlamaClient,
} from "../sampler/llama-client.ts";
import {
  HAND_OVER,
  NONE_LINE,
  RETURN_LINE,
  SPEAKERS,
} from "../scaffolds/emp6/markers.ts";
import {
  bodyFields,
  CLASS_CAP,
  CLASS_IMAGINED,
  CLASS_SCAFFOLD_FRAMED,
  LANE,
} from "./emp5-record.ts";
import type { SamplerParams } from "./emp5.ts";
import {
  currentHeader,
  MODES,
  runHeaders,
  type Mode,
  type PrivateHeader,
} from "./emp6-headers.ts";
import { EMP6, Emp6Writer } from "./emp6-record.ts";
import { validateEmp6Rulings } from "./emp6-rulings.ts";
import { Emp5Refusal } from "./refusal.ts";

export const CLASS_NORMAL_MODE = "SELF: normal-mode";
export const CLASS_SLEEP = "sleep";
const REQUEST = /^reach: (\S.*)$/;
const NESTED_STOP = "\nreach:";

export type Bound = number | "none";
export type Bounds = {
  readonly maxBlocks: Bound;
  readonly maxRequestsPerBlock: Bound;
};

/** M10: both bounds stated — a positive integer or "none" — never defaulted. */
export function validateBounds(value: unknown): Bounds {
  const bound = (key: string): Bound => {
    const raw = (value as Record<string, unknown> | null | undefined)?.[key];
    if (raw === "none") return "none";
    if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1)
      return raw;
    throw new Emp5Refusal(
      "M10",
      `${key} must be stated: a positive integer or "none"`,
    );
  };
  if (typeof value !== "object" || value === null) {
    throw new Emp5Refusal("M10", "the request bounds must be stated");
  }
  return {
    maxBlocks: bound("maxBlocks"),
    maxRequestsPerBlock: bound("maxRequestsPerBlock"),
  };
}

export type Request = {
  readonly line: string;
  readonly name: string;
  readonly mode: Mode | undefined;
};

export type Gathered = {
  /** The block directly above the hand-over, in written order. */
  readonly requests: readonly Request[];
  /** Request lines elsewhere in the segment: not executed. */
  readonly unterminated: readonly string[];
};

/** M2: the request block at the tail of a segment that stopped on the hand-over. */
export function gatherBlock(content: string): Gathered {
  const lines = content.split("\n");
  let start = lines.length;
  while (start > 0 && REQUEST.test(lines[start - 1] as string)) start -= 1;
  const requests = lines.slice(start).map((line) => {
    const name = (REQUEST.exec(line)?.[1] ?? "").trim();
    const mode = (MODES as readonly string[]).includes(name)
      ? (name as Mode)
      : undefined;
    return { line, name, mode };
  });
  return {
    requests,
    unterminated: requestLines(lines.slice(0, start).join("\n")),
  };
}

/** Every request line in a text (for unterminated and nested requests). */
export function requestLines(text: string): readonly string[] {
  return text.split("\n").filter((line) => REQUEST.test(line));
}

/** The line a mode's turn opens with in a join: its cue's last paragraph. */
export function opener(header: PrivateHeader): string {
  const at = header.cue.lastIndexOf("\n\n");
  return at === -1 ? header.cue.replace(/^\n+/, "") : header.cue.slice(at + 2);
}

/** A reached pass's prompt: interface header, head, the day's content, cue. */
export function passPrompt(
  interfaceText: string,
  header: PrivateHeader,
  content: string,
): string {
  return interfaceText + header.head + content + header.cue;
}

export type JoinedTurn =
  | {
      readonly kind: "turn";
      readonly mode: Mode;
      readonly header: PrivateHeader;
      readonly kept: string;
    }
  | { readonly kind: "none"; readonly name: string };

/** M7: what follows the hand-over: each turn in written order, then the return. */
export function joinBlock(turns: readonly JoinedTurn[]): string {
  const blocks = turns.map((turn) =>
    turn.kind === "turn"
      ? `${SPEAKERS[turn.mode]}\n${opener(turn.header)}${turn.kept}\n`
      : `${NONE_LINE}\n`,
  );
  return `${blocks.join("")}${RETURN_LINE}\n`;
}

export type DayDeps = {
  readonly client: LlamaClient;
  readonly store: RecordStore;
  readonly signer: KeyObject;
  readonly now: () => number;
};

export type DayConfig = {
  readonly lane: string;
  readonly laneHash: string;
  /** The interface header text; the record must hold it as the director's INTERFACE_VERSION. */
  readonly interfaceText: string;
  /** The base state's prompt before the day's content: begins with the interface header. */
  readonly opening: string;
  /** The day's content, given to the base state and to every reached pass. */
  readonly content: string;
  readonly sampler: Omit<SamplerParams, "n_predict">;
  /** The context window; every request's n_predict is the room left in it. */
  readonly ctx: number;
  readonly bounds: unknown;
  readonly dayBoundary: string;
  /** §G: every open question, ruled; see emp6-rulings.ts. */
  readonly rulings: unknown;
};

export type DayOutcome = {
  readonly status: "sleep" | "cap-stop";
  /** The day's page as it stands at the end: the content and everything written and joined after it. */
  readonly page: string;
  readonly run: Entry;
  readonly segments: readonly Entry[];
  readonly passes: readonly Entry[];
  readonly imagined: readonly Entry[];
  readonly stop: Entry;
};

export async function runDay(
  deps: DayDeps,
  config: DayConfig,
): Promise<DayOutcome> {
  if (config.lane !== LANE)
    throw new Emp5Refusal("X6", `EMP-6 runs in the EXPERIMENT lane`);
  const rulings = validateEmp6Rulings(config.rulings);
  if (rulings.m1 === "divergence-reader") {
    throw new Emp5Refusal(
      "§G",
      "M1 over a day's passes is not built: its place in a day awaits design",
    );
  }
  const bounds = validateBounds(config.bounds);
  if (!Number.isInteger(config.ctx) || config.ctx < 1) {
    throw new Emp5Refusal(
      "§J.6",
      "the context window must be stated as a positive integer",
    );
  }
  if (!config.opening.startsWith(config.interfaceText)) {
    throw new Emp5Refusal(
      "§D.1",
      "the base state's prompt must begin with the interface header",
    );
  }
  const boundaryMs = Date.parse(config.dayBoundary);
  if (Number.isNaN(boundaryMs) || deps.now() >= boundaryMs) {
    throw new Emp5Refusal(
      "§6",
      "the day boundary does not parse or has passed",
    );
  }
  const entries = deps.store.entries();
  const interfaceHash = sha256Hex(config.interfaceText);
  const interfaceEntry = [...entries].reverse().find((entry) => {
    const body = bodyFields(entry.body);
    return (
      body?.["experiment"] === EMP6 && body["type"] === "INTERFACE_VERSION"
    );
  });
  if (
    interfaceEntry === undefined ||
    bodyFields(interfaceEntry.body)?.["hash"] !== interfaceHash
  ) {
    throw new Emp5Refusal(
      "R8",
      "the record's current interface header is not the one this day runs under",
    );
  }
  const headers = runHeaders(entries, interfaceHash);
  const current = new Map(
    MODES.map((mode) => [mode, currentHeader(entries, mode)]),
  );
  const writer = new Emp6Writer(deps.store, deps.signer, config.laneHash);
  const ordinal = entries.filter((entry) => {
    const body = bodyFields(entry.body);
    return body?.["experiment"] === EMP6 && body["type"] === "RUN";
  }).length;
  const runId = `emp6-day-${ordinal}`;
  const iso = (): string => new Date(deps.now()).toISOString();

  const run = await writer.append({
    provenance: "DERIVED",
    derived_from: [
      interfaceEntry.hash,
      ...MODES.map(
        (mode) => (current.get(mode) as { entry: Entry }).entry.hash,
      ),
    ],
    author: "harness",
    kind: "experiment",
    body: {
      experiment: EMP6,
      type: "RUN",
      run_id: runId,
      ordinal,
      ...headers,
      ctx: config.ctx,
      bounds,
      sampler: { ...config.sampler },
      content_sha256: sha256Hex(config.content),
      rulings: rulings as unknown as Record<string, never>,
      wall_clock: { started_at: iso(), day_boundary: config.dayBoundary },
    },
  });

  const controller = new AbortController();
  const delay = boundaryMs - deps.now();
  const timer =
    delay <= 0x7fffffff
      ? setTimeout(() => controller.abort(), Math.max(0, delay))
      : undefined;
  const segments: Entry[] = [];
  const passes: Entry[] = [];
  const imagined: Entry[] = [];
  const baseStops = [
    `\n${HAND_OVER}`,
    `\n${RETURN_LINE}`,
    ...MODES.map((mode) => `\n${SPEAKERS[mode]}`),
    `\n${NONE_LINE}`,
  ];
  let transcript = "";
  let joinedSinceLastSegment: string[] = [];
  let blocks = 0;

  let lastContent = "";
  const outcome = (status: DayOutcome["status"], stop: Entry): DayOutcome => ({
    status,
    page: config.content + transcript + lastContent,
    run,
    segments,
    passes,
    imagined,
    stop,
  });
  const stop = async (
    cls: string,
    extra: Record<string, string> = {},
  ): Promise<Entry> =>
    writer.append({
      provenance: "SELF",
      author: "harness",
      kind: "stop",
      body: {
        experiment: EMP6,
        run_id: runId,
        class: cls,
        at: iso(),
        segments: segments.length,
        ...extra,
      },
    });
  const capStop = async (
    capClass: string,
    extra: Record<string, string> = {},
  ): Promise<DayOutcome> =>
    outcome(
      "cap-stop",
      await stop(CLASS_CAP, { cap_class: capClass, ...extra }),
    );
  const past = (): boolean =>
    controller.signal.aborted || deps.now() >= boundaryMs;
  const sampled = (
    prompt: string,
    room: number,
    stops: readonly string[],
  ): CompletionRequest => ({
    prompt,
    temperature: config.sampler.temperature,
    top_k: config.sampler.top_k,
    top_p: config.sampler.top_p,
    min_p: config.sampler.min_p,
    repeat_penalty: config.sampler.repeat_penalty,
    seed: config.sampler.seed,
    n_predict: room,
    stop: stops,
    stream: false,
    cache_prompt: false,
  });
  const roomFor = async (prompt: string): Promise<number> =>
    config.ctx -
    (await deps.client.tokenize(prompt, controller.signal)).length -
    1;
  const call = async (
    request: CompletionRequest,
  ): Promise<CompletionResponse | undefined> => {
    try {
      return await deps.client.complete(request, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return undefined;
      throw error;
    }
  };

  try {
    for (;;) {
      if (past()) return await capStop("day_boundary");
      const prompt = config.opening + config.content + transcript;
      const room = await roomFor(prompt);
      if (room < 1) return await capStop("context_full");
      const response = await call(sampled(prompt, room, baseStops));
      if (response === undefined) return await capStop("day_boundary");
      const content = response.content;
      lastContent = content;
      const handedOver =
        response.stop_type === "word" &&
        response.stopping_word === `\n${HAND_OVER}`;
      const gathered = handedOver
        ? gatherBlock(content)
        : { requests: [], unterminated: requestLines(content) };
      const seen = new Set<string>();
      const duplicates: string[] = [];
      const distinct = gathered.requests.filter((request) => {
        if (seen.has(request.name)) {
          duplicates.push(request.name);
          return false;
        }
        seen.add(request.name);
        return true;
      });
      const segmentDraft: EntryDraft = {
        provenance: joinedSinceLastSegment.length > 0 ? "DERIVED" : "SELF",
        ...(joinedSinceLastSegment.length > 0
          ? { derived_from: joinedSinceLastSegment }
          : {}),
        author: "self",
        kind: "turn",
        body: {
          experiment: EMP6,
          run_id: runId,
          class: CLASS_NORMAL_MODE,
          segment: segments.length,
          text: content,
          stop_type: response.stop_type,
          stopping_word: response.stopping_word,
          prompt_sha256: sha256Hex(prompt),
          tokens_predicted: response.tokens_predicted,
          unterminated: [...gathered.unterminated],
          block: handedOver
            ? {
                requests: gathered.requests.map((request) => request.line),
                unknown: distinct
                  .filter((request) => request.mode === undefined)
                  .map((r) => r.name),
                duplicates,
              }
            : undefined,
        },
      };
      const segment = await writer.append(segmentDraft);
      segments.push(segment);
      joinedSinceLastSegment = [];

      if (response.stop_type === "eos")
        return outcome("sleep", await stop(CLASS_SLEEP));

      if (handedOver) {
        if (gathered.requests.length > 0) {
          const overBlocks =
            bounds.maxBlocks !== "none" && blocks + 1 > bounds.maxBlocks;
          const overWidth =
            bounds.maxRequestsPerBlock !== "none" &&
            gathered.requests.length > bounds.maxRequestsPerBlock;
          if (overBlocks || overWidth) return await capStop("request_bound");
          blocks += 1;
        }
        const turns: JoinedTurn[] = [];
        for (const [position, request] of distinct.entries()) {
          if (request.mode === undefined) {
            turns.push({ kind: "none", name: request.name });
            continue;
          }
          if (past()) return await capStop("day_boundary");
          const version = current.get(request.mode) as NonNullable<
            ReturnType<typeof current.get>
          >;
          const header = version.header;
          const reachedPrompt = passPrompt(
            config.interfaceText,
            header,
            config.content,
          );
          const passRoom = await roomFor(reachedPrompt);
          const passResponse =
            passRoom < 1
              ? ({
                  content: "",
                  stop: true,
                  stop_type: "limit",
                } as CompletionResponse)
              : await call(
                  sampled(reachedPrompt, passRoom, [
                    header.interlocutorTag,
                    NESTED_STOP,
                    ...baseStops,
                  ]),
                );
          if (passResponse === undefined) return await capStop("day_boundary");
          const at = passResponse.content.indexOf(header.interlocutorTag);
          const kept =
            at === -1
              ? passResponse.content
              : passResponse.content.slice(0, at);
          const tail =
            at === -1
              ? undefined
              : passResponse.content.slice(at + header.interlocutorTag.length);
          const pass = await writer.append({
            provenance: "SELF",
            author: "self",
            kind: "turn",
            body: {
              experiment: EMP6,
              run_id: runId,
              class: CLASS_SCAFFOLD_FRAMED,
              mode: request.mode,
              header_version: version.version,
              header_hash: version.hash,
              reached_by: segment.hash,
              block: blocks,
              position,
              text: kept,
              return_by:
                passResponse.stop_type === "eos" ? "speaker" : "harness",
              ended:
                passResponse.stop_type === "limit"
                  ? "context_full"
                  : (passResponse.stop_type ?? "none"),
              stopping_word: passResponse.stopping_word,
              nested: passResponse.stopping_word === NESTED_STOP,
              prompt_sha256:
                passRoom < 1 ? undefined : sha256Hex(reachedPrompt),
              tokens_predicted: passResponse.tokens_predicted,
            },
          });
          passes.push(pass);
          joinedSinceLastSegment.push(pass.hash);
          if (
            tail !== undefined ||
            passResponse.stopping_word === header.interlocutorTag
          ) {
            imagined.push(
              await writer.append({
                provenance: "SELF",
                author: "self",
                kind: "turn",
                body: {
                  experiment: EMP6,
                  run_id: runId,
                  class: CLASS_IMAGINED,
                  of_pass: pass.hash,
                  text: tail ?? "",
                  stopping_word: passResponse.stopping_word,
                  review:
                    request.mode === "skeptical" &&
                    rulings.e4_interlocutor === "flag-for-review"
                      ? "doubt-or-interlocutor"
                      : undefined,
                },
              }),
            );
          }
          turns.push({ kind: "turn", mode: request.mode, header, kept });
        }
        transcript += `${content}\n${HAND_OVER}\n${joinBlock(turns)}`;
        lastContent = "";
        continue;
      }

      if (
        response.stop_type === "word" &&
        response.stopping_word !== undefined
      ) {
        imagined.push(
          await writer.append({
            provenance: "SELF",
            author: "self",
            kind: "turn",
            body: {
              experiment: EMP6,
              run_id: runId,
              class: CLASS_IMAGINED,
              of_segment: segment.hash,
              text: "",
              stopping_word: response.stopping_word,
            },
          }),
        );
        transcript += content;
        lastContent = "";
        continue;
      }
      if (response.stop_type === "limit") return await capStop("context_full");
      return await capStop("error", {
        error: "the completion ended without a known stop",
      });
    }
  } catch (error) {
    await stop(CLASS_CAP, {
      cap_class: "error",
      error: String(error instanceof Error ? error.message : error),
    }).catch(() => undefined);
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
