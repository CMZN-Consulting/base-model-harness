/**
 * The example-pages switch in Room-A's room (the reviewer's spec of 2026-09-18). Each describe names the
 * spec line it proves; every sitting here is a real `runSitting` driven by a scripted sampler.
 */
import { describe, expect, test } from "bun:test";
import {
  copyFile,
  cp,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "../src/record/canonical.ts";
import type { Entry } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
} from "../src/sampler/llama-client.ts";
import type { StreamedPiece } from "../src/sampler/llama-stream.ts";
import { fill } from "../src/scaffolds/emp5/frame.ts";
import {
  EXAMPLE_PAGE_SOURCE,
  EXAMPLE_PAGES_DEFAULT,
  EXAMPLE_PAGES_DIR,
  EXAMPLE_PAGES_VALUES,
  EXAMPLE_PAGES_WITHHELD,
} from "../src/scaffolds/emp6/example-pages.ts";
import { HAND_OVER } from "../src/scaffolds/emp6/markers.ts";
import { SHELF_END, SHELF_HEADING } from "../src/scaffolds/emp6/room.ts";
import {
  ATTRIBUTION_OWN,
  ATTRIBUTION_SHELF,
  TOOL_UNANSWERED,
} from "../src/scaffolds/emp6/tools.ts";
import {
  catalogueEntries,
  curateMirror,
  keptHashes,
  mirrorPages,
  pickShelfEntry,
  pickShelfPassage,
  recallPool,
  renderIndex,
  weekEvents,
} from "../src/runner/emp6-stores.ts";
import {
  examplePageDraft,
  hideExamplePages,
  isWritersOwn,
  loadExampleSet,
  recomputeRotations,
  resolveExampleSetting,
  rotationDays,
  rotationFor,
  type ExampleSet,
} from "../src/runner/sitting-examples.ts";
import {
  attributionOf,
  isExamplePage,
  nextSittingNumber,
  pageName,
  runIdOf,
  seenHashes,
  sittingPages,
} from "../src/runner/sitting-pages.ts";
import {
  runSitting,
  type Meta,
  type SittingDeps,
  type SittingOptions,
  type SittingSampler,
} from "../src/runner/sitting-session.ts";
import {
  sharedShelfChunk,
  type ShelfChunk,
} from "../src/runner/sitting-shelf.ts";
import { fields, KEYS } from "./emp6-day-helpers.ts";

const LANE = "e".repeat(64);
const SET: ExampleSet = await loadExampleSet();
const fileOf = async (id: string): Promise<string> =>
  readFile(
    join(
      EXAMPLE_PAGES_DIR,
      id === "shared"
        ? "shared/example-pages-on-the-shelf.txt"
        : `pages/room-a/${id}.txt`,
    ),
    "utf8",
  );
const SHARED_FILE = await fileOf("shared");
const SHARED_CHUNK = sharedShelfChunk(SHARED_FILE) as ShelfChunk;

/** The served lines of spec §4, byte for byte, one per LINE. */
const SPEC_LINE: Readonly<Record<string, string>> = {
  "end:":
    "[from the shelf: an example page written by the readers on 2026-09-18, never lived here, showing the line end:; not the writer's]",
  "work:":
    "[from the shelf: an example page written by the readers on 2026-09-18, never lived here, showing the line work:; not the writer's]",
  "recreation:":
    "[from the shelf: an example page written by the readers on 2026-09-18, never lived here, showing the line recreation:; not the writer's]",
  "reach:":
    "[from the shelf: an example page written by the readers on 2026-09-18, never lived here, showing the line reach:; not the writer's]",
  "reach: mindful:":
    "[from the shelf: an example page written by the readers on 2026-09-18, never lived here, showing the line reach: mindful:; not the writer's]",
  "recall:":
    "[from the shelf: an example page written by the readers on 2026-09-18, never lived here, showing the line recall:; not the writer's]",
};
/** The line the shared page stands under: the room's own, the one the ordinary shelf gives it. */
const SHARED_LINE =
  "[from the shelf: Example pages on the shelf, and how to tell them; written by the readers for both rooms, shared shelf; not the writer's]";

const firstLine = (text: string): string => text.split("\n")[0] as string;
const page = (id: string) => SET.pages.get(id)!;

type Scripted = {
  readonly pieces: readonly string[];
  readonly stop_type?: "eos" | "word" | "limit";
  readonly stopping_word?: string;
};

class ScriptSampler implements SittingSampler {
  readonly streamed: Record<string, unknown>[] = [];
  readonly passes: CompletionRequest[] = [];
  private cursor = 0;
  constructor(
    private readonly script: readonly Scripted[],
    private readonly ctx = 8192,
  ) {}
  async *stream(
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamedPiece> {
    this.streamed.push(body);
    const next = this.script[this.cursor] ?? {
      pieces: [],
      stop_type: "eos" as const,
    };
    this.cursor += 1;
    for (const piece of next.pieces) {
      if (signal?.aborted) return;
      yield { content: piece, stop: false };
      await Promise.resolve();
    }
    if (signal?.aborted) return;
    yield {
      content: "",
      stop: true,
      stop_type: next.stop_type ?? "limit",
      ...(next.stopping_word !== undefined
        ? { stopping_word: next.stopping_word }
        : {}),
    };
  }
  complete(request: CompletionRequest): Promise<CompletionResponse> {
    this.passes.push(request);
    if (request.n_predict === 0)
      return Promise.resolve({ content: "", stop: true });
    return Promise.resolve({
      content: "the pot boiled sooner.",
      stop: true,
      stop_type: "eos",
    });
  }
  tokenize(content: string): Promise<readonly number[]> {
    return Promise.resolve(
      Array.from({ length: Math.ceil(content.length / 4) }, (_, i) => i),
    );
  }
  health(): Promise<Health> {
    return Promise.resolve({ status: "ok" });
  }
  slot(): Promise<Record<string, unknown>> {
    return Promise.resolve({ n_restored: 1 });
  }
  props(): Promise<Record<string, unknown> | undefined> {
    return Promise.resolve({
      default_generation_settings: { n_ctx: this.ctx },
    });
  }
}

const OPTIONS: SittingOptions = {
  typist: "Grok",
  ctx: 8192,
  burst: 256,
  sampler: { temperature: 0.8, top_k: 40, top_p: 0.95 },
  burnBin: "burn.bin",
  liveBin: "live.bin",
  interfaceWrittenBy: "fixture",
};
const CORPUS: ShelfChunk = {
  title: "How a mind keeps track",
  text: "How a mind keeps track of its own thinking is a question with many parts. A kettle on a stove, a pot that boiled sooner than expected, a floor that passes and returns: each is a small matter a mind can watch itself think about. Recall and reach are two ways a page can look beyond itself, and an empiricist counts what is seen before saying what it means. The rest of this passage is only here to make it long enough to stand.",
  source: "a fixture passage for the switch tests, 2026-09-18",
};
/**
 * The opening's look line, a new one every sitting and matching nothing: the room's repetition rule
 * reads the whole page, returns included, and a return that repeats a line three times (the same
 * look line brought back, or three parts under one date's attribution line) would close the writer's
 * next burst, which is not what these tests are about (reported to the reviewer as its own finding).
 */
let looks = 0;
const letter = (n: number): string => String.fromCharCode(97 + (n % 26));
function look(): Scripted {
  looks += 1;
  return {
    pieces: [`recall: qx${letter(Math.floor(looks / 26))}${letter(looks)}\n`],
    stop_type: "limit",
  };
}
/** A room large enough to hold every page of the rotation in one opening (Room-A's is 8192 tokens). */
const WIDE = { ctx: 65536 } as const;
/** A reach burst that stops before its own hand-over. */
const REACH_SHORT: Scripted = {
  pieces: ["reach: empiricist\n"],
  stop_type: "limit",
};
const REACH: Scripted = {
  pieces: ["reach: empiricist\n", `${HAND_OVER}\n`],
  stop_type: "limit",
};
const rest = (words: string): Scripted => ({
  pieces: [words],
  stop_type: "eos",
});
const day = (n: number): string =>
  new Date(Date.UTC(2026, 9, 1 + n)).toISOString().slice(0, 10);

/** A room on disk: every sitting is a real runSitting over the same record, on the day it names. */
class Room {
  private tick = 0;
  private at = 0;
  private meta: Meta | undefined;
  private constructor(readonly dir: string) {}
  static async make(): Promise<Room> {
    return new Room(await mkdtemp(join(tmpdir(), "sitting-examples-")));
  }
  get path(): string {
    return join(this.dir, "record.ndjson");
  }
  async copy(): Promise<Room> {
    const room = await Room.make();
    await copyFile(this.path, room.path);
    room.meta = this.meta;
    room.tick = this.tick;
    return room;
  }
  async entries(): Promise<readonly Entry[]> {
    return (await RecordStore.open(this.path)).entries();
  }
  async sit(
    date: string,
    script: readonly Scripted[],
    options: Partial<SittingOptions> = {},
    typed: readonly string[] = [],
    extra: Partial<SittingDeps> = {},
  ) {
    this.at = Date.parse(`${date}T09:00:00.000Z`);
    const store = await RecordStore.open(this.path, () =>
      new Date(this.at + this.tick++).toISOString(),
    );
    const sampler = new ScriptSampler(script, options.ctx ?? OPTIONS.ctx);
    const queue = [...typed];
    const deps: SittingDeps = {
      sampler,
      store,
      signer: KEYS.privateKey,
      laneHash: LANE,
      readLine: () =>
        Promise.resolve(queue.length > 0 ? queue.shift() : undefined),
      out: () => undefined,
      mercy: new AbortController().signal,
      now: () => new Date(this.at),
      meta: {
        read: () => Promise.resolve(this.meta),
        write: (m) => {
          this.meta = m;
          return Promise.resolve();
        },
      },
      model: { url: "fixture" },
      shelf: [CORPUS],
      sharedShelf: [SHARED_CHUNK],
      ...extra,
    };
    const outcome = await runSitting(deps, { ...OPTIONS, ...options });
    return {
      outcome,
      entries: store.entries(),
      sampler,
      opening: String(sampler.streamed[0]?.["prompt"]),
      run: fields(outcome.run),
    };
  }
  async drop(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
  }
}

async function withRoom(body: (room: Room) => Promise<void>): Promise<void> {
  const room = await Room.make();
  try {
    await body(room);
  } finally {
    await room.drop();
  }
}

const shelfSection = (prompt: string): string => {
  const at = prompt.indexOf(SHELF_HEADING);
  return prompt.slice(at, prompt.indexOf(SHELF_END, at) + SHELF_END.length);
};
const exampleEntries = (entries: readonly Entry[]) =>
  entries.filter(isExamplePage);
const exampleEntry = (entries: readonly Entry[], id: string) =>
  entries.find(
    (e) => isExamplePage(e) && fields(e)["example_page"] === id,
  ) as Entry;

/** A synthetic RUN entry, for the rotation's pure function alone. */
const runOn = (date: string, value: string, perDay = 1): Entry =>
  ({
    seq: 0,
    ts: `${date}T09:00:00.000Z`,
    prev_hash: "0".repeat(64),
    hash: sha256Hex(`${date}${value}${perDay}`),
    provenance: "DERIVED",
    author: "harness",
    kind: "experiment",
    body: {
      type: "RUN",
      started_at: `${date}T09:00:00.000Z`,
      example_pages: { value, per_day: perDay },
    },
  }) as unknown as Entry;

// ---------------------------------------------------------------------------------------------

/** A line for outside material, for these tests only: the reviewer has not named the room's yet. */
const LOOKUP = "look:";
const WITH_LOOKUP = { example_pages_lookup: LOOKUP } as const;
const lookFor = (words: string): Scripted => ({
  pieces: [`${LOOKUP} ${words}\n`],
  stop_type: "limit",
});
const mine = (r: { entries: readonly Entry[]; outcome: { runId: string } }) =>
  r.entries.filter((e) => runIdOf(e) === r.outcome.runId);
const recallsOf = (r: {
  entries: readonly Entry[];
  outcome: { runId: string };
}) =>
  mine(r).filter(
    (e) => e.kind === "recall" && fields(e)["lookup"] === undefined,
  );
const lookupsOf = (r: {
  entries: readonly Entry[];
  outcome: { runId: string };
}) =>
  mine(r).filter((e) => e.kind === "recall" && fields(e)["lookup"] === LOOKUP);
const hashesOf = (recall: Entry) => fields(recall)["hashes"] as string[];

describe("spec §2 — one enum per room, default off; an invalid value fails loudly before any page is assembled", () => {
  test("the enum is exactly off | beside | instead | by-name-only, default off, one a day, no lookup line", () => {
    expect([...EXAMPLE_PAGES_VALUES]).toEqual([
      "off",
      "beside",
      "instead",
      "by-name-only",
    ]);
    expect(EXAMPLE_PAGES_DEFAULT).toBe("off");
    expect(resolveExampleSetting(undefined, undefined)).toEqual({
      value: "off",
      perDay: 1,
    });
    for (const value of EXAMPLE_PAGES_VALUES) {
      expect(resolveExampleSetting(value, 2)).toEqual({ value, perDay: 2 });
    }
    expect(resolveExampleSetting("beside", 1, LOOKUP)).toEqual({
      value: "beside",
      perDay: 1,
      lookup: LOOKUP,
    });
  });

  test("the sitting configuration as committed sets off, one a day, and no lookup line", async () => {
    const source = await readFile(
      new URL("../src/runner/sitting-session.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain('const EXAMPLE_PAGES: ExamplePages = "off";');
    expect(source).toContain("const EXAMPLE_PAGES_PER_DAY = 1;");
    expect(source).toContain(
      "const EXAMPLE_PAGES_LOOKUP: string | undefined = undefined;",
    );
    expect(source).toContain("example_pages: EXAMPLE_PAGES,");
    // One enum, read in one place: nothing else in the sitting sets or reads the value.
    expect(source.match(/options\.example_pages\b/g)?.length).toBe(1);
  });

  for (const [label, options] of [
    ["an unknown value", { example_pages: "on" }],
    ["a near miss", { example_pages: "Beside" }],
    ["a trailing space", { example_pages: "beside " }],
    ["a flag in place of the enum", { example_pages: true }],
    ["zero a day", { example_pages: "beside", example_pages_per_day: 0 }],
    [
      "a fraction a day",
      { example_pages: "beside", example_pages_per_day: 1.5 },
    ],
    [
      "a string for the count",
      { example_pages: "off", example_pages_per_day: "1" },
    ],
    [
      "more a day than the rotation holds",
      { example_pages: "beside", example_pages_per_day: 26 },
    ],
    [
      "a lookup line that is recall:",
      { example_pages: "beside", example_pages_lookup: "recall:" },
    ],
    [
      "a lookup line that is reach:",
      { example_pages: "beside", example_pages_lookup: "reach:" },
    ],
    [
      "a lookup line with no colon",
      { example_pages: "beside", example_pages_lookup: "look" },
    ],
    [
      "a lookup line that is not a word",
      { example_pages: "off", example_pages_lookup: "Look up:" },
    ],
  ] as const) {
    test(`${label} refuses the sitting: nothing streamed, nothing written`, async () => {
      await withRoom(async (room) => {
        await expect(
          room.sit(day(0), [], options as unknown as Partial<SittingOptions>),
        ).rejects.toThrow(/example_pages/);
        expect(await Bun.file(room.path).exists()).toBe(false);
      });
    });
  }
});

describe("the page set — every page's sha256 checked against the manifest when it loads; a mismatch refuses", () => {
  test("26 pages and the shared page, verified; order['room-a'] as the manifest gives it; the rotation withholds possibility 9", async () => {
    expect(SET.pages.size).toBe(26);
    expect(SET.order).toHaveLength(27);
    const manifest = JSON.parse(
      await readFile(join(EXAMPLE_PAGES_DIR, "manifest.json"), "utf8"),
    );
    expect(SET.order).toEqual(manifest.order["room-a"]);
    expect(SET.manifestSha256).toBe(
      sha256Hex(await readFile(join(EXAMPLE_PAGES_DIR, "manifest.json"))),
    );
    // The amendment of 12:4xZ: p09-A and p09-B out of the rotation, as configuration; the manifest untouched.
    expect(EXAMPLE_PAGES_WITHHELD).toEqual([9]);
    expect(SET.rotation).toEqual(
      SET.order.filter((id) => id !== "p09-A" && id !== "p09-B"),
    );
    expect(SET.rotation).toHaveLength(25);
    // The neighbour check holds on the rotation that stands: p08-A then p01-B; p08-B wraps to the shared page.
    expect(SET.rotation.slice(12, 14)).toEqual(["p08-A", "p01-B"]);
    expect([SET.rotation.at(-1), SET.rotation[0]]).toEqual(["p08-B", "shared"]);
    for (let i = 0; i < SET.rotation.length; i += 1) {
      const a = SET.pages.get(SET.rotation[i]!);
      const b = SET.pages.get(SET.rotation[(i + 1) % SET.rotation.length]!);
      if (a !== undefined && b !== undefined) {
        expect(a.possibility === b.possibility && a.version !== b.version).toBe(
          false,
        );
      }
    }
    for (const [id, p] of SET.pages) {
      const bytes = await fileOf(id);
      expect(sha256Hex(bytes)).toBe(p.fileSha256);
      // The record holds the page less its one final newline; the shelf and a return put it back.
      expect(`${p.text}\n`).toBe(bytes);
      expect(bytes).not.toMatch(/^— written by /m);
    }
    expect(sha256Hex(SHARED_FILE)).toBe(SET.shared.fileSha256);
  });

  const tamper = async (
    edit: (dir: string) => Promise<void>,
  ): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), "sitting-examples-set-"));
    await cp(EXAMPLE_PAGES_DIR, dir, { recursive: true });
    await edit(dir);
    return dir;
  };
  const withManifest =
    (change: (m: Record<string, unknown>) => void) => async (dir: string) => {
      const path = join(dir, "manifest.json");
      const m = JSON.parse(await readFile(path, "utf8"));
      change(m);
      await writeFile(path, JSON.stringify(m));
    };
  const orderOf = (m: Record<string, unknown>) =>
    (m["order"] as Record<string, string[]>)["room-a"]!;

  test("one byte changed in a page refuses the set, and a sitting under the switch refuses before anything is written", async () => {
    const dir = await tamper(async (d) => {
      const path = join(d, "pages/room-a/p03-A.txt");
      await writeFile(
        path,
        (await readFile(path, "utf8")).replace("stone", "Stone"),
      );
    });
    try {
      await expect(loadExampleSet(dir)).rejects.toThrow(
        /p03-A: sha256 .* is not the manifest's/,
      );
      await withRoom(async (room) => {
        await expect(
          room.sit(day(0), [], { example_pages: "beside" }, [], {
            examplePagesDir: dir,
          }),
        ).rejects.toThrow(/p03-A/);
        expect(await Bun.file(room.path).exists()).toBe(false);
        // Under off no page is read: the same broken set does not touch an ordinary sitting.
        const off = await room.sit(
          day(0),
          [look(), REACH, rest("Plain.")],
          {},
          [],
          {
            examplePagesDir: dir,
          },
        );
        expect(fields(off.outcome.stop)["class"]).toBe("sleep");
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a signature line, a LINE that is not the spec's, a missing page, or an order the spec forbids: each refuses", async () => {
    const cases: [RegExp, (dir: string) => Promise<void>][] = [
      [
        /p01-A: carries a signature line/,
        async (d) => {
          const path = join(d, "pages/room-a/p01-A.txt");
          const signed = `${await readFile(path, "utf8")}— written by L0 on 2026-09-18\n`;
          await writeFile(path, signed);
          await withManifest((m) => {
            const row = (m["pages"] as Record<string, unknown>[]).find(
              (r) => r["id"] === "p01-A",
            )!;
            row["sha256"] = sha256Hex(signed);
          })(d);
        },
      ],
      [
        /p02-A: shows "reach:", the spec's LINE for 2 is "work:"/,
        withManifest((m) => {
          (m["pages"] as Record<string, unknown>[]).find(
            (r) => r["id"] === "p02-A",
          )!["line"] = "reach:";
        }),
      ],
      [
        /order\["room-a"\] leaves out p05-B/,
        withManifest(
          (m) => void orderOf(m).splice(orderOf(m).indexOf("p05-B"), 1),
        ),
      ],
      [
        /order\["room-a"\] puts p01-A and p01-B side by side/,
        withManifest((m) => {
          const order = orderOf(m);
          order.splice(order.indexOf("p01-B"), 1);
          order.splice(order.indexOf("p01-A") + 1, 0, "p01-B");
        }),
      ],
      [
        // Side by side only once p09 is withheld: p08-A and p08-B meet where p09-A stood between them.
        /order\["room-a"\] puts p08-A and p08-B side by side/,
        withManifest((m) => {
          const order = orderOf(m);
          order.splice(order.indexOf("p08-B"), 1);
          order.splice(order.indexOf("p09-A") + 1, 0, "p08-B");
        }),
      ],
      [
        /order\['room-a'\] does not begin with the shared page/,
        withManifest((m) => {
          const order = orderOf(m);
          order.splice(order.indexOf("p01-A"), 1);
          order.unshift("p01-A");
        }),
      ],
    ];
    for (const [expected, edit] of cases) {
      const dir = await tamper(edit);
      try {
        await expect(loadExampleSet(dir)).rejects.toThrow(expected);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });
});

describe("spec §4 — what stands above a page: ATTRIBUTION_SHELF, {{source}} the spec's line; signatures never served", () => {
  test("every page of the set stands under the spec's line for its LINE, byte for byte", () => {
    expect(EXAMPLE_PAGE_SOURCE).toBe(
      "an example page written by the readers on 2026-09-18, never lived here, showing the line {{line}}",
    );
    for (const p of SET.pages.values()) {
      const source = String(
        (examplePageDraft(p, SET).body as Record<string, unknown>)["source"],
      );
      expect(fill(ATTRIBUTION_SHELF, { source })).toBe(
        SPEC_LINE[p.line] as string,
      );
    }
    expect(
      [...new Set([...SET.pages.values()].map((p) => p.line))].sort(),
    ).toEqual(Object.keys(SPEC_LINE).sort());
  });
});

describe("spec §2 — beside: the ordinary passage stands exactly as today, one example page after it; instead: in its place", () => {
  test("the same record and day under off, beside and instead: only the shelf differs, and exactly as the spec says", async () => {
    const base = await Room.make();
    const rooms: Room[] = [base];
    try {
      await base.sit(day(0), [look(), REACH, rest("A kettle page.")]);
      // The first day of the switch stands the shared page; the second, p01-A.
      await base.sit(day(1), [look(), REACH, rest("A second page.")], {
        example_pages: "beside",
      });
      const [offRoom, besideRoom, insteadRoom] = [
        await base.copy(),
        await base.copy(),
        await base.copy(),
      ];
      rooms.push(offRoom, besideRoom, insteadRoom);
      const off = await offRoom.sit(day(2), [look(), REACH, rest("x")], {
        example_pages: "off",
      });
      const beside = await besideRoom.sit(day(2), [look(), REACH, rest("x")], {
        example_pages: "beside",
      });
      const instead = await insteadRoom.sit(
        day(2),
        [look(), REACH, rest("x")],
        {
          example_pages: "instead",
        },
      );

      const block = `${SPEC_LINE["end:"]}\n${await fileOf("p01-A")}`;
      const offShelf = shelfSection(off.opening);
      const ordinary = offShelf.slice(
        SHELF_HEADING.length,
        offShelf.length - SHELF_END.length,
      );
      expect(ordinary.startsWith("[from the shelf: ")).toBe(true);
      // beside: the ordinary passage as today, a blank line, the example page under its own line.
      expect(beside.opening).toBe(
        off.opening.replace(
          offShelf,
          `${SHELF_HEADING}${ordinary}\n${block}${SHELF_END}`,
        ),
      );
      // instead: the example page in the ordinary passage's place.
      expect(instead.opening).toBe(
        off.opening.replace(offShelf, `${SHELF_HEADING}${block}${SHELF_END}`),
      );
      expect(beside.opening).toContain(
        "\n[from the shelf: an example page written by the readers on 2026-09-18, never lived here, showing the line end:; not the writer's]\n",
      );
      // The RUN entries: the ordinary passage stood under beside and not under instead.
      const p01 = exampleEntry(beside.entries, "p01-A");
      expect(
        (beside.run["opening"] as Record<string, unknown>)["examples"],
      ).toEqual([p01.hash]);
      expect((beside.run["opening"] as Record<string, unknown>)["shelf"]).toBe(
        (off.run["opening"] as Record<string, unknown>)["shelf"] as string,
      );
      expect(Object.keys(instead.run["opening"] as object).sort()).toEqual([
        "examples",
        "mirror",
      ]);
      expect(beside.run["example_pages"]).toEqual({
        value: "beside",
        per_day: 1,
        manifest_sha256: SET.manifestSha256,
        source_template: EXAMPLE_PAGE_SOURCE,
        withheld: [9],
        rotation_sha256: sha256Hex(SET.rotation.join("\n")),
        position: 1,
        pages: ["p01-A"],
      });
      // Under off the RUN is as it was before the switch existed.
      expect(off.run["example_pages"]).toBeUndefined();
      expect(Object.keys(off.run["opening"] as object).sort()).toEqual([
        "mirror",
        "shelf",
      ]);
    } finally {
      for (const room of rooms) await room.drop();
    }
  });

  test("the whole rotation in one day: each page stands whole under its line; no signature, no author, no possibility 9", async () => {
    await withRoom(async (room) => {
      const r = await room.sit(day(0), [look(), REACH, rest("x")], {
        example_pages: "beside",
        example_pages_per_day: 25,
        ...WIDE,
      });
      expect(r.opening).toContain(`\n${SHARED_LINE}\n${SHARED_FILE}`);
      for (const id of SET.rotation.slice(1)) {
        expect(r.opening).toContain(
          `\n${SPEC_LINE[page(id).line]}\n${await fileOf(id)}`,
        );
      }
      expect(r.opening).not.toContain(page("p09-A").text);
      expect(r.opening).not.toContain(page("p09-B").text);
      expect(r.opening).not.toMatch(/— written by/);
      expect(r.opening).not.toMatch(/Core#|\b[LR][01]\b/);
      expect(exampleEntries(r.entries)).toHaveLength(24);
    });
  });
});

describe("spec §3 — rotation: deterministic from the room's days and the record; the shared page first; never A beside B", () => {
  test("a pure function of the rotation and the RUN entries before today: the shared page, then the order, then round again", () => {
    expect(rotationFor(SET.rotation, [], day(0), 1)).toEqual({
      position: 0,
      ids: ["shared"],
    });
    const runs: Entry[] = [];
    const seen: string[] = [];
    for (let n = 0; n < 2 * SET.rotation.length + 3; n += 1) {
      const today = rotationFor(SET.rotation, runs, day(n), 1);
      expect(rotationFor(SET.rotation, runs, day(n), 1)).toEqual(today); // no random source
      seen.push(...today.ids);
      runs.push(runOn(day(n), "beside"), runOn(day(n), "beside")); // two sittings a day count once
    }
    expect(seen.slice(0, SET.rotation.length)).toEqual([...SET.rotation]);
    expect(seen[SET.rotation.length]).toBe("shared"); // round again
    expect(seen).not.toContain("p09-A");
    expect(seen).not.toContain("p09-B");
    // Day to day, the two versions of one possibility are never neighbours.
    for (let i = 1; i < seen.length; i += 1) {
      const [a, b] = [SET.pages.get(seen[i - 1]!), SET.pages.get(seen[i]!)];
      if (a !== undefined && b !== undefined) {
        expect(a.possibility === b.possibility && a.version !== b.version).toBe(
          false,
        );
      }
    }
  });

  test("days off the switch, or by-name-only, lose no place; per day counts the slots a day used", () => {
    const runs = [
      runOn(day(0), "beside"),
      runOn(day(1), "off"),
      runOn(day(2), "by-name-only"),
      runOn(day(3), "instead", 2),
      runOn(day(3), "instead", 1),
    ];
    expect([...rotationDays(runs)]).toEqual([
      [day(0), 1],
      [day(3), 2],
    ]);
    expect(rotationFor(SET.rotation, runs, day(4), 2)).toEqual({
      position: 3,
      ids: [SET.rotation[3]!, SET.rotation[4]!],
    });
    // Sittings of the same day stand the same pages: today's own RUN entries do not move today.
    expect(rotationFor(SET.rotation, runs, day(3), 2).ids).toEqual([
      SET.rotation[1]!,
      SET.rotation[2]!,
    ]);
  });

  test("the module holds no random source and reads no clock of its own", async () => {
    const source = await readFile(
      new URL("../src/runner/sitting-examples.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(
      /Math\.random|randomUUID|randomBytes|randomInt|Date\.now|new Date\(/,
    );
  });

  test("over real sittings on successive days, every recorded choice is recomputed from the record", async () => {
    await withRoom(async (room) => {
      const stood: string[] = [];
      for (let n = 0; n < 5; n += 1) {
        const value = n === 2 ? "by-name-only" : "beside";
        const r = await room.sit(day(n), [look(), REACH, rest(`Day ${n}.`)], {
          example_pages: value,
        });
        const pages = (r.run["example_pages"] as Record<string, unknown>)[
          "pages"
        ];
        if (Array.isArray(pages)) stood.push(...(pages as string[]));
        if (n === 1)
          await room.sit(day(n), [look(), REACH, rest("Again.")], {
            example_pages: "beside",
          });
      }
      expect(stood).toEqual(["shared", "p01-A", "p02-A", "p03-A"]);
      expect(recomputeRotations(SET.rotation, await room.entries())).toEqual(
        [],
      );
    });
  });
});

describe("spec §5 — never under the writer's name", () => {
  /** Three days of the switch, one page a day: the shared page, p01-A, p02-A. */
  async function threeDays(room: Room) {
    await room.sit(day(0), [look(), REACH, rest("The kettle sang.")], {
      example_pages: "beside",
    });
    await room.sit(day(1), [look(), REACH, rest("The pot boiled.")], {
      example_pages: "beside",
    });
    return room.sit(day(2), [look(), REACH, rest("The floor passes.")], {
      example_pages: "beside",
    });
  }

  test("they enter the shelf's index only, as the readers', with their date", async () => {
    await withRoom(async (room) => {
      const r = await threeDays(room);
      const p01 = exampleEntry(r.entries, "p01-A");
      expect(p01.provenance).toBe("EXTERNAL_RECORD");
      expect(p01.author).toBe("readers");
      expect(fields(p01)).toMatchObject({
        type: "SHELF",
        example_page: "p01-A",
        written_by: "the readers",
        written_on: "2026-09-18",
        author_cell: "Cell-L0",
        line: "end:",
        page_sha256: page("p01-A").fileSha256,
      });
      // On the index as a shelf name (its first line), dated the day it first stood.
      expect(renderIndex(r.entries, day(3))).toContain(
        `${day(1)} · ${p01.hash.slice(0, 8)} · ${firstLine(page("p01-A").text)}\n`,
      );
      expect(
        catalogueEntries(r.entries)
          .filter(isExamplePage)
          .map((e) => fields(e)["example_page"]),
      ).toEqual(["p01-A", "p02-A"]);
    });
  });

  test("never in the mirror, the week, a page's name, the record as the writer's, or any count", async () => {
    await withRoom(async (room) => {
      const r = await threeDays(room);
      const entries = r.entries;
      const examples = exampleEntries(entries);
      expect(examples).toHaveLength(2);
      const hashes = new Set(examples.map((e) => e.hash));
      expect(mirrorPages(entries).some((p) => hashes.has(p.named.hash))).toBe(
        false,
      );
      expect(
        curateMirror(entries, "spinning top wobbles knot", 10).some((f) =>
          hashes.has(f.hash ?? ""),
        ),
      ).toBe(false);
      expect(r.opening.split(SHELF_HEADING)[0]).not.toContain(
        page("p01-A").text,
      );
      for (const later of [day(3), day(5), day(8)]) {
        const lines = weekEvents(entries, later).flatMap((d) => d.lines);
        for (const e of examples)
          expect(lines).not.toContain(firstLine(String(fields(e)["text"])));
      }
      expect(sittingPages(entries).some((p) => hashes.has(p.named.hash))).toBe(
        false,
      );
      for (const p of sittingPages(entries)) {
        for (const e of examples)
          expect(pageName(p)).not.toBe(firstLine(String(fields(e)["text"])));
      }
      for (const e of examples) {
        expect(e.provenance).not.toBe("SELF");
        expect(isWritersOwn(e)).toBe(false);
        expect(attributionOf(e)).toBe(
          SPEC_LINE[String(fields(e)["line"])] as string,
        );
        expect(attributionOf(e)).not.toContain(ATTRIBUTION_OWN.slice(0, 20));
      }
      for (const stop of entries.filter((e) => e.kind === "stop")) {
        const segments =
          (fields(stop)["segments"] as { entry?: string }[] | undefined) ?? [];
        expect(segments.some((s) => hashes.has(s.entry ?? ""))).toBe(false);
      }
      const without = hideExamplePages(entries);
      expect(nextSittingNumber(entries)).toBe(nextSittingNumber(without));
      expect(sittingPages(entries).length).toBe(sittingPages(without).length);
      expect(keptHashes(entries).size).toBe(0);
      expect(
        weekEvents(entries, day(5)).map((d) => [d.date, d.number]),
      ).toEqual(weekEvents(without, day(5)).map((d) => [d.date, d.number]));
      expect(r.outcome.parts).toBe(3);
    });
  });

  for (const value of ["beside", "instead", "by-name-only"] as const) {
    test(`under ${value}, recall: never returns an example page or the shared page: only what the writer itself wrote`, async () => {
      await withRoom(async (room) => {
        await room.sit(day(0), [look(), REACH, rest("The kettle sang.")], {
          example_pages: "beside",
          example_pages_per_day: 3,
        });
        for (const words of [
          firstLine(page("p01-A").text),
          "Example pages on the shelf, and how to tell them",
          "kettle",
        ]) {
          const r = await room.sit(
            day(1),
            [
              { pieces: [`recall: ${words}\n`], stop_type: "limit" },
              REACH,
              rest("y"),
            ],
            {
              example_pages: value,
              ...WITH_LOOKUP,
            },
          );
          const recall = recallsOf(r)[0] as Entry;
          const byHash = new Map(r.entries.map((e) => [e.hash, e]));
          expect(hashesOf(recall).length).toBeGreaterThan(0);
          for (const h of hashesOf(recall))
            expect(isWritersOwn(byHash.get(h)!)).toBe(true);
          expect(String(fields(recall)["text"])).not.toContain(
            "[from the shelf: ",
          );
        }
      });
    });
  }

  test("they come back only through the lookup for outside material, under ATTRIBUTION_SHELF, whole, title line included, as one part", async () => {
    await withRoom(async (room) => {
      await room.sit(day(0), [look(), REACH, rest("The kettle sang.")], {
        example_pages: "beside",
        example_pages_per_day: 3,
      });
      const title = firstLine(page("p01-A").text);
      const r = await room.sit(
        day(1),
        [look(), REACH, lookFor(title), rest("y")],
        {
          example_pages: "beside",
          ...WITH_LOOKUP,
        },
      );
      const lookup = lookupsOf(r)[0] as Entry;
      const p01 = exampleEntry(r.entries, "p01-A");
      expect(fields(lookup)["query"]).toBe(title);
      expect(hashesOf(lookup)[0]).toBe(p01.hash);
      expect(hashesOf(lookup).filter((h) => h === p01.hash)).toHaveLength(1);
      expect((fields(lookup)["excerpts"] as string[])[0]).toBe(
        page("p01-A").text,
      );
      // The framing is recall:'s own strings (an open question for the reviewer: the lookup has none of its own).
      expect(
        String(fields(lookup)["text"]).startsWith(
          `[recalled: ${title}]\n${SPEC_LINE["end:"]}\n${await fileOf("p01-A")}`,
        ),
      ).toBe(true);
      const byHash = new Map(r.entries.map((e) => [e.hash, e]));
      for (const h of hashesOf(lookup))
        expect(isWritersOwn(byHash.get(h)!)).toBe(false);
      // The shared page too comes back only this way, under its own line.
      const shared = await room.sit(
        day(2),
        [
          look(),
          REACH,
          lookFor("Example pages on the shelf, and how to tell them"),
          rest("z"),
        ],
        {
          example_pages: "beside",
          ...WITH_LOOKUP,
        },
      );
      expect(String(fields(lookupsOf(shared)[0] as Entry)["text"])).toContain(
        `\n${SHARED_LINE}\n${SHARED_FILE}`,
      );
      // A way hears the page so far, never the shelf: nothing of the shelf in any pass prompt here.
      for (const pass of r.sampler.passes.filter((p) => p.n_predict !== 0)) {
        expect(String(pass.prompt)).not.toContain("[from the shelf: ");
      }
    });
  });

  test("with no lookup line named, nothing brings them back: the line the tests call look: is only words", async () => {
    await withRoom(async (room) => {
      await room.sit(day(0), [look(), REACH, rest("x")], {
        example_pages: "beside",
        example_pages_per_day: 3,
      });
      const r = await room.sit(
        day(1),
        [look(), REACH, lookFor(firstLine(page("p01-A").text)), rest("y")],
        {
          example_pages: "beside",
        },
      );
      expect(mine(r).filter((e) => e.kind === "recall")).toHaveLength(1); // the writer's look line only
      expect(r.run["example_pages"]).not.toHaveProperty("lookup");
    });
  });

  test("they are reachable by name from the day they first stood, not from the flip", async () => {
    await withRoom(async (room) => {
      const returned = (
        r: { entries: readonly Entry[]; outcome: { runId: string } },
        id: string,
      ) => {
        const entry = exampleEntry(r.entries, id);
        return (
          entry !== undefined &&
          lookupsOf(r).some((l) => hashesOf(l).includes(entry.hash))
        );
      };
      const sit = (n: number, id: string) =>
        room.sit(
          day(n),
          [look(), REACH, lookFor(firstLine(page(id).text)), rest("x")],
          {
            example_pages: "beside",
            ...WITH_LOOKUP,
          },
        );
      const d0 = await sit(0, "p01-A"); // the flip's first day: only the shared page stands
      expect(returned(d0, "p01-A")).toBe(false);
      expect(exampleEntries(d0.entries)).toHaveLength(0);
      const d1 = await sit(1, "p01-A"); // its day: it stands in the opening, and from then it comes back
      expect(returned(d1, "p01-A")).toBe(true);
      const d1b = await sit(1, "p02-A"); // p02-A has not stood yet
      expect(returned(d1b, "p02-A")).toBe(false);
      // A page that landed but never stood in an opening is not in reach either.
      const entries = await room.entries();
      const unstood = {
        ...exampleEntry(entries, "p01-A"),
        hash: "f".repeat(64),
      } as Entry;
      expect(seenHashes([...entries, unstood]).has(unstood.hash)).toBe(false);
      expect(
        recallPool([...entries, unstood]).some((e) => e.hash === unstood.hash),
      ).toBe(false);
    });
  });

  test("the ordinary shelf selection never serves an example page under the ordinary line", async () => {
    await withRoom(async (room) => {
      const r = await room.sit(day(0), [look()], {
        example_pages: "beside",
        example_pages_per_day: 25,
      });
      const entries = r.entries;
      expect(exampleEntries(entries)).toHaveLength(24);
      for (const id of SET.rotation.slice(1)) {
        const picked = pickShelfEntry(entries, page(id).text); // even when the query is the page itself
        expect(picked === undefined || !isExamplePage(picked.entry)).toBe(true);
        expect(pickShelfPassage(entries, page(id).text)).not.toBe(
          page(id).text,
        );
      }
      expect(
        pickShelfEntry(entries.filter(isExamplePage), "kettle"),
      ).toBeUndefined();
      const next = await room.sit(day(1), [look(), REACH, rest("y")], {
        example_pages: "beside",
      });
      const opening = next.run["opening"] as Record<string, unknown>;
      expect(
        isExamplePage(
          next.entries.find((e) => e.hash === opening["shelf"]) as Entry,
        ),
      ).toBe(false);
    });
  });

  test("a page lands only on the day it stands: before its day the record holds nothing of it, and nothing rendered names it", async () => {
    await withRoom(async (room) => {
      for (let n = 0; n < 4; n += 1) {
        const r = await room.sit(day(n), [look(), REACH, rest(`Day ${n}.`)], {
          example_pages: "beside",
        });
        const before = SET.rotation.slice(1, n); // the pages that stood on earlier days
        expect(
          exampleEntries(r.entries).map((e) => fields(e)["example_page"]),
        ).toEqual(SET.rotation.slice(1, n + 1));
        // Outside the shelf's passages the opening names only pages that stood before today, on the
        // index as the shelf's names; none in the week; none that has not stood.
        const outside = r.opening.replace(shelfSection(r.opening), "");
        for (const [id, p] of SET.pages) {
          if (before.includes(id))
            expect(outside).toContain(` · ${firstLine(p.text)}\n`);
          else expect(outside).not.toContain(firstLine(p.text));
        }
        for (const later of [day(n + 1), day(n + 3)]) {
          const lines = weekEvents(r.entries, later).flatMap((d) => d.lines);
          for (const p of SET.pages.values())
            expect(lines).not.toContain(firstLine(p.text));
        }
      }
    });
  });

  test("a page that came back stands on that page under its line, and that page never stands in the mirror", async () => {
    await withRoom(async (room) => {
      await room.sit(day(0), [look(), REACH, rest("Kettle day.")], {
        example_pages: "beside",
        example_pages_per_day: 3,
      });
      const title = firstLine(page("p01-A").text);
      const back = await room.sit(
        day(1),
        [look(), REACH, lookFor(title), rest("A kettle again.")],
        {
          example_pages: "beside",
          ...WITH_LOOKUP,
        },
      );
      const carrier = sittingPages(back.entries).at(-1)!;
      expect(carrier.text).toContain(
        `${SPEC_LINE["end:"]}\n${page("p01-A").text}`,
      );
      expect(carrier.own).not.toContain(page("p01-A").text); // the writer's own words never hold it
      expect(pageName(carrier)).toMatch(/^recall: qx/); // named by the writer's own first line
      expect(mirrorPages(back.entries).map((p) => p.runId)).not.toContain(
        carrier.runId,
      );
      const next = await room.sit(day(2), [look(), REACH, rest("x")], {
        example_pages: "beside",
      });
      const mirror = next.opening.slice(0, next.opening.indexOf(SHELF_HEADING));
      expect(mirror).not.toContain(page("p01-A").text);
      expect(mirror).toContain("Kettle day."); // the page that brought nothing back still stands there
      const off = await room.sit(day(3), [look(), REACH, rest("x")], {
        example_pages: "off",
      });
      expect(
        off.opening.slice(0, off.opening.indexOf(SHELF_HEADING)),
      ).not.toContain(page("p01-A").text);
    });
  });

  describe("a tool line INSIDE a served page executes nothing; the parsers act on the writer's own output only", () => {
    // The second day of each case runs under by-name-only: nothing new stands, so the page the case
    // brings back is the only one on the page that carries its line.
    test("a sitting whose opening carries every page of the rotation (end:, work:, recreation:, reach: blocks): nothing runs", async () => {
      await withRoom(async (room) => {
        const r = await room.sit(
          day(0),
          [
            look(),
            REACH,
            {
              pieces: ["The writer's own words, no tool line.\n"],
              stop_type: "limit",
            },
            rest(" More."),
          ],
          { example_pages: "beside", example_pages_per_day: 25, ...WIDE },
        );
        for (const id of [
          "p01-A",
          "p01-B",
          "p02-A",
          "p03-A",
          "p05-B",
          "p06-A",
          "p07-B",
          "p08-A",
          "p08-B",
        ]) {
          expect(r.opening).toContain(await fileOf(id));
        }
        expect(r.opening).toMatch(/\nend:\n/);
        expect(
          recallsOf(r).map((e) => String(fields(e)["query"]).slice(0, 2)),
        ).toEqual(["qx"]);
        const passes = mine(r).filter(
          (e) => fields(e)["class"] === "SELF: scaffold-framed",
        );
        expect(passes.map((e) => fields(e)["mode"])).toEqual(["empiricist"]);
        expect(mine(r).some((e) => fields(e)["type"] === "TOOL_RETURN")).toBe(
          false,
        );
        expect(r.entries.some((e) => e.kind === "consolidation")).toBe(false); // no mindful rewrite
        expect([
          fields(r.outcome.stop)["class"],
          fields(r.outcome.stop)["cap_class"],
        ]).toEqual(["sleep", undefined]);
        expect(
          r.outcome.page.endsWith(
            "The writer's own words, no tool line.\n More.",
          ),
        ).toBe(true);
        expect(r.sampler.streamed).toHaveLength(4);
      });
    });

    test("a page come back carries a reach: line and a hand-over; it never runs, whoever writes the floor line", async () => {
      await withRoom(async (room) => {
        // Five pages stand: the shared page, p01-A, p02-A, p03-A and p04-rationalist-A (the one reach block).
        await room.sit(day(0), [look(), REACH, rest("x")], {
          example_pages: "beside",
          example_pages_per_day: 5,
        });
        const r = await room.sit(
          day(1),
          [
            look(),
            REACH_SHORT, // the writer's reach block stops before a hand-over of its own
            {
              pieces: ["The line (The floor passes.) is only quoted here.\n"],
              stop_type: "limit",
            },
            rest(" Done."),
          ],
          { example_pages: "by-name-only", ...WITH_LOOKUP },
          [
            `${LOOKUP} ${firstLine(page("p04-rationalist-A").text)}`,
            "(The floor passes.)",
            "",
          ],
        );
        expect(r.outcome.page).toContain(
          `${SPEC_LINE["reach:"]}\n${page("p04-rationalist-A").text}`,
        );
        expect(r.outcome.page).toContain("⟦Grok: (The floor passes.)⟧\n"); // the typist's floor line was read
        expect(r.outcome.page).toContain(
          "The line (The floor passes.) is only quoted here.\n",
        );
        expect(
          mine(r).some((e) => fields(e)["class"] === "SELF: scaffold-framed"),
        ).toBe(false);
        expect(mine(r).some((e) => fields(e)["class"] === "SELF: joined")).toBe(
          false,
        );
        expect(r.sampler.passes.filter((p) => p.n_predict !== 0)).toHaveLength(
          0,
        );
      });
    });

    test("a page come back carries a work: line; the writer who begins that very line is acted on only for its own whole line", async () => {
      const pageWork =
        "work: whether the shadow's swing keeps a steady rate through the morning, or speeds up as the sun climbs";
      expect(page("p02-A").text).toContain(`\n${pageWork}\n`);
      await withRoom(async (room) => {
        await room.sit(day(0), [look(), REACH, rest("x")], {
          example_pages: "beside",
          example_pages_per_day: 3,
        });
        const r = await room.sit(
          day(1),
          [
            look(),
            REACH_SHORT,
            lookFor(firstLine(page("p02-A").text)),
            {
              pieces: [pageWork, " and on a tilted step\n"],
              stop_type: "limit",
            },
            rest(" Rest."),
          ],
          { example_pages: "by-name-only", ...WITH_LOOKUP },
        );
        expect(r.outcome.page).toContain(
          `${SPEC_LINE["work:"]}\n${page("p02-A").text}`,
        );
        const tools = mine(r).filter(
          (e) => fields(e)["type"] === "TOOL_RETURN",
        );
        expect(tools.map((e) => fields(e)["line"])).toEqual([
          `${pageWork} and on a tilted step`,
        ]);
        expect(r.outcome.page).toContain(
          `${pageWork} and on a tilted step\n${fill(TOOL_UNANSWERED, { tool: "work:" })}\n`,
        );
      });
    });

    test("a shelf piece come back carries a recall: line; the writer's own recall: runs with the writer's words, never the piece's", async () => {
      // Possibility 9, the only pages with a recall: line, is withheld; a shelf passage that carries one stands in.
      const piece: ShelfChunk = {
        title: "How a mind keeps track, looking back",
        text: `How a mind keeps track of its own thinking, looking back at a kettle.\nrecall: the kettle on the stove\nWhat came back was a note on the kettle, and the thinking went on with it in view. ${CORPUS.text}`,
        source: "a fixture passage for the switch tests, 2026-09-18",
      };
      await withRoom(async (room) => {
        await room.sit(
          day(0),
          [look(), REACH, rest("x")],
          { example_pages: "beside" },
          [],
          {
            shelf: [piece],
          },
        );
        const r = await room.sit(
          day(1),
          [
            look(),
            REACH_SHORT,
            lookFor(firstLine(piece.text)),
            {
              pieces: ["recall: the kettle on the stove", " and its lid\n"],
              stop_type: "limit",
            },
            rest(" Rest."),
          ],
          { example_pages: "by-name-only", ...WITH_LOOKUP },
          [],
          { shelf: [piece] },
        );
        expect(r.outcome.page).toContain("\nrecall: the kettle on the stove\n");
        expect(lookupsOf(r).map((e) => fields(e)["query"])).toEqual([
          firstLine(piece.text),
        ]);
        const queries = recallsOf(r).map((e) => String(fields(e)["query"]));
        expect(queries).toHaveLength(2);
        expect(queries[0]?.startsWith("qx")).toBe(true);
        expect(queries[1]).toBe("the kettle on the stove and its lid");
      });
    });

    test("end: inside a page come back ends nothing: only the writer's own generation or the typist ends a page", async () => {
      await withRoom(async (room) => {
        await room.sit(day(0), [look(), REACH, rest("x")], {
          example_pages: "beside",
          example_pages_per_day: 2,
        });
        const r = await room.sit(
          day(1),
          [
            look(),
            REACH_SHORT,
            lookFor(firstLine(page("p01-A").text)),
            { pieces: ["Still writing after the top.\n"], stop_type: "limit" },
            rest(" The end of it."),
          ],
          { example_pages: "by-name-only", ...WITH_LOOKUP },
        );
        expect(r.outcome.page).toContain(
          `${SPEC_LINE["end:"]}\n${page("p01-A").text}\n`,
        );
        expect(r.outcome.page).toMatch(/\nend:\n/);
        expect(
          r.outcome.page.endsWith(
            "Still writing after the top.\n The end of it.",
          ),
        ).toBe(true);
        expect(fields(r.outcome.stop)["class"]).toBe("sleep");
        // The stop strings go to the server, which matches them in what it generates, never in the prompt.
        const last = r.sampler.streamed.at(-1) as Record<string, unknown>;
        expect(last["stop"]).toEqual(["\nEnd of today.", "\n⟦", "\nend:"]);
        expect(String(last["prompt"])).toMatch(/\nend:\n/);
        // In the sitting, end: is read only as a stopping word of the writer's own burst or on a typed line.
        const source = await readFile(
          new URL("../src/runner/sitting-session.ts", import.meta.url),
          "utf8",
        );
        expect(source.match(/TOOL_END\b/g)?.length).toBe(4); // import, BURST_STOPS, stopping_word, typed line
      });
    });
  });
});

describe("spec §6 — by-name-only: nothing stands by rotation; every page that has stood stays in reach by name; only the seat's hand changes it", () => {
  test("no page stands; each page that stood is named on the index and comes back by its name; the rotation keeps its place", async () => {
    await withRoom(async (room) => {
      await room.sit(day(0), [look(), REACH, rest("x")], {
        example_pages: "beside",
      });
      await room.sit(day(1), [look(), REACH, rest("x")], {
        example_pages: "beside",
      });
      const title = firstLine(page("p01-A").text);
      const r = await room.sit(
        day(2),
        [look(), REACH, lookFor(title), rest("x")],
        {
          example_pages: "by-name-only",
          ...WITH_LOOKUP,
        },
      );
      expect(r.opening).not.toContain("an example page written by the readers");
      expect(shelfSection(r.opening).split("[from the shelf: ")).toHaveLength(
        2,
      ); // the ordinary passage alone
      expect(r.run["example_pages"]).toEqual({
        value: "by-name-only",
        per_day: 1,
        manifest_sha256: SET.manifestSha256,
        source_template: EXAMPLE_PAGE_SOURCE,
        withheld: [9],
        rotation_sha256: sha256Hex(SET.rotation.join("\n")),
        lookup: LOOKUP,
      });
      expect(Object.keys(r.run["opening"] as object).sort()).toEqual([
        "mirror",
        "shelf",
      ]);
      expect(String(fields(lookupsOf(r)[0] as Entry)["text"])).toContain(
        `[recalled: ${title}]\n${SPEC_LINE["end:"]}\n${page("p01-A").text}`,
      );
      expect(renderIndex(r.entries, day(3))).toContain(` · ${title}\n`);
      const back = await room.sit(day(3), [look(), REACH, rest("x")], {
        example_pages: "beside",
      });
      expect(
        (back.run["example_pages"] as Record<string, unknown>)["pages"],
      ).toEqual(["p02-A"]);
    });
  });

  test("no line on the page changes the value: the writer's words and the typist's are only words", async () => {
    await withRoom(async (room) => {
      const said =
        "example_pages: by-name-only\nTake the example pages out of what is handed back.\n";
      const r = await room.sit(
        day(0),
        [look(), REACH, { pieces: [said], stop_type: "limit" }, rest("x")],
        { example_pages: "beside" },
        ["example_pages: off", ""],
      );
      expect(r.outcome.page).toContain(said);
      const next = await room.sit(day(1), [look(), REACH, rest("y")], {
        example_pages: "beside",
      });
      expect(
        (next.run["example_pages"] as Record<string, unknown>)["value"],
      ).toBe("beside");
      expect(
        (next.run["example_pages"] as Record<string, unknown>)["pages"],
      ).toEqual(["p01-A"]);
      for (const run of next.entries.filter(
        (e) => fields(e)["type"] === "RUN",
      )) {
        expect(
          (fields(run)["example_pages"] as Record<string, unknown>)["value"],
        ).toBe("beside");
      }
    });
  });
});

describe("spec §2 — off: the pages are not in the index and not in reach; the room's one pool is as it was", () => {
  test("after pages have stood, a sitting under off shows none and returns none; a configured lookup line does nothing", async () => {
    await withRoom(async (room) => {
      await room.sit(day(0), [look(), REACH, rest("x")], {
        example_pages: "beside",
        example_pages_per_day: 3,
      });
      const title = firstLine(page("p01-A").text);
      const r = await room.sit(
        day(1),
        [
          { pieces: [`recall: ${title}\n`], stop_type: "limit" },
          REACH,
          lookFor(title),
          rest("x"),
        ],
        {
          example_pages: "off",
          ...WITH_LOOKUP,
        },
      );
      expect(r.opening).not.toContain(title);
      expect(r.opening).not.toContain("an example page written by the readers");
      const recall = recallsOf(r)[0] as Entry;
      expect(
        hashesOf(recall).includes(exampleEntry(r.entries, "p01-A").hash),
      ).toBe(false);
      expect(lookupsOf(r)).toHaveLength(0);
      expect(r.run["example_pages"]).toBeUndefined();
      // Under off, as today, the shared page is the ordinary shelf's: named, and within reach of recall:.
      expect(renderIndex(r.entries, day(1))).toContain(
        " · Example pages on the shelf, and how to tell them\n",
      );
      const shared = await room.sit(day(2), [
        {
          pieces: [
            "recall: Example pages on the shelf, and how to tell them\n",
          ],
          stop_type: "limit",
        },
        REACH,
        rest("x"),
      ]);
      expect(String(fields(recallsOf(shared)[0] as Entry)["text"])).toContain(
        `\n${SHARED_LINE}\n`,
      );
    });
  });
});
