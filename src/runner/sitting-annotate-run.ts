/** Runs the one-time annotation (sitting-annotate.ts) against the record on disk, once. */
import { createPrivateKey } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { RecordStore } from "../record/store.ts";
import { emp6LaneHash } from "../scaffolds/emp6/index.ts";
import { alreadyAnnotated, annotateSittings } from "./sitting-annotate.ts";

const ROOT = join(import.meta.dir, "../..");
const RECORD =
  process.env["SITTING_RECORD"] ?? join(ROOT, "data/sitting/record.ndjson");
const KEY_PATH =
  process.env["SITTING_KEY"] ?? join(ROOT, "data/sitting/ed25519.pem");

const store = await RecordStore.open(RECORD);
if (alreadyAnnotated(store.entries())) {
  console.log(`${RECORD}: already annotated; nothing written`);
} else {
  const signer = createPrivateKey(await readFile(KEY_PATH, "utf8"));
  const before = store.length;
  const written = await annotateSittings(store, signer, emp6LaneHash());
  const check = await store.verify();
  console.log(
    `${RECORD}: ${written.length} entries appended (seq ${before}–${store.length - 1}); chain ${check.ok ? "verifies" : "BROKEN"}`,
  );
  for (const entry of written) {
    const body = entry.body as {
      type: string;
      run_id?: string;
      subject?: string;
    };
    console.log(
      `  ${entry.seq} ${body.type} ${body.run_id ?? body.subject ?? ""} ${entry.hash.slice(0, 16)}`,
    );
  }
}
