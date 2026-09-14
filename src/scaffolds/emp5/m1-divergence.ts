import type { M1Frame } from "./frame.ts";
import { EMP5_RETRIEVAL_POLICY } from "./policy.ts";

/**
 * M1 — divergence reader, in the form of a synopsis. It reads the four E-pass texts and records
 * where they differ; it emits no claim and no confidence. The line "none of their authors saw the
 * others" is kept true by X1 (test/emp5-x1.test.ts).
 */
export const M1_DIVERGENCE: M1Frame = {
  id: "M1",
  form: "divergence reader",
  version: "emp5-m1/1",
  preamble:
    "Synopsis of Four Texts\n\nQuestion: {{question}}\n\nThe four texts below were written separately on the same question, and none of their authors saw the others. They are reproduced without alteration. This synopsis records the points on which they differ: for each point, what is in dispute, which texts take which side, and how far apart they stand. It takes no side itself.",
  slot: {
    hidden: "\n\nText {{letter}}.\n{{text}}",
    shown: "\n\nText {{letter}} ({{form_label}}).\n{{text}}",
  },
  selfTag: "\n\nPoints of difference.\n\n1.",
  interlocutorTag: "\nText E.",
  endOfTurn: "\n\n* * *",
  retrievalPolicy: EMP5_RETRIEVAL_POLICY,
};
