/** The five modes of EMP-6, in the order of E1–E5. */
export const MODES = [
  "rationalist",
  "empiricist",
  "critical",
  "skeptical",
  "abductive",
] as const;
export type Mode = (typeof MODES)[number];
