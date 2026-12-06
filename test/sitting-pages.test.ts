import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  namedRecall,
  recallPool,
  renderIndex,
} from "../src/runner/emp6-stores.ts";
import {
  lastPageText,
  nextSittingNumber,
  pageName,
  sittingNumber,
  sittingPages,
} from "../src/runner/sitting-pages.ts";
import {
  SittingWriter,
  type SittingConfig,
} from "../src/runner/sitting-writer.ts";
import {
  INTERFACE_HEADER_V2,
  INTERFACE_HEADER_V3,
} from "../src/scaffolds/emp6/interface.ts";
import { MODES, ORIGINAL_HEADERS } from "../src/scaffolds/emp6/index.ts";
import { sha256Hex } from "../src/record/canonical.ts";
import { KEYS } from "./emp6-day-helpers.ts";

const LANE = "e".repeat(64);

/** A record shaped like Room-A's of 2026-09-15: IH v2, headers, then whole-sitting nights under SELF. */
async function legacyRecord(
  dir: string,
): Promise<{ store: RecordStore; writer: Emp6Writer }> {
  const store = await RecordStore.open(join(dir, "record.ndjson"));
  const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
  await writeInterfaceHeader(writer, {
    author: "director",
    text: INTERFACE_HEADER_V2.text,
  });
  for (const mode of MODES)
    await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
  for (const [n, text, stop] of [
    [
      1,
      "⟦Grok: The mirror holds nothing.⟧\n⟦Grok: Today's page stands empty.⟧",
      "eos",
    ],
    [
      2,
      "Last night was kept. There is no task. Grok.\nThe floor passes.\n",
      "waste",
    ],
  ] as const) {
    await writer.append({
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
  }
  return { store, writer };
}

describe("pages of the room — the 2026-09-15 nights read as they are, later sittings assembled", () => {
  test("sitting numbers are read from run ids, and the next sitting counts past every one named", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sitting-pages-"));
    try {
      const { store } = await legacyRecord(dir);
      expect(sittingNumber("room-a-sitting-7")).toBe(7);
      expect(sittingNumber("emp6-day-0")).toBeUndefined();
      expect(sittingNumber("room-a-sitting-x")).toBeUndefined();
      expect(nextSittingNumber(store.entries())).toBe(3);
      expect(nextSittingNumber([])).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a legacy night is one page, mixed as it was, named by its first line, never in the mirror, within reach of recall:", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sitting-pages-"));
    try {
      const { store } = await legacyRecord(dir);
      const pages = sittingPages(store.entries());
      expect(pages).toHaveLength(2);
      expect(pages.every((page) => page.legacy && !page.verified)).toBe(true);
      expect(pages[0]?.roomVersion).toBeUndefined();
      expect(pageName(pages[1]!)).toBe(
        "Last night was kept. There is no task. Grok.",
      );
      expect(lastPageText(store.entries())).toBe(pages[1]!.text);
      expect(curateMirror(store.entries(), "kept task", 3)).toEqual([]);
      expect(curateMirror(store.entries(), "", 3)).toEqual([]);
      const names = catalogueEntries(store.entries());
      expect(names).toHaveLength(2);
      expect(renderIndex(store.entries(), "2026-09-18")).toContain(
        "⟦Grok: The mirror holds nothing.⟧",
      );
      const hits = namedRecall(
        recallPool(store.entries()),
        "Last night was kept. There is no task. Grok.",
        3,
      );
      expect(hits[0]?.hash).toBe(pages[1]!.named.hash);
      expect(hits[0]?.provenance).toBe("SELF");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a sitting under the v3 letter stands in the mirror, chosen by the words it shares with the last page", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sitting-pages-"));
    try {
      const { store, writer } = await legacyRecord(dir);
      await writeInterfaceHeader(writer, {
        author: "director",
        text: INTERFACE_HEADER_V3.text,
      });
      const config: SittingConfig = {
        typist: "Grok",
        ctx: 8192,
        burst: 256,
        sampler: { temperature: 0.8, top_k: 40, top_p: 0.95 },
        n_keep: 300,
        room: {
          version: "emp6-room/3",
          template_sha256: "a".repeat(64),
          filled_sha256: "b".repeat(64),
        },
        interface: {
          version: INTERFACE_HEADER_V3.version,
          sha256: sha256Hex(INTERFACE_HEADER_V3.text),
        },
        model: { url: "fixture" },
        chat: "none",
        started_at: "2026-09-18T10:00:00.000Z",
        opening: { mirror: [] },
        bound: { bytes: 4096 },
      };
      const meta = { pieces: 1, prompt_sha256: "c".repeat(64) };
      for (const [n, text] of [
        [3, "Granite is a cliff, and a cliff holds against the sea.\n"],
        [4, "The valley road climbs slowly for an hour.\n"],
      ] as const) {
        const sitting = new SittingWriter(
          store,
          KEYS.privateKey,
          writer,
          n,
          "Grok",
        );
        await sitting.open(config);
        await sitting.burst(text, meta);
        await sitting.close("sleep");
      }
      const pages = sittingPages(store.entries());
      expect(pages.map((page) => page.runId)).toEqual([
        "room-a-sitting-1",
        "room-a-sitting-2",
        "room-a-sitting-3",
        "room-a-sitting-4",
      ]);
      expect(
        pages
          .slice(2)
          .every((page) => page.verified && page.roomVersion === "emp6-room/3"),
      ).toBe(true);
      // Both pages share a word with the query; the one sharing more stands first.
      const mirror = curateMirror(store.entries(), "the cliff and the sea", 3);
      expect(mirror.map((frag) => frag.text)).toEqual([
        "Granite is a cliff, and a cliff holds against the sea.\n",
        "The valley road climbs slowly for an hour.\n",
      ]);
      expect(
        curateMirror(store.entries(), "cliff sea", 3).map((frag) => frag.text),
      ).toEqual(["Granite is a cliff, and a cliff holds against the sea.\n"]);
      expect(mirror[0]?.label).toBe("a page from this room");
      const recent = curateMirror(store.entries(), "", 1);
      expect(recent[0]?.text).toBe(
        "The valley road climbs slowly for an hour.\n",
      );
      expect(nextSittingNumber(store.entries())).toBe(5);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
