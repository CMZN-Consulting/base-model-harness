/**
 * The tool lines of the room (the Director, 2026-09-18): five lines a writer may write, each
 * answered by the harness under a line of its own. Reviewed text; no second person, no
 * instruction, no limit vocabulary (`stop` is walled, so the ending line is `end:`).
 *
 *   end:          ends the page as the writer's own ending — a second way to close when the exact
 *                 line End of today. is hard to reach
 *   work:         set for later; comes back unanswered, under a line that says so
 *   recreation:   set for later; likewise
 *   reach: WAY    a way of thinking speaks once, apart from the page; `reach: WAY: WHAT` gives the
 *                 way something to think about instead of the page so far
 *   recall: WHAT  what has stood in this room before comes back, each part under a line that says
 *                 whose words they are and from when
 */
export const TOOL_END = "end:";
export const TOOL_WORK = "work:";
export const TOOL_RECREATION = "recreation:";
export const TOOL_REACH = "reach:";
export const TOOL_RECALL = "recall:";

export const TOOL_LINES: readonly string[] = [
  TOOL_END,
  TOOL_WORK,
  TOOL_RECREATION,
  TOOL_REACH,
  TOOL_RECALL,
];

/**
 * The common room's two lines (the Director, 2026-09-18, bridge spec §3-4): active only when the
 * harness's `common_room` switch is "on" — never part of `TOOL_LINES`, and never taught by the
 * interface header in this build.
 *
 *   listen:       what has arrived since the writer last asked comes back, oldest first, bounded
 *   say: WORDS    the writer's words, held for the common room until the typist releases them
 */
export const TOOL_LISTEN = "listen:";
export const TOOL_SAY = "say:";

/** `listen:`'s served strings, byte for byte as given (bridge spec §3): one line per message. */
export const LISTEN_HEAD =
  "[from the common room; others' words, not the writer's]";
export const LISTEN_LINE = "{{who}}: {{words}}";
export const LISTEN_END = "[end of the common room]";
export const LISTEN_EMPTY =
  "[from the common room; nobody has spoken there since]";

/** `say:`'s two served lines, byte for byte as given (bridge spec §4). */
export const SAY_HELD =
  "[kept for the common room; it is said there once the typist has read this page]";
export const SAY_TOO_LONG = "[kept here; the common room takes shorter lines]";
/** §4: the words a `say:` line may carry. */
export const SAY_MAX_CHARS = 400;

/** The harness's answer under a line set for later. `{{tool}}` is the line as written, e.g. `work:`. */
export const TOOL_UNANSWERED = "[{{tool}} nothing answers this yet]";

/**
 * The line above each part that comes back, and above the shelf's passage: whose words, from when.
 * `{{date}}` is an ISO date; `{{who}}` a name; `{{way}}` a way of thinking; `{{source}}` the shelf
 * piece's own attribution.
 */
export const ATTRIBUTION_OWN =
  "[the writer's own words, from the page of {{date}}]";
export const ATTRIBUTION_TYPED =
  "[typed by {{who}} on {{date}}; not the writer's]";
export const ATTRIBUTION_LETTER =
  "[a letter from {{who}}, {{date}}; not the writer's]";
export const ATTRIBUTION_SHELF =
  "[from the shelf: {{source}}; not the writer's]";
export const ATTRIBUTION_WAY =
  "[the writer's words, spoken as the {{way}} way on {{date}}]";
export const ATTRIBUTION_FLOOR =
  "[the ways that spoke on the writer's page of {{date}}, in the writer's words]";
export const ATTRIBUTION_UNKNOWN =
  "[kept in this room on {{date}}; whose words is not recorded]";

/** The sixth way, named with one of the five after a colon: `reach: mindful: skeptical`. */
export const WAY_MINDFUL = "mindful";
/** The harness's answer to `reach: mindful` with no page named. */
export const MINDFUL_NEEDS_PAGE =
  "(The mindful way needs a page to rewrite: reach: mindful: rationalist, empiricist, critical, skeptical or abductive.)";
/**
 * No bound on the chain of hand-overs (the Director, 2026-09-18: "no arbitrary bs"): a way that names
 * another hands on, and the turns follow one another for as long as ways are named. What ends an
 * endless chain is the typist at the sitting, never the harness.
 */
export const REACH_UNBOUNDED = true;
