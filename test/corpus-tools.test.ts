import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DESK_METACOGNITION, INDEX_PATH } from "../corpus/tools/desk-paths.ts";
import { DUMP_WORKS, dumpWorkToRow } from "../corpus/tools/dump-seed.ts";
import {
  buildManifest,
  CORPUS_ROOT,
  verifyManifest,
} from "../corpus/tools/hash-manifest.ts";
import {
  ingestHits,
  parseIndex,
  prismaCounts,
  waveLocked,
} from "../corpus/tools/index-io.ts";
import {
  mergeKey,
  normalizeDoi,
  normalizeTitle,
  titleYearKey,
} from "../corpus/tools/normalize.ts";
import { buildPrisma, prismaReconciles } from "../corpus/tools/prisma.ts";
import { loadQueryFiles } from "../corpus/tools/query-files.ts";
import { applyVotes, parseVoteFile } from "../corpus/tools/apply-screen.ts";
import { applyDualScreen, parseScreenVote } from "../corpus/tools/screen.ts";
import type { Hit, IndexRow } from "../corpus/tools/schema.ts";
import { UMBRELLAS } from "../corpus/tools/umbrellas.ts";

const retrieval = {
  source: "openalex",
  query: "C1:openalex",
  database: "openalex" as const,
  wave: "wave-1",
};

function hit(partial: Partial<Hit> & Pick<Hit, "title">): Hit {
  return {
    doi: null,
    pmid: null,
    openalex: null,
    arxiv: null,
    year: 2020,
    venue: null,
    abstract: null,
    retrieval,
    ...partial,
  };
}

describe("corpus normalize", () => {
  test("DOI strips resolver prefixes", () => {
    expect(normalizeDoi("https://doi.org/10.1037/0003-066X.34.10.906")).toBe(
      "10.1037/0003-066x.34.10.906",
    );
    expect(normalizeDoi("doi:10.1/ABC")).toBe("10.1/abc");
  });

  test("title+year key ignores punctuation and case", () => {
    expect(titleYearKey("Russian Blues!", 2007)).toBe(
      titleYearKey("russian  blues", 2007),
    );
    expect(normalizeTitle("Meta-d′")).toBe("meta d");
  });

  test("merge prefers DOI then PMID then title+year", () => {
    expect(mergeKey({ doi: "10.1/X", pmid: "1", title: "A", year: 1 })).toBe(
      "doi:10.1/x",
    );
    expect(mergeKey({ doi: null, pmid: "PMC123", title: "A", year: 1 })).toBe(
      "pmid:123",
    );
    expect(mergeKey({ doi: null, pmid: null, title: "A", year: 1 })).toBe(
      "ty:a::1",
    );
  });
});

describe("corpus ingest", () => {
  test("dedups on DOI and keeps a retrieval audit", () => {
    const first = ingestHits(
      [],
      [hit({ title: "One", doi: "10.1/x" })],
      "w1-c1",
    );
    const second = ingestHits(
      first,
      [hit({ title: "One renamed", doi: "10.1/X", pmid: "99" })],
      "w1-c1",
    );
    expect(second).toHaveLength(1);
    expect(second[0]?.pmid).toBe("99");
    expect(second[0]?.retrieval).toHaveLength(1);
    const third = ingestHits(
      second,
      [
        hit({
          title: "One",
          doi: "10.1/x",
          retrieval: { ...retrieval, database: "crossref" },
        }),
      ],
      "w1-c1",
    );
    expect(third[0]?.retrieval).toHaveLength(2);
  });
});

describe("corpus screen", () => {
  test("agree include assigns a claim", () => {
    const row = dumpWorkToRow(DUMP_WORKS[0] as (typeof DUMP_WORKS)[number]);
    const vote = parseScreenVote({
      decision: "include",
      claim: "C3",
      reason: null,
      note: "first-order RT",
    });
    const next = applyDualScreen(row, vote, vote);
    expect(next.decision).toBe("include");
    expect(next.claim).toBe("C3");
  });

  test("disagreement waits for a human", () => {
    const row = dumpWorkToRow(DUMP_WORKS[0] as (typeof DUMP_WORKS)[number]);
    const a = parseScreenVote({
      decision: "include",
      claim: "C3",
      reason: null,
      note: "yes",
    });
    const b = parseScreenVote({
      decision: "exclude",
      claim: null,
      reason: "no-first-order-outcome",
      note: "no",
    });
    const next = applyDualScreen(row, a, b);
    expect(next.decision).toBe("pending");
    expect(next.screen_a?.decision).toBe("include");
    expect(next.screen_b?.decision).toBe("exclude");
  });

  test("human include: wins a disagreement", () => {
    const row = dumpWorkToRow(DUMP_WORKS[0] as (typeof DUMP_WORKS)[number]);
    const a = parseScreenVote({
      decision: "include",
      claim: "C3",
      reason: null,
      note: "yes",
    });
    const b = parseScreenVote({
      decision: "exclude",
      claim: null,
      reason: "no-metalevel",
      note: "no",
    });
    const next = applyDualScreen(row, a, b, "include C3");
    expect(next.decision).toBe("include");
    expect(next.claim).toBe("C3");
  });

  test("vote file apply skips rows missing one side", () => {
    const row = dumpWorkToRow(DUMP_WORKS[0] as (typeof DUMP_WORKS)[number]);
    const votes = parseVoteFile(
      `${JSON.stringify({ id: row.id, decision: "exclude", claim: null, reason: "unretrievable", note: "none" })}\n`,
    );
    const empty = applyVotes([row], votes, new Map());
    expect(empty.applied).toBe(0);
    const both = applyVotes([row], votes, votes);
    expect(both.applied).toBe(1);
    expect(both.rows[0]?.decision).toBe("exclude");
    expect(both.rows[0]?.exclusion).toBe("unretrievable");
  });
});

describe("corpus queries and manifest", () => {
  test("sixteen frozen query files, C5 has arXiv", async () => {
    const files = await loadQueryFiles(join(CORPUS_ROOT, "queries"));
    expect(files).toHaveLength(16);
    expect(
      files.some((file) => file.claim === "C5" && file.database === "arxiv"),
    ).toBe(true);
    expect(files.every((file) => file.query.length > 0)).toBe(true);
  });

  test("MANIFEST matches bytes on disk", async () => {
    const built = await buildManifest();
    expect(Object.keys(built.files).length).toBeGreaterThan(10);
    const check = await verifyManifest();
    expect(check.ok).toBe(true);
  });
});

test("pending and finished rows produce different wave and PRISMA outcomes", () => {
  const pending = ingestHits([], [hit({ title: "Synthetic study" })], "test");
  expect(waveLocked(pending).ok).toBe(false);
  expect(prismaReconciles(buildPrisma(pending, "wave-1")).ok).toBe(false);
  const finished: IndexRow[] = pending.map((row) => ({
    ...row,
    v0_id: "synthetic",
    decision: "include",
    dossier: "synthetic.json",
  }));
  expect(waveLocked(finished).ok).toBe(true);
  const report = buildPrisma(finished, "wave-1");
  expect(report).toMatchObject({
    rows: 1,
    retrieved: 1,
    include: 1,
    pending: 0,
  });
  expect(prismaReconciles(report)).toEqual({ ok: true, reasons: [] });
});

test("the public tree omits the private shelf records", () => {
  for (const path of [
    "index.jsonl",
    "numbers.jsonl",
    "v0-entries.jsonl",
    "WAVE-STATUS.md",
    "PROTOCOL.md",
    "dossiers",
    "umbrellas",
    "screen",
  ]) {
    expect({ path, present: existsSync(join(CORPUS_ROOT, path)) }).toEqual({
      path,
      present: false,
    });
  }
});

// A checked-out desk must pass all snapshot assertions, even if its data is incomplete.
const requireDesk =
  process.env["HARNESS_TEST_DESK"] === "1" ||
  existsSync(join(DESK_METACOGNITION, "..", ".."));
describe.skipIf(!requireDesk)("private desk corpus snapshot", () => {
  test("v0 is 350 and wave-1 is not locked", async () => {
    const rows = parseIndex(await readFile(INDEX_PATH, "utf8"));
    const v0 = rows.filter((row) => row.v0_id !== null);
    expect(v0).toHaveLength(350);
    expect(
      rows.some(
        (row) => row.id === "e-M9-journals" && row.decision === "retired",
      ),
    ).toBe(true);
    const dump = rows.filter((row) =>
      row.retrieval.some((item) => item.database === "dump"),
    );
    expect(dump.length).toBe(DUMP_WORKS.length);
    expect(
      rows.some(
        (row) => row.id === "dump-winawer-2007" && row.decision === "include",
      ),
    ).toBe(true);
    expect(
      rows.some(
        (row) =>
          row.id === "dump-berger-luckmann-1966" &&
          row.exclusion === "theory-outside-locked-set",
      ),
    ).toBe(true);
    const lock = waveLocked(rows, "wave-1");
    expect(lock.ok).toBe(false);
    expect(lock.reasons.some((reason) => reason.includes("pending"))).toBe(
      true,
    );
    const table = buildPrisma(rows, "wave-1");
    expect(table.locked).toBe(false);
    expect(table.retrieved).toBeGreaterThan(0);
    expect(prismaReconciles(table).ok).toBe(false);
    expect(prismaCounts(rows)["include"] ?? 0).toBeGreaterThan(300);
  });

  test("umbrellas point at existing v0 SRs", async () => {
    const rows = parseIndex(await readFile(INDEX_PATH, "utf8"));
    const ids = new Set(rows.map((row: IndexRow) => row.id));
    for (const umbrella of UMBRELLAS) {
      expect(ids.has(umbrella.index_id)).toBe(true);
      expect(umbrella.locked).toBe(false);
    }
    expect(rows.find((row) => row.id === "e-M2-yang23")?.umbrella).toBe(
      "u-yang23",
    );
  });

  test("reader prose is on the desk shelf, not in this tree", async () => {
    const desk = DESK_METACOGNITION;
    await expect(
      readFile(join(CORPUS_ROOT, "WAVE-STATUS.md"), "utf8"),
    ).rejects.toThrow();
    await expect(
      readFile(join(CORPUS_ROOT, "PROTOCOL.md"), "utf8"),
    ).rejects.toThrow();
    const text = await readFile(join(desk, "WAVE-STATUS.md"), "utf8");
    expect(text).toContain("unlocked");
    expect(text).not.toContain("This repository holds every English-language");
    const c1 = await readFile(join(desk, "verdicts", "C1.md"), "utf8");
    expect(c1).toContain("Linguistic individual");
    expect(c1).toContain("not locked");
    const moved = "e-M1-koriat97.json";
    await expect(
      readFile(join(CORPUS_ROOT, "dossiers", moved), "utf8"),
    ).rejects.toThrow();
    const dossier = await readFile(join(desk, "dossiers", moved), "utf8");
    expect(dossier).toContain("e-M1-koriat97");
    const m7 = "e-M7-affect-labeling.json";
    await expect(
      readFile(join(CORPUS_ROOT, "dossiers", m7), "utf8"),
    ).rejects.toThrow();
    const m7dossier = await readFile(join(desk, "dossiers", m7), "utf8");
    expect(m7dossier).toContain("e-M7-affect-labeling");
    const m3 = "e-M3-schooler11.json";
    await expect(
      readFile(join(CORPUS_ROOT, "dossiers", m3), "utf8"),
    ).rejects.toThrow();
    const m3dossier = await readFile(join(desk, "dossiers", m3), "utf8");
    expect(m3dossier).toContain("e-M3-schooler11");
    const m4 = "e-M4-a1.json";
    await expect(
      readFile(join(CORPUS_ROOT, "dossiers", m4), "utf8"),
    ).rejects.toThrow();
    const m4dossier = await readFile(join(desk, "dossiers", m4), "utf8");
    expect(m4dossier).toContain("e-M4-a1");
    const m5 = "e-M5-abrami15.json";
    await expect(
      readFile(join(CORPUS_ROOT, "dossiers", m5), "utf8"),
    ).rejects.toThrow();
    const m5dossier = await readFile(join(desk, "dossiers", m5), "utf8");
    expect(m5dossier).toContain("e-M5-abrami15");
    const m2 = "e-M2-ackerman14.json";
    await expect(
      readFile(join(CORPUS_ROOT, "dossiers", m2), "utf8"),
    ).rejects.toThrow();
    const m2dossier = await readFile(join(desk, "dossiers", m2), "utf8");
    expect(m2dossier).toContain("e-M2-ackerman14");
    const m6 = "e-M6-animalmeta.json";
    await expect(
      readFile(join(CORPUS_ROOT, "dossiers", m6), "utf8"),
    ).rejects.toThrow();
    const m6dossier = await readFile(join(desk, "dossiers", m6), "utf8");
    expect(m6dossier).toContain("e-M6-animalmeta");
    const m8 = "e-M8-ap05.json";
    await expect(
      readFile(join(CORPUS_ROOT, "dossiers", m8), "utf8"),
    ).rejects.toThrow();
    const m8dossier = await readFile(join(desk, "dossiers", m8), "utf8");
    expect(m8dossier).toContain("e-M8-ap05");
    const m9 = "e-M9-ar82.json";
    await expect(
      readFile(join(CORPUS_ROOT, "dossiers", m9), "utf8"),
    ).rejects.toThrow();
    const m9dossier = await readFile(join(desk, "dossiers", m9), "utf8");
    expect(m9dossier).toContain("e-M9-ar82");
    for (const moved of [
      join("screen", "votes", "A", "000.jsonl"),
      join("screen", "votes", "B", "000.jsonl"),
      join("screen", "disagreements.jsonl"),
      join("screen", "batches", "000.jsonl"),
      join("screen", "batches", "315.jsonl"),
    ]) {
      await expect(
        readFile(join(CORPUS_ROOT, moved), "utf8"),
      ).rejects.toThrow();
      await readFile(join(desk, moved), "utf8");
    }
  });
});
