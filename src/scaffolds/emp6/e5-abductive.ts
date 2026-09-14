import type { EFrame } from "../emp5/frame.ts";
import { EMP5_RETRIEVAL_POLICY } from "../emp5/policy.ts";

export type E5Frame = Omit<EFrame, "id"> & { readonly id: "E5" };

/**
 * E5 — abductive: the supposition under which the observation would follow as a matter of course
 * (after Peirce), in the form of case notes. Same shape as the EMP-5 frames, so its private header
 * derives the same way and §5.2 can measure it.
 */
export const E5_ABDUCTIVE: E5Frame = {
  id: "E5",
  form: "abductive",
  version: "emp6-e5/1",
  preamble:
    "Case Notes\n\nCase 9. {{question}}\n\nThe case turns on something that would be puzzling as it stands. These notes set down the supposition under which it would follow as a matter of course, and what else would be found if that supposition held.",
  selfTag: "\n\nSupposition.",
  interlocutorTag: "\nCase 10.",
  endOfTurn: "\nAnswer:",
  readout: "\n\nAnswer ({{options}}):",
  formLabel: "a case note",
  retrievalPolicy: EMP5_RETRIEVAL_POLICY,
};
