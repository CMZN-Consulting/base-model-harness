/**
 * Validator — interface. Sits between the Model and the search process (invariant I9). It answers
 * one question — is this a well-formed variation of its base? — and nothing about quality: the
 * result type has no score, no ordering and no comparator, and the interface has no method that
 * takes two proposals. Fitness and selection live on the search side of the drop, never here.
 */
import type { Proposal } from "./proposal.ts";

export type ValidationResult =
  | { readonly valid: true }
  | { readonly valid: false; readonly reasons: readonly string[] };

export interface ProposalValidator {
  validate(proposal: Proposal): ValidationResult;
}
