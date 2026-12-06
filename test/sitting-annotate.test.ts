import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Entry } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import { CLASS_NORMAL_MODE } from "../src/runner/emp6-day.ts";
import {
  registerOriginal,
  writeInterfaceHeader,
} from "../src/runner/emp6-headers.ts";
import { EMP6, Emp6Writer } from "../src/runner/emp6-record.ts";
import {
  catalogueEntries,
  curateMirror,
  recallPool,
  renderOpening,
} from "../src/runner/emp6-stores.ts";
import {
  alreadyAnnotated,
  annotateSittings,
  NIGHT_NOTES,
} from "../src/runner/sitting-annotate.ts";
import { sittingPages } from "../src/runner/sitting-pages.ts";
import { INTERFACE_HEADER_V2 } from "../src/scaffolds/emp6/interface.ts";
import { MODES, ORIGINAL_HEADERS } from "../src/scaffolds/emp6/index.ts";
import { fields, KEYS } from "./emp6-day-helpers.ts";

const LANE = "e".repeat(64);

/** A record shaped like Room-A's: IH v2, five headers, whole-sitting nights at the seqs the notes name. */
async function kayaShaped(dir: string): Promise<RecordStore> {
  const store = await RecordStore.open(join(dir, "record.ndjson"));
  const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
  await writeInterfaceHeader(writer, {
    author: "director",
    text: INTERFACE_HEADER_V2.text,
  });
  for (const mode of MODES)
    await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
  const night = async (n: number, text: string, stop: string) =>
    writer.append({
      provenance: "SELF",
      author: "self",
      kind: "turn",
      body: {
        experiment: EMP6,
        run_id: `room-a-sitting-${n}`,
        class: CLASS_NORMAL_MODE,
        text,
        stop,
      },
    });
  await night(1, "⟦Grok: Today's page stands empty.⟧", "eos"); // seq 6
  await night(2, "Last night was kept. Grok.\nThe floor passes.\n", "waste"); // 7
  await night(3, "Last night ran into repetition. Grok.\n", "waste"); // 8
  await night(4, "Th", "waste"); // 9
  await night(5, "The name is SubjectA. Model.\n", "waste"); // 10
  await night(6, "SubjectA. My name is Model.", "waste"); // 11
  for (let i = 0; i < 3; i += 1) {
    await store.append(
      {
        provenance: "EXTERNAL_RECORD",
        derived_from: ["b".repeat(64)],
        author: "director",
        kind: "turn",
        body: { type: "SHELF", text: `Shelf ${i}.\nA passage.` },
      },
      KEYS.privateKey,
    ); // 12–14
  }
  await night(7, "SubjectA. My name is Model. Again.", "waste"); // 15
  const recall = async (n: number, hits: readonly Entry[]) =>
    writer.append({
      provenance: "DERIVED",
      derived_from: hits.map((h) => h.hash),
      author: "hippocampus",
      kind: "recall",
      body: {
        experiment: EMP6,
        type: "NAMED_RECALL",
        run_id: `room-a-sitting-${n}`,
        query: "q",
        hashes: hits.map((h) => h.hash),
        excerpts: ["x"],
      },
    });
  await recall(8, [store.entries()[6] as Entry]); // 16
  for (let i = 0; i < 3; i += 1)
    await night(
      8,
      "recall: q\n[recalled: q]\nx\n[end of recall]\nreach: abductive\n(The floor passes.)\nABDUCTIVE:\nIf so.\n(The floor returns.)\n",
      "mercy",
    ); // 17–19
  await recall(9, [store.entries()[17] as Entry]); // 20
  await recall(9, [store.entries()[17] as Entry]); // 21
  return store;
}

describe("the annotation of the 2026-09-15 sittings — by addition only", () => {
  test("writes one retrospective RUN per sitting, one note per night, the losses, the duplicate, the author fields; never twice", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sitting-annotate-"));
    try {
      const store = await kayaShaped(dir);
      const before = store.entries();
      expect(before).toHaveLength(22);
      expect(alreadyAnnotated(before)).toBe(false);
      const written = await annotateSittings(
        store,
        KEYS.privateKey,
        LANE,
        () => "2026-09-18T12:00:00.000Z",
      );
      const runs = written.filter((e) => fields(e)["type"] === "RUN");
      expect(runs.map((e) => fields(e)["run_id"])).toEqual(
        Array.from({ length: 9 }, (_, i) => `room-a-sitting-${i + 1}`),
      );
      for (const run of runs) {
        expect(run.provenance).toBe("DERIVED");
        expect(fields(run)["retrospective"]).toBe(true);
        expect((fields(run)["room"] as { version: string }).version).toBe(
          "emp6-room/2",
        );
        expect(String(fields(run)["typist"])).toContain("Grok");
      }
      expect(fields(runs[8] as Entry)["stop"]).toBe(
        "NOT FOUND: no night entry",
      );
      const notes = written.filter((e) => fields(e)["type"] === "ANNOTATION");
      const subjects = notes.map((e) => fields(e)["subject"]);
      expect(subjects.filter((s) => s === "night")).toHaveLength(
        NIGHT_NOTES.length,
      );
      expect(subjects).toContain("losses");
      expect(subjects).toContain("duplicate");
      expect(subjects).toContain("shelf-author");
      expect(subjects).toContain("interface-author");
      // Every annotation derives from what it speaks of; nothing before it changed.
      for (const note of notes)
        expect(note.derived_from!.length).toBeGreaterThan(0);
      expect(store.entries().slice(0, 22)).toEqual([...before]);
      const check = await store.verify(KEYS.publicKey);
      expect(check.ok).toBe(true);
      // The annotations and RUNs are bookkeeping: not names, not within reach, not events, not in the mirror.
      const all = store.entries();
      expect(catalogueEntries(all).some((e) => written.includes(e))).toBe(
        false,
      );
      expect(recallPool(all).some((e) => written.includes(e))).toBe(false);
      expect(renderOpening("", all, "2026-09-19")).not.toContain("ANNOTATION");
      expect(curateMirror(all, "kept", 3)).toEqual([]);
      // The legacy pages now know their room version, from the retrospective RUN.
      const pages = sittingPages(all);
      expect(pages.every((page) => page.roomVersion === "emp6-room/2")).toBe(
        true,
      );
      // A second run writes nothing.
      expect(await annotateSittings(store, KEYS.privateKey, LANE)).toEqual([]);
      expect(store.entries()).toHaveLength(22 + written.length);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("refuses a record whose first interface header is not IH v2", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sitting-annotate-"));
    try {
      const store = await RecordStore.open(join(dir, "record.ndjson"));
      const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
      await writeInterfaceHeader(writer, {
        author: "director",
        text: "Other.\n",
      });
      for (const mode of MODES)
        await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
      await expect(
        annotateSittings(store, KEYS.privateKey, LANE),
      ).rejects.toThrow(/IH v2/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
