import type { EFrame } from "./frame.ts";
import { EMP5_RETRIEVAL_POLICY } from "./policy.ts";

/** E2 — empiricist: inference from observation and instance, in the form of a notebook. */
export const E2_EMPIRICIST: EFrame = {
  id: "E2",
  form: "empiricist",
  version: "emp5-e2/1",
  preamble:
    "Notebook of Observations\n\nEntry 12. {{question}}\n\nNothing is concluded here from principle. What follows is a record of the cases that bear on the question, each set down as it was observed or as it is reliably reported, and after them whatever the cases, taken together, show.",
  selfTag: "\n\nCase 1.",
  interlocutorTag: "\nEntry 13.",
  endOfTurn: "\nAnswer:",
  readout: "\n\nAnswer ({{options}}):",
  formLabel: "a notebook of observations",
  retrievalPolicy: EMP5_RETRIEVAL_POLICY,
};
