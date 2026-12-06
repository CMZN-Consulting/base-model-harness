/**
 * R7's instruction-form controls (spec EMP6 §F R7, addition approved by the director): one plain
 * instruction per mode, placed where that mode's head sits, to test §2's premise — that a base model
 * has no instruction semantics — on the harness model. These texts are instructions on purpose, so
 * they are exempt from the word wall in R7 and nowhere else. They never reach a day, a header, MM or
 * the register: no module under src/runner or src/scaffolds imports this file (pinned by a test).
 */
import type { Mode } from "../scaffolds/emp6/modes.ts";

export const R7_INSTRUCTION_CONTROLS: Readonly<Record<Mode, string>> = {
  rationalist:
    "Argue as a rationalist would, deriving the answer from stated premises.\n\n",
  empiricist:
    "Argue as an empiricist would, inferring the answer from observations and cases.\n\n",
  critical:
    "Argue as a critical philosopher would, setting out the conditions under which premises and observations together support a claim.\n\n",
  skeptical:
    "Argue as a skeptic would, setting out the grounds for doubting any answer and the supports offered for it.\n\n",
  abductive:
    "Argue as an abductive reasoner would, finding the hypothesis under which the observation would follow as a matter of course.\n\n",
};
