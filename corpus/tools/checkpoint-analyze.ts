import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { INDEX_PATH } from "./desk-paths.ts";
import { CORPUS_ROOT } from "./hash-manifest.ts";
import { prismaCounts, readIndex } from "./index-io.ts";
import {
  mergeKey,
  normalizeDoi,
  normalizePmid,
  normalizeTitle,
} from "./normalize.ts";
import type { IndexRow } from "./schema.ts";

type Sediment = "v0" | "dump" | "pubmed" | "openalex" | "arxiv";

function sediments(row: IndexRow): Sediment[] {
  const out: Sediment[] = [];
  if (row.v0_id !== null) out.push("v0");
  const dbs = new Set(row.retrieval.map((item) => item.database));
  if (dbs.has("dump")) out.push("dump");
  if (dbs.has("pubmed")) out.push("pubmed");
  if (dbs.has("openalex")) out.push("openalex");
  if (dbs.has("arxiv")) out.push("arxiv");
  return out;
}

function pair(
  a: IndexRow,
  b: IndexRow,
): { left: string; right: string; title: string; years: string } {
  return {
    left: `${a.id} [${sediments(a).join("+")}] ${a.year ?? "n/y"}`,
    right: `${b.id} [${sediments(b).join("+")}] ${b.year ?? "n/y"}`,
    title: a.title.slice(0, 140),
    years: `${a.year ?? "null"}/${b.year ?? "null"}`,
  };
}

if (import.meta.main) {
  const rows = await readIndex(INDEX_PATH);
  const counts = prismaCounts(rows);

  const byMerge = new Map<string, IndexRow[]>();
  const byDoi = new Map<string, IndexRow[]>();
  const byPmid = new Map<string, IndexRow[]>();
  const byArxiv = new Map<string, IndexRow[]>();
  const byOpenalex = new Map<string, IndexRow[]>();
  const byTitle = new Map<string, IndexRow[]>();

  const push = (
    map: Map<string, IndexRow[]>,
    key: string | null,
    row: IndexRow,
  ): void => {
    if (key === null || key.length === 0) return;
    const list = map.get(key);
    if (list === undefined) map.set(key, [row]);
    else list.push(row);
  };

  let multiSediment = 0;
  const sedimentCounts: Record<string, number> = {};
  let includesNoStance = 0;
  let includesNoDossierOrUmbrella = 0;
  let claimSplit = 0;
  const claimSplitExamples: {
    id: string;
    title: string;
    a: string | null;
    b: string | null;
  }[] = [];
  let screened = 0;
  const decisionBySediment: Record<string, Record<string, number>> = {};

  for (const row of rows) {
    const tags = sediments(row);
    const label = tags.length === 0 ? "untagged" : tags.join("+");
    sedimentCounts[label] = (sedimentCounts[label] ?? 0) + 1;
    if (tags.length > 1) multiSediment += 1;
    push(byMerge, mergeKey(row), row);
    push(byDoi, normalizeDoi(row.doi), row);
    push(byPmid, normalizePmid(row.pmid), row);
    push(byArxiv, row.arxiv, row);
    push(byOpenalex, row.openalex, row);
    push(byTitle, normalizeTitle(row.title), row);
    if (row.decision === "include" && row.stance === null)
      includesNoStance += 1;
    if (
      row.decision === "include" &&
      row.dossier === null &&
      row.umbrella === null
    ) {
      includesNoDossierOrUmbrella += 1;
    }
    if (row.screen_a !== null && row.screen_b !== null) {
      screened += 1;
      if (
        row.screen_a.decision === row.screen_b.decision &&
        row.screen_a.decision === "include" &&
        row.screen_a.claim !== null &&
        row.screen_b.claim !== null &&
        row.screen_a.claim !== row.screen_b.claim
      ) {
        claimSplit += 1;
        if (claimSplitExamples.length < 12) {
          claimSplitExamples.push({
            id: row.id,
            title: row.title.slice(0, 120),
            a: row.screen_a.claim,
            b: row.screen_b.claim,
          });
        }
      }
    }
    const bucket = decisionBySediment[label] ?? {};
    bucket[row.decision] = (bucket[row.decision] ?? 0) + 1;
    decisionBySediment[label] = bucket;
  }

  const dup = (map: Map<string, IndexRow[]>): number =>
    [...map.values()].filter((list) => list.length > 1).length;

  const titleGroups = [...byTitle.values()].filter((list) => list.length > 1);
  const sameTitleSameYear = titleGroups.filter((list) => {
    const years = new Set(list.map((row) => row.year));
    return years.size === 1;
  });
  const sameTitleYearOffByOne = titleGroups.filter((list) => {
    const years = list
      .map((row) => row.year)
      .filter((year): year is number => year !== null);
    if (years.length < 2) return false;
    const min = Math.min(...years);
    const max = Math.max(...years);
    return max - min === 1;
  });
  const sameTitleYearGap = titleGroups.filter((list) => {
    const years = list
      .map((row) => row.year)
      .filter((year): year is number => year !== null);
    if (years.length < 2) return false;
    return Math.max(...years) - Math.min(...years) > 1;
  });

  const crossLayer = (
    groups: IndexRow[][],
  ): { n: number; examples: ReturnType<typeof pair>[] } => {
    const hits = groups.filter((list) => {
      const tags = new Set(list.flatMap(sediments));
      return tags.size > 1;
    });
    return {
      n: hits.length,
      examples: hits
        .slice(0, 8)
        .map((list) => pair(list[0] as IndexRow, list[1] as IndexRow)),
    };
  };

  const doiBlocksTitle = sameTitleSameYear.filter((list) => {
    const dois = new Set(
      list.map((row) => normalizeDoi(row.doi)).filter((doi) => doi !== null),
    );
    return dois.size > 0 && list.some((row) => normalizeDoi(row.doi) === null);
  });

  let scratchOverlap = { hits: 0, doiHit: 0, titleYearHit: 0, titleOnlyHit: 0 };
  try {
    const scratch = JSON.parse(
      await readFile(
        join(CORPUS_ROOT, "prisma", "scratch", "C1.openalex.json"),
        "utf8",
      ),
    ) as { hits: { doi: string | null; title: string; year: number | null }[] };
    const doiSet = new Set(
      rows
        .map((row) => normalizeDoi(row.doi))
        .filter((doi): doi is string => doi !== null),
    );
    const tySet = new Set(
      rows.map((row) => `${normalizeTitle(row.title)}::${row.year ?? ""}`),
    );
    const titleSet = new Set(rows.map((row) => normalizeTitle(row.title)));
    scratchOverlap.hits = scratch.hits.length;
    for (const hit of scratch.hits) {
      const doi = normalizeDoi(hit.doi);
      if (doi !== null && doiSet.has(doi)) scratchOverlap.doiHit += 1;
      else if (tySet.has(`${normalizeTitle(hit.title)}::${hit.year ?? ""}`))
        scratchOverlap.titleYearHit += 1;
      else if (titleSet.has(normalizeTitle(hit.title)))
        scratchOverlap.titleOnlyHit += 1;
    }
  } catch {
    scratchOverlap = { hits: 0, doiHit: 0, titleYearHit: 0, titleOnlyHit: 0 };
  }

  const formal = {
    frozen_protocol: true,
    queries_hashed: true,
    every_retrieved_cell_decided: false,
    openalex_c1_incomplete: true,
    crossref_unrun: true,
    psycinfo_wos_unrun: true,
    dual_screen_complete: screened < rows.length,
    disagreements_open: (counts["awaiting_human"] ?? 0) > 0,
    stance_after_inclusion: includesNoStance === 0,
    includes_dossiered_or_umbrella: includesNoDossierOrUmbrella === 0,
    umbrella_covered_primaries: counts["umbrella-covered"] ?? 0,
    prisma_reconciles: false,
    masthead_printable: false,
  };

  const report = {
    at: "2026-09-21T20:24:00Z",
    rows: rows.length,
    counts,
    screened,
    multiSediment,
    sedimentCounts,
    identifier_collisions: {
      merge_key: dup(byMerge),
      doi: dup(byDoi),
      pmid: dup(byPmid),
      arxiv: dup(byArxiv),
      openalex: dup(byOpenalex),
    },
    same_normalized_title: {
      groups: titleGroups.length,
      same_year: sameTitleSameYear.length,
      year_off_by_one: sameTitleYearOffByOne.length,
      year_gap_gt_1: sameTitleYearGap.length,
      same_year_doi_blocks_title_merge: doiBlocksTitle.length,
    },
    unlinked_cross_layer: {
      same_title_same_year: crossLayer(sameTitleSameYear),
      year_off_by_one: crossLayer(sameTitleYearOffByOne),
    },
    claim_split_on_agreed_include: {
      n: claimSplit,
      examples: claimSplitExamples,
    },
    includes_missing_stance: includesNoStance,
    includes_without_dossier_or_umbrella: includesNoDossierOrUmbrella,
    c1_scratch_already_on_index: scratchOverlap,
    formal,
  };

  await writeFile(
    join(CORPUS_ROOT, "prisma", "checkpoint-2026-09-21.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    JSON.stringify(
      {
        rows: report.rows,
        multiSediment,
        collisions: report.identifier_collisions,
        titles: report.same_normalized_title,
        crossSameYear: report.unlinked_cross_layer.same_title_same_year.n,
        crossOffByOne: report.unlinked_cross_layer.year_off_by_one.n,
        claimSplit,
        includesNoStance,
        includesNoDossier: includesNoDossierOrUmbrella,
        scratch: scratchOverlap,
        topSediments: Object.entries(sedimentCounts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 12),
      },
      null,
      2,
    ),
  );
}
