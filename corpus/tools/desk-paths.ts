import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CORPUS_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The only copy of the corpus records. Sibling repo, not a second file in this tree. */
export const DESK_METACOGNITION = join(
  CORPUS_ROOT,
  "..",
  "..",
  "endurance-desk-docs",
  "basemodel",
  "metacognition",
);

export const INDEX_PATH = join(DESK_METACOGNITION, "index.jsonl");
export const NUMBERS_PATH = join(DESK_METACOGNITION, "numbers.jsonl");
export const V0_ENTRIES_PATH = join(DESK_METACOGNITION, "v0-entries.jsonl");
/** Layer C dossiers, once a module has been moved. The harness copy is deleted in the same landing. */
export const DOSSIERS_DIR = join(DESK_METACOGNITION, "dossiers");
