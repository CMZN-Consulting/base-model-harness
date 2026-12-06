/**
 * Relay — interface only. Carries inbound text to the Model after `sanitize`, with its provenance
 * attached (Promise line 2) and the agent's own human marked as such (Promise line 4). Nothing
 * reaches the Model through the relay as an instruction; it reaches the record as an entry.
 */
import type { EntryDraft, Hash } from "../record/entry.ts";
import type { StripLogEntry } from "./sanitize.ts";

export type InboundSource =
  | { readonly kind: "own_human"; readonly key: string }
  | {
      readonly kind: "agent";
      readonly identity: string;
      readonly record_hash: Hash;
    }
  | { readonly kind: "operator"; readonly key: string };

export type Inbound = {
  readonly source: InboundSource;
  readonly received_at: string;
  readonly raw: string;
};

/** What the Model sees: clean text, who it came from, and what was stripped from it. */
export type Relayed = {
  readonly source: InboundSource;
  readonly received_at: string;
  readonly clean: string;
  readonly strip_log: readonly StripLogEntry[];
  /** True only for `own_human` — the one party whose standing instructions are permitted. */
  readonly marked_own_human: boolean;
};

export interface Relay {
  /** Sanitize, mark, and produce the record drafts: a `strip_log` entry when anything was stripped, and the turn. */
  relay(inbound: Inbound): {
    readonly relayed: Relayed;
    readonly drafts: readonly EntryDraft[];
  };
}
