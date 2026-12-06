import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyChain } from "../src/record/chain.ts";
import type { Entry, EntryDraft } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import { Emp5Writer } from "../src/runner/emp5-record.ts";
import {
  appendCapStop,
  assertM1ReadOnly,
  CLASS_DERIVED_OVER_SELF,
  ePassDraft,
  runEPasses,
  runM1,
  type M1Run,
} from "../src/runner/emp5.ts";
import type { EFormId } from "../src/scaffolds/emp5/frame.ts";
import {
  clock,
  E_FRAMES,
  ITEM,
  M1_FRAME,
  RUN_ID,
  SAMPLER,
  SpyClient,
} from "./emp5-fixtures.ts";
import { KEYS, LANE_HASH, register, RULINGS } from "./emp5-run-helpers.ts";

const PERMUTATION: readonly EFormId[] = ["E3", "E1", "E4", "E2"];

const m1Run = (showPermutation = false): M1Run => ({
  runId: RUN_ID,
  item: ITEM,
  eFrames: E_FRAMES,
  m1Frame: M1_FRAME,
  permutation: PERMUTATION,
  showPermutation,
  sampler: SAMPLER,
});

/**
 * A record holding a pre-registration, the run's RUN entry (with the permutation M1 must follow) and
 * `passCount` of its E-passes, all through the run's writer.
 */
async function withRecord(
  passCount: number,
  body: (
    writer: Emp5Writer,
    store: RecordStore,
    path: string,
    ePasses: readonly Entry[],
  ) => Promise<void>,
  shown = false,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "emp5-x2-"));
  try {
    const path = join(dir, "record.ndjson");
    const store = await RecordStore.open(path, clock);
    const prereg = await register(store, {
      ...RULINGS,
      m1_sees_permutation: shown,
    });
    const writer = new Emp5Writer(store, KEYS.privateKey, LANE_HASH);
    await writer.append({
      provenance: "DERIVED",
      derived_from: [prereg.hash],
      author: "harness",
      kind: "experiment",
      body: {
        type: "RUN",
        experiment: "EMP-5",
        arm: "five-pass",
        run_id: RUN_ID,
        permutation: PERMUTATION,
        permutation_shown: shown,
      },
    });
    const client = new SpyClient(
      (_request, index) => `E-pass ${index} text, verbatim.`,
    );
    const passes = await runEPasses(client, E_FRAMES, ITEM, SAMPLER);
    const ePasses: Entry[] = [];
    for (const pass of passes.slice(0, passCount)) {
      ePasses.push(await writer.append(ePassDraft(RUN_ID, pass)));
    }
    await body(writer, store, path, ePasses);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const textOf = (entry: Entry): string =>
  (entry.body as { readonly text: string }).text;
const formOf = (entry: Entry): string =>
  (entry.body as { readonly pass: string }).pass;

describe("X2 — M1 is read-only", () => {
  test("M1 is a separate DERIVED entry whose derived_from resolves to exactly the four E-pass entries", async () => {
    await withRecord(4, async (writer, store, _path, ePasses) => {
      const client = new SpyClient(() => "M1 divergence report.");
      const { entry } = await runM1(client, writer, m1Run());
      expect(entry.provenance).toBe("DERIVED");
      expect(entry.kind).toBe("turn");
      expect(entry.seq).toBe(6);
      expect(new Set(entry.derived_from)).toEqual(
        new Set(ePasses.map((each) => each.hash)),
      );
      expect(entry.derived_from).toHaveLength(4);
      expect((entry.body as { readonly class: string }).class).toBe(
        CLASS_DERIVED_OVER_SELF,
      );
      expect(textOf(entry)).toBe("M1 divergence report.");
      expect(verifyChain(store.entries())).toMatchObject({
        ok: true,
        height: 7,
      });
    });
  });

  test("the four E-pass entries are byte-identical on disk after M1 is recorded", async () => {
    await withRecord(4, async (writer, store, path) => {
      const before = await readFile(path, "utf8");
      const client = new SpyClient(() => "M1 report.");
      await runM1(client, writer, m1Run());
      const after = await readFile(path, "utf8");
      expect(after.startsWith(before)).toBe(true);
      expect(
        after.slice(before.length).split("\n").filter(Boolean),
      ).toHaveLength(1);
      expect(await store.verify()).toMatchObject({ ok: true, height: 7 });
    });
  });

  test("M1 reads each E-pass verbatim from the record, in the run's permutation", async () => {
    for (const shown of [false, true]) {
      await withRecord(
        4,
        async (writer, _store, _path, ePasses) => {
          const client = new SpyClient(() => "M1 report.");
          const { request, entry } = await runM1(client, writer, m1Run(shown));
          const prompt = request.prompt as string;
          const positions = PERMUTATION.map((form) => {
            const recorded = ePasses.find(
              (each) => formOf(each) === form,
            ) as Entry;
            const frame = E_FRAMES.find((each) => each.id === form);
            const verbatim = (frame?.selfTag ?? "") + textOf(recorded);
            expect(prompt).toContain(verbatim);
            return prompt.indexOf(verbatim);
          });
          expect([...positions].sort((a, b) => a - b)).toEqual(positions);
          const ordered = PERMUTATION.map(
            (form) =>
              (ePasses.find((each) => formOf(each) === form) as Entry).hash,
          );
          expect(entry.derived_from).toEqual(ordered);
          for (const frame of E_FRAMES) {
            expect(prompt.includes(frame.formLabel)).toBe(shown);
          }
        },
        shown,
      );
    }
  });

  test("M1 runs once per run, only in the order and variant its RUN entry records, never after a stop", async () => {
    await withRecord(4, async (writer) => {
      const client = new SpyClient(() => "M1 report.");
      await expect(
        runM1(client, writer, {
          ...m1Run(),
          permutation: ["E1", "E2", "E3", "E4"],
        }),
      ).rejects.toThrow(/X3/);
      await expect(runM1(client, writer, m1Run(true))).rejects.toThrow(/X3/);
      await runM1(client, writer, m1Run());
      await expect(runM1(client, writer, m1Run())).rejects.toThrow(
        /already has M1/,
      );
    });
    await withRecord(4, async (writer) => {
      await appendCapStop(writer, {
        runId: RUN_ID,
        dayBoundary: "2026-09-14T01:00:00.000Z",
        at: "2026-09-14T01:00:00.000Z",
        passes: [],
        steps: ["M1"],
        cut: undefined,
      });
      await expect(
        runM1(new SpyClient(() => "x"), writer, m1Run()),
      ).rejects.toThrow(/was stopped/);
    });
  });

  test("M1 refuses to run until all four E-passes are in the record: it cannot run over a suppressed pass", async () => {
    await withRecord(3, async (writer, _store, path) => {
      const before = await readFile(path, "utf8");
      const client = new SpyClient(() => "M1 report.");
      await expect(runM1(client, writer, m1Run())).rejects.toThrow(/X2/);
      expect(client.requests).toHaveLength(0);
      expect(await readFile(path, "utf8")).toBe(before);
    });
  });

  test("an M1 draft that would drop, duplicate, add to or stand in for the four is refused", async () => {
    await withRecord(4, async (_writer, store, _path, ePasses) => {
      const hashes = ePasses.map((each) => each.hash);
      const good: EntryDraft = {
        provenance: "DERIVED",
        derived_from: hashes,
        author: "self",
        kind: "turn",
        body: {
          experiment: "EMP-5",
          run_id: RUN_ID,
          pass: "M1",
          class: CLASS_DERIVED_OVER_SELF,
        },
      };
      expect(() => assertM1ReadOnly(good, ePasses)).not.toThrow();
      const variants: EntryDraft[] = [
        { ...good, derived_from: hashes.slice(0, 3) },
        { ...good, derived_from: [...hashes.slice(0, 3), hashes[0] as string] },
        {
          ...good,
          derived_from: [
            ...hashes,
            (store.head() as Entry).hash,
            "c".repeat(64),
          ],
        },
        { ...good, derived_from: [...hashes.slice(0, 3), "d".repeat(64)] },
        { ...good, provenance: "SELF" },
        { ...good, provenance: "EXTERNAL_RECORD" },
        { ...good, kind: "recall" },
        { ...good, body: { ...(good.body as object), pass: "E2" } },
        {
          ...good,
          body: { ...(good.body as object), class: "SELF: scaffold-framed" },
        },
        { ...good, body: { ...(good.body as object), run_id: "another-run" } },
      ];
      for (const variant of variants)
        expect(() => assertM1ReadOnly(variant, ePasses)).toThrow(/X2/);
    });
  });

  test("an M1 completion that rewrites a pass lands in M1's own entry and leaves the pass untouched", async () => {
    await withRecord(4, async (writer, store, _path, ePasses) => {
      const rewritten = textOf(ePasses[0] as Entry).replace(
        "verbatim",
        "REVISED",
      );
      const client = new SpyClient(() => rewritten);
      const { entry } = await runM1(client, writer, m1Run());
      const entries = store.entries();
      ePasses.forEach((pass) => expect(entries[pass.seq]).toEqual(pass));
      expect(textOf(entry)).toBe(rewritten);
      expect(entries.filter((each) => textOf(each) === rewritten)).toEqual([
        entry,
      ]);
    });
  });
});
