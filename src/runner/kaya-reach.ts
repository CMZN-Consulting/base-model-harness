/**
 * Sitting-scale reach: the named-way mic-pass. `reach:` lines plus (The floor passes.) hand the
 * floor; each named way speaks once in a fresh prompt (IH v3, the way's private header, the page so
 * far); (The floor returns.) joins them. `recall:` stays named lookup. These grammars open a sitting
 * so the page does both before it copies. Each pass comes back with what a record needs of it.
 */
import { sha256Hex } from "../record/canonical.ts";
import type { LlamaClient } from "../sampler/llama-client.ts";
import { INTERFACE_HEADER_V3 } from "../scaffolds/emp6/interface.ts";
import { HAND_OVER } from "../scaffolds/emp6/markers.ts";
import { ORIGINAL_HEADERS } from "../scaffolds/emp6/index.ts";
import type { Mode } from "../scaffolds/emp6/modes.ts";
import { gatherBlock, joinBlock, passPrompt, type JoinedTurn } from "./emp6-day.ts";
import { currentHeader } from "./emp6-headers.ts";
import type { Entry } from "../record/entry.ts";

export const RECALL_GRAMMAR = 'root ::= "recall: " [^\\n]+ "\\n"';

export const REACH_BLOCK_GRAMMAR = `root ::= reaches hand
reaches ::= reach-line+
reach-line ::= "reach: " way "\\n"
way ::= "rationalist" | "empiricist" | "critical" | "skeptical" | "abductive"
hand ::= "${HAND_OVER}\\n"`;

const PASS_BURST = 96;
const NESTED_STOP = "\nreach:";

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

export type ReachPass = {
  readonly mode: Mode;
  readonly header_version: number;
  readonly header_hash: string;
  readonly kept: string;
  readonly ended: string;
  readonly stopping_word?: string;
  readonly nested: boolean;
  readonly prompt_sha256: string;
  readonly interface_version: string;
};

export type ReachOutcome = {
  /** What follows the hand-over on the page: the joined block, ending in the return line. */
  readonly joined: string;
  readonly passes: readonly ReachPass[];
  /** Names that are no way of thinking, in written order. */
  readonly unknown: readonly string[];
};

export type ReachSampler = Pick<LlamaClient, "complete" | "tokenize">;

export async function speakReachedWaysDetailed(
  client: ReachSampler,
  entries: readonly Entry[],
  content: string,
  ctx = 8192,
): Promise<ReachOutcome> {
  const gathered = gatherBlock(content);
  const seen = new Set<string>();
  const turns: JoinedTurn[] = [];
  const passes: ReachPass[] = [];
  const unknown: string[] = [];
  for (const request of gathered.requests) {
    if (seen.has(request.name)) continue;
    seen.add(request.name);
    if (request.mode === undefined) {
      turns.push({ kind: "none", name: request.name });
      unknown.push(request.name);
      continue;
    }
    const mode = request.mode as Mode;
    const version = (() => {
      try {
        const current = currentHeader(entries, mode);
        return { header: current.header, version: current.version, hash: current.hash };
      } catch {
        return { header: ORIGINAL_HEADERS[mode], version: 1, hash: "" };
      }
    })();
    const header = version.header;
    const prompt = passPrompt(INTERFACE_HEADER_V3.text, header, content);
    const tokens = await client.tokenize(prompt);
    const room = Math.max(1, Math.min(PASS_BURST, ctx - tokens.length - 1));
    const response = await client.complete({
      prompt,
      n_predict: room,
      temperature: 0.8,
      top_k: 40,
      top_p: 0.95,
      cache_prompt: false,
      stream: false,
      stop: [header.interlocutorTag, NESTED_STOP, `\n${HAND_OVER}`],
    });
    const at = response.content.indexOf(header.interlocutorTag);
    const kept = (at === -1 ? response.content : response.content.slice(0, at)).trimEnd();
    turns.push({ kind: "turn", mode, header, kept });
    passes.push({
      mode,
      header_version: version.version,
      header_hash: version.hash,
      kept,
      ended: response.stop_type ?? "none",
      ...(response.stopping_word !== undefined ? { stopping_word: response.stopping_word } : {}),
      nested: response.stopping_word === NESTED_STOP,
      prompt_sha256: sha256Hex(prompt),
      interface_version: INTERFACE_HEADER_V3.version,
    });
  }
  return { joined: joinBlock(turns), passes, unknown };
}

/** The joined block alone. */
export async function speakReachedWays(
  client: ReachSampler,
  entries: readonly Entry[],
  content: string,
  ctx = 8192,
): Promise<string> {
  return (await speakReachedWaysDetailed(client, entries, content, ctx)).joined;
}
