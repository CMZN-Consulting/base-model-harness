import type { Mode } from "./modes.ts";

/**
 * The mic-pass markers (spec EMP6 §J): the hand-over the base state writes after its reach: lines,
 * the speaker line that opens each reached mode's turn, the return the harness pays, and the line a
 * name that is no mode receives. Reviewed text.
 */
export const HAND_OVER = "(The floor passes.)";
export const RETURN_LINE = "(The floor returns.)";
export const NONE_LINE = "(No way of thinking goes by that name.)";
export const SPEAKERS: Readonly<Record<Mode, string>> = {
  rationalist: "RATIONALIST:",
  empiricist: "EMPIRICIST:",
  critical: "CRITICAL:",
  skeptical: "SKEPTICAL:",
  abductive: "ABDUCTIVE:",
};
