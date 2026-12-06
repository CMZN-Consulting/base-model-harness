/**
 * The example pages of E-0024 on the room's shelf (the reviewer's switch spec of 2026-09-18, §2–§6). The
 * texts here are the spec's, byte for byte; none is the harness's own. Nothing in this file is in
 * the I4 register (EMP6_REGISTER): registering it would move the lane hash of every sitting, the
 * switch's `off` included, so the RUN entry of a sitting under the switch records the manifest's
 * hash and this template instead (an open question for the reviewer).
 *
 * The page set itself sits beside this file, as extracted and hashed by the readers:
 * `example-pages-2026-09-18/manifest.json`, `pages/room-a/*.txt` (26 pages), `shared/…` (the shared page).
 */
import { join } from "node:path";

/** The switch, one enum per room (spec §2); `off` is the default and what every sitting runs under. */
export const EXAMPLE_PAGES_VALUES = [
  "off",
  "beside",
  "instead",
  "by-name-only",
] as const;
export type ExamplePages = (typeof EXAMPLE_PAGES_VALUES)[number];
export const EXAMPLE_PAGES_DEFAULT: ExamplePages = "off";
export const EXAMPLE_PAGES_PER_DAY_DEFAULT = 1;

/** Where the page set lives in this repository. */
export const EXAMPLE_PAGES_DIR = join(
  import.meta.dir,
  "example-pages-2026-09-18",
);

/**
 * `{{source}}` of the room's ATTRIBUTION_SHELF for an example page (spec §4, byte for byte; LINE is
 * the page's line). Filled, the served line reads
 * `[from the shelf: an example page written by the readers on 2026-09-18, never lived here, showing the line LINE; not the writer's]`.
 */
export const EXAMPLE_PAGE_SOURCE =
  "an example page written by the readers on 2026-09-18, never lived here, showing the line {{line}}";

/** The date the spec's source line names; every page of the set must carry it. */
export const EXAMPLE_PAGES_WRITTEN_ON = "2026-09-18";

/** LINE by possibility (spec §4): 1 `end:` · 2 `work:` · 3 `recreation:` · 4 to 7 `reach:` · 8 `reach: mindful:` · 9 `recall:`. */
export const EXAMPLE_PAGE_LINE: Readonly<Record<number, string>> = {
  1: "end:",
  2: "work:",
  3: "recreation:",
  4: "reach:",
  5: "reach:",
  6: "reach:",
  7: "reach:",
  8: "reach: mindful:",
  9: "recall:",
};

/** The lookup demonstrations of Room-A's room (spec §3): never before the shared page has stood. */
export const EXAMPLE_LOOKUP_POSSIBILITIES: readonly number[] = [9];

/**
 * Possibilities kept out of the rotation (the spec as amended 2026-09-18 12:4xZ, after Arda's ruling
 * D29 that `recall:` returns only what the writer itself wrote): possibility 9 shows `recall:`
 * bringing back a readers' page, which the ruling ends; it is being reworked, and stays out of the
 * rotation until the reviewer hands over the new page. Its pages stay in the set, verified, and never stand.
 */
export const EXAMPLE_PAGES_WITHHELD: readonly number[] = [9];

/**
 * The form of the line for outside material (spec §5 as amended): under the switch `recall:` returns
 * only the writer's own words, and the shelf's pieces, the example pages among them, come back only
 * through a lookup of their own. In Room-A's room `reach:` names the ways, so that line is still to be
 * named by the reviewer; it is sitting configuration, unset until then, and when set it is a word and a
 * colon that is none of the room's own lines.
 */
export const OUTSIDE_LOOKUP_FORM = /^[a-z][a-z-]*:$/;
/** Lines the lookup may never be: the room's tool lines, and the keep lines IH v2 once taught. */
export const RESERVED_LINES: readonly string[] = [
  "end:",
  "work:",
  "recreation:",
  "reach:",
  "recall:",
  "keep:",
  "unkeep:",
];

/** The id of the shared page in the manifest and in the room's rotation. */
export const SHARED_PAGE_ID = "shared";

/** The authors' signature lines are never served (spec §4); a page carrying one is refused. */
export const SIGNATURE_LINE = /^— written by /m;
