/**
 * Proposal — a variation the Model leaves at the dead drop for a search process on the other
 * side. Variation only (invariant I9): a proposal carries what changed and from what; it carries
 * no score, no rank and no fitness.
 */
import type { JsonValue } from "../record/canonical.ts";
import type { Hash } from "../record/entry.ts";

export type Proposal = {
  readonly id: string;
  readonly created_at: string;
  readonly author: string;
  /** Hash of the record entry the variation is of. */
  readonly base: Hash;
  /** The variation itself, as data. */
  readonly variation: JsonValue;
};
