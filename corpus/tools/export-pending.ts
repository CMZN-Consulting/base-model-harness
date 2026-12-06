import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { INDEX_PATH, SCREEN_DIR } from "./desk-paths.ts";
import { CORPUS_ROOT } from "./hash-manifest.ts";
import { readIndex } from "./index-io.ts";

const BATCH = 40;

const UNRETRIEVABLE = {
  decision: "exclude" as const,
  claim: null,
  reason: "unretrievable" as const,
  note: "No abstract on the retrieved record; an English abstract is required to screen.",
};

async function nextBatchIndex(dir: string): Promise<number> {
  let max = -1;
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    const match = /^(\d+)\.jsonl$/.exec(name);
    const digits = match?.[1];
    if (digits !== undefined) max = Math.max(max, Number(digits));
  }
  return max + 1;
}

if (import.meta.main) {
  const sizeArg = process.argv.find((arg) => arg.startsWith("--size="));
  const size =
    sizeArg !== undefined ? Number(sizeArg.slice("--size=".length)) : BATCH;
  const rows = await readIndex(INDEX_PATH);
  const pending = rows.filter(
    (row) =>
      row.decision === "pending" &&
      row.screen_a === null &&
      row.screen_b === null,
  );
  const missing = pending.filter(
    (row) =>
      row.abstract === undefined ||
      row.abstract === null ||
      row.abstract.trim().length === 0,
  );
  const ready = pending.filter(
    (row) =>
      row.abstract !== undefined &&
      row.abstract !== null &&
      row.abstract.trim().length > 0,
  );

  const votesDirA = join(SCREEN_DIR, "votes", "A");
  const votesDirB = join(SCREEN_DIR, "votes", "B");
  const batchDir = join(CORPUS_ROOT, "screen", "batches");
  await mkdir(votesDirA, { recursive: true });
  await mkdir(votesDirB, { recursive: true });
  await mkdir(batchDir, { recursive: true });

  const mechanical = missing
    .map((row) => JSON.stringify({ id: row.id, ...UNRETRIEVABLE }))
    .join("\n");
  if (missing.length > 0) {
    const body = `${mechanical}\n`;
    await writeFile(
      join(votesDirA, "mechanical-no-abstract.jsonl"),
      body,
      "utf8",
    );
    await writeFile(
      join(votesDirB, "mechanical-no-abstract.jsonl"),
      body,
      "utf8",
    );
  }

  const start = await nextBatchIndex(batchDir);
  const batches: string[] = [];
  for (let i = 0; i < ready.length; i += size) {
    const chunk = ready.slice(i, i + size);
    const name = String(start + Math.floor(i / size)).padStart(3, "0");
    const path = join(batchDir, `${name}.jsonl`);
    const text = chunk
      .map((row) =>
        JSON.stringify({
          id: row.id,
          year: row.year,
          title: row.title,
          venue: row.venue,
          abstract: row.abstract,
        }),
      )
      .join("\n");
    await writeFile(path, `${text}\n`, "utf8");
    batches.push(path);
  }

  console.log(
    JSON.stringify({
      pending: pending.length,
      unretrievable: missing.length,
      ready: ready.length,
      batches: batches.length,
      first: start,
      size,
    }),
  );
}
