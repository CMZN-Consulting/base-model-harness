/**
 * Consolidation — interface. The Model-authored rollover: when a burn-in window rolls, the Model
 * writes the consolidation of what left it. The result is a `consolidation` entry, DERIVED from
 * the hashes it consolidates; the harness supplies the material and records the result, and
 * writes none of the content.
 */
import type { Entry, EntryDraft } from "../record/entry.ts";
import type { BurnInWindow } from "./cache.ts";

export type ConsolidationInput = {
  readonly window: BurnInWindow;
  /** The entries that left the window, in seq order. */
  readonly entries: readonly Entry[];
};

export interface Consolidator {
  /**
   * Returns a draft with kind `consolidation`, provenance `DERIVED`, and `derived_from` equal to
   * the hashes of `input.entries`; the chain rejects anything else.
   */
  consolidate(input: ConsolidationInput): Promise<EntryDraft>;
}
