import { readFile, writeFile } from "node:fs/promises";
import type { IndexRow } from "./schema.ts";
import { mergeHitInto, mergeKey } from "./normalize.ts";
import type { Hit } from "./schema.ts";

export function parseIndex(text: string): IndexRow[] {
  const rows: IndexRow[] = [];
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) continue;
    rows.push(JSON.parse(line) as IndexRow);
  }
  return rows;
}

export function serializeIndex(rows: readonly IndexRow[]): string {
  return (
    rows.map((row) => JSON.stringify(row)).join("\n") +
    (rows.length > 0 ? "\n" : "")
  );
}

export async function readIndex(path: string): Promise<IndexRow[]> {
  return parseIndex(await readFile(path, "utf8"));
}

export async function writeIndex(
  path: string,
  rows: readonly IndexRow[],
): Promise<void> {
  await writeFile(path, serializeIndex(rows), "utf8");
}

export function ingestHits(
  rows: IndexRow[],
  hits: readonly Hit[],
  idPrefix: string,
): IndexRow[] {
  const byKey = new Map<string, number>();
  let minted = 0;
  const prefix = `${idPrefix}-`;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] as IndexRow;
    byKey.set(mergeKey(row), index);
    if (row.id.startsWith(prefix)) {
      const n = Number(row.id.slice(prefix.length));
      if (Number.isFinite(n) && n > minted) minted = n;
    }
  }
  const next = [...rows];
  for (const hit of hits) {
    const key = mergeKey(hit);
    const existing = byKey.get(key);
    if (existing !== undefined) {
      next[existing] = mergeHitInto(next[existing] as IndexRow, hit);
      continue;
    }
    minted += 1;
    const id = `${idPrefix}-${String(minted).padStart(5, "0")}`;
    const row = {
      id,
      doi: hit.doi,
      pmid: hit.pmid,
      openalex: hit.openalex,
      arxiv: hit.arxiv,
      title: hit.title.trim(),
      year: hit.year,
      venue: hit.venue,
      abstract: hit.abstract,
      retrieval: [hit.retrieval],
      decision: "pending" as const,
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
    byKey.set(key, next.length);
    next.push(row);
  }
  return next;
}

export function prismaCounts(
  rows: readonly IndexRow[],
): Record<string, number> {
  const counts: Record<string, number> = {
    rows: rows.length,
    include: 0,
    exclude: 0,
    pending: 0,
    "umbrella-covered": 0,
    retired: 0,
    v0_linked: 0,
    dual_agree: 0,
    dual_disagree: 0,
    awaiting_human: 0,
  };
  for (const row of rows) {
    counts[row.decision] = (counts[row.decision] ?? 0) + 1;
    if (row.v0_id !== null)
      counts["v0_linked"] = (counts["v0_linked"] ?? 0) + 1;
    if (row.screen_a !== null && row.screen_b !== null) {
      if (row.screen_a.decision === row.screen_b.decision) {
        counts["dual_agree"] = (counts["dual_agree"] ?? 0) + 1;
      } else {
        counts["dual_disagree"] = (counts["dual_disagree"] ?? 0) + 1;
        if (row.human === null)
          counts["awaiting_human"] = (counts["awaiting_human"] ?? 0) + 1;
      }
    }
  }
  return counts;
}

export function rowsForWave(
  rows: readonly IndexRow[],
  wave: string,
): IndexRow[] {
  return rows.filter((row) => row.retrieval.some((item) => item.wave === wave));
}

export function waveLocked(
  rows: readonly IndexRow[],
  wave = "wave-1",
): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const waveRows = rowsForWave(rows, wave);
  if (waveRows.length === 0) reasons.push(`no rows retrieved for ${wave}`);
  const pending = rows.filter((row) => row.decision === "pending");
  if (pending.length > 0) reasons.push(`${pending.length} rows still pending`);
  const v0 = rows.filter((row) => row.v0_id !== null);
  if (v0.length === 0) reasons.push("no v0 rows linked");
  const included = rows.filter((row) => row.decision === "include");
  const unfinished = included.filter(
    (row) => row.dossier === null && row.umbrella === null,
  );
  if (unfinished.length > 0) {
    reasons.push(
      `${unfinished.length} included rows have neither dossier nor umbrella`,
    );
  }
  const awaiting = rows.filter(
    (row) =>
      row.screen_a !== null &&
      row.screen_b !== null &&
      row.screen_a.decision !== row.screen_b.decision &&
      row.human === null,
  );
  if (awaiting.length > 0)
    reasons.push(`${awaiting.length} disagreements await a human`);
  return { ok: reasons.length === 0, reasons };
}
