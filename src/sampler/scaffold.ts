/**
 * The sampler scaffold: the fixed text and tags around the transcript that a base model is
 * sampled through. Versioned and hashed so it can be disclosed (invariant I4); the interlocutor
 * tag and the end-of-turn delimiter are stop sequences, so the Model's turn ends where the
 * Model would otherwise start writing the interlocutor (invariant I11).
 */
import { notImplemented } from "../errors.ts";
import { canonicalize, sha256Hex } from "../record/canonical.ts";

export type RetrievalPolicy = {
  readonly version: string;
  /** Plain-language statement of what is retrieved into the prompt and when. Disclosed (I4). */
  readonly description: string;
};

export type Scaffold = {
  readonly version: string;
  /** Fixed text before the transcript. */
  readonly preamble: string;
  /** Tag that opens the Model's own turn. */
  readonly selfTag: string;
  /** Tag that opens the interlocutor's turn; a stop sequence for the sampler. */
  readonly interlocutorTag: string;
  /** Delimiter the sampler appends when a turn completes; also a stop sequence. */
  readonly endOfTurn: string;
  readonly retrievalPolicy: RetrievalPolicy;
};

export type Turn = {
  readonly speaker: "self" | "interlocutor";
  readonly text: string;
};

/** What the sampler keeps and what it archives (I11). */
export type Truncation = {
  readonly kept: string;
  /** The tail after the interlocutor tag, if the Model produced one: archived as SELF, imagined. */
  readonly imagined?: string;
};

/** SHA-256 over the canonical form of the scaffold — the value disclosed alongside `version`. */
export function scaffoldHash(scaffold: Scaffold): string {
  return sha256Hex(canonicalize(scaffold));
}

/** The stop sequences every completion request carries. */
export function stopSequences(scaffold: Scaffold): readonly string[] {
  return [scaffold.interlocutorTag, scaffold.endOfTurn];
}

export function renderPrompt(
  _scaffold: Scaffold,
  _turns: readonly Turn[],
): string {
  return notImplemented("sampler/scaffold.renderPrompt");
}

/** Cut a completion at the first interlocutor tag; the remainder is the imagined tail (I11). */
export function truncateImaginedTail(
  scaffold: Scaffold,
  completion: string,
): Truncation {
  const at = completion.indexOf(scaffold.interlocutorTag);
  if (at === -1) return { kept: completion };
  return {
    kept: completion.slice(0, at),
    imagined: completion.slice(at + scaffold.interlocutorTag.length),
  };
}
