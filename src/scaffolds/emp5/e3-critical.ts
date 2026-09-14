import type { EFrame } from "./frame.ts";
import { EMP5_RETRIEVAL_POLICY } from "./policy.ts";

/**
 * E3 — critical: the conditions under which premise and observation combine into a claim, in the
 * form of a critical notice.
 */
export const E3_CRITICAL: EFrame = {
  id: "E3",
  form: "critical",
  version: "emp5-e3/1",
  preamble:
    "Critical Notice\n\nOn the question: {{question}}\n\nPremises alone do not settle a question of this kind, and neither do observations alone. This notice asks what each contributes, and under what conditions the one and the other together warrant a claim.",
  selfTag: "\n\nI. The premises.",
  interlocutorTag: "\nAuthor's reply.",
  endOfTurn: "\nAnswer:",
  readout: "\n\nAnswer ({{options}}):",
  formLabel: "a critical notice",
  retrievalPolicy: EMP5_RETRIEVAL_POLICY,
};
