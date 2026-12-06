import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CORPUS_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The only copy of the corpus records. Sibling repo, not a second file in this tree. */
export const DESK_METACOGNITION =
  process.env["CORPUS_RECORDS_DIR"] ??
  join(CORPUS_ROOT, "..", "..", "study-records", "basemodel", "metacognition");

export const INDEX_PATH = join(DESK_METACOGNITION, "index.jsonl");
export const NUMBERS_PATH = join(DESK_METACOGNITION, "numbers.jsonl");
export const V0_ENTRIES_PATH = join(DESK_METACOGNITION, "v0-entries.jsonl");
/** Layer C dossiers, once a module has been moved. The harness copy is deleted in the same landing. */
export const DOSSIERS_DIR = join(DESK_METACOGNITION, "dossiers");
/** The dual screen: prompts, both vote sets, the human rulings and the disagreements file, on the desk shelf since 2026-09-23. */
export const SCREEN_DIR = join(DESK_METACOGNITION, "screen");
/** PRISMA flow tables and the harvest scratch, on the desk shelf since 2026-09-23. */
export const PRISMA_DIR = join(DESK_METACOGNITION, "prisma");
