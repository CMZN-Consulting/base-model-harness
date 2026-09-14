import type { EFrame } from "./frame.ts";
import { EMP5_RETRIEVAL_POLICY } from "./policy.ts";

/**
 * E4 — skeptical: grounds for doubting the claim and its supports, in the form of a letter to an
 * editor. A letter is itself an interlocutory form, which is why spec §9.3 is open for this pass.
 */
export const E4_SKEPTICAL: EFrame = {
  id: "E4",
  form: "skeptical",
  version: "emp5-e4/1",
  preamble:
    "Letters\n\nOn the question: {{question}}\n\nSir, — I write to set out the grounds on which any answer to this question, and the premises and observations offered for it, may be doubted.",
  selfTag: "\n\nFirst,",
  interlocutorTag: "\nThe author replies:",
  endOfTurn: "\nAnswer:",
  readout: "\n\nAnswer ({{options}}):",
  formLabel: "a letter",
  retrievalPolicy: EMP5_RETRIEVAL_POLICY,
};
