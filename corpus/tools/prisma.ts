import type { ExclusionReason, IndexRow } from "./schema.ts";
import { EXCLUSION_REASONS } from "./schema.ts";
import { prismaCounts, rowsForWave, waveLocked } from "./index-io.ts";

export type PrismaTable = {
  readonly wave: string;
  readonly locked: boolean;
  readonly lock_reasons: readonly string[];
  readonly rows: number;
  readonly retrieved: number;
  readonly screened: number;
  readonly pending: number;
  readonly include: number;
  readonly exclude: number;
  readonly umbrella_covered: number;
  readonly retired: number;
  readonly dossiered: number;
  readonly v0_linked: number;
  readonly dump_linked: number;
  readonly dual_agree: number;
  readonly dual_disagree: number;
  readonly awaiting_human: number;
  readonly excluded_by_reason: Record<ExclusionReason, number>;
  readonly masthead: string;
};

export function excludedByReason(
  rows: readonly IndexRow[],
): Record<ExclusionReason, number> {
  const counts = Object.fromEntries(
    EXCLUSION_REASONS.map((reason) => [reason, 0]),
  ) as Record<ExclusionReason, number>;
  for (const row of rows) {
    if (row.decision === "exclude" && row.exclusion !== null) {
      counts[row.exclusion] += 1;
    }
  }
  return counts;
}

export function buildPrisma(
  rows: readonly IndexRow[],
  wave: string,
): PrismaTable {
  const counts = prismaCounts(rows);
  const lock = waveLocked(rows, wave);
  const waveRows = rowsForWave(rows, wave);
  const screened = rows.filter(
    (row) => row.screen_a !== null && row.screen_b !== null,
  ).length;
  const dossiered = rows.filter((row) => row.dossier !== null).length;
  const dumpLinked = rows.filter((row) =>
    row.retrieval.some((item) => item.database === "dump"),
  ).length;
  return {
    wave,
    locked: lock.ok,
    lock_reasons: lock.reasons,
    rows: counts["rows"] ?? rows.length,
    retrieved: waveRows.length,
    screened,
    pending: counts["pending"] ?? 0,
    include: counts["include"] ?? 0,
    exclude: counts["exclude"] ?? 0,
    umbrella_covered: counts["umbrella-covered"] ?? 0,
    retired: counts["retired"] ?? 0,
    dossiered,
    v0_linked: counts["v0_linked"] ?? 0,
    dump_linked: dumpLinked,
    dual_agree: counts["dual_agree"] ?? 0,
    dual_disagree: counts["dual_disagree"] ?? 0,
    awaiting_human: counts["awaiting_human"] ?? 0,
    excluded_by_reason: excludedByReason(rows),
    masthead: lock.ok
      ? "This repository holds every English-language peer-reviewed empirical study, registered report, and meta-analysis that directly tests whether a meta-level process changes, or constitutes, first-order thinking — claims C1–C5 — as retrieved by the frozen queries in queries/ on the wave’s named date, from the databases listed on that wave’s PRISMA file, plus every study those reports treat as load-bearing, with every exclusion logged. For and against are retrieved by the same queries. Nothing is in because it was famous."
      : "wave unlocked — the sentence below is the target, not a fact.",
  };
}

export function prismaReconciles(table: PrismaTable): {
  ok: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (table.pending > 0) reasons.push(`${table.pending} pending`);
  if (table.awaiting_human > 0)
    reasons.push(`${table.awaiting_human} awaiting human`);
  if (table.retrieved === 0 && table.wave !== "v0" && table.wave !== "seed") {
    reasons.push(`no ${table.wave} retrievals`);
  }
  const accounted =
    table.include +
    table.exclude +
    table.umbrella_covered +
    table.retired +
    table.pending;
  if (accounted !== table.rows) {
    reasons.push(`decision sum ${accounted} ≠ rows ${table.rows}`);
  }
  return {
    ok: reasons.length === 0 && table.locked,
    reasons: [...table.lock_reasons, ...reasons],
  };
}
