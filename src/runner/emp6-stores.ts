/**
 * The EMP-6 stores, each a view over the append-only record (spec EMP6 §K, §L). Nothing here deletes
 * or rewrites; a store is what a read of the record shows.
 *
 *   Index     exhaustive and automatic: every entry, levelled year → month → day, each line its
 *             entry's first line verbatim with hash, date and provenance class. Nothing is left out
 *             because nothing kept it (§L.2.1–2).
 *   Keep      the Model's, at any time, retrospectively too: keep and unkeep are chain entries. Only a
 *             kept entry is eligible for assembly, and a derived-over-self entry never is (§L.2.3–4).
 *   Week      the rolling burn-in of what happened in the seven days before today: harness events
 *             through their reviewed fact lines, external material by its first line. Never the
 *             base state's own pages and never derived-over-self text (§L.2.4).
 *   Daily     MM's meta prompt, then at sleep MM's dump; the next day begins from the meta prompt
 *             again, and the old dump stays in the record and the index (§K.2).
 *   Sleep     MM runs only at the base state's own EOS: the dump, then one rewrite per mode through
 *             the header rules (R1–R6).
 */
import { sha256Hex } from "../record/canonical.ts";
import type { Entry } from "../record/entry.ts";
import { fill } from "../scaffolds/emp5/frame.ts";
import {
  FACT_BROKE,
  FACT_CLOSED,
  FACT_HIDDEN_TEXT,
  FACT_REWRITE_NOT_TAKEN_UP,
  RESET_LINE,
} from "../scaffolds/emp6/facts.ts";
import { END_OF_PAGE_STOP, MM_DUMP, MM_EDIT, SLOT_MARKER } from "../scaffolds/emp6/mm.ts";
import { DAY_HEADING, TODAY_HEADING, WEEK_END, WEEK_HEADING } from "../scaffolds/emp6/morning.ts";
import { bodyFields, CLASS_DERIVED_OVER_SELF } from "./emp5-record.ts";
import type { DayConfig, DayDeps, DayOutcome } from "./emp6-day.ts";
import {
  currentHeader,
  MODES,
  proposeEdit,
  type EditOutcome,
  type SizeBound,
} from "./emp6-headers.ts";
import { EMP6, Emp6Writer } from "./emp6-record.ts";
import { Emp5Refusal } from "./refusal.ts";

export const CLASS_KEEP = "SELF: keep";
export const CLASS_UNKEEP = "SELF: unkeep";

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (entry: Entry): Fields => (bodyFields(entry.body) ?? {}) as Fields;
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
    text ?? (typeof body["type"] === "string" ? `${entry.kind} ${body["type"]}` : entry.kind);
  return title.split("\n")[0] as string;
}

export function buildIndex(entries: readonly Entry[]): readonly IndexYear[] {
  const byDay = new Map<string, IndexLine[]>();
  for (const entry of entries) {
    const date = dateOf(entry);
    const line: IndexLine = {
      title: titleOf(entry),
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
      ...new Set(days.filter((day) => day.startsWith(year)).map((day) => day.slice(0, 7))),
    ];
    const monthNodes = months.map((month) => {
      const dayNodes = days
        .filter((day) => day.startsWith(month))
        .map((day) => {
          const lines = byDay.get(day) as IndexLine[];
          return { day, count: lines.length, entries: lines };
        });
      return { month, count: dayNodes.reduce((sum, day) => sum + day.count, 0), days: dayNodes };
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
    months: (index.find((node) => node.year === year)?.months ?? []).map((node) => ({
      month: node.month,
      count: node.count,
    })),
  };
}

/** A keep or unkeep, the Model's, recorded as its own entry. */
export async function recordKeep(
  writer: Emp6Writer,
  keep: { readonly runId: string; readonly target: string; readonly action: "keep" | "unkeep" },
): Promise<Entry> {
  if (!writer.entries().some((entry) => entry.hash === keep.target)) {
    throw new TypeError(`keep target ${keep.target} does not resolve in the record`);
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
    (entry) => kept.has(entry.hash) && fieldsOf(entry)["class"] !== CLASS_DERIVED_OVER_SELF,
  );
}

export type WeekDay = {
  readonly date: string;
  readonly number: number;
  readonly lines: readonly string[];
};

/** The events of the seven days before `today`, by day, oldest first; days without events are left out. */
export function weekEvents(entries: readonly Entry[], today: string): readonly WeekDay[] {
  const todayDate = today.slice(0, 10);
  const first = new Date(Date.parse(`${todayDate}T00:00:00.000Z`) - 7 * 24 * 3600 * 1000)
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
  if (body["class"] === CLASS_DERIVED_OVER_SELF) return undefined;
  if (entry.kind === "stop" && body["class"] === "cap") {
    return body["cap_class"] === "error" ? FACT_BROKE : FACT_CLOSED;
  }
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
    return fill(RESET_LINE, { mode: String(body["mode"]), n: String(body["restores"]) });
  }
  if (entry.kind === "strip_log") return FACT_HIDDEN_TEXT;
  if (entry.kind === "night_q" || entry.kind === "night_a" || entry.kind === "moderation") {
    return titleOf(entry);
  }
  if (entry.provenance === "EXTERNAL_RECORD" && body["experiment"] === undefined)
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

/** The daily store of a run: MM's meta prompt, and MM's dump once that run has slept. */
export function dailyView(
  entries: readonly Entry[],
  runId: string,
): { readonly template: string; readonly dump: Entry | undefined } {
  const dump = entries.find((entry) => {
    const body = fieldsOf(entry);
    return entry.kind === "consolidation" && body["type"] === "MM_DUMP" && body["run_id"] === runId;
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
    throw new Emp5Refusal("§K.2", "MM runs at sleep, and this day did not sleep");
  }
  const writer = new Emp6Writer(deps.store, deps.signer, config.laneHash);
  const runId = String(fieldsOf(day.run)["run_id"]);
  const dayHashes = [...day.segments, ...day.passes].map((entry) => entry.hash);
  const ask = async (prompt: string, stop: readonly string[]) => {
    const room = config.ctx - (await deps.client.tokenize(prompt)).length - 1;
    if (room < 1) return { content: "", stop: true, stop_type: "limit" as const };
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
    const rewritten = await ask(fill(MM_EDIT.template, { day: day.page, mode, page }), [
      END_OF_PAGE_STOP,
    ]);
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
