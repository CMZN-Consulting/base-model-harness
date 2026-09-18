/**
 * A sitting's page as the record holds it (2026-09-18, after the sweep): the writer's bursts are
 * `SELF: normal-mode` parts, one entry each, written the moment they exist; typed lines are
 * `TYPED` entries under the typist's name; recall returns are DERIVED `recall` entries carrying the
 * text they put on the page; a reach's joined block is a DERIVED `SELF: joined` entry over its
 * passes; a letter's title is the letter entry's first line. The sitting's stop entry carries the
 * page's manifest — every segment with its source, offset, length, hash and entry — so the page
 * as the writer saw it is rebuilt from the record and checked against its hash. A sitting that
 * never closed is rebuilt from its entries in record order.
 *
 * The nine sittings of 2026-09-15 were written as one entry each (typed lines, returns, reach output
 * and bursts together, under SELF); they are read here as they are, one page per entry, and the
 * record's annotations say what they mix.
 */
import { sha256Hex } from "../record/canonical.ts";
import type { Entry, Hash } from "../record/entry.ts";
import { bodyFields } from "./emp5-record.ts";
import { CLASS_NORMAL_MODE } from "./emp6-day.ts";

export const SITTING_PREFIX = "kaya-sitting-";
export const TYPE_TYPED = "TYPED";
export const CLASS_JOINED = "SELF: joined";
export const TYPE_ANNOTATION = "ANNOTATION";

export type SegmentSource = "burst" | "typed" | "recall_return" | "reach" | "letter_title";

export type Segment = {
  readonly source: SegmentSource;
  /** Offset of the segment in the page (after the opening). */
  readonly offset: number;
  readonly length: number;
  readonly sha256: string;
  /** The record entry that holds the segment's text, when one does. */
  readonly entry?: Hash;
};

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (entry: Entry): Fields => (bodyFields(entry.body) ?? {}) as Fields;

export function runIdOf(entry: Entry): string | undefined {
  const runId = fieldsOf(entry)["run_id"];
  return typeof runId === "string" ? runId : undefined;
}

/** The sitting number in a run id, or undefined for another run's id. */
export function sittingNumber(runId: string | undefined): number | undefined {
  if (runId === undefined || !runId.startsWith(SITTING_PREFIX)) return undefined;
  const n = Number(runId.slice(SITTING_PREFIX.length));
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

/** The next sitting's number: one past the highest the record names anywhere. */
export function nextSittingNumber(entries: readonly Entry[]): number {
  let highest = 0;
  for (const entry of entries) {
    const n = sittingNumber(runIdOf(entry));
    if (n !== undefined && n > highest) highest = n;
  }
  return highest + 1;
}

/** A burst of the writer's own words: a `SELF: normal-mode` turn with a part number. */
export function isPart(entry: Entry): boolean {
  const body = fieldsOf(entry);
  return (
    entry.kind === "turn" &&
    body["class"] === CLASS_NORMAL_MODE &&
    typeof body["part"] === "number" &&
    typeof body["text"] === "string"
  );
}

/** A 2026-09-15 night: one `SELF: normal-mode` turn holding the whole sitting, no part number. */
export function isLegacyNight(entry: Entry): boolean {
  const body = fieldsOf(entry);
  return (
    entry.kind === "turn" &&
    entry.provenance === "SELF" &&
    body["class"] === CLASS_NORMAL_MODE &&
    body["part"] === undefined &&
    typeof body["text"] === "string" &&
    (body["text"] as string).trim().length > 0
  );
}

export function isTyped(entry: Entry): boolean {
  return entry.kind === "turn" && fieldsOf(entry)["type"] === TYPE_TYPED;
}

export function isJoined(entry: Entry): boolean {
  return entry.kind === "turn" && fieldsOf(entry)["class"] === CLASS_JOINED;
}

export function isRun(entry: Entry): boolean {
  return entry.kind === "experiment" && fieldsOf(entry)["type"] === "RUN";
}

export function isSittingStop(entry: Entry): boolean {
  return entry.kind === "stop" && sittingNumber(runIdOf(entry)) !== undefined;
}

/** The text a segment's entry contributes to the page. */
export function segmentTextOf(entry: Entry): string | undefined {
  const body = fieldsOf(entry);
  if (isPart(entry) || isJoined(entry) || isTyped(entry)) {
    return body["text"] as string;
  }
  if (entry.kind === "recall" && typeof body["text"] === "string") return body["text"];
  if (entry.provenance === "EXTERNAL_RECORD" && typeof body["text"] === "string") {
    // A letter: its title line is what stood on the page.
    return `${(body["text"] as string).split("\n")[0] as string}\n`;
  }
  return undefined;
}

export type SittingPage = {
  readonly runId: string;
  /** The entry the page is named by: the writer's first part, or the legacy night. */
  readonly named: Entry;
  /** The page as the writer saw it after the opening, rebuilt from the record. */
  readonly text: string;
  /** The writer's own words only, in order. */
  readonly own: string;
  readonly stop?: Entry;
  readonly run?: Entry;
  /** The room letter version the sitting ran under, from its RUN entry. */
  readonly roomVersion?: string;
  /** True when the stop entry's manifest rebuilt the page and its hash agreed. */
  readonly verified: boolean;
  readonly legacy: boolean;
};

function manifestOf(stop: Entry): readonly Segment[] | undefined {
  const raw = fieldsOf(stop)["segments"];
  if (!Array.isArray(raw)) return undefined;
  const segments: Segment[] = [];
  for (const row of raw) {
    if (typeof row !== "object" || row === null) return undefined;
    const seg = row as Record<string, unknown>;
    if (
      typeof seg["source"] !== "string" ||
      typeof seg["offset"] !== "number" ||
      typeof seg["length"] !== "number" ||
      typeof seg["sha256"] !== "string"
    ) {
      return undefined;
    }
    segments.push({
      source: seg["source"] as SegmentSource,
      offset: seg["offset"],
      length: seg["length"],
      sha256: seg["sha256"],
      ...(typeof seg["entry"] === "string" ? { entry: seg["entry"] } : {}),
    });
  }
  return segments;
}

/** Rebuild a page from its stop entry's manifest; undefined when a segment cannot be found. */
function rebuildFromManifest(
  segments: readonly Segment[],
  byHash: ReadonlyMap<Hash, Entry>,
): { readonly text: string; readonly own: string } | undefined {
  let text = "";
  let own = "";
  for (const segment of segments) {
    if (segment.entry === undefined) return undefined;
    const entry = byHash.get(segment.entry);
    if (entry === undefined) return undefined;
    const whole = segmentTextOf(entry);
    if (whole === undefined) return undefined;
    const piece = whole.slice(0, segment.length);
    if (text.length !== segment.offset || sha256Hex(piece) !== segment.sha256) return undefined;
    text += piece;
    if (segment.source === "burst") own += piece;
  }
  return { text, own };
}

/** Every sitting's page, in record order: the 2026-09-15 nights one per entry, later ones assembled. */
export function sittingPages(entries: readonly Entry[]): readonly SittingPage[] {
  const byHash = new Map(entries.map((entry) => [entry.hash, entry]));
  const pages: SittingPage[] = [];
  const grouped = new Map<string, Entry[]>();
  const order: string[] = [];
  for (const entry of entries) {
    if (isLegacyNight(entry)) {
      const text = fieldsOf(entry)["text"] as string;
      const runId = runIdOf(entry) ?? `legacy-${entry.seq}`;
      const run = entries.find((other) => isRun(other) && runIdOf(other) === runId);
      pages.push({
        runId,
        named: entry,
        text,
        own: text,
        ...(run !== undefined ? { run } : {}),
        ...(roomVersionOf(run) !== undefined ? { roomVersion: roomVersionOf(run) as string } : {}),
        verified: false,
        legacy: true,
      });
      continue;
    }
    const runId = runIdOf(entry);
    if (runId === undefined || sittingNumber(runId) === undefined) continue;
    if (!(isPart(entry) || isTyped(entry) || isJoined(entry) || entry.kind === "recall")) continue;
    if (!grouped.has(runId)) {
      grouped.set(runId, []);
      order.push(runId);
    }
    grouped.get(runId)!.push(entry);
  }
  for (const runId of order) {
    const members = grouped.get(runId)!;
    const named = members.find(isPart);
    if (named === undefined) continue;
    const stop = entries.find((entry) => isSittingStop(entry) && runIdOf(entry) === runId);
    const run = entries.find((entry) => isRun(entry) && runIdOf(entry) === runId);
    const manifest = stop === undefined ? undefined : manifestOf(stop);
    const rebuilt = manifest === undefined ? undefined : rebuildFromManifest(manifest, byHash);
    const pageHash = stop === undefined ? undefined : fieldsOf(stop)["page_sha256"];
    const verified = rebuilt !== undefined && sha256Hex(rebuilt.text) === pageHash;
    const fallback = (): { text: string; own: string } => {
      let text = "";
      let own = "";
      for (const member of members) {
        const piece = segmentTextOf(member);
        if (piece === undefined) continue;
        text += piece;
        if (isPart(member)) own += piece;
      }
      return { text, own };
    };
    const built = verified ? (rebuilt as { text: string; own: string }) : fallback();
    const roomVersion = roomVersionOf(run);
    pages.push({
      runId,
      named,
      text: built.text,
      own: built.own,
      ...(stop !== undefined ? { stop } : {}),
      ...(run !== undefined ? { run } : {}),
      ...(roomVersion !== undefined ? { roomVersion } : {}),
      verified,
      legacy: false,
    });
  }
  return pages.sort((a, b) => a.named.seq - b.named.seq);
}

export function roomVersionOf(run: Entry | undefined): string | undefined {
  if (run === undefined) return undefined;
  const room = fieldsOf(run)["room"];
  if (typeof room !== "object" || room === null) return undefined;
  const version = (room as Record<string, unknown>)["version"];
  return typeof version === "string" ? version : undefined;
}

/** The number in a room letter version such as `emp6-room/3`. */
export function roomVersionNumber(version: string | undefined): number | undefined {
  const match = /^emp6-room\/(\d+)$/.exec(version ?? "");
  return match === null ? undefined : Number(match[1]);
}

/** The last page written in the room, whole; empty when there is none. */
export function lastPageText(entries: readonly Entry[]): string {
  const pages = sittingPages(entries);
  const last = pages[pages.length - 1];
  return last === undefined ? "" : last.text;
}

/** A page's name: the first line of the writer's own words. */
export function pageName(page: SittingPage): string {
  const own = page.own.trim().length > 0 ? page.own : page.text;
  return own.split("\n").find((line) => line.trim().length > 0) ?? "";
}
