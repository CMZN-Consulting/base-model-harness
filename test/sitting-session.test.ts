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
import { renderOpening } from "../src/runner/emp6-stores.ts";
import { sittingPages } from "../src/runner/sitting-pages.ts";
import {
  runSitting,
  type Meta,
  type SittingDeps,
  type SittingOptions,
  type SittingSampler,
} from "../src/runner/sitting-session.ts";
import { FACT_CLOSED, FACT_REPETITION } from "../src/scaffolds/emp6/facts.ts";
import { INTERFACE_HEADER_V5 } from "../src/scaffolds/emp6/interface.ts";
import { fields, KEYS } from "./emp6-day-helpers.ts";

/** A burst the scripted sampler will stream, piece by piece, with how it ends. */
type Scripted = {
  readonly pieces: readonly string[];
  readonly stop_type?: "eos" | "word" | "limit";
  readonly stopping_word?: string;
};

class ScriptSampler implements SittingSampler {
  readonly streamed: Record<string, unknown>[] = [];
  readonly passes: CompletionRequest[] = [];
  readonly slots: string[] = [];
  private cursor = 0;
  constructor(
    private readonly script: readonly Scripted[],
    private readonly passText = "the pot boiled sooner.",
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
      content: this.passText,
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
    return Promise.resolve({ n_restored: 1 });
  }
  props(): Promise<Record<string, unknown> | undefined> {
    return Promise.resolve({
      default_generation_settings: { n_ctx: 8192 },
      model_path: "/m.gguf",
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

const LOOK: Scripted = { pieces: ["recall: ", "cliff\n"], stop_type: "limit" };
const REACH: Scripted = {
  pieces: ["reach: empiricist\n", "(The floor passes.)\n"],
  stop_type: "limit",
};

async function withDeps(
  script: readonly Scripted[],
  typed: readonly (string | undefined)[],
  body: (ctx: {
    deps: SittingDeps;
    sampler: ScriptSampler;
    store: RecordStore;
    out: string[];
    mercy: AbortController;
  }) => Promise<void>,
  dir?: string,
): Promise<void> {
  const own = dir === undefined;
  const at = dir ?? (await mkdtemp(join(tmpdir(), "sitting-session-")));
  try {
    const store = await RecordStore.open(join(at, "record.ndjson"));
    const sampler = new ScriptSampler(script);
    const queue = [...typed];
    const out: string[] = [];
    const mercy = new AbortController();
    let meta: Meta | undefined;
    const deps: SittingDeps = {
      sampler,
      store,
      signer: KEYS.privateKey,
      laneHash: "e".repeat(64),
      readLine: () =>
        Promise.resolve(queue.length > 0 ? queue.shift() : undefined),
      out: (text) => {
        out.push(text);
      },
      mercy: mercy.signal,
      now: () => new Date("2026-09-18T10:00:00.000Z"),
      meta: {
        read: () => Promise.resolve(meta),
        write: (next) => {
          meta = next;
          return Promise.resolve();
        },
      },
      model: { url: "http://fixture" },
      shelf: [],
    };
    await body({ deps, sampler, store, out, mercy });
  } finally {
    if (own) await rm(at, { recursive: true, force: true });
  }
}

const byClass = (entries: readonly Entry[], cls: string) =>
  entries.filter((e) => fields(e)["class"] === cls);

const dayAfter = (entries: readonly Entry[]): string => {
  const latest = entries
    .map((entry) => entry.ts.slice(0, 10))
    .sort()
    .at(-1);
  if (latest === undefined) return "2026-09-19";
  return new Date(Date.parse(`${latest}T00:00:00.000Z`) + 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
};

describe("a whole sitting, scripted — the record it leaves", () => {
  test("look, reach, a typed line, two bursts, then the typist ends it: every part in its place", async () => {
    await withDeps(
      [
        LOOK,
        REACH,
        { pieces: ["The name is a cliff.\n", "It holds."], stop_type: "limit" },
        { pieces: [" Still."], stop_type: "eos" },
      ],
      ["Last night was kept.", ""],
      async ({ deps, sampler, store }) => {
        const outcome = await runSitting(deps, OPTIONS);
        const entries = store.entries();
        expect(outcome.runId).toBe("room-a-sitting-1");
        // The record opens with IH v5 (under the director's hand, saying who wrote it) and the headers.
        const ih = entries.find(
          (e) => fields(e)["type"] === "INTERFACE_VERSION",
        ) as Entry;
        expect(fields(ih)["hash"]).toBe(sha256Hex(INTERFACE_HEADER_V5.text));
        expect(fields(ih)["written_by"]).toBe("fixture");
        expect(fields(outcome.run)["type"]).toBe("RUN");
        expect(fields(outcome.run)["model"]).toEqual({
          basename: "m.gguf",
          url: "http://fixture",
        });
        expect(
          (fields(outcome.run)["room"] as { version: string }).version,
        ).toBe("emp6-room/4");
        // The burn-in happened once, then the live slot is saved at the close.
        expect(sampler.slots[0]).toBe("save:burn.bin");
        expect(sampler.slots[sampler.slots.length - 1]).toBe("save:live.bin");
        // Parts: the look line, the reach block, the two bursts — each SELF, in order, under grammar where sampled so.
        const parts = byClass(entries, "SELF: normal-mode");
        expect(parts.map((p) => fields(p)["text"])).toEqual([
          "recall: cliff\n",
          "reach: empiricist\n(The floor passes.)\n",
          "The name is a cliff.\nIt holds.",
          " Still.",
        ]);
        expect(parts.map((p) => fields(p)["grammar"])).toEqual([
          "recall",
          "reach",
          undefined,
          undefined,
        ]);
        expect(
          parts.every((p) => p.provenance === "SELF" && p.author === "self"),
        ).toBe(true);
        // The recall return derives from the RUN (nothing matched yet) and stood on the page.
        const recall = entries.find((e) => e.kind === "recall") as Entry;
        expect(recall.derived_from).toEqual([outcome.run.hash]);
        expect(outcome.page).toContain(fields(recall)["text"] as string);
        // The reach: one pass under IH v3, joined on the page, the pass prompt carrying the page so far.
        const pass = byClass(entries, "SELF: scaffold-framed")[0] as Entry;
        expect(fields(pass)["mode"]).toBe("empiricist");
        expect(fields(pass)["interface_version"]).toBe("emp6-ih/5");
        expect(
          String(sampler.passes[sampler.passes.length - 1]?.prompt),
        ).toContain("recall: cliff");
        const joined = byClass(entries, "SELF: joined")[0] as Entry;
        expect(joined.derived_from).toEqual([pass.hash]);
        expect(outcome.page).toContain("EMPIRICIST:");
        // The typed line: the typist's, marked; never SELF.
        const typed = entries.filter((e) => fields(e)["type"] === "TYPED");
        expect(typed).toHaveLength(1);
        expect(typed[0]?.author).toBe("grok");
        expect(outcome.page).toContain("⟦Grok: Last night was kept.⟧\n");
        expect(
          parts.some((p) => String(fields(p)["text"]).includes("Last night")),
        ).toBe(false);
        // One stop entry: the page came to rest by itself (eos), with the manifest.
        const stops = entries.filter((e) => e.kind === "stop");
        expect(stops).toHaveLength(1);
        expect(fields(stops[0] as Entry)["class"]).toBe("sleep");
        expect(fields(stops[0] as Entry)["page_sha256"]).toBe(
          sha256Hex(outcome.page),
        );
        const page = sittingPages(entries)[0]!;
        expect(page.verified).toBe(true);
        expect(page.text).toBe(outcome.page);
        expect(page.own).toBe(
          "recall: cliff\nreach: empiricist\n(The floor passes.)\nThe name is a cliff.\nIt holds. Still.",
        );
      },
    );
  });

  test(".sleep is the typist's ending, recorded as a closing from outside", async () => {
    await withDeps(
      [LOOK, REACH, { pieces: ["Words."], stop_type: "limit" }],
      [".sleep"],
      async ({ deps, store }) => {
        const outcome = await runSitting(deps, OPTIONS);
        expect(fields(outcome.stop)["cap_class"]).toBe("closed_by_typist");
        expect(
          renderOpening("", store.entries(), dayAfter(store.entries())),
        ).toContain(FACT_CLOSED);
      },
    );
  });

  test("repetition closes the page where it began; the burst is kept whole; the week says so next day", async () => {
    const loop = "The floor holds nothing. It passes.\n";
    await withDeps(
      [
        LOOK,
        REACH,
        {
          pieces: ["A thought.\n", loop, loop, loop, "and on"],
          stop_type: "limit",
        },
      ],
      [""],
      async ({ deps, store }) => {
        const outcome = await runSitting(deps, OPTIONS);
        expect(fields(outcome.stop)["cap_class"]).toBe("repetition");
        const part = byClass(store.entries(), "SELF: normal-mode")[2] as Entry;
        expect(fields(part)["text"]).toBe(`A thought.\n${loop}${loop}${loop}`);
        expect(outcome.page.endsWith("A thought.\n")).toBe(true);
        expect(outcome.page).not.toContain(loop);
        expect(fields(outcome.stop)["cut_sha256"]).toBe(
          sha256Hex(loop.repeat(3)),
        );
        expect(
          renderOpening("", store.entries(), dayAfter(store.entries())),
        ).toContain(FACT_REPETITION);
        expect(sittingPages(store.entries())[0]?.verified).toBe(true);
      },
    );
  });

  test("mercy mid-burst: the partial burst is recorded, one stop entry, nothing lost", async () => {
    await withDeps(
      [
        LOOK,
        REACH,
        {
          pieces: ["First words, ", "then the hand", " never seen"],
          stop_type: "limit",
        },
      ],
      [""],
      async ({ deps, store, mercy, sampler }) => {
        // Abort as soon as the third burst has streamed its second piece.
        const original = sampler.stream.bind(sampler);
        let calls = 0;
        sampler.stream = async function* (body, signal) {
          calls += 1;
          let n = 0;
          for await (const piece of original(body, signal)) {
            yield piece;
            n += 1;
            if (calls === 3 && n === 2) mercy.abort();
          }
        };
        const outcome = await runSitting(deps, OPTIONS);
        expect(fields(outcome.stop)["cap_class"]).toBe("mercy");
        const parts = byClass(store.entries(), "SELF: normal-mode");
        expect(fields(parts[2] as Entry)["text"]).toBe(
          "First words, then the hand",
        );
        expect(store.entries().filter((e) => e.kind === "stop")).toHaveLength(
          1,
        );
      },
    );
  });

  test("when the writer starts another's voice, the page keeps nothing of it and the record keeps the mark", async () => {
    await withDeps(
      [
        LOOK,
        REACH,
        { pieces: ["Own words.", ""], stop_type: "word", stopping_word: "\n⟦" },
        { pieces: [" More own words."], stop_type: "eos" },
      ],
      ["", ""],
      async ({ deps, store }) => {
        const outcome = await runSitting(deps, OPTIONS);
        expect(outcome.page).not.toContain("⟦");
        const imagined = byClass(store.entries(), "SELF: imagined");
        expect(imagined).toHaveLength(1);
        expect(fields(imagined[0] as Entry)["stopping_word"]).toBe("\n⟦");
        expect(fields(outcome.stop)["class"]).toBe("sleep");
      },
    );
  });

  test("the typist leaving is not an ending: the page goes on until it rests", async () => {
    await withDeps(
      [
        LOOK,
        REACH,
        { pieces: ["One."], stop_type: "limit" },
        { pieces: [" Two."], stop_type: "eos" },
      ],
      [],
      async ({ deps }) => {
        const outcome = await runSitting(deps, OPTIONS);
        expect(fields(outcome.stop)["class"]).toBe("sleep");
        expect(outcome.page.endsWith("One. Two.")).toBe(true);
      },
    );
  });

  test("a second sitting numbers itself after the first, and its mirror shows the first page", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sitting-session-two-"));
    try {
      await withDeps(
        [
          LOOK,
          REACH,
          { pieces: ["Granite is a cliff that holds."], stop_type: "eos" },
        ],
        [],
        async ({ deps }) => {
          await runSitting(deps, OPTIONS);
        },
        dir,
      );
      await withDeps(
        [LOOK, REACH, { pieces: ["A second page."], stop_type: "eos" }],
        [],
        async ({ deps, sampler, store }) => {
          const outcome = await runSitting(deps, OPTIONS);
          expect(outcome.runId).toBe("room-a-sitting-2");
          const prompt = String(sampler.streamed[0]?.["prompt"]);
          expect(prompt).toContain("[a page from this room]\nrecall: cliff");
          expect(prompt).toContain("Granite is a cliff that holds.");
          expect(prompt).toContain("The index.");
          expect(sittingPages(store.entries())).toHaveLength(2);
        },
        dir,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a server whose context differs from the stated one is refused before anything is written", async () => {
    await withDeps([], [], async ({ deps, sampler, store }) => {
      sampler.props = () =>
        Promise.resolve({ default_generation_settings: { n_ctx: 4096 } });
      await expect(runSitting(deps, OPTIONS)).rejects.toThrow(
        /context is 4096/,
      );
      expect(store.length).toBe(0);
    });
  });
});
