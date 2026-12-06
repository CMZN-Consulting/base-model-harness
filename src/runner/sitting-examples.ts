/**
 * The example-pages switch in Room-A's room (the reviewer's spec of 2026-09-18, §2–§6): the E-0024 example
 * pages on the room's shelf, one enum per room.
 *
 *   off            the ordinary shelf, and the pages are not in the index nor in reach of recall:
 *   beside         the ordinary passage stands as before; after it, `example_pages_per_day` pages by
 *                  rotation, each under the room's ATTRIBUTION_SHELF with the spec's source line
 *   instead        the rotation's pages take the ordinary passage's place
 *   by-name-only   nothing stands by rotation; every page that has stood stays named and in reach
 *
 * The value is sitting configuration (`SittingOptions.example_pages`), set by the seat's hand and
 * recorded in the RUN entry of every sitting it is not `off` for; nothing the writer writes can
 * change it. An invalid value, or a page whose bytes differ from the manifest, refuses the sitting
 * before anything is assembled or written.
 *
 * Two pools behind the switch (the spec as amended 2026-09-18 12:4xZ, Arda's ruling D29): when the
 * value is not `off`, `recall:` returns only what the writer itself wrote (its pages' parts, the
 * 2026-09-15 nights, what the ways said in its words), and everything else that has stood (the
 * shelf, the example pages and the shared page among it, letters, typed lines) comes back only
 * through the lookup for outside material, whose line is sitting configuration still to be named
 * by the reviewer (`example_pages_lookup`, unset: then nothing brings the outside pool back). Under `off`
 * the room's one pool is as it was.
 *
 * A page lands in the record on the day it first stands, as a shelf entry of the readers' (never
 * SELF, never a page of the room); the RUN entry names it under `opening.examples`, which is how the
 * room knows it has stood (`seenHashes`), exactly as `opening.shelf` does for the ordinary passage.
 * The rotation is a pure function of the manifest's order and the RUN entries before today.
 */
import type { KeyObject } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sha256Hex, type JsonValue } from "../record/canonical.ts";
import type { Entry, EntryDraft } from "../record/entry.ts";
import type { RecordStore } from "../record/store.ts";
import { fill } from "../scaffolds/emp5/frame.ts";
import {
  EXAMPLE_LOOKUP_POSSIBILITIES,
  EXAMPLE_PAGE_LINE,
  EXAMPLE_PAGE_SOURCE,
  EXAMPLE_PAGES_DEFAULT,
  EXAMPLE_PAGES_DIR,
  EXAMPLE_PAGES_PER_DAY_DEFAULT,
  EXAMPLE_PAGES_VALUES,
  EXAMPLE_PAGES_WITHHELD,
  EXAMPLE_PAGES_WRITTEN_ON,
  OUTSIDE_LOOKUP_FORM,
  RESERVED_LINES,
  SHARED_PAGE_ID,
  SIGNATURE_LINE,
  type ExamplePages,
} from "../scaffolds/emp6/example-pages.ts";
import { ATTRIBUTION_SHELF } from "../scaffolds/emp6/tools.ts";
import { bodyFields } from "./emp5-record.ts";
import type { ShelfPassage } from "./emp6-stores.ts";
import {
  isExamplePage,
  isJoined,
  isLegacyNight,
  isPart,
  isRun,
  isShelf,
  shelfSourceOf,
} from "./sitting-pages.ts";
import {
  landSharedShelf,
  sharedShelfChunk,
  type ShelfChunk,
} from "./sitting-shelf.ts";

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (entry: Entry): Fields =>
  (bodyFields(entry.body) ?? {}) as Fields;
const shown = (value: unknown): string =>
  typeof value === "string" ? JSON.stringify(value) : String(value);

/** The values under which pages stand by rotation. */
const ROTATING: readonly ExamplePages[] = ["beside", "instead"];

export type ExampleSetting = {
  readonly value: ExamplePages;
  readonly perDay: number;
  /** The line for outside material, once the reviewer has named it; unset, nothing brings that pool back. */
  readonly lookup?: string;
};

/**
 * The switch as configured, checked: an unknown value, a per-day count that is not a whole number
 * of at least one, or a lookup line that is malformed or one of the room's own lines, throws.
 * Nothing falls back; only an absent value is the default (`off`, 1, no lookup).
 */
export function resolveExampleSetting(
  value: unknown,
  perDay: unknown,
  lookup?: unknown,
): ExampleSetting {
  const v = value === undefined ? EXAMPLE_PAGES_DEFAULT : value;
  if (
    typeof v !== "string" ||
    !(EXAMPLE_PAGES_VALUES as readonly string[]).includes(v)
  ) {
    throw new TypeError(
      `example_pages must be one of ${EXAMPLE_PAGES_VALUES.map((x) => `"${x}"`).join(", ")}; got ${shown(v)}`,
    );
  }
  const n = perDay === undefined ? EXAMPLE_PAGES_PER_DAY_DEFAULT : perDay;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) {
    throw new TypeError(
      `example_pages_per_day must be a whole number of at least 1; got ${shown(n)}`,
    );
  }
  if (lookup !== undefined) {
    if (typeof lookup !== "string" || !OUTSIDE_LOOKUP_FORM.test(lookup)) {
      throw new TypeError(
        `example_pages_lookup must be a word and a colon; got ${shown(lookup)}`,
      );
    }
    if (RESERVED_LINES.includes(lookup)) {
      throw new TypeError(
        `example_pages_lookup ${shown(lookup)} is already a line of the room`,
      );
    }
    return { value: v as ExamplePages, perDay: n, lookup };
  }
  return { value: v as ExamplePages, perDay: n };
}

export type ExamplePage = {
  readonly id: string;
  readonly possibility: number;
  readonly way?: string;
  readonly version: "A" | "B";
  /** The line the page shows (spec §4's LINE). */
  readonly line: string;
  /** The core that wrote it, as the manifest names it; kept in the entry's metadata, never served. */
  readonly authorCell: string;
  readonly date: string;
  /** sha256 of the page file's bytes, as the manifest gives it and as verified. */
  readonly fileSha256: string;
  /** The page file's bytes less their one final newline: what the record holds and the shelf shows. */
  readonly text: string;
};

export type ExampleSet = {
  readonly manifestSha256: string;
  /** The manifest's `order["room-a"]`, whole: the shared page first, then the room's pages. */
  readonly order: readonly string[];
  /** The rotation that stands: `order` less the withheld possibilities (EXAMPLE_PAGES_WITHHELD). */
  readonly rotation: readonly string[];
  readonly pages: ReadonlyMap<string, ExamplePage>;
  /** The shared page as it lands on any shelf (sitting-shelf.ts: its text trimmed, its title the first line). */
  readonly shared: { readonly fileSha256: string; readonly chunk: ShelfChunk };
};

function refuse(what: string): never {
  throw new TypeError(`example pages refused: ${what}`);
}

async function verifiedFile(
  dir: string,
  row: Fields,
): Promise<{ bytes: Buffer; text: string }> {
  const id = String(row["id"]);
  const file = row["file"];
  const want = row["sha256"];
  if (typeof file !== "string" || typeof want !== "string")
    refuse(`${id} has no file or sha256`);
  let bytes: Buffer;
  try {
    bytes = await readFile(join(dir, file));
  } catch (error) {
    refuse(`${id}: ${file} cannot be read (${String(error)})`);
  }
  const got = sha256Hex(bytes);
  if (got !== want)
    refuse(`${id}: sha256 ${got} is not the manifest's ${want}`);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes))
    refuse(`${id}: not valid UTF-8`);
  return { bytes, text };
}

/**
 * Reads the manifest and every page of this room and the shared page, verifying each file's sha256
 * against the manifest, the line each page shows against the spec's table, the bytes rule (one final
 * newline, no signature line), and the rotation's order against spec §3. Any miss refuses.
 */
export async function loadExampleSet(
  dir: string = EXAMPLE_PAGES_DIR,
): Promise<ExampleSet> {
  let raw: Buffer;
  try {
    raw = await readFile(join(dir, "manifest.json"));
  } catch (error) {
    refuse(`the manifest cannot be read (${String(error)})`);
  }
  const manifest = JSON.parse(raw.toString("utf8")) as Fields;
  const rows = manifest["pages"];
  if (!Array.isArray(rows)) refuse("the manifest has no pages");
  const orders = manifest["order"] as Fields | undefined;
  const order = orders?.["room-a"];
  if (!Array.isArray(order) || !order.every((id) => typeof id === "string")) {
    refuse("the manifest has no order['room-a']");
  }

  let shared: ExampleSet["shared"] | undefined;
  const pages = new Map<string, ExamplePage>();
  for (const row of rows as Fields[]) {
    const id = row["id"];
    if (typeof id !== "string") refuse("a page row has no id");
    if (id === SHARED_PAGE_ID) {
      const { text } = await verifiedFile(dir, row);
      const chunk = sharedShelfChunk(text);
      if (chunk === undefined) refuse("the shared page is empty");
      shared = { fileSha256: row["sha256"] as string, chunk };
      continue;
    }
    if (row["room"] !== "room-a") continue;
    const possibility = row["possibility"];
    const version = row["version"];
    const line = row["line"];
    if (
      typeof possibility !== "number" ||
      EXAMPLE_PAGE_LINE[possibility] === undefined
    ) {
      refuse(
        `${id}: possibility ${shown(possibility)} is not one of this room's (1 to 9)`,
      );
    }
    if (version !== "A" && version !== "B")
      refuse(`${id}: version ${shown(version)}`);
    if (line !== EXAMPLE_PAGE_LINE[possibility]) {
      refuse(
        `${id}: shows ${shown(line)}, the spec's LINE for ${possibility} is ${shown(EXAMPLE_PAGE_LINE[possibility])}`,
      );
    }
    if (row["date"] !== EXAMPLE_PAGES_WRITTEN_ON)
      refuse(`${id}: dated ${shown(row["date"])}`);
    const { text } = await verifiedFile(dir, row);
    if (!text.endsWith("\n") || text.endsWith("\n\n") || text.includes("\r")) {
      refuse(`${id}: does not end with exactly one newline`);
    }
    const body = text.slice(0, -1);
    if (body.trim() !== body || body.length === 0)
      refuse(`${id}: leading or trailing blank space`);
    if (SIGNATURE_LINE.test(text)) refuse(`${id}: carries a signature line`);
    if (pages.has(id)) refuse(`${id}: twice in the manifest`);
    const way = row["way"];
    pages.set(id, {
      id,
      possibility,
      ...(typeof way === "string" ? { way } : {}),
      version,
      line,
      authorCell: String(row["author_cell"] ?? row["author"]),
      date: EXAMPLE_PAGES_WRITTEN_ON,
      fileSha256: row["sha256"] as string,
      text: body,
    });
  }
  if (shared === undefined) refuse("the manifest has no shared page");
  checkPairs(pages);
  checkOrder(order as string[], pages, pages);
  const rotation = (order as string[]).filter(
    (id) => !EXAMPLE_PAGES_WITHHELD.includes(pages.get(id)?.possibility ?? 0),
  );
  const standing = new Map([...pages].filter(([id]) => rotation.includes(id)));
  checkOrder(rotation, standing, pages);
  return {
    manifestSha256: sha256Hex(raw),
    order: [...(order as string[])],
    rotation,
    pages,
    shared,
  };
}

/** Every page key (possibility, way) has one A and one B. */
function checkPairs(pages: ReadonlyMap<string, ExamplePage>): void {
  const keys = new Map<string, string[]>();
  for (const page of pages.values()) {
    const key = `${page.possibility}/${page.way ?? ""}`;
    keys.set(key, [...(keys.get(key) ?? []), page.version]);
  }
  for (const [key, versions] of keys) {
    if (versions.sort().join("") !== "AB")
      refuse(`page ${key} has versions ${versions.join("")}`);
  }
}

/**
 * Spec §3: the shared page first; every page of the room exactly once; the two versions of one
 * possibility never neighbours, the wrap from last to first included (read strictly: no two
 * neighbours share a possibility with different versions); no lookup page before the shared page.
 */
function checkOrder(
  order: readonly string[],
  pages: ReadonlyMap<string, ExamplePage>,
  known: ReadonlyMap<string, ExamplePage>,
): void {
  if (order[0] !== SHARED_PAGE_ID)
    refuse("order['room-a'] does not begin with the shared page");
  const seen = new Set<string>();
  for (const id of order) {
    if (id !== SHARED_PAGE_ID && !known.has(id))
      refuse(`order["room-a"] names ${id}, not a page of this room`);
    if (seen.has(id)) refuse(`order["room-a"] names ${id} twice`);
    seen.add(id);
  }
  for (const id of pages.keys())
    if (!seen.has(id)) refuse(`order["room-a"] leaves out ${id}`);
  for (let i = 0; i < order.length; i += 1) {
    const a = pages.get(order[i] as string);
    const b = pages.get(order[(i + 1) % order.length] as string);
    if (
      a !== undefined &&
      b !== undefined &&
      a.possibility === b.possibility &&
      a.version !== b.version
    ) {
      refuse(`order["room-a"] puts ${a.id} and ${b.id} side by side`);
    }
  }
  const sharedAt = order.indexOf(SHARED_PAGE_ID);
  order.forEach((id, at) => {
    const page = pages.get(id);
    if (
      page !== undefined &&
      EXAMPLE_LOOKUP_POSSIBILITIES.includes(page.possibility) &&
      at < sharedAt
    ) {
      refuse(
        `order["room-a"] puts the lookup page ${id} before the shared page`,
      );
    }
  });
}

/** The day a RUN entry opened on, in the room's clock (its started_at, as `today` is taken). */
function runDate(run: Entry): string {
  const started = fieldsOf(run)["started_at"];
  return (typeof started === "string" ? started : run.ts).slice(0, 10);
}

/** The switch as a RUN entry records it, when it records it. */
function recordedSwitch(run: Entry): Fields | undefined {
  const ex = fieldsOf(run)["example_pages"];
  return typeof ex === "object" && ex !== null && !Array.isArray(ex)
    ? (ex as Fields)
    : undefined;
}

/**
 * The room's days under the rotation, from the record alone: every date on which a sitting opened
 * with `beside` or `instead`, with the rotation slots that day used (the most pages any of its
 * sittings stood). Days off the switch, or `by-name-only`, are not counted and lose no place.
 */
export function rotationDays(
  entries: readonly Entry[],
): ReadonlyMap<string, number> {
  const days = new Map<string, number>();
  for (const entry of entries) {
    if (!isRun(entry)) continue;
    const ex = recordedSwitch(entry);
    if (ex === undefined || !ROTATING.includes(ex["value"] as ExamplePages))
      continue;
    const perDay = ex["per_day"];
    const slots =
      typeof perDay === "number" && Number.isSafeInteger(perDay) && perDay >= 1
        ? perDay
        : 1;
    const date = runDate(entry);
    days.set(date, Math.max(days.get(date) ?? 0, slots));
  }
  return days;
}

export type Rotation = {
  /** Slots used on the rotation's days before today; today's first page is `order[position % n]`. */
  readonly position: number;
  /** The pages that stand today, in order. */
  readonly ids: readonly string[];
};

/**
 * Today's pages: a pure function of the order, the record's RUN entries dated before today, and
 * today's per-day count. Every sitting of one day stands the same pages; the first day of the switch
 * stands the shared page; after the last page of the order comes its first again.
 */
export function rotationFor(
  order: readonly string[],
  entries: readonly Entry[],
  today: string,
  perDay: number,
): Rotation {
  if (order.length === 0) throw new TypeError("an empty rotation");
  let position = 0;
  for (const [date, slots] of rotationDays(entries))
    if (date < today) position += slots;
  const ids = Array.from(
    { length: Math.min(perDay, order.length) },
    (_, j) => order[(position + j) % order.length] as string,
  );
  return { position, ids };
}

/**
 * Recompute, from the record, every rotation a sitting recorded: for each RUN under `beside` or
 * `instead`, the pages it names must be `rotationFor` over the entries before it. Returns the RUN
 * entries whose record disagrees (none, when the record is whole).
 */
export function recomputeRotations(
  order: readonly string[],
  entries: readonly Entry[],
): readonly Entry[] {
  const wrong: Entry[] = [];
  entries.forEach((entry, at) => {
    if (!isRun(entry)) return;
    const ex = recordedSwitch(entry);
    if (ex === undefined || !ROTATING.includes(ex["value"] as ExamplePages))
      return;
    const expected = rotationFor(
      order,
      entries.slice(0, at),
      runDate(entry),
      Number(ex["per_day"]),
    );
    const pages = ex["pages"];
    if (
      ex["position"] !== expected.position ||
      !Array.isArray(pages) ||
      pages.join("\n") !== expected.ids.join("\n")
    ) {
      wrong.push(entry);
    }
  });
  return wrong;
}

/** The entry an example page lands as: the readers', on the shelf, with its authorship as metadata. */
export function examplePageDraft(
  page: ExamplePage,
  set: ExampleSet,
): EntryDraft {
  return {
    provenance: "EXTERNAL_RECORD",
    derived_from: [sha256Hex(page.text)],
    author: "readers",
    kind: "turn",
    body: {
      type: "SHELF",
      example_page: page.id,
      text: page.text,
      source: fill(EXAMPLE_PAGE_SOURCE, { line: page.line }),
      written_by: "the readers",
      written_on: page.date,
      author_cell: page.authorCell,
      line: page.line,
      possibility: page.possibility,
      version: page.version,
      ...(page.way !== undefined ? { way: page.way } : {}),
      page_sha256: page.fileSha256,
      manifest_sha256: set.manifestSha256,
    },
  };
}

function passageOf(entry: Entry): ShelfPassage {
  return {
    entry,
    text: String(fieldsOf(entry)["text"]),
    attribution: fill(ATTRIBUTION_SHELF, { source: shelfSourceOf(entry) }),
  };
}

/**
 * The passages that stand today, in rotation order: each page's entry, landed now when the record
 * does not hold it yet (an example page by its id and text; the shared page by the hash the shared
 * shelf lands it under, so it is one entry whichever path landed it).
 */
export async function standExamplePages(
  store: RecordStore,
  signer: KeyObject,
  set: ExampleSet,
  ids: readonly string[],
): Promise<readonly ShelfPassage[]> {
  const passages: ShelfPassage[] = [];
  for (const id of ids) {
    if (id === SHARED_PAGE_ID) {
      const hash = sha256Hex(set.shared.chunk.text);
      const find = () =>
        store
          .entries()
          .find(
            (e) =>
              isShelf(e) &&
              !isExamplePage(e) &&
              (e.derived_from ?? []).includes(hash) &&
              fieldsOf(e)["text"] === set.shared.chunk.text,
          );
      if (find() === undefined)
        await landSharedShelf(store, signer, [set.shared.chunk]);
      const entry = find();
      if (entry === undefined) refuse("the shared page did not land");
      passages.push(passageOf(entry));
      continue;
    }
    const page = set.pages.get(id);
    if (page === undefined)
      refuse(`the rotation names ${id}, not a page of this room`);
    const held = store
      .entries()
      .find(
        (e) =>
          isExamplePage(e) &&
          fieldsOf(e)["example_page"] === id &&
          fieldsOf(e)["text"] === page.text,
      );
    passages.push(
      passageOf(
        held ?? (await store.append(examplePageDraft(page, set), signer)),
      ),
    );
  }
  return passages;
}

/**
 * The writer's own, for `recall:` under the switch (ruling D29): its pages' parts, the 2026-09-15
 * nights, and the joined blocks of what the ways said in its words. Everything else in the room's
 * pool (the shelf, letters, typed lines) is outside material.
 */
export function isWritersOwn(entry: Entry): boolean {
  return isPart(entry) || isLegacyNight(entry) || isJoined(entry);
}

/** Under `off` the pages are not in the index and not in reach: the record less its example pages. */
export function hideExamplePages(entries: readonly Entry[]): readonly Entry[] {
  return entries.filter((entry) => !isExamplePage(entry));
}

/** What the RUN entry records of the switch, when it is not `off`. */
export function exampleRunRecord(
  setting: ExampleSetting,
  set: ExampleSet,
  rotation: Rotation | undefined,
): Readonly<Record<string, JsonValue>> {
  return {
    value: setting.value,
    per_day: setting.perDay,
    manifest_sha256: set.manifestSha256,
    source_template: EXAMPLE_PAGE_SOURCE,
    withheld: [...EXAMPLE_PAGES_WITHHELD],
    rotation_sha256: sha256Hex(set.rotation.join("\n")),
    ...(setting.lookup !== undefined ? { lookup: setting.lookup } : {}),
    ...(rotation !== undefined
      ? { position: rotation.position, pages: [...rotation.ids] }
      : {}),
  };
}

/** Whether pages stand by rotation under this value. */
export function rotates(value: ExamplePages): boolean {
  return ROTATING.includes(value);
}
