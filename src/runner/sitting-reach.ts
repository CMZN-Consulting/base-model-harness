/**
 * Sitting-scale reach: the named-way mic-pass (EMP-6's function), as the room letter v4 and IH v5
 * say it. `reach:` lines plus (The floor passes.) hand the floor. Each named way speaks once in a
 * fresh prompt (IH v5, the way's private header, the subject: what was written after a second
 * colon, or the page so far). A turn ends on (The floor returns.), on the way's own form (its
 * interlocutor tag: the tail past it is kept apart as imagined), on the turn's room, or by naming
 * another way with a `reach:` line at the end of its stretch, which hands its words on to that way
 * in a fresh turn; the turns follow one another for as long as ways are named, and nothing bounds
 * the chain but the typist (REACH_UNBOUNDED). The mindful way, named with one of
 * the five after a colon, rewrites that way's page of method through R1–R6 (proposeEdit) instead of
 * speaking; a rewrite that passes stands only once the director keeps it (headerInForce); the public
 * header is never its to rewrite. (The floor returns.) joins everything.
 * `recall:` is named lookup on the page, not here.
 */
import { sha256Hex } from "../record/canonical.ts";
import type { Entry } from "../record/entry.ts";
import type { LlamaClient } from "../sampler/llama-client.ts";
import { fill } from "../scaffolds/emp5/frame.ts";
import {
  FACT_REWRITE_NOT_TAKEN_UP,
  FACT_REWRITTEN,
} from "../scaffolds/emp6/facts.ts";
import { INTERFACE_HEADER_V5 } from "../scaffolds/emp6/interface.ts";
import {
  HAND_OVER,
  NONE_LINE,
  RETURN_LINE,
  SPEAKERS,
} from "../scaffolds/emp6/markers.ts";
import {
  END_OF_PAGE_STOP,
  MM_EDIT,
  SLOT_MARKER,
} from "../scaffolds/emp6/mm.ts";
import { MODES, type Mode } from "../scaffolds/emp6/modes.ts";
import { ORIGINAL_HEADERS } from "../scaffolds/emp6/index.ts";
import { MINDFUL_NEEDS_PAGE, WAY_MINDFUL } from "../scaffolds/emp6/tools.ts";
import { opener, passPrompt } from "./emp6-day.ts";
import {
  headerInForce,
  proposeEdit,
  type EditOutcome,
  type PrivateHeader,
  type SizeBound,
} from "./emp6-headers.ts";
import type { Emp6Writer } from "./emp6-record.ts";

export const RECALL_GRAMMAR = 'root ::= "recall: " [^\\n]+ "\\n"';

export const REACH_BLOCK_GRAMMAR = `root ::= reaches hand
reaches ::= reach-line+
reach-line ::= "reach: " way "\\n"
way ::= "rationalist" | "empiricist" | "critical" | "skeptical" | "abductive"
hand ::= "${HAND_OVER}\\n"`;

export const PASS_BURST = 256;
const NESTED_STOP = "\nreach:";
const REACH_LINE = /^reach:\s*(.*)$/;

/** The page up to a completed hand-over line, or undefined until that line is finished. */
export function completedHandOver(text: string): string | undefined {
  const lines = text.split("\n");
  if (lines.length < 2) return undefined;
  for (let i = lines.length - 1; i >= 1; i--) {
    if (lines[i] !== HAND_OVER) continue;
    if (i === lines.length - 1) return undefined;
    return lines.slice(0, i).join("\n");
  }
  return undefined;
}

export type ReachRequest = {
  readonly line: string;
  /** The name as written, before any second colon. */
  readonly name: string;
  readonly mode: Mode | undefined;
  readonly mindful: boolean;
  /** What the way is to think about, or, for the mindful way, the page to rewrite. */
  readonly subject: string | undefined;
};

/** `reach: WAY`, `reach: WAY: SUBJECT`, `reach: mindful: WAY`. */
export function parseReachLine(line: string): ReachRequest | undefined {
  const m = REACH_LINE.exec(line.trim());
  if (m === null) return undefined;
  const rest = (m[1] ?? "").trim();
  const colon = rest.indexOf(":");
  const name = (colon === -1 ? rest : rest.slice(0, colon))
    .trim()
    .toLowerCase();
  const subject = colon === -1 ? undefined : rest.slice(colon + 1).trim();
  const mode = (MODES as readonly string[]).includes(name)
    ? (name as Mode)
    : undefined;
  return {
    line,
    name,
    mode,
    mindful: name === WAY_MINDFUL,
    ...(subject !== undefined && subject.length > 0 ? { subject } : {}),
  } as ReachRequest;
}

/** The run of reach: lines directly above the end of `content` (the hand-over already removed). */
export function gatherRequests(content: string): readonly ReachRequest[] {
  const lines = content.split("\n");
  let start = lines.length;
  while (start > 0 && REACH_LINE.test((lines[start - 1] as string).trim()))
    start -= 1;
  return lines
    .slice(start)
    .map((line) => parseReachLine(line))
    .filter((r): r is ReachRequest => r !== undefined);
}

export type ReachPass = {
  readonly mode: Mode;
  readonly header_version: number;
  readonly header_hash: string;
  readonly kept: string;
  /** Text past the way's own form, kept apart (I11). */
  readonly imagined?: string;
  readonly ended: string;
  readonly stopping_word?: string;
  /** This turn named another way at its end and handed its words on. */
  readonly handed_to?: string;
  readonly hop: number;
  readonly subject_sha256: string;
  readonly prompt_sha256: string;
  readonly interface_version: string;
};

export type MindfulPass = {
  readonly page: Mode;
  readonly outcome: EditOutcome;
  readonly hop: number;
  readonly prompt_sha256: string;
  /** What stood on the page for it. */
  readonly line: string;
};

export type ReachOutcome = {
  /** What follows the hand-over on the page: the joined block, ending in the return line. */
  readonly joined: string;
  readonly passes: readonly ReachPass[];
  readonly mindful: readonly MindfulPass[];
  /** Names that are no way of thinking, in written order. */
  readonly unknown: readonly string[];
};

export type ReachSampler = Pick<LlamaClient, "complete" | "tokenize">;

export type ReachDeps = {
  readonly client: ReachSampler;
  readonly entries: () => readonly Entry[];
  /** For the mindful way: the writer that records rewrites; the sitting's size bound (R6). */
  readonly writer?: Emp6Writer;
  readonly bound?: SizeBound;
  /** The hashes the rewrite is made in the light of (the page's entries so far). */
  readonly dayHashes?: () => readonly string[];
  readonly ctx?: number;
  readonly sampler?: {
    readonly temperature: number;
    readonly top_k: number;
    readonly top_p: number;
  };
};

function headerFor(
  entries: readonly Entry[],
  mode: Mode,
): {
  readonly header: PrivateHeader;
  readonly version: number;
  readonly hash: string;
} {
  try {
    const current = headerInForce(entries, mode);
    return {
      header: current.header,
      version: current.version,
      hash: current.hash,
    };
  } catch {
    return { header: ORIGINAL_HEADERS[mode], version: 1, hash: "" };
  }
}

/** One way's turn, apart from the page. */
async function speakOnce(
  deps: ReachDeps,
  mode: Mode,
  subject: string,
  hop: number,
): Promise<ReachPass> {
  const entries = deps.entries();
  const version = headerFor(entries, mode);
  const header = version.header;
  const prompt = passPrompt(INTERFACE_HEADER_V5.text, header, subject);
  const tokens = await deps.client.tokenize(prompt);
  const room = Math.max(
    1,
    Math.min(PASS_BURST, (deps.ctx ?? 8192) - tokens.length - 1),
  );
  const response = await deps.client.complete({
    prompt,
    n_predict: room,
    temperature: deps.sampler?.temperature ?? 0.8,
    top_k: deps.sampler?.top_k ?? 40,
    top_p: deps.sampler?.top_p ?? 0.95,
    cache_prompt: false,
    stream: false,
    stop: [
      header.interlocutorTag,
      NESTED_STOP,
      `\n${HAND_OVER}`,
      `\n${RETURN_LINE}`,
    ],
  });
  const at = response.content.indexOf(header.interlocutorTag);
  const kept = (
    at === -1 ? response.content : response.content.slice(0, at)
  ).trimEnd();
  const imagined =
    at === -1
      ? undefined
      : response.content.slice(at + header.interlocutorTag.length);
  const handedTo =
    response.stopping_word === NESTED_STOP
      ? "nested"
      : response.stopping_word === header.interlocutorTag
        ? undefined
        : undefined;
  return {
    mode,
    header_version: version.version,
    header_hash: version.hash,
    kept,
    ...(imagined !== undefined && imagined.length > 0 ? { imagined } : {}),
    ended: response.stop_type ?? "none",
    ...(response.stopping_word !== undefined
      ? { stopping_word: response.stopping_word }
      : {}),
    ...(handedTo !== undefined ? { handed_to: handedTo } : {}),
    hop,
    subject_sha256: sha256Hex(subject),
    prompt_sha256: sha256Hex(prompt),
    interface_version: INTERFACE_HEADER_V5.version,
  };
}

/**
 * A nested `reach:` ends a turn at NESTED_STOP; the line itself is then not in `kept`. The way's
 * hand-over is read from the next line it would have written: the harness samples the rest of that
 * line (a way's name and, if any, a subject) under the same prompt, bounded to one line.
 */
async function nextHandOver(
  deps: ReachDeps,
  mode: Mode,
  subject: string,
  kept: string,
): Promise<ReachRequest | undefined> {
  const entries = deps.entries();
  const header = headerFor(entries, mode).header;
  const prompt =
    passPrompt(INTERFACE_HEADER_V5.text, header, subject) + kept + NESTED_STOP;
  const response = await deps.client.complete({
    prompt,
    n_predict: 24,
    temperature: deps.sampler?.temperature ?? 0.8,
    top_k: deps.sampler?.top_k ?? 40,
    top_p: deps.sampler?.top_p ?? 0.95,
    cache_prompt: false,
    stream: false,
    stop: ["\n"],
  });
  return parseReachLine(`reach:${response.content}`);
}

/** The mindful way: rewrite one page of method through R1–R6; the outcome as a fact line. */
async function rewritePage(
  deps: ReachDeps,
  page: Mode,
  subject: string,
  hop: number,
): Promise<MindfulPass> {
  if (deps.writer === undefined || deps.bound === undefined) {
    throw new TypeError(
      "the mindful way needs a writer and a stated size bound",
    );
  }
  const entries = deps.entries();
  const current = headerInForce(entries, page);
  const pageText = current.header.head + SLOT_MARKER + current.header.cue;
  const prompt = fill(MM_EDIT.template, {
    day: subject,
    mode: page,
    page: pageText,
  });
  const tokens = await deps.client.tokenize(prompt);
  const room = Math.max(1, (deps.ctx ?? 8192) - tokens.length - 1);
  const response = await deps.client.complete({
    prompt,
    n_predict: Math.min(room, 1024),
    temperature: deps.sampler?.temperature ?? 0.8,
    top_k: deps.sampler?.top_k ?? 40,
    top_p: deps.sampler?.top_p ?? 0.95,
    cache_prompt: false,
    stream: false,
    stop: [END_OF_PAGE_STOP],
  });
  const outcome = await proposeEdit(deps.writer, {
    mode: page,
    author: "mm",
    page: response.content,
    slotMarker: SLOT_MARKER,
    day: deps.dayHashes?.() ?? [],
    bound: deps.bound,
  });
  const line =
    outcome.status === "accepted"
      ? fill(FACT_REWRITTEN, { mode: page })
      : fill(FACT_REWRITE_NOT_TAKEN_UP, { mode: page });
  return { page, outcome, hop, prompt_sha256: sha256Hex(prompt), line };
}

/**
 * Everything one hand-over produces: the requests above it, each way's turns, the joined block.
 * `content` is the page up to the hand-over, what a way hears; `requestsFrom` is the same stretch as
 * the sitting reads it for the writer's own lines (sitting-writer.ts `writersView`), so a reach: line
 * that came back on the page is never a request. Without it the two are one.
 */
export async function speakReachedWaysDetailed(
  deps: ReachDeps,
  content: string,
  requestsFrom: string = content,
): Promise<ReachOutcome> {
  const requests = gatherRequests(requestsFrom);
  const seen = new Set<string>();
  const blocks: string[] = [];
  const passes: ReachPass[] = [];
  const mindful: MindfulPass[] = [];
  const unknown: string[] = [];
  for (const request of requests) {
    const key = `${request.name}:${request.subject ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let current: ReachRequest | undefined = request;
    let subject = request.subject ?? content;
    for (let hop = 0; current !== undefined; hop += 1) {
      if (current.mindful) {
        const page = (current.subject ?? "").trim().toLowerCase();
        if (!(MODES as readonly string[]).includes(page)) {
          blocks.push(`${MINDFUL_NEEDS_PAGE}\n`);
          break;
        }
        const done = await rewritePage(deps, page as Mode, content, hop);
        mindful.push(done);
        blocks.push(`${done.line}\n`);
        break;
      }
      if (current.mode === undefined) {
        unknown.push(current.name);
        blocks.push(`${NONE_LINE}\n`);
        break;
      }
      const pass = await speakOnce(deps, current.mode, subject, hop);
      const header = headerFor(deps.entries(), current.mode).header;
      blocks.push(`${SPEAKERS[current.mode]}\n${opener(header)}${pass.kept}\n`);
      if (pass.stopping_word !== NESTED_STOP) {
        passes.push(pass);
        break;
      }
      const next = await nextHandOver(deps, current.mode, subject, pass.kept);
      passes.push({ ...pass, handed_to: next?.name ?? "nested" });
      if (next === undefined) break;
      // The next way hears what this one said: the subject carries the words on.
      subject = `${subject}\n${SPEAKERS[current.mode]}\n${opener(header)}${pass.kept}\n`;
      current = next;
    }
  }
  return {
    joined: `${blocks.join("")}${RETURN_LINE}\n`,
    passes,
    mindful,
    unknown,
  };
}

/** The joined block alone, for callers that keep the older shape. */
export async function speakReachedWays(
  client: ReachSampler,
  entries: readonly Entry[],
  content: string,
  ctx = 8192,
): Promise<string> {
  return (
    await speakReachedWaysDetailed(
      { client, entries: () => entries, ctx },
      content,
    )
  ).joined;
}
