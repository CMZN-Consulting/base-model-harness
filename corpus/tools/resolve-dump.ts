import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { INDEX_PATH } from "./desk-paths.ts";
import { CORPUS_ROOT } from "./hash-manifest.ts";
import { getText, parseOpenAlexWorks } from "./fetch.ts";
import { readIndex, writeIndex } from "./index-io.ts";
import { mergeKey, normalizeTitle } from "./normalize.ts";
import type { IndexRow } from "./schema.ts";

function openAlexTitleUrl(title: string, year: number | null): string {
  const url = new URL("https://api.openalex.org/works");
  url.searchParams.set("search", title);
  url.searchParams.set("per_page", "5");
  if (year !== null) url.searchParams.set("filter", `publication_year:${year}`);
  return url.toString();
}

export function pickDumpMatch(
  row: IndexRow,
  candidates:
    | readonly IndexRow[]
    | readonly {
        title: string;
        year: number | null;
        doi: string | null;
        pmid: string | null;
        openalex: string | null;
      }[],
): (typeof candidates)[number] | null {
  const want = normalizeTitle(row.title);
  const year = row.year;
  for (const candidate of candidates) {
    if (normalizeTitle(candidate.title) !== want) continue;
    if (year !== null && candidate.year !== null && candidate.year !== year)
      continue;
    return candidate;
  }
  return null;
}

if (import.meta.main) {
  const indexPath = INDEX_PATH;
  const rows = await readIndex(indexPath);
  const audit: Array<Record<string, unknown>> = [];
  const next = [...rows];
  for (let i = 0; i < next.length; i += 1) {
    const row = next[i];
    if (row === undefined) continue;
    if (!row.retrieval.some((item) => item.database === "dump")) continue;
    if (row.doi !== null && row.openalex !== null) continue;
    const json = JSON.parse(
      await getText(openAlexTitleUrl(row.title, row.year)),
    );
    const page = parseOpenAlexWorks(json, {
      source: "openalex",
      query: "dump-doi-resolve",
      database: "openalex",
      wave: "seed",
    });
    const match = pickDumpMatch(row, page.hits);
    if (match === null) {
      audit.push({ id: row.id, matched: false });
      continue;
    }
    const extra = match as { venue?: string | null; abstract?: string | null };
    next[i] = {
      ...row,
      doi: row.doi ?? match.doi,
      pmid: row.pmid ?? match.pmid,
      openalex: row.openalex ?? match.openalex,
      venue: row.venue ?? extra.venue ?? null,
      abstract: row.abstract ?? extra.abstract ?? null,
    };
    audit.push({
      id: row.id,
      matched: true,
      doi: next[i]?.doi ?? null,
      openalex: next[i]?.openalex ?? null,
      key_before: mergeKey(row),
      key_after: mergeKey(next[i] as IndexRow),
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await writeIndex(indexPath, next);
  await writeFile(
    join(CORPUS_ROOT, "prisma", "dump-resolve.json"),
    `${JSON.stringify({ at: new Date().toISOString(), audit }, null, 2)}\n`,
  );
  console.log(
    JSON.stringify({
      resolved: audit.filter((row) => row["matched"] === true).length,
      tried: audit.length,
    }),
  );
}
