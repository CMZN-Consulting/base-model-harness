/**
 * Fact lines: how a harness-authored event reads in "The week before" (spec EMP6 §K, wall review).
 * No reason, no limit vocabulary, no class name. Reviewed text. `{{mode}}` is a mode name and
 * `{{n}}` a version number.
 */
export const FACT_CLOSED = "(The page was closed from outside before the thinking came to rest.)";
export const FACT_BROKE = "(The page broke off.)";
/** A page closed by the room's rule where its writing turned into repetition (2026-09-18). */
export const FACT_REPETITION = "(The page was closed where its writing turned into repetition.)";
/** An accepted rewrite of a page of method by the mindful way (2026-09-18). */
export const FACT_REWRITTEN =
  "(The {{mode}} page of method was rewritten; it stands from the next reach.)";
export const FACT_REWRITE_NOT_TAKEN_UP = "(A rewriting of the {{mode}} page was not taken up.)";
export const FACT_HIDDEN_TEXT = "(Hidden text was taken out of something that was read.)";
/** R5, per mode. */
export const RESET_LINE = "(The {{mode}} page of method was restored to version {{n}}.)";
