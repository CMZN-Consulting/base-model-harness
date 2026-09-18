/**
 * Sitting-scale reach: the named-way mic-pass. `reach:` lines plus (The floor passes.) hand the
 * floor; each named way speaks once in a fresh prompt; (The floor returns.) joins them.
 * `recall:` stays named lookup. These grammars open a sitting so the page does both before it copies.
 */
import type { LlamaClient } from "../sampler/llama-client.ts";
import { INTERFACE_HEADER_V2 } from "../scaffolds/emp6/interface.ts";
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

export async function speakReachedWays(
  client: LlamaClient,
  entries: readonly Entry[],
  content: string,
): Promise<string> {
  const gathered = gatherBlock(content);
  const seen = new Set<string>();
  const turns: JoinedTurn[] = [];
  for (const request of gathered.requests) {
    if (seen.has(request.name)) continue;
    seen.add(request.name);
    if (request.mode === undefined) {
      turns.push({ kind: "none", name: request.name });
      continue;
    }
    const mode = request.mode as Mode;
    const header = (() => {
      try {
        return currentHeader(entries, mode).header;
      } catch {
        return ORIGINAL_HEADERS[mode];
      }
    })();
    const prompt = passPrompt(INTERFACE_HEADER_V2.text, header, content);
    const tokens = await client.tokenize(prompt);
    const room = Math.max(1, Math.min(PASS_BURST, 8192 - tokens.length - 1));
    const response = await client.complete({
      prompt,
      n_predict: room,
      temperature: 0.8,
      top_k: 40,
      top_p: 0.95,
      cache_prompt: false,
      stream: false,
      stop: [header.interlocutorTag, "\nreach:", `\n${HAND_OVER}`],
    });
    const at = response.content.indexOf(header.interlocutorTag);
    const kept = (at === -1 ? response.content : response.content.slice(0, at)).trimEnd();
    turns.push({ kind: "turn", mode, header, kept });
  }
  return joinBlock(turns);
}
