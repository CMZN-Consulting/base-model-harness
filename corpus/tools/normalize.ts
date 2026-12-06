import type { Hit, IndexRow, Retrieval } from "./schema.ts";

const DOI_PREFIX = /^https?:\/\/(dx\.)?doi\.org\//i;

export function normalizeDoi(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  let value = raw.trim();
  if (value.length === 0) return null;
  value = value.replace(DOI_PREFIX, "");
  value = value.replace(/^doi:\s*/i, "");
  return value.length === 0 ? null : value.toLowerCase();
}

export function normalizePmid(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const digits = raw.replace(/\D/g, "");
  return digits.length === 0 ? null : digits;
}

export function normalizeTitle(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function titleYearKey(title: string, year: number | null): string {
  return `${normalizeTitle(title)}::${year ?? ""}`;
}

export function mergeKey(hit: {
  doi: string | null;
  pmid: string | null;
  title: string;
  year: number | null;
}): string {
  const doi = normalizeDoi(hit.doi);
  if (doi !== null) return `doi:${doi}`;
  const pmid = normalizePmid(hit.pmid);
  if (pmid !== null) return `pmid:${pmid}`;
  return `ty:${titleYearKey(hit.title, hit.year)}`;
}

export function mergeRetrieval(
  existing: readonly Retrieval[],
  incoming: Retrieval,
): Retrieval[] {
  const seen = new Set(
    existing.map((row) => `${row.database}\t${row.query}\t${row.wave}`),
  );
  const key = `${incoming.database}\t${incoming.query}\t${incoming.wave}`;
  if (seen.has(key)) return [...existing];
  return [...existing, incoming];
}

export function hitToPending(hit: Hit, id: string): IndexRow {
  return {
    id,
    doi: normalizeDoi(hit.doi),
    pmid: normalizePmid(hit.pmid),
    openalex: hit.openalex,
    arxiv: hit.arxiv,
    title: hit.title.trim(),
    year: hit.year,
    venue: hit.venue,
    abstract: hit.abstract,
    retrieval: [hit.retrieval],
    decision: "pending",
    claim: null,
    claim2: null,
    stance: null,
    exclusion: null,
    v0_key: null,
    v0_id: null,
    screen_a: null,
    screen_b: null,
    human: null,
    umbrella: null,
    dossier: null,
  };
}

export function mergeHitInto(row: IndexRow, hit: Hit): IndexRow {
  return {
    ...row,
    doi: row.doi ?? normalizeDoi(hit.doi),
    pmid: row.pmid ?? normalizePmid(hit.pmid),
    openalex: row.openalex ?? hit.openalex,
    arxiv: row.arxiv ?? hit.arxiv,
    title: row.title.length > 0 ? row.title : hit.title.trim(),
    year: row.year ?? hit.year,
    venue: row.venue ?? hit.venue,
    abstract: row.abstract ?? hit.abstract,
    retrieval: mergeRetrieval(row.retrieval, hit.retrieval),
  };
}
