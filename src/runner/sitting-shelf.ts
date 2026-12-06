/**
 * The shelf in this room: finished passages set here to be looked at. Not nights.
 * The Metacognition Corpus lands as EXTERNAL_RECORD; one passage stands after the mirror.
 */
import { readdir, readFile } from "node:fs/promises";
import type { KeyObject } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "../record/canonical.ts";
import type { RecordStore } from "../record/store.ts";
import { bodyFields } from "./emp5-record.ts";

const ROOT = join(import.meta.dir, "../..");
export const SHELF_CORPUS_PATH = join(
  ROOT,
  "data/sitting/shelf-metacognition.jsonl",
);
/**
 * The shared shelf (the lead, 2026-09-18): pages written once for both rooms, one `.md` file each, the
 * first line the title; the reference lab's lab ingests the same directory into its shelf database. The first page is
 * "Example pages on the shelf, and how to tell them".
 */
export const SHARED_SHELF_DIR = join(
  homedir(),
  "Workspace/basemodel-shelf/shared",
);

export type ShelfChunk = {
  readonly title: string;
  readonly text: string;
  /** Whose it is and from when, in words: stands above the passage on the page and in recall. */
  readonly source?: string;
};

export function parseShelfJsonl(raw: string): readonly ShelfChunk[] {
  const chunks: ShelfChunk[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim().length === 0) continue;
    const row = JSON.parse(line) as {
      title?: unknown;
      text?: unknown;
      source?: unknown;
    };
    if (typeof row.title !== "string" || typeof row.text !== "string") continue;
    if (row.title.trim().length === 0 || row.text.trim().length === 0) continue;
    chunks.push({
      title: row.title,
      text: row.text,
      ...(typeof row.source === "string" && row.source.trim().length > 0
        ? { source: row.source.trim() }
        : {}),
    });
  }
  return chunks;
}

export async function landMetacognitionShelf(
  store: RecordStore,
  signer: KeyObject,
  chunks?: readonly ShelfChunk[],
): Promise<number> {
  const already = store
    .entries()
    .some((entry) => bodyFields(entry.body)?.["type"] === "SHELF");
  if (already) return 0;
  let source = chunks;
  if (source === undefined) {
    try {
      source = parseShelfJsonl(await readFile(SHELF_CORPUS_PATH, "utf8"));
    } catch {
      return 0;
    }
  }
  let n = 0;
  for (const chunk of source) {
    await store.append(
      {
        provenance: "EXTERNAL_RECORD",
        derived_from: [sha256Hex(chunk.text)],
        author: "director",
        kind: "turn",
        body: {
          type: "SHELF",
          text: chunk.text,
          ...(chunk.source !== undefined ? { source: chunk.source } : {}),
        },
      },
      signer,
    );
    n += 1;
  }
  return n;
}

/** A shared-shelf page as it lands: the file's first line is its title; the source line names whose it is. */
export function sharedShelfChunk(text: string): ShelfChunk | undefined {
  const whole = text.trim();
  if (whole.length === 0) return undefined;
  const title = whole.split("\n")[0]?.trim() ?? "";
  if (title.length === 0) return undefined;
  return {
    title,
    text: whole,
    source: `${title}; written by the readers for both rooms, shared shelf`,
  };
}

/**
 * Lands every page of the shared shelf that the record does not hold yet, by the hash of its text, so a
 * page lands once and a new page lands on the next sitting. Unlike the corpus, this is not once-only:
 * the shared shelf grows. Reads SHARED_SHELF_DIR unless pages are given.
 */
export async function landSharedShelf(
  store: RecordStore,
  signer: KeyObject,
  pages?: readonly ShelfChunk[],
): Promise<number> {
  let source = pages;
  if (source === undefined) {
    try {
      const names = (await readdir(SHARED_SHELF_DIR))
        .filter((f) => f.endsWith(".md"))
        .sort();
      const read: ShelfChunk[] = [];
      for (const name of names) {
        const chunk = sharedShelfChunk(
          await readFile(join(SHARED_SHELF_DIR, name), "utf8"),
        );
        if (chunk !== undefined) read.push(chunk);
      }
      source = read;
    } catch {
      return 0;
    }
  }
  const held = new Set<string>();
  for (const entry of store.entries()) {
    if (bodyFields(entry.body)?.["type"] === "SHELF")
      for (const h of entry.derived_from ?? []) held.add(h);
  }
  let n = 0;
  for (const chunk of source) {
    const hash = sha256Hex(chunk.text);
    if (held.has(hash)) continue;
    await store.append(
      {
        provenance: "EXTERNAL_RECORD",
        derived_from: [hash],
        author: "director",
        kind: "turn",
        body: {
          type: "SHELF",
          text: chunk.text,
          ...(chunk.source !== undefined ? { source: chunk.source } : {}),
        },
      },
      signer,
    );
    held.add(hash);
    n += 1;
  }
  return n;
}
