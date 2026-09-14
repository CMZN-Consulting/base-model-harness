/**
 * The base state's morning composition, IH v1 (reviewed): the week's events by day, then today's page.
 * `{{n}}` is the day's number and `{{date}}` its ISO date (YYYY-MM-DD). The week section is left out
 * when it holds no events.
 */
export const WEEK_HEADING = "The week before.\n";
export const DAY_HEADING = "Day {{n}}, {{date}}.\n";
export const WEEK_END = "\n";
export const TODAY_HEADING = "Today's page.\n\n";
