import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Hit, QueryFile, Retrieval } from "./schema.ts";
import { INDEX_PATH } from "./desk-paths.ts";
import { CORPUS_ROOT } from "./hash-manifest.ts";
import {
  countHits,
  getText,
  openAlexUrl,
  parseArxivAtom,
  parseArxivTotal,
  parseOpenAlexWorks,
  parsePubmedEsummary,
  parsePubmedIdList,
  pubmedSearchUrl,
  pubmedSummaryUrl,
  arxivUrl,
} from "./fetch.ts";
import { ingestHits, readIndex, writeIndex } from "./index-io.ts";
import { loadQueryFiles } from "./query-files.ts";
import { buildPrisma } from "./prisma.ts";

export const COUNT_CAP = 8000;
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export type CellAudit = {
  readonly claim: string;
  readonly database: string;
  readonly query: string;
  readonly count: number;
  readonly ingested: number;
  readonly skipped: boolean;
  readonly reason: string | null;
  readonly pages: number;
};

function retrievalOf(file: QueryFile, phrase: string): Retrieval {
  return {
    source: file.database,
    query: `${file.claim}:${file.database}:${phrase.slice(0, 80)}`,
    database: file.database,
    wave: "wave-1",
  };
}

type Scratch = {
  cursor: string | null;
  start: number;
  hits: Hit[];
  pages: number;
};

function scratchPath(claim: string, database: string): string {
  return join(CORPUS_ROOT, "prisma", "scratch", `${claim}.${database}.json`);
}

async function loadScratch(
  claim: string,
  database: string,
): Promise<Scratch | null> {
  try {
    return JSON.parse(
      await readFile(scratchPath(claim, database), "utf8"),
    ) as Scratch;
  } catch {
    return null;
  }
}

async function saveScratch(
  claim: string,
  database: string,
  scratch: Scratch,
): Promise<void> {
  await mkdir(join(CORPUS_ROOT, "prisma", "scratch"), { recursive: true });
  await writeFile(scratchPath(claim, database), `${JSON.stringify(scratch)}\n`);
}

async function harvestOpenAlex(
  file: QueryFile,
  max: number,
): Promise<{ hits: Hit[]; pages: number }> {
  const retrieval = retrievalOf(file, file.query);
  const prior = await loadScratch(file.claim, file.database);
  const hits: Hit[] = prior?.hits ?? [];
  let cursor: string | null = prior?.cursor ?? "*";
  let pages = prior?.pages ?? 0;
  if (prior !== null)
    console.log(
      `RESUME ${file.claim} openalex page ${pages} hits ${hits.length}`,
    );
  while (cursor !== null && hits.length < max) {
    const page = parseOpenAlexWorks(
      JSON.parse(await getText(openAlexUrl(file.query, cursor, 200))),
      retrieval,
    );
    pages += 1;
    hits.push(...page.hits);
    cursor = page.next;
    await saveScratch(file.claim, file.database, {
      cursor,
      start: 0,
      hits,
      pages,
    });
    console.log(
      `  ${file.claim} openalex p${pages} +${page.hits.length} total ${hits.length}`,
    );
    if (page.hits.length === 0) break;
    await sleep(2000);
  }
  return { hits: hits.slice(0, max), pages };
}

async function harvestPubmed(
  file: QueryFile,
  max: number,
): Promise<{ hits: Hit[]; pages: number }> {
  const retrieval = retrievalOf(file, file.query);
  const ids = parsePubmedIdList(
    JSON.parse(await getText(pubmedSearchUrl(file.query, max))),
  ).slice(0, max);
  const hits: Hit[] = [];
  let pages = 1;
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const page = parsePubmedEsummary(
      JSON.parse(await getText(pubmedSummaryUrl(chunk))),
      retrieval,
    );
    hits.push(...page.hits);
    pages += 1;
    await sleep(350);
  }
  return { hits, pages };
}

async function harvestArxiv(
  file: QueryFile,
  max: number,
): Promise<{ hits: Hit[]; pages: number }> {
  const retrieval = retrievalOf(file, file.query);
  const prior = await loadScratch(file.claim, file.database);
  const hits: Hit[] = prior?.hits ?? [];
  let start = prior?.start ?? 0;
  let pages = prior?.pages ?? 0;
  const total = parseArxivTotal(await getText(arxivUrl(file.query, 0, 1)));
  const want = Math.min(max, total === 0 ? max : total);
  if (prior !== null)
    console.log(
      `RESUME ${file.claim} arxiv start ${start} hits ${hits.length}`,
    );
  while (hits.length < want) {
    const page = parseArxivAtom(
      await getText(arxivUrl(file.query, start, 50)),
      retrieval,
    );
    pages += 1;
    hits.push(...page.hits);
    start += 50;
    await saveScratch(file.claim, file.database, {
      cursor: null,
      start,
      hits,
      pages,
    });
    console.log(
      `  ${file.claim} arxiv p${pages} +${page.hits.length} total ${hits.length}`,
    );
    if (page.hits.length === 0) break;
    await sleep(4000);
  }
  return { hits: hits.slice(0, max), pages };
}

if (import.meta.main) {
  if (!process.argv.includes("--i-am-starting-wave-1")) {
    throw new Error("refusing harvest without --i-am-starting-wave-1");
  }
  const rank = (database: string): number =>
    database === "pubmed"
      ? 0
      : database === "arxiv"
        ? 1
        : database === "openalex"
          ? 2
          : 3;
  const claimRank: Record<string, number> = {
    C3: 0,
    C2: 1,
    C4: 2,
    C5: 3,
    C1: 4,
  };
  const files = [...(await loadQueryFiles(join(CORPUS_ROOT, "queries")))].sort(
    (a, b) =>
      rank(a.database) - rank(b.database) ||
      (claimRank[a.claim] ?? 9) - (claimRank[b.claim] ?? 9),
  );
  const indexPath = INDEX_PATH;
  let rows = await readIndex(indexPath);
  const audit: CellAudit[] = [];
  const already = (claim: string, database: string): boolean =>
    rows.some((row) =>
      row.retrieval.some(
        (item) =>
          item.wave === "wave-1" &&
          item.database === database &&
          item.query.startsWith(`${claim}:${database}`),
      ),
    );
  const only = (() => {
    const index = process.argv.indexOf("--only");
    if (index === -1) return null;
    return process.argv[index + 1] ?? null;
  })();
  for (const file of files) {
    if (only !== null) {
      const token = only.includes(".")
        ? `${file.claim}.${file.database}`
        : file.database;
      const alt = `${file.claim.toLowerCase()}.${file.database}`;
      if (token !== only && alt !== only && file.database !== only) continue;
    }
    if (file.database === "arxiv" && process.argv.includes("--skip-arxiv")) {
      audit.push({
        claim: file.claim,
        database: file.database,
        query: file.query,
        count: -1,
        ingested: 0,
        skipped: true,
        reason: "unrun:rate-limit",
        pages: 0,
      });
      console.log(
        `SKIP ${file.claim} arxiv (rate-limit; resume without --skip-arxiv)`,
      );
      continue;
    }
    if (file.database === "crossref") {
      audit.push({
        claim: file.claim,
        database: file.database,
        query: file.lines.join(" | "),
        count: -1,
        ingested: 0,
        skipped: true,
        reason: "unrun:not-boolean",
        pages: 0,
      });
      console.log(`SKIP ${file.claim} crossref (not Boolean; no count probe)`);
      continue;
    }
    if (already(file.claim, file.database)) {
      audit.push({
        claim: file.claim,
        database: file.database,
        query: file.query,
        count: -1,
        ingested: 0,
        skipped: true,
        reason: "already-harvested",
        pages: 0,
      });
      console.log(`SKIP ${file.claim} ${file.database} (already on index)`);
      continue;
    }
    const count = await countHits({
      claim: file.claim,
      database: file.database,
      query: file.query,
    });
    if (count > COUNT_CAP) {
      audit.push({
        claim: file.claim,
        database: file.database,
        query: file.query,
        count,
        ingested: 0,
        skipped: true,
        reason: "unrun:not-boolean",
        pages: 0,
      });
      console.log(`SKIP ${file.claim} ${file.database} ${count}`);
      continue;
    }
    const harvested =
      file.database === "openalex"
        ? await harvestOpenAlex(file, count)
        : file.database === "pubmed"
          ? await harvestPubmed(file, Math.max(count, 1))
          : file.database === "arxiv"
            ? await harvestArxiv(file, Math.max(count, 1))
            : { hits: [], pages: 0 };
    const before = rows.length;
    rows = ingestHits(rows, harvested.hits, `w1-${file.claim.toLowerCase()}`);
    audit.push({
      claim: file.claim,
      database: file.database,
      query: file.query,
      count,
      ingested: rows.length - before,
      skipped: false,
      reason: null,
      pages: harvested.pages,
    });
    console.log(
      `OK ${file.claim} ${file.database} +${rows.length - before} / ${count}`,
    );
    await writeIndex(indexPath, rows);
  }
  await writeIndex(indexPath, rows);
  await mkdir(join(CORPUS_ROOT, "prisma"), { recursive: true });
  await writeFile(
    join(CORPUS_ROOT, "prisma", "wave-1-harvest.json"),
    `${JSON.stringify({ at: new Date().toISOString(), cap: COUNT_CAP, audit }, null, 2)}\n`,
  );
  await writeFile(
    join(CORPUS_ROOT, "prisma", "wave-1.json"),
    `${JSON.stringify(buildPrisma(rows, "wave-1"), null, 2)}\n`,
  );
  console.log(
    JSON.stringify({
      rows: rows.length,
      pending: rows.filter((row) => row.decision === "pending").length,
      skipped: audit.filter((row) => row.skipped).length,
    }),
  );
}
