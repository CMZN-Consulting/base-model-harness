import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CORPUS_ROOT } from "./hash-manifest.ts";
import { countHits } from "./fetch.ts";
import { loadQueryFiles } from "./query-files.ts";

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export type ProbeRow = {
  readonly claim: string;
  readonly database: string;
  readonly count: number;
  readonly error: string | null;
  readonly query: string;
};

if (import.meta.main) {
  const files = await loadQueryFiles(join(CORPUS_ROOT, "queries"));
  const rows: ProbeRow[] = [];
  for (const file of files) {
    try {
      if (file.database === "crossref") {
        let sum = 0;
        for (const phrase of file.lines) {
          const n = await countHits({
            claim: file.claim,
            database: "crossref",
            query: phrase,
          });
          console.log(`${file.claim} crossref\t${n}\t${phrase}`);
          sum += n;
          await sleep(200);
        }
        rows.push({
          claim: file.claim,
          database: file.database,
          count: sum,
          error: null,
          query: file.lines.join(" | "),
        });
        continue;
      }
      const count = await countHits({
        claim: file.claim,
        database: file.database,
        query: file.query,
      });
      rows.push({
        claim: file.claim,
        database: file.database,
        count,
        error: null,
        query: file.query,
      });
      console.log(`${file.claim} ${file.database}\t${count}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      rows.push({
        claim: file.claim,
        database: file.database,
        count: -1,
        error: message,
        query: file.query,
      });
      console.log(`${file.claim} ${file.database}\tERROR ${message}`);
    }
    await sleep(250);
  }
  const finishable = rows.every(
    (row) => row.error === null && row.count >= 0 && row.count <= 8000,
  );
  const total = rows.reduce((sum, row) => sum + Math.max(row.count, 0), 0);
  const report = {
    at: new Date().toISOString(),
    finishable,
    note: finishable
      ? "Each frozen query is ≤ 8000. A full ingest is possible."
      : "At least one query is over 8000 or failed. Do not pretend wave-1 closed. Crossref bibliographic is ranked, not Boolean.",
    total_reported: total,
    rows,
  };
  await writeFile(
    join(CORPUS_ROOT, "prisma", "probe.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(JSON.stringify({ finishable, total_reported: total }, null, 2));
}
