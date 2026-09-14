import type { AnswerFrame } from "./frame.ts";
import { EMP5_RETRIEVAL_POLICY } from "./policy.ts";

/**
 * S0 — the single-pass control of spec §5.1, sampled at the token budget of the five-pass run on the
 * same item. The spec requires the arm and gives it no frame, so this is a sixth prompt path.
 */
export const S0_CONTROL: AnswerFrame = {
  id: "S0",
  form: "single-pass control",
  version: "emp5-s0/1",
  preamble: "Question: {{question}}",
  selfTag: "\n\nDiscussion.",
  interlocutorTag: "\nQuestion:",
  endOfTurn: "\nAnswer:",
  readout: "\n\nAnswer ({{options}}):",
  retrievalPolicy: EMP5_RETRIEVAL_POLICY,
};
