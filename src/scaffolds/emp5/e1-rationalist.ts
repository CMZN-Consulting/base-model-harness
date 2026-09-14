import type { EFrame } from "./frame.ts";
import { EMP5_RETRIEVAL_POLICY } from "./policy.ts";

/** E1 — rationalist: derivation from stated premises, in the form of a textbook worked solution. */
export const E1_RATIONALIST: EFrame = {
  id: "E1",
  form: "rationalist",
  version: "emp5-e1/1",
  preamble:
    "Worked Problems\n\nProblem 4. {{question}}\n\nSolution. The answer is to be settled by derivation from what is given. We first set down the premises the question supplies, together with any definitions it relies on, and then show step by step what follows from them, admitting no step that does not follow from what has already been set down.",
  selfTag: "\n\nPremises.\n1.",
  interlocutorTag: "\nProblem 5.",
  endOfTurn: "\nAnswer:",
  readout: "\n\nAnswer ({{options}}):",
  formLabel: "a worked solution",
  retrievalPolicy: EMP5_RETRIEVAL_POLICY,
};
