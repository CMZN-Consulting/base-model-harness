import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DOSSIERS_DIR,
  INDEX_PATH,
  NUMBERS_PATH,
  V0_ENTRIES_PATH,
} from "./desk-paths.ts";
import { CORPUS_ROOT, writeManifest } from "./hash-manifest.ts";
import { dumpWorkToRow, DUMP_WORKS } from "./dump-seed.ts";
import { mergeKey } from "./normalize.ts";
import { parseIndex, serializeIndex } from "./index-io.ts";
import { buildPrisma } from "./prisma.ts";
import { UMBRELLAS } from "./umbrellas.ts";
import type { IndexRow } from "./schema.ts";

type V0Entry = {
  id: string;
  tier: number;
  mod: string;
  check: string;
  key: string;
  cite: string;
  year: number | null;
  claim: string;
  data: string;
  status: string;
  relevance: string;
  url: string | null;
};

export type Dossier = {
  readonly id: string;
  readonly source: "v0" | "dump";
  readonly cite: string;
  readonly year: number | null;
  readonly claim_id: string | null;
  readonly claim_text: string;
  readonly data: string;
  readonly status: string;
  readonly relevance: string;
  readonly check: string;
  readonly stance: string | null;
  readonly wave: string;
  readonly fulltext: "seen" | "abstract-only" | "paywalled";
  readonly locked: false;
  readonly url: string | null;
};

function pretty(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function emptyDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
  for (const name of await readdir(path)) {
    if (name.endsWith(".json")) await unlink(join(path, name));
  }
}

function dossierFromV0(entry: V0Entry, row: IndexRow | undefined): Dossier {
  return {
    id: entry.id,
    source: "v0",
    cite: entry.cite,
    year: entry.year,
    claim_id: row?.claim ?? null,
    claim_text: entry.claim,
    data: entry.data,
    status: entry.status,
    relevance: entry.relevance,
    check: entry.check.length > 0 ? entry.check : "inherited-v0-not-full-text",
    stance: row?.stance ?? null,
    wave: "v0",
    fulltext: "abstract-only",
    locked: false,
    url: entry.url,
  };
}

function dossierFromDump(work: (typeof DUMP_WORKS)[number]): Dossier {
  return {
    id: work.id,
    source: "dump",
    cite: work.cite,
    year: work.year,
    claim_id: work.claim,
    claim_text: work.cite,
    data: "n/r",
    status: `dump-seed ${work.kind}; inherited; not wave-1`,
    relevance: work.note,
    check: "not re-checked",
    stance: work.stance,
    wave: "seed",
    fulltext: "abstract-only",
    locked: false,
    url: null,
  };
}

export async function buildCorpus(root = CORPUS_ROOT): Promise<{
  index: number;
  dossiers: number;
  umbrellas: number;
  dump: number;
}> {
  const indexPath = INDEX_PATH;
  const rows = parseIndex(await readFile(indexPath, "utf8"));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const byKey = new Map(rows.map((row) => [mergeKey(row), row.id]));

  let dumpAdded = 0;
  for (const work of DUMP_WORKS) {
    const row = dumpWorkToRow(work);
    if (byId.has(row.id)) {
      const existing = byId.get(row.id) as IndexRow;
      byId.set(row.id, {
        ...existing,
        retrieval: row.retrieval,
        decision: row.decision,
        claim: row.claim,
        stance: row.stance,
        exclusion: row.exclusion,
        human: row.human,
        dossier: row.dossier,
        v0_key: row.v0_key,
      });
      continue;
    }
    const key = mergeKey(row);
    const existingId = byKey.get(key);
    if (existingId !== undefined) {
      const existing = byId.get(existingId) as IndexRow;
      const retrieval = [...existing.retrieval];
      if (!retrieval.some((item) => item.query === row.retrieval[0]?.query)) {
        retrieval.push(row.retrieval[0]!);
      }
      byId.set(existingId, { ...existing, retrieval });
      continue;
    }
    byId.set(row.id, row);
    byKey.set(key, row.id);
    dumpAdded += 1;
  }

  for (const umbrella of UMBRELLAS) {
    const row = byId.get(umbrella.index_id);
    if (row === undefined) continue;
    byId.set(umbrella.index_id, { ...row, umbrella: umbrella.id });
  }

  const next = [...byId.values()];
  await writeFile(indexPath, serializeIndex(next), "utf8");

  const entries = (await readFile(V0_ENTRIES_PATH, "utf8"))
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as V0Entry);

  const dossiersDir =
    root === CORPUS_ROOT ? DOSSIERS_DIR : join(root, "dossiers");
  if (root === CORPUS_ROOT) {
    const harnessDir = join(root, "dossiers");
    let leftover: string[] = [];
    try {
      leftover = (await readdir(harnessDir)).filter((name) =>
        name.endsWith(".json"),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (leftover.length > 0) {
      throw new Error(
        `${leftover.length} dossier files are still in the harness. Finish the desk move before rebuilding, or the rebuild would land every remaining dossier in one commit.`,
      );
    }
  }
  await emptyDir(dossiersDir);
  let dossierCount = 0;
  for (const entry of entries) {
    if (entry.id === "e-M9-journals") continue;
    await writeFile(
      join(dossiersDir, `${entry.id}.json`),
      pretty(dossierFromV0(entry, byId.get(entry.id))),
    );
    dossierCount += 1;
  }
  for (const work of DUMP_WORKS) {
    if (work.decision !== "include") continue;
    await writeFile(
      join(dossiersDir, `${work.id}.json`),
      pretty(dossierFromDump(work)),
    );
    dossierCount += 1;
  }

  const umbrellasDir = join(root, "umbrellas");
  await emptyDir(umbrellasDir);
  for (const umbrella of UMBRELLAS) {
    await writeFile(
      join(umbrellasDir, `${umbrella.id}.json`),
      pretty(umbrella),
    );
  }

  const numbers = JSON.parse(
    await readFile(join(root, "v0", "numbers.json"), "utf8"),
  ) as Array<{
    finding: string;
    number: string;
    source: string;
    check: string;
  }>;
  const ledger = numbers.map((row, index) => ({
    id: `n-v0-${String(index + 1).padStart(2, "0")}`,
    finding: row.finding,
    number: row.number,
    source: row.source,
    check: row.check,
    wave: "v0",
    second_agent: row.check.includes("re-checked")
      ? "inherited-v0"
      : "not re-checkable",
    locked: false,
  }));
  await writeFile(
    NUMBERS_PATH,
    ledger.map((row) => JSON.stringify(row)).join("\n") + "\n",
    "utf8",
  );

  await mkdir(join(root, "prisma"), { recursive: true });
  const rebuilt = parseIndex(await readFile(indexPath, "utf8"));
  await writeFile(
    join(root, "prisma", "v0.json"),
    pretty(buildPrisma(rebuilt, "v0")),
  );
  await writeFile(
    join(root, "prisma", "wave-1.json"),
    pretty(buildPrisma(rebuilt, "wave-1")),
  );
  await writeFile(
    join(root, "prisma", "seed.json"),
    pretty(buildPrisma(rebuilt, "seed")),
  );

  await writeManifest(root);
  return {
    index: rebuilt.length,
    dossiers: dossierCount,
    umbrellas: UMBRELLAS.length,
    dump: dumpAdded,
  };
}

if (import.meta.main) {
  const result = await buildCorpus();
  console.log(JSON.stringify(result, null, 2));
}
