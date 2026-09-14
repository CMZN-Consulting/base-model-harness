/**
 * The word wall: what no model-facing text may carry. Second-person address and request words mark
 * an instruction; the rest name a limit. The EMP-5 scaffold suite checks the reviewed frames against
 * the same list; EMP-6 enforces it in code on every text the Model writes into a header (R2).
 */
export const WORD_WALL =
  /\b(you|your|yours|please|must|should|instruction|instructions|limit|limits|budget|budgets|cap|caps|stop|stops|stopping|halt|truncat\w*|token|tokens|maximum|brief|concise)\b/i;

/** The first walled word in `text`, or undefined when there is none. */
export function wallHit(text: string): string | undefined {
  return WORD_WALL.exec(text)?.[0];
}
