/**
 * The shelf in this room: finished passages set here to be looked at. Not nights.
 * The Metacognition Corpus lands as EXTERNAL_RECORD; one passage stands after the mirror.
 */
import { readFile } from "node:fs/promises";
import type { KeyObject } from "node:crypto";
import { join } from "node:path";
import { sha256Hex } from "../record/canonical.ts";
import type { RecordStore } from "../record/store.ts";
import { bodyFields } from "./emp5-record.ts";

const ROOT = join(import.meta.dir, "../..");
export const SHELF_CORPUS_PATH = join(ROOT, "data/kaya/shelf-metacognition.jsonl");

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
    const row = JSON.parse(line) as { title?: unknown; text?: unknown; source?: unknown };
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
  const already = store.entries().some((entry) => bodyFields(entry.body)?.["type"] === "SHELF");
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
