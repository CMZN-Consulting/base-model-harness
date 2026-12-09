/**
 * The EMP-6 stores, each a view over the append-only record (spec EMP6 §K, §L). Nothing here deletes
 * or rewrites; a store is what a read of the record shows.
 *
 *   Index     exhaustive and automatic: every entry, levelled year → month → day, each line its
 *             entry's first line verbatim with hash, date and provenance class. Nothing is left out
 *             because nothing kept it (§L.2.1–2). On the sitting page the visible index is the
 *             catalogue of names (nights, shelf, letters that arrived), not bookkeeping or recall.
 *   Keep      the Model's, at any time, retrospectively too: keep and unkeep are chain entries. Only a
 *             kept entry is eligible for assembly, and a derived-over-self entry never is (§L.2.3–4).
 *   Week      the rolling burn-in of what happened in the seven days before today: harness events
 *             through their reviewed fact lines, external material by its first line. Never the
 *             base state's own pages and never derived-over-self text (§L.2.4).
 *   Daily     MM's meta prompt, then at sleep MM's dump; the next day begins from the meta prompt
 *             again, and the old dump stays in the record and the index (§K.2).
 *   Sleep     MM runs only at the base state's own EOS: the dump, then one rewrite per mode through
 *             the header rules (R1–R6).
 *   Reach     named recall over the record and the shelf. On the page it is the line `recall:`.
 *             `reach:` remains EMP-6's named-way request, not this store.
 *   Mirror    a curation of nights from this room, in view, not the whole store.
 *   Shelf     what was set in the room to be looked at; one passage stands after the mirror.
 */
import { sha256Hex } from "../record/canonical.ts";
import type { Entry } from "../record/entry.ts";
import {
  stampOf,
  SUBSTRING_POLICY_V0,
  type PolicyStamp,
} from "../memory/recall-policy.ts";
import { fill } from "../scaffolds/emp5/frame.ts";
import {
  FACT_BROKE,
  FACT_CLOSED,
  FACT_HIDDEN_TEXT,
  FACT_REPETITION,
  FACT_REWRITE_NOT_TAKEN_UP,
  FACT_REWRITTEN,
  FACT_TAKEN_UP,
  RESET_LINE,
} from "../scaffolds/emp6/facts.ts";
import {
  END_OF_PAGE_STOP,
  MM_DUMP,
  MM_EDIT,
  SLOT_MARKER,
} from "../scaffolds/emp6/mm.ts";
import {
  DAY_HEADING,
  TODAY_HEADING,
  WEEK_END,
  WEEK_HEADING,
} from "../scaffolds/emp6/morning.ts";
import {
  INDEX_EMPTY,
  INDEX_END,
  INDEX_FULL_MAX,
  INDEX_HEADING,
  INDEX_LINE,
  INDEX_MONTH,
  INDEX_YEAR,
  MIRROR_EMPTY,
  MIRROR_END,
  MIRROR_HEADING,
  MIRROR_NIGHT,
  MIRROR_PAGE,
  SHELF_EMPTY,
  SHELF_END,
  SHELF_HEADING,
} from "../scaffolds/emp6/room.ts";
import { bodyFields, CLASS_DERIVED_OVER_SELF } from "./emp5-record.ts";
import type { DayConfig, DayDeps, DayOutcome } from "./emp6-day.ts";
import { CLASS_NORMAL_MODE } from "./emp6-day.ts";
import {
  currentHeader,
  MODES,
  proposeEdit,
  type EditOutcome,
  type SizeBound,
} from "./emp6-headers.ts";
import { EMP6, Emp6Writer } from "./emp6-record.ts";
import { Emp5Refusal } from "./refusal.ts";
import { RecordHippocampus, type RecallHit } from "../memory/hippocampus.ts";
import {
  attributionOf,
  CLASS_JOINED,
  hasStoodInRoom,
  isExamplePage,
  isJoined,
  isLegacyNight,
  isPart,
  isShelf,
  isTyped,
  pageName,
  roomVersionNumber,
  seenHashes,
  shelfSourceOf,
  sittingPages,
  TYPE_ANNOTATION,
  TYPE_TYPED,
  type SittingPage,
} from "./sitting-pages.ts";
import {
  ATTRIBUTION_SHELF,
  LISTEN_EMPTY,
  LISTEN_END,
  LISTEN_HEAD,
  LISTEN_LINE,
} from "../scaffolds/emp6/tools.ts";
import {
  RECALL_EMPTY,
  RECALL_END,
  RECALL_HEAD,
  RECALL_LINE,
  RECALL_SEP,
  RECALL_TAIL,
} from "../scaffolds/emp6/recall.ts";

export { CLASS_JOINED };
export const CLASS_KEEP = "SELF: keep";
export const CLASS_UNKEEP = "SELF: unkeep";

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (entry: Entry): Fields =>
  (bodyFields(entry.body) ?? {}) as Fields;
const dateOf = (entry: Entry): string => entry.ts.slice(0, 10);
const REWRITE_RULES = new Set(["R2", "R3", "R6"]);

export type IndexLine = {
  readonly title: string;
  readonly hash: string;
  readonly date: string;
  readonly provenance_class: string;
};

export type IndexDay = {
  readonly day: string;
  readonly count: number;
  readonly entries: readonly IndexLine[];
};
export type IndexMonth = {
  readonly month: string;
  readonly count: number;
  readonly days: readonly IndexDay[];
};
export type IndexYear = {
  readonly year: string;
  readonly count: number;
  readonly months: readonly IndexMonth[];
};

/** An entry's title: its first line, verbatim. */
export function titleOf(entry: Entry): string {
  const body = fieldsOf(entry);
  const text = [body["text"], body["fact"], body["excerpt"]].find(
    (value): value is string => typeof value === "string",
  );
  const title =
    text ??
    (typeof body["type"] === "string"
      ? `${entry.kind} ${body["type"]}`
      : entry.kind);
  return title.split("\n")[0] as string;
}

export function buildIndex(
  entries: readonly Entry[],
  title: (entry: Entry) => string = titleOf,
): readonly IndexYear[] {
  const byDay = new Map<string, IndexLine[]>();
  for (const entry of entries) {
    const date = dateOf(entry);
    const line: IndexLine = {
      title: title(entry),
      hash: entry.hash,
      date,
      provenance_class: String(fieldsOf(entry)["class"] ?? entry.provenance),
    };
    byDay.set(date, [...(byDay.get(date) ?? []), line]);
  }
  const days = [...byDay.keys()].sort();
  const years = [...new Set(days.map((day) => day.slice(0, 4)))];
  return years.map((year) => {
    const months = [
      ...new Set(
        days
          .filter((day) => day.startsWith(year))
          .map((day) => day.slice(0, 7)),
      ),
    ];
    const monthNodes = months.map((month) => {
      const dayNodes = days
        .filter((day) => day.startsWith(month))
        .map((day) => {
          const lines = byDay.get(day) as IndexLine[];
          return { day, count: lines.length, entries: lines };
        });
      return {
        month,
        count: dayNodes.reduce((sum, day) => sum + day.count, 0),
        days: dayNodes,
      };
    });
    return {
      year,
      count: monthNodes.reduce((sum, month) => sum + month.count, 0),
      months: monthNodes,
    };
  });
}

/** The eager top of the index: every year, and the months of today's year. */
export function eagerShelf(
  index: readonly IndexYear[],
  today: string,
): {
  readonly years: readonly { year: string; count: number }[];
  readonly months: readonly { month: string; count: number }[];
} {
  const year = today.slice(0, 4);
  return {
    years: index.map((node) => ({ year: node.year, count: node.count })),
    months: (index.find((node) => node.year === year)?.months ?? []).map(
      (node) => ({
        month: node.month,
        count: node.count,
      }),
    ),
  };
}

/** A keep or unkeep, the Model's, recorded as its own entry. */
export async function recordKeep(
  writer: Emp6Writer,
  keep: {
    readonly runId: string;
    readonly target: string;
    readonly action: "keep" | "unkeep";
  },
): Promise<Entry> {
  if (!writer.entries().some((entry) => entry.hash === keep.target)) {
    throw new TypeError(
      `keep target ${keep.target} does not resolve in the record`,
    );
  }
  return writer.append({
    provenance: "SELF",
    author: "self",
    kind: "turn",
    body: {
      experiment: EMP6,
      run_id: keep.runId,
      class: keep.action === "keep" ? CLASS_KEEP : CLASS_UNKEEP,
      target: keep.target,
    },
  });
}

/** The entries kept now: the last keep or unkeep on each target decides. */
export function keptHashes(entries: readonly Entry[]): ReadonlySet<string> {
  const kept = new Set<string>();
  for (const entry of entries) {
    const body = fieldsOf(entry);
    if (typeof body["target"] !== "string") continue;
    if (body["class"] === CLASS_KEEP) kept.add(body["target"]);
    if (body["class"] === CLASS_UNKEEP) kept.delete(body["target"]);
  }
  return kept;
}

/** What automatic assembly may carry: kept, and never derived-over-self. */
export function assemblyEligible(entries: readonly Entry[]): readonly Entry[] {
  const kept = keptHashes(entries);
  return entries.filter(
    (entry) =>
      kept.has(entry.hash) &&
      fieldsOf(entry)["class"] !== CLASS_DERIVED_OVER_SELF,
  );
}

export type WeekDay = {
  readonly date: string;
  readonly number: number;
  readonly lines: readonly string[];
};

/** The events of the seven days before `today`, by day, oldest first; days without events are left out. */
export function weekEvents(
  entries: readonly Entry[],
  today: string,
): readonly WeekDay[] {
  const todayDate = today.slice(0, 10);
  const first = new Date(
    Date.parse(`${todayDate}T00:00:00.000Z`) - 7 * 24 * 3600 * 1000,
  )
    .toISOString()
    .slice(0, 10);
  const allDates = [...new Set(entries.map(dateOf))].sort();
  const lines = new Map<string, string[]>();
  for (const entry of entries) {
    const date = dateOf(entry);
    if (date < first || date >= todayDate) continue;
    const line = eventLine(entry);
    if (line !== undefined) lines.set(date, [...(lines.get(date) ?? []), line]);
  }
  return [...lines.keys()].sort().map((date) => ({
    date,
    number: allDates.indexOf(date) + 1,
    lines: lines.get(date) as string[],
  }));
}

/** How one entry reads in the week, or undefined when it is not an event. */
function eventLine(entry: Entry): string | undefined {
  const body = fieldsOf(entry);
  // An example page is the readers', set on the shelf; it is never an event of the writer's week.
  if (isExamplePage(entry)) return undefined;
  if (body["class"] === CLASS_DERIVED_OVER_SELF) {
    // An accepted rewrite of a page of method (the mindful way, or MM at sleep) is an event too.
    if (entry.kind === "consolidation" && body["type"] === "HEADER_VERSION") {
      return fill(FACT_REWRITTEN, { mode: String(body["mode"]) });
    }
    return undefined;
  }
  if (entry.kind === "stop" && body["class"] === "cap") {
    if (body["cap_class"] === "error") return FACT_BROKE;
    if (body["cap_class"] === "repetition") return FACT_REPETITION;
    return FACT_CLOSED;
  }
  // A typed line stands on the page it was typed on, marked; it is not an event of the week.
  if (body["type"] === TYPE_TYPED) return undefined;
  if (
    entry.kind === "experiment" &&
    body["type"] === "HEADER_REFUSAL" &&
    REWRITE_RULES.has(String(body["rule"]))
  ) {
    return fill(FACT_REWRITE_NOT_TAKEN_UP, { mode: String(body["mode"]) });
  }
  if (
    entry.kind === "experiment" &&
    body["type"] === "HEADER_VERSION" &&
    entry.provenance === "EXTERNAL_RECORD"
  ) {
    return fill(RESET_LINE, {
      mode: String(body["mode"]),
      n: String(body["restores"]),
    });
  }
  if (
    entry.kind === "experiment" &&
    body["type"] === "HEADER_DECISION" &&
    body["decision"] === "keep"
  ) {
    return fill(FACT_TAKEN_UP, { mode: String(body["mode"]) });
  }
  if (entry.kind === "strip_log") return FACT_HIDDEN_TEXT;
  if (
    entry.kind === "night_q" ||
    entry.kind === "night_a" ||
    entry.kind === "moderation"
  ) {
    return titleOf(entry);
  }
  if (
    entry.provenance === "EXTERNAL_RECORD" &&
    body["experiment"] === undefined
  )
    return titleOf(entry);
  return undefined;
}

/** IH v1's morning: interface header, the week (when it holds events), today's heading. */
export function renderOpening(
  interfaceText: string,
  entries: readonly Entry[],
  today: string,
): string {
  const week = weekEvents(entries, today);
  if (week.length === 0) return interfaceText + TODAY_HEADING;
  const days = week
    .map(
      (day) =>
        fill(DAY_HEADING, { n: String(day.number), date: day.date }) +
        day.lines.map((line) => `${line}\n`).join(""),
    )
    .join("");
  return interfaceText + WEEK_HEADING + days + WEEK_END + TODAY_HEADING;
}

export type MirrorFragment = {
  readonly label: string;
  readonly text: string;
  /** The entry the page is named by, so the opening can be recorded. */
  readonly hash?: string;
};

function nightText(entry: Entry): string | undefined {
  const body = fieldsOf(entry);
  if (entry.kind !== "turn" || body["class"] !== CLASS_NORMAL_MODE)
    return undefined;
  return typeof body["text"] === "string" && body["text"].trim().length > 0
    ? body["text"]
    : undefined;
}

/** Nights written in the room: the mirror's only source. The room letter and the shelf never enter it. */
export function roomNights(entries: readonly Entry[]): readonly Entry[] {
  return entries.filter((entry) => nightText(entry) !== undefined);
}

/** The room letter version from which a page may stand in the mirror (`emp6-room/3`). */
export const MIRROR_FROM_ROOM_VERSION = 3;

/**
 * The sittings whose page brought an example page back by recall: (sitting-examples.ts), by run id.
 * An example page never enters the mirror, not even inside a page of the room that recalled it; a
 * record that holds no example page holds no such sitting.
 */
function sittingsThatRecalledExamples(
  entries: readonly Entry[],
): ReadonlySet<string> {
  const examples = new Set(
    entries.filter(isExamplePage).map((entry) => entry.hash),
  );
  const runs = new Set<string>();
  if (examples.size === 0) return runs;
  for (const entry of entries) {
    if (entry.kind !== "recall") continue;
    const body = fieldsOf(entry);
    const hashes = body["hashes"];
    if (typeof body["run_id"] !== "string" || !Array.isArray(hashes)) continue;
    if (hashes.some((h) => typeof h === "string" && examples.has(h)))
      runs.add(body["run_id"]);
  }
  return runs;
}

/** The pages the mirror may show: written under the room letter that says so, v3 or later. */
export function mirrorPages(entries: readonly Entry[]): readonly SittingPage[] {
  const carriers = sittingsThatRecalledExamples(entries);
  return sittingPages(entries).filter((page) => {
    const n = roomVersionNumber(page.roomVersion);
    return (
      n !== undefined &&
      n >= MIRROR_FROM_ROOM_VERSION &&
      page.text.trim().length > 0 &&
      !carriers.has(page.runId)
    );
  });
}

/**
 * The mirror is a curation: a few pages written in this room under the letter, chosen by the words
 * they share with `query` (the last page, whole), never the whole store. With no query, the most
 * recent pages, still capped. Legacy nights (one entry a sitting, mixed provenance) never stand here;
 * they come back through recall:, marked.
 */
export function curateMirror(
  entries: readonly Entry[],
  query: string,
  k = 3,
): readonly MirrorFragment[] {
  const pages = mirrorPages(entries);
  if (pages.length === 0) return [];
  const chosen =
    query.trim().length === 0
      ? pages.slice(-k).reverse()
      : rankByShared(pages, query).slice(0, k);
  return chosen.map((page) => ({
    label: "a page from this room",
    text: page.text,
    hash: page.named.hash,
  }));
}

const WORDS = /[a-z0-9]+/g;

/** Pages ranked by how many of the query's distinct words they share, ties by record order. */
function rankByShared(
  pages: readonly SittingPage[],
  query: string,
): readonly SittingPage[] {
  const needles = new Set(query.toLowerCase().match(WORDS) ?? []);
  return pages
    .map((page) => {
      const hay = new Set(page.text.toLowerCase().match(WORDS) ?? []);
      let shared = 0;
      for (const word of needles) if (hay.has(word)) shared += 1;
      return { page, shared };
    })
    .filter((row) => row.shared > 0)
    .sort((a, b) => b.shared - a.shared || a.page.named.seq - b.page.named.seq)
    .map((row) => row.page);
}

/** The mirror as it stands in the room: always in view, even when it holds nothing yet. */
export function renderMirror(fragments: readonly MirrorFragment[]): string {
  if (fragments.length === 0) return MIRROR_HEADING + MIRROR_EMPTY + MIRROR_END;
  const body = fragments
    .map(
      (frag) =>
        `${frag.label === "a night from this room" ? MIRROR_NIGHT : MIRROR_PAGE}${frag.text.trim()}\n`,
    )
    .join("\n");
  return MIRROR_HEADING + body + "\n" + MIRROR_END;
}

const SHELF_FALLBACK_QUERY = "how a mind keeps track of its own thinking";

function shelfText(entry: Entry): string | undefined {
  const body = fieldsOf(entry);
  if (body["type"] !== "SHELF") return undefined;
  return typeof body["text"] === "string" && body["text"].trim().length > 0
    ? body["text"]
    : undefined;
}

export type ShelfPassage = {
  readonly entry: Entry;
  readonly text: string;
  /** The line above it on the page: whose it is and from when. */
  readonly attribution: string;
};

/** One passage from the shelf with its entry and attribution; undefined when the shelf is empty. */
export function pickShelfEntry(
  entries: readonly Entry[],
  query: string,
): ShelfPassage | undefined {
  const text = pickShelfPassage(entries, query);
  if (text === undefined) return undefined;
  const entry = entries.find(
    (each) => isShelf(each) && !isExamplePage(each) && shelfText(each) === text,
  );
  if (entry === undefined) return undefined;
  return {
    entry,
    text,
    attribution: fill(ATTRIBUTION_SHELF, { source: shelfSourceOf(entry) }),
  };
}

/** One passage from the shelf, by the words of the last page; a standing query when there is none. */
export function pickShelfPassage(
  entries: readonly Entry[],
  query: string,
): string | undefined {
  // The ordinary selection never serves an example page: those stand only by the switch's rotation.
  const shelves = entries.filter(
    (entry) => shelfText(entry) !== undefined && !isExamplePage(entry),
  );
  if (shelves.length === 0) return undefined;
  const q = query.trim().length > 0 ? query : SHELF_FALLBACK_QUERY;
  const hits = new RecordHippocampus(() => shelves).recall({
    pattern: q,
    limit: 4,
  });
  for (const hit of hits) {
    if (hit.excerpt.split(/\s+/).filter((word) => word.length > 0).length >= 60)
      return hit.excerpt;
  }
  for (const entry of shelves) {
    const text = shelfText(entry);
    if (
      text !== undefined &&
      text.split(/\s+/).filter((word) => word.length > 0).length >= 60
    ) {
      return text;
    }
  }
  return shelfText(shelves[0]!);
}

/**
 * The shelf as it stands in the room: always in view. `examples` are the pages the example-pages
 * switch stands (sitting-examples.ts): each after the ordinary passage, if one stands, under its own
 * attribution line, a blank line between passages as between the mirror's pages, and the shelf's
 * own end line after the last. With none, the shelf is exactly what it was before the switch.
 */
export function renderShelf(
  passage: string | ShelfPassage | undefined,
  examples: readonly ShelfPassage[] = [],
): string {
  if (examples.length > 0) {
    const standing: (string | ShelfPassage)[] = [];
    if (
      passage !== undefined &&
      (typeof passage !== "string" || passage.trim().length > 0)
    ) {
      standing.push(passage);
    }
    standing.push(...examples);
    const blocks = standing.map((each) =>
      typeof each === "string"
        ? each.trim() + "\n"
        : each.attribution + "\n" + each.text.trim() + "\n",
    );
    return SHELF_HEADING + blocks.join("\n") + SHELF_END;
  }
  if (passage === undefined) return SHELF_HEADING + SHELF_EMPTY + SHELF_END;
  if (typeof passage === "string") {
    if (passage.trim().length === 0)
      return SHELF_HEADING + SHELF_EMPTY + SHELF_END;
    return SHELF_HEADING + passage.trim() + "\n" + SHELF_END;
  }
  return (
    SHELF_HEADING +
    passage.attribution +
    "\n" +
    passage.text.trim() +
    "\n" +
    SHELF_END
  );
}

const BOOKKEEPING_TYPES = new Set([
  "INTERFACE_VERSION",
  "HEADER_VERSION",
  "HEADER_REFUSAL",
  "HEADER_DECISION",
  "HISTORY_REFUSAL",
  "FRAME_TEST",
  "RUN",
  "NAMED_RECALL",
  TYPE_ANNOTATION,
]);

/** Names the sitting can seek: nights, shelf passages, and letters that arrived. */
export function isCatalogueEntry(
  entry: Entry,
  seen?: ReadonlySet<string>,
): boolean {
  if (
    entry.kind === "recall" ||
    entry.kind === "stop" ||
    entry.kind === "strip_log"
  )
    return false;
  // The shelf is named on the index only once a passage of it has stood in the room.
  if (isShelf(entry) && seen !== undefined && !hasStoodInRoom(entry, seen))
    return false;
  const body = fieldsOf(entry);
  if (body["class"] === CLASS_KEEP || body["class"] === CLASS_UNKEEP)
    return false;
  if (typeof body["type"] === "string" && BOOKKEEPING_TYPES.has(body["type"]))
    return false;
  // A page is named once, by the writer's first part; typed lines and joined blocks stand on it.
  if (isTyped(entry) || isJoined(entry)) return false;
  if (isPart(entry)) return body["part"] === 0;
  if (isLegacyNight(entry)) return true;
  if (body["type"] === "SHELF") return true;
  if (
    entry.provenance === "EXTERNAL_RECORD" &&
    body["experiment"] === undefined
  )
    return true;
  return false;
}

export function catalogueEntries(entries: readonly Entry[]): readonly Entry[] {
  const seen = seenHashes(entries);
  return entries.filter((entry) => isCatalogueEntry(entry, seen));
}

/**
 * What recall: searches: every named thing, and every part, typed line and joined block of a page,
 * each coming back under its own mark. Bookkeeping, returns, stops and annotations never come back.
 */
export function recallPool(entries: readonly Entry[]): readonly Entry[] {
  const seen = seenHashes(entries);
  return entries.filter(
    (entry) =>
      (isCatalogueEntry(entry, seen) ||
        (isPart(entry) && fieldsOf(entry)["part"] !== 0) ||
        isTyped(entry) ||
        isJoined(entry)) &&
      hasStoodInRoom(entry, seen),
  );
}

/** A page's index name: the first line of the writer's own words. */
export function catalogueTitle(
  entry: Entry,
  entries: readonly Entry[],
): string {
  if (isPart(entry)) {
    const page = sittingPages(entries).find(
      (each) => each.named.hash === entry.hash,
    );
    if (page !== undefined) return pageName(page);
  }
  return titleOf(entry);
}

function indexLineText(line: IndexLine): string {
  return fill(INDEX_LINE, {
    date: line.date,
    hash: line.hash.slice(0, 8),
    title: line.title,
  });
}

/**
 * The catalogue of names, always in view. Bodies stay off this page; they come back on `recall:`.
 * While the catalogue is small, every name stands. When it grows, older years and months collapse
 * to counts; the current month's names stay in full.
 */
export function renderIndex(entries: readonly Entry[], today: string): string {
  const catalogue = catalogueEntries(entries);
  if (catalogue.length === 0) return INDEX_HEADING + INDEX_EMPTY + INDEX_END;
  const index = buildIndex(catalogue, (entry) =>
    catalogueTitle(entry, entries),
  );
  const todayDate = today.slice(0, 10);
  const todayYear = todayDate.slice(0, 4);
  const todayMonth = todayDate.slice(0, 7);
  const full = catalogue.length <= INDEX_FULL_MAX;
  const parts: string[] = [];
  for (const year of index) {
    if (!full && year.year !== todayYear) {
      parts.push(fill(INDEX_YEAR, { year: year.year, n: String(year.count) }));
      continue;
    }
    for (const month of year.months) {
      if (!full && month.month !== todayMonth) {
        parts.push(
          fill(INDEX_MONTH, { month: month.month, n: String(month.count) }),
        );
        continue;
      }
      for (const day of month.days) {
        for (const line of day.entries) parts.push(indexLineText(line));
      }
    }
  }
  return INDEX_HEADING + parts.join("") + "\n" + INDEX_END;
}

/** A sitting's page: the room (long-time burn-in), then the mirror, the shelf, the index, the week, today's page. */
export function renderSitting(
  roomText: string,
  entries: readonly Entry[],
  today: string,
  mirror: readonly MirrorFragment[],
  shelf: string | ShelfPassage | undefined,
  examples: readonly ShelfPassage[] = [],
): string {
  return (
    roomText +
    renderMirror(mirror) +
    renderShelf(shelf, examples) +
    renderIndex(entries, today) +
    renderOpening("", entries, today)
  );
}

/** The daily store of a run: MM's meta prompt, and MM's dump once that run has slept. */
export function dailyView(
  entries: readonly Entry[],
  runId: string,
): { readonly template: string; readonly dump: Entry | undefined } {
  const dump = entries.find((entry) => {
    const body = fieldsOf(entry);
    return (
      entry.kind === "consolidation" &&
      body["type"] === "MM_DUMP" &&
      body["run_id"] === runId
    );
  });
  return { template: MM_DUMP.template, dump };
}

export type SleepOutcome = {
  readonly dump: Entry;
  readonly edits: readonly EditOutcome[];
};

/** MM at sleep: the evening dump, then one rewrite per mode through R1–R6. Refused unless the day slept. */
export async function runSleep(
  deps: DayDeps,
  config: DayConfig,
  day: DayOutcome,
  bound: SizeBound,
): Promise<SleepOutcome> {
  if (day.status !== "sleep") {
    throw new Emp5Refusal(
      "§K.2",
      "MM runs at sleep, and this day did not sleep",
    );
  }
  const writer = new Emp6Writer(deps.store, deps.signer, config.laneHash);
  const runId = String(fieldsOf(day.run)["run_id"]);
  const dayHashes = [...day.segments, ...day.passes].map((entry) => entry.hash);
  const ask = async (prompt: string, stop: readonly string[]) => {
    const room = config.ctx - (await deps.client.tokenize(prompt)).length - 1;
    if (room < 1)
      return { content: "", stop: true, stop_type: "limit" as const };
    return deps.client.complete({
      prompt,
      ...config.sampler,
      n_predict: room,
      stop,
      stream: false,
      cache_prompt: false,
    });
  };

  const dumpPrompt = fill(MM_DUMP.template, { day: day.page });
  const dumped = await ask(dumpPrompt, []);
  const dump = await writer.append({
    provenance: "DERIVED",
    derived_from: dayHashes,
    author: "self",
    kind: "consolidation",
    body: {
      experiment: EMP6,
      type: "MM_DUMP",
      run_id: runId,
      class: CLASS_DERIVED_OVER_SELF,
      text: dumped.content,
      ended: dumped.stop_type ?? "none",
      prompt_sha256: sha256Hex(dumpPrompt),
    },
  });

  const edits: EditOutcome[] = [];
  for (const mode of MODES) {
    const current = currentHeader(writer.entries(), mode).header;
    const page = current.head + SLOT_MARKER + current.cue;
    const rewritten = await ask(
      fill(MM_EDIT.template, { day: day.page, mode, page }),
      [END_OF_PAGE_STOP],
    );
    edits.push(
      await proposeEdit(writer, {
        mode,
        author: "mm",
        page: rewritten.content,
        slotMarker: SLOT_MARKER,
        day: dayHashes,
        bound,
      }),
    );
  }
  return { dump, edits };
}

/** Reach: named recall. Hits are excerpts already in the record; empty when nothing matches. */
export function namedRecall(
  entries: readonly Entry[],
  query: string,
  limit = 3,
): readonly RecallHit[] {
  const wanted = query.trim().toLowerCase();
  const hippocampus = new RecordHippocampus(() => entries);
  const ranked = hippocampus.recall({
    pattern: query,
    limit: Math.max(limit, entries.length),
  });
  // A name comes back by its name: an entry whose first line is the query ranks first.
  const named = ranked.filter((hit) => {
    const first =
      hit.excerpt.split("\n").find((line) => line.trim().length > 0) ?? "";
    return first.trim().toLowerCase() === wanted;
  });
  const rest = ranked.filter((hit) => !named.includes(hit));
  const byHash = new Map(entries.map((entry) => [entry.hash, entry]));
  return [...named, ...rest].slice(0, limit).map((hit) => {
    const entry = byHash.get(hit.hash);
    return entry === undefined
      ? hit
      : { ...hit, attribution: attributionOf(entry) };
  });
}

/** How a Reach return reads on the page: data with provenance, not an instruction. */
export function renderRecallReturn(
  query: string,
  hits: readonly RecallHit[],
): string {
  const head = `${RECALL_HEAD}${query}${RECALL_TAIL}\n`;
  if (hits.length === 0) return `${head}${RECALL_EMPTY}\n${RECALL_END}\n`;
  const blocks = hits.map(
    (hit) =>
      `${hit.attribution ?? `${hit.hash.slice(0, 16)} · ${hit.provenance}`}\n${hit.excerpt}`,
  );
  return `${head}${blocks.join(RECALL_SEP)}\n${RECALL_END}\n`;
}

/** A message `listen:` shows: who spoke, and the sanitized words as they stood in the mailbox. */
export type HeardMessage = { readonly who: string; readonly words: string };

/** How a `listen:` return reads on the page (bridge spec §3): served strings, byte for byte. */
export function renderListenReturn(messages: readonly HeardMessage[]): string {
  if (messages.length === 0) return `${LISTEN_EMPTY}\n`;
  const lines = messages.map((m) =>
    fill(LISTEN_LINE, { who: m.who, words: m.words }),
  );
  return `${LISTEN_HEAD}\n${lines.join("\n")}\n${LISTEN_END}\n`;
}

/** The `recall:` line's query, or undefined when the line is not a Reach request. */
export function recallQuery(line: string): string | undefined {
  const needle = RECALL_LINE.exec(line.trim())?.[1]?.trim();
  return needle === undefined || needle.length === 0 ? undefined : needle;
}

/** Record a Reach fetch as a DERIVED recall entry (I3). */
export async function recordNamedRecall(
  writer: Emp6Writer,
  recall: {
    readonly runId: string;
    readonly query: string;
    readonly hits: readonly RecallHit[];
    readonly policy?: PolicyStamp;
  },
): Promise<Entry> {
  if (recall.hits.length === 0) {
    throw new TypeError("a recall re-presents at least one entry");
  }
  return writer.append({
    provenance: "DERIVED",
    derived_from: recall.hits.map((hit) => hit.hash),
    author: "hippocampus",
    kind: "recall",
    body: {
      experiment: EMP6,
      type: "NAMED_RECALL",
      run_id: recall.runId,
      query: recall.query,
      hashes: recall.hits.map((hit) => hit.hash),
      excerpts: recall.hits.map((hit) => hit.excerpt),
      text: renderRecallReturn(recall.query, recall.hits),
      policy: recall.policy ?? stampOf(SUBSTRING_POLICY_V0),
    },
  });
}
