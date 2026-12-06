import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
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
  FACT_REWRITE_NOT_TAKEN_UP,
  FACT_REWRITTEN,
  FACT_TAKEN_UP,
  RESET_LINE,
} from "../src/scaffolds/emp6/facts.ts";
import { INTERFACE_HEADER_V5 } from "../src/scaffolds/emp6/interface.ts";
import { MODES, ORIGINAL_HEADERS } from "../src/scaffolds/emp6/index.ts";
import {
  HAND_OVER,
  RETURN_LINE,
  SPEAKERS,
} from "../src/scaffolds/emp6/markers.ts";
import { MM_EDIT, SLOT_MARKER } from "../src/scaffolds/emp6/mm.ts";
import {
  ATTRIBUTION_LETTER,
  ATTRIBUTION_OWN,
  ATTRIBUTION_SHELF,
  ATTRIBUTION_TYPED,
  MINDFUL_NEEDS_PAGE,
  TOOL_UNANSWERED,
} from "../src/scaffolds/emp6/tools.ts";
import {
  headerInForce,
  recordDecision,
  registerOriginal,
  resetHeader,
  writeInterfaceHeader,
} from "../src/runner/emp6-headers.ts";
import { Emp6Writer } from "../src/runner/emp6-record.ts";
import {
  catalogueEntries,
  namedRecall,
  pickShelfEntry,
  recallPool,
  renderOpening,
  renderRecallReturn,
  renderShelf,
} from "../src/runner/emp6-stores.ts";
import { landChatEnvelope } from "../src/runner/kaya-chat.ts";
import {
  attributionOf,
  seenHashes,
  shelfSourceOf,
} from "../src/runner/kaya-pages.ts";
import {
  gatherRequests,
  parseReachLine,
  speakReachedWaysDetailed,
} from "../src/runner/kaya-reach.ts";
import {
  completedToolLine,
  runSitting,
  type Meta,
  type SittingDeps,
  type SittingOptions,
  type SittingSampler,
} from "../src/runner/kaya-session.ts";
import { landMetacognitionShelf } from "../src/runner/kaya-shelf.ts";
import {
  SittingWriter,
  type SittingConfig,
} from "../src/runner/kaya-writer.ts";
import { fields, KEYS } from "./emp6-day-helpers.ts";

const LANE = "e".repeat(64);
const NESTED_STOP = "\nreach:";

/** A sampler for reaches: pass text by mode, a hand-over name when asked, a rewritten page for MM. */
class ReachScript {
  readonly prompts: string[] = [];
  constructor(
    private readonly script: {
      readonly pass?: (mode: string, prompt: string) => CompletionResponse;
      readonly handOver?: string;
      readonly rewrite?: string;
    },
  ) {}
  complete(request: CompletionRequest): Promise<CompletionResponse> {
    const prompt = String(request.prompt);
    this.prompts.push(prompt);
    if (prompt.endsWith(NESTED_STOP)) {
      return Promise.resolve({
        content: ` ${this.script.handOver ?? "skeptical"}`,
        stop: true,
        stop_type: "word",
      });
    }
    if (prompt.startsWith("Pages of Method")) {
      return Promise.resolve({
        content: this.script.rewrite ?? "",
        stop: true,
        stop_type: "word",
      });
    }
    const mode =
      MODES.find((m) => prompt.includes(ORIGINAL_HEADERS[m].head)) ??
      "rationalist";
    return Promise.resolve(
      this.script.pass?.(mode, prompt) ?? {
        content: `${mode} spoke.`,
        stop: true,
        stop_type: "eos",
      },
    );
  }
  tokenize(content: string): Promise<readonly number[]> {
    return Promise.resolve(
      Array.from({ length: Math.ceil(content.length / 4) }, (_, i) => i),
    );
  }
}

async function withRecord(
  body: (ctx: {
    store: RecordStore;
    writer: Emp6Writer;
    dir: string;
  }) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "kaya-tools-"));
  try {
    const store = await RecordStore.open(
      join(dir, "record.ndjson"),
      () => "2026-09-18T10:00:00.000Z",
    );
    const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
    await writeInterfaceHeader(writer, {
      author: "director",
      text: INTERFACE_HEADER_V5.text,
    });
    for (const mode of MODES)
      await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
    await body({ store, writer, dir });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("reach lines: a way, a subject, the mindful way", () => {
  test("parsing: a way alone, a way with a subject, mindful with a page, an unknown name", () => {
    expect(parseReachLine("reach: skeptical")).toMatchObject({
      name: "skeptical",
      mode: "skeptical",
      mindful: false,
    });
    expect(
      parseReachLine("reach: skeptical: the shelf's claim about confidence"),
    ).toMatchObject({
      mode: "skeptical",
      subject: "the shelf's claim about confidence",
    });
    expect(parseReachLine("reach: mindful: abductive")).toMatchObject({
      mindful: true,
      subject: "abductive",
      mode: undefined,
    });
    expect(parseReachLine("reach: oracle")).toMatchObject({
      name: "oracle",
      mode: undefined,
      mindful: false,
    });
    expect(parseReachLine("recall: something")).toBeUndefined();
    expect(
      gatherRequests("a line\nreach: empiricist\nreach: skeptical: why").map(
        (r) => r.name,
      ),
    ).toEqual(["empiricist", "skeptical"]);
  });

  test("a subject after the second colon is what the way thinks about; without one, the page so far", async () => {
    await withRecord(async ({ store }) => {
      const client = new ReachScript({});
      const page =
        "the whole earlier writing\nreach: skeptical: only this sentence";
      const out = await speakReachedWaysDetailed(
        { client, entries: () => store.entries() },
        page,
      );
      expect(out.passes).toHaveLength(1);
      expect(client.prompts[0]).toContain("only this sentence");
      expect(client.prompts[0]).not.toContain("the whole earlier writing");
      expect(out.passes[0]?.subject_sha256).toBe(
        sha256Hex("only this sentence"),
      );
      const bare = await speakReachedWaysDetailed(
        { client, entries: () => store.entries() },
        "the whole earlier writing\nreach: skeptical",
      );
      expect(client.prompts[client.prompts.length - 1]).toContain(
        "the whole earlier writing",
      );
      expect(bare.joined.endsWith(`${RETURN_LINE}\n`)).toBe(true);
      expect(bare.joined).toContain(SPEAKERS.skeptical);
    });
  });

  test("a way that names another at its end hands its words on in a fresh turn; nothing bounds the chain", async () => {
    await withRecord(async ({ store }) => {
      // Six ways in a row end by naming another; the seventh ends by itself. The harness stops
      // nothing before that (the Director, 2026-09-18: "no arbitrary bs"); the old bound was three.
      let spoken = 0;
      const client = new ReachScript({
        pass: (mode) => {
          spoken += 1;
          return spoken <= 6
            ? {
                content: `${mode} said this.`,
                stop: true,
                stop_type: "word",
                stopping_word: NESTED_STOP,
              }
            : { content: `${mode} said this.`, stop: true, stop_type: "eos" };
        },
        handOver: "empiricist",
      });
      const out = await speakReachedWaysDetailed(
        { client, entries: () => store.entries() },
        "a question\nreach: rationalist",
      );
      expect(out.passes.map((p) => p.mode)).toEqual([
        "rationalist",
        ...Array(6).fill("empiricist"),
      ]);
      expect(out.passes.map((p) => p.hop)).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect(out.passes[0]?.handed_to).toBe("empiricist");
      expect(out.passes.length).toBe(7);
      // The second way heard the first: its subject carries the first's words.
      const secondPrompt = client.prompts.find(
        (p, i) => i > 0 && p.includes(ORIGINAL_HEADERS.empiricist.head),
      );
      expect(secondPrompt).toContain("rationalist said this.");
      expect(out.joined.split(SPEAKERS.empiricist).length - 1).toBe(6);
    });
  });

  test("the mindful way rewrites a page of method through the rules, and the outcome is a fact line on the page", async () => {
    await withRecord(async ({ store, writer }) => {
      const ok = new ReachScript({
        rewrite: `Case Notes\n\nCase 9. ${SLOT_MARKER}\n\nA rewritten cue.\n\nSupposition.`,
      });
      const deps = {
        client: ok,
        entries: () => store.entries(),
        writer,
        bound: { bytes: 4096 } as const,
      };
      const accepted = await speakReachedWaysDetailed(
        deps,
        "the page\nreach: mindful: abductive",
      );
      expect(accepted.mindful).toHaveLength(1);
      expect(accepted.mindful[0]?.outcome.status).toBe("accepted");
      expect(accepted.joined).toContain(
        fill(FACT_REWRITTEN, { mode: "abductive" }),
      );
      expect(ok.prompts[0]?.startsWith(MM_EDIT.template.slice(0, 16))).toBe(
        true,
      );
      // The gate: a rewrite that passed the rules is kept but does not stand until the director keeps it.
      const next = new ReachScript({});
      await speakReachedWaysDetailed(
        { client: next, entries: () => store.entries() },
        "x\nreach: abductive",
      );
      expect(next.prompts[0]).not.toContain("A rewritten cue.");
      expect(headerInForce(store.entries(), "abductive").version).toBe(1);
      expect(
        headerInForce(store.entries(), "abductive").pending.map(
          (v) => v.version,
        ),
      ).toEqual([2]);
      await recordDecision(writer, {
        mode: "abductive",
        version: 2,
        decision: "keep",
        author: "director",
        reason: "reads as case notes still",
      });
      expect(headerInForce(store.entries(), "abductive").version).toBe(2);
      const kept = new ReachScript({});
      await speakReachedWaysDetailed(
        { client: kept, entries: () => store.entries() },
        "x\nreach: abductive",
      );
      expect(kept.prompts[0]).toContain("A rewritten cue.");
      // The week says it was taken up; the reason stays in the record, never on a page.
      const week = renderOpening("", store.entries(), "2026-09-19");
      expect(week).toContain(fill(FACT_TAKEN_UP, { mode: "abductive" }));
      expect(week).not.toContain("reads as case notes still");
      // Correcting restores the earlier version, with its fact line; the rewrite stays in the record.
      const reset = await resetHeader(writer, {
        mode: "abductive",
        toVersion: 1,
        author: "director",
        factLine: (n) => fill(RESET_LINE, { mode: "abductive", n: String(n) }),
        reason: "the rewrite drifted from the way",
      });
      expect(reset.status).toBe("accepted");
      expect(headerInForce(store.entries(), "abductive").version).toBe(3);
      const restored = new ReachScript({});
      await speakReachedWaysDetailed(
        { client: restored, entries: () => store.entries() },
        "x\nreach: abductive",
      );
      expect(restored.prompts[0]).not.toContain("A rewritten cue.");
      expect(
        store
          .entries()
          .some(
            (e) =>
              (e.body as { reason?: string }).reason ===
              "the rewrite drifted from the way",
          ),
      ).toBe(true);
      // A rewrite carrying a walled word is refused and recorded, and the page says so.
      const bad = new ReachScript({
        rewrite: `Case Notes\n\nCase 9. ${SLOT_MARKER}\n\nYou must.\n\nSupposition.`,
      });
      const refused = await speakReachedWaysDetailed(
        { ...deps, client: bad },
        "the page\nreach: mindful: abductive",
      );
      expect(refused.mindful[0]?.outcome.status).toBe("refused");
      expect(refused.joined).toContain(
        fill(FACT_REWRITE_NOT_TAKEN_UP, { mode: "abductive" }),
      );
      // Without a page named, the harness says which pages there are.
      const none = await speakReachedWaysDetailed(
        deps,
        "the page\nreach: mindful",
      );
      expect(none.joined).toContain(MINDFUL_NEEDS_PAGE);
      expect(none.mindful).toHaveLength(0);
      // The public header is not the mindful way's: it is not a page name.
      const iface = await speakReachedWaysDetailed(
        deps,
        "the page\nreach: mindful: interface",
      );
      expect(iface.joined).toContain(MINDFUL_NEEDS_PAGE);
    });
  });
});

describe("recall: only what has stood in this room, each part under its attribution", () => {
  const CONFIG: SittingConfig = {
    typist: "Grok",
    ctx: 8192,
    burst: 256,
    sampler: { temperature: 0.8, top_k: 40, top_p: 0.95 },
    n_keep: 300,
    room: {
      version: "emp6-room/4",
      template_sha256: "a".repeat(64),
      filled_sha256: "b".repeat(64),
    },
    interface: {
      version: INTERFACE_HEADER_V5.version,
      sha256: sha256Hex(INTERFACE_HEADER_V5.text),
    },
    model: { url: "fixture" },
    chat: "none",
    started_at: "2026-09-18T10:00:00.000Z",
    opening: { mirror: [] },
    bound: { bytes: 4096 },
  };
  const META = { pieces: 1, prompt_sha256: "c".repeat(64) };

  test("a shelf piece never shown does not come back; once shown in an opening it does, attributed", async () => {
    await withRecord(async ({ store, writer }) => {
      await landMetacognitionShelf(store, KEYS.privateKey, [
        {
          title: "Granite",
          text: "Granite is a rock that holds.\nMore on granite.",
          source: "a note by the desk lead, 2026-09-18",
        },
        {
          title: "Basalt",
          text: "Basalt is another rock entirely.\nMore on basalt.",
          source: "a note by the desk lead, 2026-09-18",
        },
      ]);
      const entries = store.entries();
      const granite = entries.find(
        (e) => fields(e)["type"] === "SHELF",
      ) as Entry;
      expect(seenHashes(entries).has(granite.hash)).toBe(false);
      expect(
        recallPool(entries).some((e) => fields(e)["type"] === "SHELF"),
      ).toBe(false);
      expect(
        catalogueEntries(entries).some((e) => fields(e)["type"] === "SHELF"),
      ).toBe(false);
      // A sitting opens with the granite passage on its page.
      const picked = pickShelfEntry(entries, "granite cliff");
      expect(picked?.entry.hash).toBe(granite.hash);
      expect(picked?.attribution).toBe(
        fill(ATTRIBUTION_SHELF, {
          source: "a note by the desk lead, 2026-09-18",
        }),
      );
      expect(renderShelf(picked)).toContain(
        `${picked?.attribution}\nGranite is a rock that holds.`,
      );
      const sitting = new SittingWriter(
        store,
        KEYS.privateKey,
        writer,
        1,
        "Grok",
      );
      await sitting.open({
        ...CONFIG,
        opening: { shelf: granite.hash, mirror: [] },
      });
      await sitting.burst("My own line about rock.\n", META);
      await sitting.close("sleep");
      const after = store.entries();
      expect(seenHashes(after).has(granite.hash)).toBe(true);
      expect(recallPool(after).some((e) => e.hash === granite.hash)).toBe(true);
      expect(catalogueEntries(after).some((e) => e.hash === granite.hash)).toBe(
        true,
      );
      const basalt = after.find(
        (e) =>
          fields(e)["type"] === "SHELF" &&
          String(fields(e)["text"]).startsWith("Basalt"),
      ) as Entry;
      expect(recallPool(after).some((e) => e.hash === basalt.hash)).toBe(false);
      const hits = namedRecall(recallPool(after), "rock", 3);
      expect([...hits.map((h) => h.attribution)].sort()).toEqual(
        [
          fill(ATTRIBUTION_OWN, {
            date: after[after.length - 2]!.ts.slice(0, 10),
          }),
          fill(ATTRIBUTION_SHELF, {
            source: "a note by the desk lead, 2026-09-18",
          }),
        ].sort(),
      );
      const rendered = renderRecallReturn("rock", hits);
      expect(rendered).toContain("[the writer's own words, from the page of");
      expect(rendered).toContain(
        "[from the shelf: a note by the desk lead, 2026-09-18; not the writer's]",
      );
      expect(rendered).not.toMatch(/[0-9a-f]{16} · /);
    });
  });

  test("a letter that arrived comes back whole under its sender; a typed line under the typist; a legacy shelf piece under the registry", async () => {
    await withRecord(async ({ store, writer }) => {
      const letter = await landChatEnvelope(store, KEYS.privateKey, {
        kind: "dm",
        from: "fable",
        body: "the cliff holds.",
      });
      const sitting = new SittingWriter(
        store,
        KEYS.privateKey,
        writer,
        1,
        "Grok",
      );
      await sitting.open(CONFIG);
      const typed = await sitting.typed("a typed line about the cliff");
      await sitting.burst("words\n", META);
      await sitting.close("sleep");
      const pool = recallPool(store.entries());
      expect(pool.some((e) => e.hash === letter.hash)).toBe(true);
      expect(attributionOf(letter)).toBe(
        fill(ATTRIBUTION_LETTER, {
          who: "fable",
          date: letter.ts.slice(0, 10),
        }),
      );
      expect(attributionOf(typed)).toBe(
        fill(ATTRIBUTION_TYPED, { who: "Grok", date: typed.ts.slice(0, 10) }),
      );
      // The three 2026-09-15 shelf pieces are attributed by the digest each derives from.
      const legacy = {
        ...letter,
        derived_from: [
          "840e6479f36453935e375f2bce0698c0a33965c884d46e7cd7d0b9df593df4b6",
        ],
        body: { type: "SHELF", text: "x" },
      } as Entry;
      expect(shelfSourceOf(legacy)).toContain("The Metacognition Corpus");
      expect(shelfSourceOf(legacy)).toContain("2026-09-06");
      const unknown = { ...legacy, derived_from: ["f".repeat(64)] } as Entry;
      expect(shelfSourceOf(unknown)).toContain("its author is not recorded");
    });
  });
});

describe("the tool lines in a sitting: end:, work:, recreation:", () => {
  type Scripted = {
    readonly pieces: readonly string[];
    readonly stop_type?: "eos" | "word" | "limit";
    readonly stopping_word?: string;
  };
  class ScriptSampler implements SittingSampler {
    private cursor = 0;
    readonly slots: string[] = [];
    constructor(private readonly script: readonly Scripted[]) {}
    async *stream(
      _body: Record<string, unknown>,
      signal?: AbortSignal,
    ): AsyncGenerator<StreamedPiece> {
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
    slot(
      action: "save" | "restore",
      filename: string,
    ): Promise<Record<string, unknown>> {
      this.slots.push(`${action}:${filename}`);
      return Promise.resolve({});
    }
    props(): Promise<Record<string, unknown> | undefined> {
      return Promise.resolve({ default_generation_settings: { n_ctx: 8192 } });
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
  const LOOK: Scripted = { pieces: ["recall: cliff\n"], stop_type: "limit" };
  const REACH: Scripted = {
    pieces: ["reach: empiricist\n", `${HAND_OVER}\n`],
    stop_type: "limit",
  };

  async function sit(script: readonly Scripted[], typed: readonly string[]) {
    const dir = await mkdtemp(join(tmpdir(), "kaya-tools-sit-"));
    const store = await RecordStore.open(join(dir, "record.ndjson"));
    const queue = [...typed];
    let meta: Meta | undefined;
    const sampler = new ScriptSampler(script);
    const deps: SittingDeps = {
      sampler,
      store,
      signer: KEYS.privateKey,
      laneHash: LANE,
      readLine: () =>
        Promise.resolve(queue.length > 0 ? queue.shift() : undefined),
      out: () => undefined,
      mercy: new AbortController().signal,
      now: () => new Date("2026-09-18T10:00:00.000Z"),
      meta: {
        read: () => Promise.resolve(meta),
        write: (m) => ((meta = m), Promise.resolve()),
      },
      model: { url: "fixture" },
      shelf: [],
    };
    try {
      return {
        outcome: await runSitting(deps, OPTIONS),
        entries: store.entries(),
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  test("end: written by the writer ends the page as its own ending; typed by the typist it is a closing from outside", async () => {
    const own = await sit(
      [
        LOOK,
        REACH,
        {
          pieces: ["Enough for today."],
          stop_type: "word",
          stopping_word: "\nend:",
        },
      ],
      [],
    );
    expect(fields(own.outcome.stop)["class"]).toBe("sleep");
    const part = own.entries.filter(
      (e) => fields(e)["class"] === "SELF: normal-mode",
    )[2] as Entry;
    expect(fields(part)["stopping_word"]).toBe("\nend:");
    const typed = await sit(
      [LOOK, REACH, { pieces: ["Words."], stop_type: "limit" }],
      ["end: now"],
    );
    expect(fields(typed.outcome.stop)["cap_class"]).toBe("closed_by_typist");
  });

  test("work: and recreation: come back unanswered, on the page and in the record, whoever wrote them", async () => {
    const r = await sit(
      [
        LOOK,
        REACH,
        {
          pieces: ["I would like to.\n", "work: on the cliff\n", "more"],
          stop_type: "limit",
        },
        { pieces: [" Rest."], stop_type: "eos" },
      ],
      ["recreation: a walk", ""],
    );
    const returns = r.entries.filter(
      (e) => fields(e)["type"] === "TOOL_RETURN",
    );
    // The typist's recreation: line came first (before the writer's next burst), then the writer's work: line.
    expect(returns.map((e) => fields(e)["tool"])).toEqual([
      "recreation:",
      "work:",
    ]);
    expect(r.outcome.page).toContain(
      `${fill(TOOL_UNANSWERED, { tool: "work:" })}\n`,
    );
    expect(r.outcome.page).toContain("⟦Grok: recreation: a walk⟧");
    expect(r.outcome.page).toContain(
      fill(TOOL_UNANSWERED, { tool: "recreation:" }),
    );
    expect(fields(r.outcome.stop)["class"]).toBe("sleep");
    expect(completedToolLine("x\nwork: on it\n")).toEqual({
      tool: "work:",
      line: "work: on it",
    });
    expect(completedToolLine("x\nwork: on it")).toBeUndefined();
  });
});
