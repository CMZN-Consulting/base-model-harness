import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "../src/record/canonical.ts";
import type { Entry } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import {
  registerOriginal,
  writeInterfaceHeader,
} from "../src/runner/emp6-headers.ts";
import { Emp6Writer } from "../src/runner/emp6-record.ts";
import {
  catalogueEntries,
  recallPool,
  renderIndex,
} from "../src/runner/emp6-stores.ts";
import { pageName, sittingPages } from "../src/runner/sitting-pages.ts";
import {
  SittingWriter,
  type SittingConfig,
} from "../src/runner/sitting-writer.ts";
import { INTERFACE_HEADER_V3 } from "../src/scaffolds/emp6/interface.ts";
import { MODES, ORIGINAL_HEADERS } from "../src/scaffolds/emp6/index.ts";
import { fields, KEYS } from "./emp6-day-helpers.ts";

const LANE = "e".repeat(64);

const CONFIG: SittingConfig = {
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
  model: { url: "http://127.0.0.1:8084", file: "fixture" },
  chat: "none",
  started_at: "2026-09-18T10:00:00.000Z",
  opening: { mirror: [] },
  bound: { bytes: 4096 },
};

async function withSitting(
  body: (ctx: {
    store: RecordStore;
    writer: Emp6Writer;
    sitting: SittingWriter;
    open: () => Promise<Entry>;
  }) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "sitting-writer-"));
  try {
    const store = await RecordStore.open(join(dir, "record.ndjson"));
    const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
    await writeInterfaceHeader(writer, {
      author: "director",
      text: INTERFACE_HEADER_V3.text,
    });
    for (const mode of MODES)
      await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
    const sitting = new SittingWriter(
      store,
      KEYS.privateKey,
      writer,
      10,
      "Grok",
    );
    await body({ store, writer, sitting, open: () => sitting.open(CONFIG) });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const META = { pieces: 3, prompt_sha256: "c".repeat(64) };

describe("the sitting writer — authors kept apart, nothing lost before it is recorded", () => {
  test("a sitting opens with a RUN entry derived from the interface header and the private headers", async () => {
    await withSitting(async ({ store, open, sitting }) => {
      const run = await open();
      expect(run.kind).toBe("experiment");
      expect(run.provenance).toBe("DERIVED");
      expect(fields(run)["type"]).toBe("RUN");
      expect(fields(run)["run_id"]).toBe("room-a-sitting-10");
      expect(fields(run)["typist"]).toBe("Grok");
      expect(fields(run)["typist_id"]).toBe("grok");
      expect(run.derived_from).toHaveLength(1 + MODES.length);
      expect(
        store
          .entries()
          .every(
            (e) => run.derived_from!.includes(e.hash) || e.hash === run.hash,
          ),
      ).toBe(true);
      await expect(sitting.open(CONFIG)).rejects.toThrow(/already opened/);
    });
  });

  test("a sitting refuses to open under an interface header the record does not hold", async () => {
    await withSitting(async ({ sitting }) => {
      await expect(
        sitting.open({
          ...CONFIG,
          interface: { version: "emp6-ih/9", sha256: "f".repeat(64) },
        }),
      ).rejects.toThrow(/interface header/);
    });
  });

  test("the typist must be named", () => {
    expect(
      () =>
        new SittingWriter(
          undefined as never,
          KEYS.privateKey,
          undefined as never,
          1,
          "  ",
        ),
    ).toThrow(/typist/);
  });

  test("a typed line is never SELF: it lands under the typist's name, marked on the page", async () => {
    await withSitting(async ({ store, open, sitting }) => {
      await open();
      const typed = await sitting.typed(
        "Last night was kept. There is no task.",
      );
      expect(typed.provenance).toBe("EXTERNAL_RECORD");
      expect(typed.author).toBe("grok");
      expect(typed.kind).toBe("turn");
      expect(fields(typed)["type"]).toBe("TYPED");
      expect(fields(typed)["line"]).toBe(
        "Last night was kept. There is no task.",
      );
      expect(sitting.transcript).toBe(
        "⟦Grok: Last night was kept. There is no task.⟧\n",
      );
      expect(
        store
          .entries()
          .filter((e) => e.provenance === "SELF" && e.kind === "turn"),
      ).toHaveLength(0);
      // Not a name on the index, but within reach of recall:
      expect(
        catalogueEntries(store.entries()).some((e) => e.hash === typed.hash),
      ).toBe(false);
      expect(
        recallPool(store.entries()).some((e) => e.hash === typed.hash),
      ).toBe(true);
    });
  });

  test("each burst is its own SELF part, recorded as it ends, and the page is their bytes in order", async () => {
    await withSitting(async ({ store, open, sitting }) => {
      await open();
      const a = await sitting.burst("The name is a cliff.\n", META);
      await sitting.typed("go on");
      const b = await sitting.burst("A cliff holds.", {
        ...META,
        stop_type: "limit",
      });
      expect(a?.provenance).toBe("SELF");
      expect(fields(a as Entry)["part"]).toBe(0);
      expect(fields(b as Entry)["part"]).toBe(1);
      expect(fields(b as Entry)["offset"]).toBe(
        "The name is a cliff.\n⟦Grok: go on⟧\n".length,
      );
      expect(fields(a as Entry)["pieces_streamed"]).toBe(3);
      expect(sitting.transcript).toBe(
        "The name is a cliff.\n⟦Grok: go on⟧\nA cliff holds.",
      );
      expect(await sitting.burst("", META)).toBeUndefined();
      expect(sitting.partCount).toBe(2);
      // The page is named once, by the writer's first line; the second part is not a name.
      const names = catalogueEntries(store.entries());
      expect(names.map((e) => e.hash)).toEqual([a!.hash]);
      expect(renderIndex(store.entries(), "2026-09-18")).toContain(
        "The name is a cliff.",
      );
      expect(renderIndex(store.entries(), "2026-09-18")).not.toContain("go on");
    });
  });

  test("a recall return is DERIVED over its hits and carries the text it put on the page; an empty one derives from the RUN", async () => {
    await withSitting(async ({ open, sitting }) => {
      const run = await open();
      const part = (await sitting.burst("Granite is a rock.\n", META)) as Entry;
      const hit = {
        hash: part.hash,
        seq: part.seq,
        provenance: part.provenance,
        excerpt: "Granite is a rock.\n",
      };
      const returned = await sitting.recallReturn("granite", [hit]);
      expect(returned.kind).toBe("recall");
      expect(returned.provenance).toBe("DERIVED");
      expect(returned.derived_from).toEqual([part.hash]);
      const text = fields(returned)["text"] as string;
      expect(text.startsWith("[recalled: granite]\n")).toBe(true);
      expect(text).toContain(`${part.hash.slice(0, 16)} · SELF`);
      expect(sitting.transcript.endsWith(text)).toBe(true);
      const empty = await sitting.recallReturn("nothing here", []);
      expect(empty.derived_from).toEqual([run.hash]);
      expect(fields(empty)["hashes"]).toEqual([]);
      expect(fields(empty)["text"]).toContain(
        "(nothing kept matches that yet)",
      );
    });
  });

  test("a reach records each pass and the joined block the page carried", async () => {
    await withSitting(async ({ store, open, sitting }) => {
      await open();
      const part = (await sitting.burst(
        "reach: empiricist\n(The floor passes.)\n",
        META,
      )) as Entry;
      const joined = await sitting.reach(
        {
          joined:
            "EMPIRICIST:\nCase 1. the pot boiled sooner.\n(The floor returns.)\n",
          passes: [
            {
              mode: "empiricist",
              header_version: 1,
              header_hash: "d".repeat(64),
              kept: "the pot boiled sooner.",
              ended: "eos",
              hop: 0,
              subject_sha256: "f".repeat(64),
              prompt_sha256: "e".repeat(64),
              interface_version: "emp6-ih/4",
            },
          ],
          mindful: [],
          unknown: [],
        },
        part.hash,
      );
      expect(joined.provenance).toBe("DERIVED");
      expect(fields(joined)["class"]).toBe("SELF: joined");
      const pass = store
        .entries()
        .find((e) => fields(e)["class"] === "SELF: scaffold-framed") as Entry;
      expect(pass.provenance).toBe("SELF");
      expect(fields(pass)["text"]).toBe("the pot boiled sooner.");
      expect(fields(pass)["reached_by"]).toBe(part.hash);
      expect(joined.derived_from).toEqual([pass.hash]);
      expect(sitting.transcript.endsWith("(The floor returns.)\n")).toBe(true);
    });
  });

  test("the forced closing cuts inside the writer's last burst, keeps the whole burst in the record, and says what left the page", async () => {
    await withSitting(async ({ store, open, sitting }) => {
      await open();
      await sitting.typed("a line typed before");
      const before = sitting.transcript.length;
      const loop = "The floor holds nothing. It passes.\n";
      const burst = `A first thought.\n${loop}${loop}${loop}`;
      const part = (await sitting.burst(burst, META)) as Entry;
      const onset = before + "A first thought.\n".length;
      const stop = await sitting.closeOnRepetition(onset);
      expect(stop.kind).toBe("stop");
      expect(fields(stop)["cap_class"]).toBe("repetition");
      expect(fields(stop)["onset"]).toBe(onset);
      expect(fields(stop)["cut_length"]).toBe(loop.length * 3);
      expect(fields(stop)["cut_sha256"]).toBe(sha256Hex(loop.repeat(3)));
      expect(fields(stop)["in_part"]).toBe(part.hash);
      expect(sitting.transcript).toBe(
        "⟦Grok: a line typed before⟧\nA first thought.\n",
      );
      expect(fields(part)["text"]).toBe(burst);
      const last = sitting.manifest[sitting.manifest.length - 1]!;
      expect(last.length).toBe("A first thought.\n".length);
      expect(last.sha256).toBe(sha256Hex("A first thought.\n"));
      await expect(sitting.closeOnRepetition(0)).rejects.toThrow(/has closed/);
      expect(store.entries().filter((e) => e.kind === "stop")).toHaveLength(1);
    });
  });

  test("a cut never lands before the writer's last burst", async () => {
    await withSitting(async ({ open, sitting }) => {
      await open();
      await sitting.typed("typed");
      await sitting.burst("words\n", META);
      await expect(sitting.closeOnRepetition(0)).rejects.toThrow(/last burst/);
    });
  });

  test("exactly one stop entry, however many hands reach for it", async () => {
    await withSitting(async ({ store, open, sitting }) => {
      await open();
      await sitting.burst("a page\n", META);
      const [a, b] = await Promise.all([
        sitting.close("mercy"),
        sitting.close("mercy"),
      ]);
      const c = await sitting.close("sleep");
      expect(a.hash).toBe(b.hash);
      expect(c.hash).toBe(a.hash);
      expect(store.entries().filter((e) => e.kind === "stop")).toHaveLength(1);
      expect(fields(a)["cap_class"]).toBe("mercy");
      await expect(sitting.burst("more", META)).rejects.toThrow(/closed/);
    });
  });

  test("the stop entry's manifest rebuilds the page from the record and its hash agrees", async () => {
    await withSitting(async ({ store, open, sitting }) => {
      await open();
      await sitting.typed("Last night was kept.");
      const first = (await sitting.burst(
        "The cliff.\nStands.\n",
        META,
      )) as Entry;
      await sitting.recallReturn("cliff", [
        {
          hash: first.hash,
          seq: first.seq,
          provenance: "SELF",
          excerpt: "The cliff.\nStands.\n",
        },
      ]);
      await sitting.burst("Then more.", META);
      const stop = await sitting.close("sleep");
      expect(fields(stop)["page_sha256"]).toBe(sha256Hex(sitting.transcript));
      const pages = sittingPages(store.entries());
      expect(pages).toHaveLength(1);
      const page = pages[0]!;
      expect(page.verified).toBe(true);
      expect(page.text).toBe(sitting.transcript);
      expect(page.own).toBe("The cliff.\nStands.\nThen more.");
      expect(page.roomVersion).toBe("emp6-room/3");
      expect(pageName(page)).toBe("The cliff.");
      expect(page.text).toContain("⟦Grok: Last night was kept.⟧");
    });
  });
});
