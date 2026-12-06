import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Claim, Database, Hit, Retrieval } from "./schema.ts";
import { normalizeDoi, normalizePmid } from "./normalize.ts";
import { INDEX_PATH } from "./desk-paths.ts";
import { CORPUS_ROOT } from "./hash-manifest.ts";
import { loadQueryFiles } from "./query-files.ts";
import { ingestHits, readIndex, writeIndex } from "./index-io.ts";

const MAILTO = process.env["OPENALEX_MAILTO"]?.trim() ?? "";
const USER_AGENT =
  MAILTO.length > 0
    ? `basemodel-harness-corpus/0.0.1 (bibliographic harvest; mailto:${MAILTO})`
    : "basemodel-harness-corpus/0.0.1 (bibliographic harvest; no mailto)";

export type FetchPage = {
  readonly hits: Hit[];
  readonly next: string | null;
  readonly rawCount: number;
};

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) return {};
  return value as Record<string, unknown>;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function textField(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  return null;
}

function yearFrom(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value))
    return Math.trunc(value);
  if (typeof value === "string") {
    const match = /^(\d{4})/.exec(value);
    if (match !== null) return Number(match[1]);
  }
  return null;
}

export function parseOpenAlexWorks(
  json: unknown,
  retrieval: Retrieval,
): FetchPage {
  const root = asRecord(json);
  const hits: Hit[] = [];
  for (const item of asArray(root["results"])) {
    const work = asRecord(item);
    const ids = asRecord(work["ids"]);
    const primary = asRecord(work["primary_location"]);
    const source = asRecord(primary["source"]);
    hits.push({
      doi: normalizeDoi(textField(ids["doi"]) ?? textField(work["doi"])),
      pmid: normalizePmid(textField(ids["pmid"])),
      openalex: textField(work["id"]),
      arxiv: null,
      title: textField(work["title"]) ?? textField(work["display_name"]) ?? "",
      year: yearFrom(work["publication_year"]),
      venue: textField(source["display_name"]),
      abstract: reconstructOpenAlexAbstract(work["abstract_inverted_index"]),
      retrieval,
    });
  }
  const meta = asRecord(root["meta"]);
  return {
    hits: hits.filter((hit) => hit.title.length > 0),
    next: textField(meta["next_cursor"]),
    rawCount: typeof meta["count"] === "number" ? meta["count"] : hits.length,
  };
}

export function reconstructOpenAlexAbstract(index: unknown): string | null {
  const map = asRecord(index);
  const keys = Object.keys(map);
  if (keys.length === 0) return null;
  const slots: string[] = [];
  for (const [word, positions] of Object.entries(map)) {
    for (const pos of asArray(positions)) {
      if (typeof pos === "number" && pos >= 0) slots[pos] = word;
    }
  }
  const text = slots
    .filter((part) => part !== undefined)
    .join(" ")
    .trim();
  return text.length === 0 ? null : text;
}

export function parseCrossrefWorks(
  json: unknown,
  retrieval: Retrieval,
): FetchPage {
  const message = asRecord(asRecord(json)["message"]);
  const hits: Hit[] = [];
  for (const item of asArray(message["items"])) {
    const work = asRecord(item);
    const titles = asArray(work["title"]);
    const title = typeof titles[0] === "string" ? titles[0] : "";
    const issued = asRecord(work["issued"]);
    const dateParts = asArray(issued["date-parts"]);
    const first = asArray(dateParts[0]);
    const containers = asArray(work["container-title"]);
    hits.push({
      doi: normalizeDoi(textField(work["DOI"])),
      pmid: null,
      openalex: null,
      arxiv: null,
      title,
      year: typeof first[0] === "number" ? first[0] : yearFrom(first[0]),
      venue: typeof containers[0] === "string" ? containers[0] : null,
      abstract: textField(work["abstract"]),
      retrieval,
    });
  }
  const nextOffset =
    typeof message["next-cursor"] === "string" ? message["next-cursor"] : null;
  return {
    hits: hits.filter((hit) => hit.title.length > 0),
    next: nextOffset,
    rawCount:
      typeof message["total-results"] === "number"
        ? message["total-results"]
        : hits.length,
  };
}

export function parsePubmedIdList(json: unknown): string[] {
  const result = asRecord(asRecord(json)["esearchresult"]);
  const idlist = asArray(result["idlist"]);
  return idlist.map((id) => String(id)).filter((id) => /^\d+$/.test(id));
}

export function parsePubmedCount(json: unknown): number {
  const result = asRecord(asRecord(json)["esearchresult"]);
  const count = result["count"];
  if (typeof count === "number" && Number.isFinite(count)) return count;
  if (typeof count === "string") {
    const n = Number(count);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function parseArxivTotal(xml: string): number {
  const match =
    /<opensearch:totalResults>(\d+)<\/opensearch:totalResults>/.exec(xml);
  if (match === null || match[1] === undefined) return 0;
  return Number(match[1]);
}

export function parsePubmedEsummary(
  json: unknown,
  retrieval: Retrieval,
): FetchPage {
  const result = asRecord(asRecord(json)["result"]);
  const uids = asArray(result["uids"]);
  const hits: Hit[] = [];
  for (const uid of uids) {
    const id = String(uid);
    const rec = asRecord(result[id]);
    hits.push({
      doi: normalizeDoi(
        textField(rec["elocationid"]) ?? doiFromArticleIds(rec["articleids"]),
      ),
      pmid: normalizePmid(id),
      openalex: null,
      arxiv: null,
      title: textField(rec["title"]) ?? "",
      year: yearFrom(rec["pubdate"]),
      venue: textField(rec["fulljournalname"]) ?? textField(rec["source"]),
      abstract: null,
      retrieval,
    });
  }
  return {
    hits: hits.filter((hit) => hit.title.length > 0),
    next: null,
    rawCount: hits.length,
  };
}

function doiFromArticleIds(value: unknown): string | null {
  for (const item of asArray(value)) {
    const rec = asRecord(item);
    if (rec["idtype"] === "doi") return textField(rec["value"]);
  }
  return null;
}

export function parseArxivAtom(xml: string, retrieval: Retrieval): FetchPage {
  const entries = xml.split("<entry>").slice(1);
  const hits: Hit[] = [];
  for (const chunk of entries) {
    const title = innerXml(chunk, "title")?.replace(/\s+/g, " ").trim() ?? "";
    const id = innerXml(chunk, "id");
    const published = innerXml(chunk, "published");
    const summary =
      innerXml(chunk, "summary")?.replace(/\s+/g, " ").trim() ?? null;
    const arxiv =
      id === null
        ? null
        : (id.match(/arxiv\.org\/abs\/([^<\s]+)/)?.[1] ?? null);
    hits.push({
      doi: normalizeDoi(innerXml(chunk, "arxiv:doi")),
      pmid: null,
      openalex: null,
      arxiv,
      title,
      year: yearFrom(published),
      venue: "arXiv",
      abstract: summary,
      retrieval,
    });
  }
  return {
    hits: hits.filter((hit) => hit.title.length > 0),
    next: null,
    rawCount: hits.length,
  };
}

function innerXml(xml: string, tag: string): string | null {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml);
  if (match === null || match[1] === undefined) return null;
  return match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}

export function openAlexUrl(
  query: string,
  cursor: string | null,
  perPage: number,
): string {
  const url = new URL("https://api.openalex.org/works");
  url.searchParams.set("per_page", String(perPage));
  url.searchParams.set("cursor", cursor ?? "*");
  url.searchParams.set(
    "select",
    "id,doi,title,display_name,publication_year,ids,primary_location,abstract_inverted_index",
  );
  if (query.startsWith("filter=")) {
    url.searchParams.set("filter", query.slice("filter=".length));
  } else {
    url.searchParams.set("search", query);
  }
  return url.toString();
}

export function crossrefUrl(
  query: string,
  cursor: string | null,
  rows: number,
): string {
  const url = new URL("https://api.crossref.org/works");
  url.searchParams.set("query.title", query);
  url.searchParams.set("rows", String(rows));
  if (cursor !== null) url.searchParams.set("cursor", cursor);
  return url.toString();
}

export function pubmedSearchUrl(query: string, retmax: number): string {
  const url = new URL(
    "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi",
  );
  url.searchParams.set("db", "pubmed");
  url.searchParams.set("term", query);
  url.searchParams.set("retmax", String(retmax));
  url.searchParams.set("retmode", "json");
  return url.toString();
}

export function pubmedSummaryUrl(pmids: readonly string[]): string {
  const url = new URL(
    "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi",
  );
  url.searchParams.set("db", "pubmed");
  url.searchParams.set("id", pmids.join(","));
  url.searchParams.set("retmode", "json");
  return url.toString();
}

export function arxivUrl(query: string, start: number, max: number): string {
  const url = new URL("https://export.arxiv.org/api/query");
  url.searchParams.set("search_query", query);
  url.searchParams.set("start", String(start));
  url.searchParams.set("max_results", String(max));
  return url.toString();
}

export async function getText(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  let last = 0;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT },
    });
    last = response.status;
    if (response.ok) return await response.text();
    if (response.status !== 429 && response.status < 500) {
      throw new Error(`fetch ${url} → ${response.status}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000 * 2 ** attempt));
  }
  throw new Error(`fetch ${url} → ${last}`);
}

export type FetchRequest = {
  readonly claim: Claim;
  readonly database: Database;
  readonly query: string;
  readonly wave: string;
  readonly max: number;
};

export async function countHits(
  request: Omit<FetchRequest, "max" | "wave">,
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  if (request.database === "openalex") {
    const page = parseOpenAlexWorks(
      JSON.parse(await getText(openAlexUrl(request.query, "*", 1), fetchImpl)),
      {
        source: request.database,
        query: `${request.claim}:${request.database}`,
        database: request.database,
        wave: "probe",
      },
    );
    return page.rawCount;
  }
  if (request.database === "crossref") {
    const page = parseCrossrefWorks(
      JSON.parse(await getText(crossrefUrl(request.query, null, 0), fetchImpl)),
      {
        source: request.database,
        query: `${request.claim}:${request.database}`,
        database: request.database,
        wave: "probe",
      },
    );
    return page.rawCount;
  }
  if (request.database === "pubmed") {
    return parsePubmedCount(
      JSON.parse(await getText(pubmedSearchUrl(request.query, 0), fetchImpl)),
    );
  }
  if (request.database === "arxiv") {
    return parseArxivTotal(
      await getText(arxivUrl(request.query, 0, 1), fetchImpl),
    );
  }
  throw new Error(`no count for database ${request.database}`);
}

export async function fetchHits(
  request: FetchRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<{ hits: Hit[]; rawCount: number; pages: number }> {
  const retrieval: Retrieval = {
    source: request.database,
    query: `${request.claim}:${request.database}`,
    database: request.database,
    wave: request.wave,
  };
  if (request.max <= 0) return { hits: [], rawCount: 0, pages: 0 };

  if (request.database === "openalex") {
    const page = parseOpenAlexWorks(
      JSON.parse(
        await getText(
          openAlexUrl(request.query, "*", Math.min(request.max, 200)),
          fetchImpl,
        ),
      ),
      retrieval,
    );
    return {
      hits: page.hits.slice(0, request.max),
      rawCount: page.rawCount,
      pages: 1,
    };
  }
  if (request.database === "crossref") {
    const page = parseCrossrefWorks(
      JSON.parse(
        await getText(
          crossrefUrl(request.query, null, Math.min(request.max, 200)),
          fetchImpl,
        ),
      ),
      retrieval,
    );
    return {
      hits: page.hits.slice(0, request.max),
      rawCount: page.rawCount,
      pages: 1,
    };
  }
  if (request.database === "pubmed") {
    const ids = parsePubmedIdList(
      JSON.parse(
        await getText(pubmedSearchUrl(request.query, request.max), fetchImpl),
      ),
    ).slice(0, request.max);
    if (ids.length === 0) return { hits: [], rawCount: 0, pages: 1 };
    const page = parsePubmedEsummary(
      JSON.parse(await getText(pubmedSummaryUrl(ids), fetchImpl)),
      retrieval,
    );
    return { hits: page.hits, rawCount: ids.length, pages: 2 };
  }
  if (request.database === "arxiv") {
    const page = parseArxivAtom(
      await getText(arxivUrl(request.query, 0, request.max), fetchImpl),
      retrieval,
    );
    return {
      hits: page.hits.slice(0, request.max),
      rawCount: page.rawCount,
      pages: 1,
    };
  }
  throw new Error(`no live fetch for database ${request.database}`);
}

function argValue(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);
  if (index === -1) return null;
  return args[index + 1] ?? null;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const claim = (argValue(args, "--claim") ?? "C1") as Claim;
  const database = (argValue(args, "--database") ?? "openalex") as Database;
  const max = Number(argValue(args, "--max") ?? "0");
  const wave = argValue(args, "--wave") ?? "wave-1";
  const write = args.includes("--write");
  const starting = args.includes("--i-am-starting-wave-1");
  const queries = await loadQueryFiles(join(CORPUS_ROOT, "queries"));
  const file = queries.find(
    (item) => item.claim === claim && item.database === database,
  );
  if (file === undefined)
    throw new Error(`no query file for ${claim} ${database}`);
  if (write && wave === "wave-1" && !starting) {
    throw new Error(
      "refusing to write wave-1 hits without --i-am-starting-wave-1",
    );
  }
  const result = await fetchHits({
    claim,
    database,
    query: file.query,
    wave,
    max,
  });
  const audit = {
    at: new Date().toISOString(),
    claim,
    database,
    wave,
    query: file.query,
    max,
    rawCount: result.rawCount,
    kept: result.hits.length,
    pages: result.pages,
    wrote: false,
  };
  if (write) {
    const indexPath = INDEX_PATH;
    const rows = await readIndex(indexPath);
    await writeIndex(
      indexPath,
      ingestHits(rows, result.hits, `w1-${claim.toLowerCase()}`),
    );
    audit.wrote = true;
  }
  const auditPath = join(CORPUS_ROOT, "prisma", "retrieval-audit.jsonl");
  await writeFile(auditPath, `${JSON.stringify(audit)}\n`, { flag: "a" });
  console.log(JSON.stringify(audit, null, 2));
}
