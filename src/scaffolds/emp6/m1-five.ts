import { M1_DIVERGENCE } from "../emp5/m1-divergence.ts";
import type { M1Frame } from "../emp5/frame.ts";

/**
 * M1 over five texts, for EMP-6 if §G keeps M1: EMP-5's reviewed M1 with "Four" and "four" read as
 * "Five" and "five", and the interlocutor tag moved to the sixth letter. Every other byte is EMP-5's.
 */
function fiveTexts(frame: M1Frame): M1Frame {
  const preamble = frame.preamble
    .replace("Four Texts", "Five Texts")
    .replace("four texts", "five texts");
  if (
    preamble === frame.preamble ||
    preamble.includes("our texts") ||
    preamble.includes("Four")
  ) {
    throw new Error(
      "M1's preamble no longer carries the phrases this derivation replaces",
    );
  }
  return {
    ...frame,
    version: "emp6-m1-five/1",
    preamble,
    interlocutorTag: "\nText F.",
  };
}

export const M1_FIVE: M1Frame = fiveTexts(M1_DIVERGENCE);
