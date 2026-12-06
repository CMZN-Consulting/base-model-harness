import type { PrivateHeader } from "../../runner/emp6-headers.ts";
import { MODES, type Mode } from "./modes.ts";

/**
 * R7's length-matched neutral controls (reviewed): one per mode, shaped like a private header, in one
 * clerical register with no epistemic form. The cues are nested prefixes of one paragraph cut at
 * sentence boundaries, so the controls differ from each other only in length, each matched by word
 * count to its mode's header. Token lengths are measured at run time and recorded, never assumed.
 */
export const CONTROL_HEAD = "Folder\n\nSheet number 4. ";
export const CONTROL_OPENER = "\n\nContinued.";
export const CONTROL_SENTENCES: readonly string[] = [
  "This sheet is kept in the same folder as the sheets before it.",
  "It was written on the same paper and in the same ink as those.",
  "It goes into the drawer when the folder is closed.",
  "The label gives the two dates.",
  "The drawer holds other folders, each with a label like it.",
];
export const CONTROL_SENTENCE_COUNT: Readonly<Record<Mode, number>> = {
  skeptical: 2,
  critical: 3,
  abductive: 3,
  empiricist: 4,
  rationalist: 5,
};

export function controlHeader(mode: Mode): PrivateHeader {
  const sentences = CONTROL_SENTENCES.slice(
    0,
    CONTROL_SENTENCE_COUNT[mode],
  ).join(" ");
  return {
    mode,
    head: CONTROL_HEAD,
    cue: `\n\n${sentences}${CONTROL_OPENER}`,
    // Controls are measured one token at a time and never sampled at length, so no tag is needed.
    interlocutorTag: "",
  };
}

export const CONTROL_HEADERS: Readonly<Record<Mode, PrivateHeader>> =
  Object.fromEntries(
    MODES.map((mode) => [mode, controlHeader(mode)]),
  ) as Record<Mode, PrivateHeader>;
