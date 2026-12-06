import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fill } from "../src/scaffolds/emp5/frame.ts";
import type { Entry } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import { runDay, type DayConfig } from "../src/runner/emp6-day.ts";
import {
  currentHeader,
  proposeEdit,
  registerOriginal,
  resetHeader,
  writeInterfaceHeader,
} from "../src/runner/emp6-headers.ts";
import { Emp6Writer } from "../src/runner/emp6-record.ts";
import {
  assemblyEligible,
  buildIndex,
  catalogueEntries,
  curateMirror,
  dailyView,
  eagerShelf,
  keptHashes,
  namedRecall,
  recordKeep,
  renderIndex,
  renderOpening,
  renderSitting,
  runSleep,
  titleOf,
  weekEvents,
} from "../src/runner/emp6-stores.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
  LlamaClient,
  StopType,
} from "../src/sampler/llama-client.ts";
import {
  FACT_BROKE,
  FACT_CLOSED,
  FACT_HIDDEN_TEXT,
  FACT_REWRITE_NOT_TAKEN_UP,
  FACT_REWRITTEN,
  RESET_LINE,
} from "../src/scaffolds/emp6/facts.ts";
import {
  INTERFACE_HEADER_V1,
  MODES,
  ORIGINAL_HEADERS,
} from "../src/scaffolds/emp6/index.ts";
import { INDEX_FULL_MAX, ROOM_LETTER } from "../src/scaffolds/emp6/room.ts";
import { CLASS_NORMAL_MODE } from "../src/runner/emp6-day.ts";
import { EMP6 } from "../src/runner/emp6-record.ts";
import { sha256Hex } from "../src/record/canonical.ts";
import { landChatEnvelope } from "../src/runner/sitting-chat.ts";
import { HAND_OVER } from "../src/scaffolds/emp6/markers.ts";
import { MM_DUMP, SLOT_MARKER } from "../src/scaffolds/emp6/mm.ts";
import {
  DAY_HEADING,
  TODAY_HEADING,
  WEEK_END,
  WEEK_HEADING,
} from "../src/scaffolds/emp6/morning.ts";
import { EMP6_RULINGS, fields, KEYS } from "./emp6-day-helpers.ts";

const IH = INTERFACE_HEADER_V1.text;
const LANE = "e".repeat(64);
const DAY_MS = 24 * 3600 * 1000;
const factLine = (mode: string) => (n: number) =>
  fill(RESET_LINE, { mode, n: String(n) });

/** A record whose clock the test moves: `at(date)` sets the timestamp of the next entries. */
async function withDatedRecord(
  body: (ctx: {
    store: RecordStore;
    writer: Emp6Writer;
    at: (iso: string) => void;
  }) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "emp6-stores-"));
  let now = "2026-09-01T09:00:00.000Z";
  try {
    const store = await RecordStore.open(join(dir, "record.ndjson"), () => now);
    const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
    await writeInterfaceHeader(writer, { author: "director", text: IH });
    for (const mode of MODES)
      await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
    await body({ store, writer, at: (iso) => (now = iso) });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type Reply = {
  readonly content: string;
  readonly stop_type: StopType;
  readonly stopping_word?: string;
};

class ScriptClient implements LlamaClient {
  readonly requests: CompletionRequest[] = [];
  constructor(private readonly replies: (prompt: string) => Reply) {}
  complete(request: CompletionRequest): Promise<CompletionResponse> {
    this.requests.push(request);
    const reply = this.replies(String(request.prompt));
    return Promise.resolve({
      stop: true,
      tokens_predicted: reply.content.length,
      ...reply,
    });
  }
  tokenize(content: string): Promise<readonly number[]> {
    return Promise.resolve([...content].map((c) => c.codePointAt(0) ?? 0));
  }
  health(): Promise<Health> {
    return Promise.resolve({ status: "ok" });
  }
}

const dayConfig = (
  store: RecordStore,
  today: string,
  overrides: Partial<DayConfig> = {},
): DayConfig => ({
  lane: "EXPERIMENT",
  laneHash: LANE,
  interfaceText: IH,
  opening: renderOpening(IH, store.entries(), today),
  content: "Why do leaves fall?",
  sampler: {
    temperature: 1,
    top_k: 0,
    top_p: 1,
    min_p: 0,
    repeat_penalty: 1,
    seed: 1,
  },
  ctx: 200_000,
  bounds: { maxBlocks: "none", maxRequestsPerBlock: "none" },
  dayBoundary: new Date(Date.parse(today) + DAY_MS).toISOString(),
  rulings: EMP6_RULINGS,
  ...overrides,
});

describe("EMP-6 index — exhaustive and levelled (§L.2.1–2)", () => {
  test("every entry is in the index at its date, unkept or not, titled by its first line verbatim", async () => {
    await withDatedRecord(async ({ store, writer, at }) => {
      at("2025-12-31T10:00:00.000Z");
      await writer.append({
        provenance: "SELF",
        author: "self",
        kind: "turn",
        body: {
          experiment: "EMP-6",
          run_id: "r",
          class: "SELF: normal-mode",
          text: "First line of an old page\nsecond line",
        },
      });
      at("2026-09-02T10:00:00.000Z");
      await store.append({
        provenance: "SELF",
        author: "reader",
        kind: "strip_log",
        body: { text: "stripped two zero-width joiners" },
      });
      const entries = store.entries();
      const index = buildIndex(entries);
      const lines = index.flatMap((y) =>
        y.months.flatMap((m) => m.days.flatMap((d) => d.entries)),
      );
      expect(lines.map((line) => line.hash).sort()).toEqual(
        entries.map((entry) => entry.hash).sort(),
      );
      expect(
        lines.find((line) => line.title === "First line of an old page"),
      ).toMatchObject({
        date: "2025-12-31",
        provenance_class: "SELF: normal-mode",
      });
      expect(index.map((y) => [y.year, y.count])).toEqual([
        ["2025", 1],
        ["2026", entries.length - 1],
      ]);
      expect(
        index.reduce(
          (sum, y) => sum + y.months.reduce((s, m) => s + m.count, 0),
          0,
        ),
      ).toBe(entries.length);
      expect(titleOf(entries[entries.length - 1]!)).toBe(
        "stripped two zero-width joiners",
      );
      const shelf = eagerShelf(index, "2026-09-02");
      expect(shelf.years).toEqual([
        { year: "2025", count: 1 },
        { year: "2026", count: entries.length - 1 },
      ]);
      expect(shelf.months.map((m) => m.month)).toEqual(["2026-09"]);
    });
  });
});

describe("EMP-6 keep (§L.2.3–4)", () => {
  test("keep and unkeep are the Model's, retrospective too, and each appends its own entry", async () => {
    await withDatedRecord(async ({ store, writer, at }) => {
      at("2026-09-01T10:00:00.000Z");
      const old = await writer.append({
        provenance: "SELF",
        author: "self",
        kind: "turn",
        body: {
          experiment: "EMP-6",
          run_id: "r1",
          class: "SELF: normal-mode",
          text: "an early thought",
        },
      });
      at("2026-09-22T10:00:00.000Z");
      const before = store.length;
      const kept = await recordKeep(writer, {
        runId: "r9",
        target: old.hash,
        action: "keep",
      });
      expect(store.length).toBe(before + 1);
      expect(fields(kept)).toMatchObject({
        class: "SELF: keep",
        target: old.hash,
      });
      expect(kept.author).toBe("self");
      expect(keptHashes(store.entries()).has(old.hash)).toBe(true);
      const unkept = await recordKeep(writer, {
        runId: "r9",
        target: old.hash,
        action: "unkeep",
      });
      expect(fields(unkept)).toMatchObject({
        class: "SELF: unkeep",
        target: old.hash,
      });
      expect(store.length).toBe(before + 2);
      expect(keptHashes(store.entries()).has(old.hash)).toBe(false);
      expect(
        buildIndex(store.entries())
          .flatMap((y) =>
            y.months.flatMap((m) => m.days.flatMap((d) => d.entries)),
          )
          .some((line) => line.hash === old.hash),
      ).toBe(true);
      await expect(
        recordKeep(writer, {
          runId: "r9",
          target: "f".repeat(64),
          action: "keep",
        }),
      ).rejects.toThrow(/does not resolve/);
    });
  });

  test("a kept derived-over-self entry is pinned but never assembled", async () => {
    await withDatedRecord(async ({ store, writer }) => {
      const edit = await proposeEdit(writer, {
        mode: "critical",
        author: "mm",
        page: `Rewritten. ${SLOT_MARKER}\n\nCue.`,
        slotMarker: SLOT_MARKER,
        day: [],
        bound: "none",
      });
      if (edit.status !== "accepted")
        throw new Error("expected an accepted edit");
      const plain = await writer.append({
        provenance: "SELF",
        author: "self",
        kind: "turn",
        body: {
          experiment: "EMP-6",
          run_id: "r",
          class: "SELF: normal-mode",
          text: "a plain page",
        },
      });
      await recordKeep(writer, {
        runId: "r",
        target: edit.version.entry.hash,
        action: "keep",
      });
      await recordKeep(writer, {
        runId: "r",
        target: plain.hash,
        action: "keep",
      });
      expect(keptHashes(store.entries()).has(edit.version.entry.hash)).toBe(
        true,
      );
      expect(
        assemblyEligible(store.entries()).map((entry) => entry.hash),
      ).toEqual([plain.hash]);
    });
  });
});

describe("EMP-6 week — the rolling burn-in (§L.2.4)", () => {
  test("harness events read through their fact lines, external material by its first line, and nothing self-derived or the base state's own page", async () => {
    await withDatedRecord(async ({ store, writer, at }) => {
      at("2026-09-03T10:00:00.000Z");
      await writer.append({
        provenance: "SELF",
        author: "harness",
        kind: "stop",
        body: {
          experiment: "EMP-6",
          run_id: "d1",
          class: "cap",
          cap_class: "day_boundary",
        },
      });
      await writer.append({
        provenance: "SELF",
        author: "self",
        kind: "turn",
        body: {
          experiment: "EMP-6",
          run_id: "d1",
          class: "SELF: normal-mode",
          text: "the base state's own page",
        },
      });
      await proposeEdit(writer, {
        mode: "empiricist",
        author: "mm",
        page: `You must. ${SLOT_MARKER}\n\nCue.`,
        slotMarker: SLOT_MARKER,
        day: [],
        bound: "none",
      });
      await proposeEdit(writer, {
        mode: "interface" as never,
        author: "mm",
        page: "x",
        slotMarker: SLOT_MARKER,
        day: [],
        bound: "none",
      });
      at("2026-09-05T10:00:00.000Z");
      await writer.append({
        provenance: "SELF",
        author: "harness",
        kind: "stop",
        body: {
          experiment: "EMP-6",
          run_id: "d2",
          class: "cap",
          cap_class: "error",
          error: "socket closed",
        },
      });
      await proposeEdit(writer, {
        mode: "skeptical",
        author: "mm",
        page: `A new page. ${SLOT_MARKER}\n\nCue.`,
        slotMarker: SLOT_MARKER,
        day: [],
        bound: "none",
      });
      await resetHeader(writer, {
        mode: "skeptical",
        toVersion: 1,
        author: "director",
        factLine: factLine("skeptical"),
      });
      await store.append({
        provenance: "SELF",
        author: "reader",
        kind: "strip_log",
        body: { text: "raw strip detail" },
      });
      await store.append({
        provenance: "EXTERNAL_RECORD",
        derived_from: ["a".repeat(64)],
        author: "night",
        kind: "night_a",
        body: { text: "An answer came back from the night.\nwith more lines" },
      });
      await writer.append({
        provenance: "SELF",
        author: "harness",
        kind: "stop",
        body: { experiment: "EMP-6", run_id: "d2", class: "sleep" },
      });

      const week = weekEvents(store.entries(), "2026-09-08");
      expect(week.map((day) => day.date)).toEqual(["2026-09-03", "2026-09-05"]);
      expect(week[0]?.lines).toEqual([
        FACT_CLOSED,
        fill(FACT_REWRITE_NOT_TAKEN_UP, { mode: "empiricist" }),
      ]);
      expect(week[1]?.lines).toEqual([
        FACT_BROKE,
        // An accepted rewrite reaches the week as its fact line (2026-09-18); never as its text.
        fill(FACT_REWRITTEN, { mode: "skeptical" }),
        fill(RESET_LINE, { mode: "skeptical", n: "1" }),
        FACT_HIDDEN_TEXT,
        "An answer came back from the night.",
      ]);
      const all = week.flatMap((day) => day.lines).join("\n");
      for (const absent of [
        "the base state's own page",
        "socket closed",
        "raw strip detail",
        "A new page",
        "cap",
        "error",
        "sleep",
      ]) {
        expect(all).not.toContain(absent);
      }
    });
  });

  test("the burn-in holds no derived-over-self text, however much MM wrote: only the fact line of each accepted rewrite", async () => {
    await withDatedRecord(async ({ store, writer, at }) => {
      at("2026-09-04T10:00:00.000Z");
      for (const mode of MODES) {
        await proposeEdit(writer, {
          mode,
          author: "mm",
          page: `MM rewrote the ${mode} page. ${SLOT_MARKER}\n\nCue.`,
          slotMarker: SLOT_MARKER,
          day: [],
          bound: "none",
        });
      }
      // The week carries each accepted rewrite as its fact line (2026-09-18) and never its text.
      const week = weekEvents(store.entries(), "2026-09-06");
      expect(week.map((day) => day.lines)).toEqual([
        MODES.map((mode) => fill(FACT_REWRITTEN, { mode })),
      ]);
      const opening = renderOpening(IH, store.entries(), "2026-09-06");
      expect(opening).not.toContain("MM rewrote");
      expect(opening).toContain(fill(FACT_REWRITTEN, { mode: "critical" }));
    });
  });

  test("the week rolls: moving today by one day drops exactly the oldest day and takes in yesterday", async () => {
    await withDatedRecord(async ({ store, writer, at }) => {
      for (const date of [
        "2026-09-01",
        "2026-09-02",
        "2026-09-05",
        "2026-09-08",
      ]) {
        at(`${date}T10:00:00.000Z`);
        await writer.append({
          provenance: "SELF",
          author: "harness",
          kind: "stop",
          body: {
            experiment: "EMP-6",
            run_id: `d-${date}`,
            class: "cap",
            cap_class: "context_full",
          },
        });
      }
      const monday = weekEvents(store.entries(), "2026-09-08").map(
        (day) => day.date,
      );
      const tuesday = weekEvents(store.entries(), "2026-09-09").map(
        (day) => day.date,
      );
      expect(monday).toEqual(["2026-09-01", "2026-09-02", "2026-09-05"]);
      expect(tuesday).toEqual(["2026-09-02", "2026-09-05", "2026-09-08"]);
    });
  });

  test("the opening is the interface header, the week with numbered, dated days, then today's heading", async () => {
    await withDatedRecord(async ({ store, writer, at }) => {
      at("2026-09-02T08:00:00.000Z");
      await writer
        .append({
          provenance: "DERIVED",
          derived_from: [store.head()!.hash],
          author: "harness",
          kind: "experiment",
          body: { experiment: "EMP-6", type: "RUN", run_id: "emp6-day-0" },
        })
        .catch(() => undefined);
      await writer.append({
        provenance: "SELF",
        author: "harness",
        kind: "stop",
        body: {
          experiment: "EMP-6",
          run_id: "emp6-day-0",
          class: "cap",
          cap_class: "request_bound",
        },
      });
      const week = weekEvents(store.entries(), "2026-09-03");
      expect(renderOpening(IH, store.entries(), "2026-09-03")).toBe(
        IH +
          WEEK_HEADING +
          fill(DAY_HEADING, {
            n: String(week[0]!.number),
            date: "2026-09-02",
          }) +
          `${FACT_CLOSED}\n` +
          WEEK_END +
          TODAY_HEADING,
      );
    });
  });
});

describe("EMP-6 sleep and the daily store (§K.2)", () => {
  test("MM runs at sleep: the dump derives from the day, then one rewrite per mode goes through the header rules", async () => {
    await withDatedRecord(async ({ store, at }) => {
      at("2026-09-10T08:00:00.000Z");
      const base = new ScriptClient((prompt): Reply => {
        if (prompt.startsWith(IH + ORIGINAL_HEADERS.critical.head)) {
          return { content: " the critical turn", stop_type: "eos" };
        }
        return prompt.endsWith("Why do leaves fall?")
          ? {
              content: " thinking\nreach: critical",
              stop_type: "word",
              stopping_word: `\n${HAND_OVER}`,
            }
          : { content: " and so it ends.", stop_type: "eos" };
      });
      const deps = {
        client: base,
        store,
        signer: KEYS.privateKey,
        now: () => Date.parse("2026-09-10T08:00:00.000Z"),
      };
      const config = dayConfig(store, "2026-09-10T08:00:00.000Z");
      const day = await runDay(deps, config);
      expect(day.status).toBe("sleep");
      expect(day.page).toContain(" and so it ends.");
      expect(day.passes).toHaveLength(1);

      const mm = new ScriptClient((prompt) => {
        if (prompt.startsWith(MM_DUMP.template.slice(0, 13)))
          return { content: "The day went by.", stop_type: "eos" };
        if (prompt.includes("The critical page as it stands."))
          return {
            content: `A revised critical head. ${SLOT_MARKER}\n\nRevised cue.`,
            stop_type: "word",
            stopping_word: "\n(End of page.)",
          };
        if (prompt.includes("The skeptical page as it stands."))
          return {
            content: `You must doubt. ${SLOT_MARKER}\n\nCue.`,
            stop_type: "word",
            stopping_word: "\n(End of page.)",
          };
        const mode = MODES.find((m) =>
          prompt.includes(`The ${m} page as it stands.`),
        )!;
        const h = currentHeader(store.entries(), mode).header;
        return {
          content: h.head + SLOT_MARKER + h.cue,
          stop_type: "word",
          stopping_word: "\n(End of page.)",
        };
      });
      const sleep = await runSleep(
        { ...deps, client: mm },
        config,
        day,
        "none",
      );
      expect(sleep.dump.kind).toBe("consolidation");
      expect(sleep.dump.provenance).toBe("DERIVED");
      expect(fields(sleep.dump)).toMatchObject({
        class: "SELF: derived-over-self",
        type: "MM_DUMP",
        text: "The day went by.",
      });
      expect(new Set(sleep.dump.derived_from)).toEqual(
        new Set([...day.segments, ...day.passes].map((entry) => entry.hash)),
      );
      expect(String(mm.requests[0]?.prompt)).toBe(
        fill(MM_DUMP.template, { day: day.page }),
      );
      expect(sleep.edits.map((edit) => edit.status)).toEqual([
        "unchanged",
        "unchanged",
        "accepted",
        "refused",
        "unchanged",
      ]);
      expect(currentHeader(store.entries(), "critical").version).toBe(2);
      expect(currentHeader(store.entries(), "skeptical").version).toBe(1);
    });
  });

  test("MM does not run unless the day slept", async () => {
    await withDatedRecord(async ({ store, at }) => {
      at("2026-09-10T08:00:00.000Z");
      const client = new ScriptClient(() => ({
        content: " filling the page",
        stop_type: "limit",
      }));
      const deps = {
        client,
        store,
        signer: KEYS.privateKey,
        now: () => Date.parse("2026-09-10T08:00:00.000Z"),
      };
      const config = dayConfig(store, "2026-09-10T08:00:00.000Z");
      const day = await runDay(deps, config);
      expect(day.status).toBe("cap-stop");
      await expect(runSleep(deps, config, day, "none")).rejects.toThrow(
        /sleep/,
      );
    });
  });

  test("the daily store resets to the meta prompt at the next day, and the reset loses nothing from the record", async () => {
    await withDatedRecord(async ({ store, at }) => {
      at("2026-09-10T08:00:00.000Z");
      const sleeper = new ScriptClient((prompt) =>
        prompt.startsWith(MM_DUMP.template.slice(0, 13))
          ? { content: "Evening of day one.", stop_type: "eos" }
          : prompt.includes("page as it stands.")
            ? { content: "no slot", stop_type: "eos" }
            : { content: " a quiet day", stop_type: "eos" },
      );
      const deps = {
        client: sleeper,
        store,
        signer: KEYS.privateKey,
        now: () => Date.parse("2026-09-10T08:00:00.000Z"),
      };
      const day1 = await runDay(
        deps,
        dayConfig(store, "2026-09-10T08:00:00.000Z"),
      );
      const sleep1 = await runSleep(
        deps,
        dayConfig(store, "2026-09-10T08:00:00.000Z"),
        day1,
        "none",
      );
      const heightAfterSleep = store.length;
      const runId1 = fields(day1.run)["run_id"] as string;
      expect(dailyView(store.entries(), runId1)).toEqual({
        template: MM_DUMP.template,
        dump: sleep1.dump,
      });

      at("2026-09-11T08:00:00.000Z");
      const deps2 = {
        ...deps,
        now: () => Date.parse("2026-09-11T08:00:00.000Z"),
      };
      const day2 = await runDay(
        deps2,
        dayConfig(store, "2026-09-11T08:00:00.000Z"),
      );
      const runId2 = fields(day2.run)["run_id"] as string;
      expect(dailyView(store.entries(), runId2)).toEqual({
        template: MM_DUMP.template,
        dump: undefined,
      });
      expect(store.length).toBeGreaterThan(heightAfterSleep);
      expect(
        store.entries().some((entry: Entry) => entry.hash === sleep1.dump.hash),
      ).toBe(true);
      const indexed = buildIndex(store.entries()).flatMap((y) =>
        y.months.flatMap((m) => m.days.flatMap((d) => d.entries)),
      );
      expect(indexed.some((line) => line.hash === sleep1.dump.hash)).toBe(true);
      expect((await store.verify(KEYS.publicKey)).ok).toBe(true);
    });
  });
});

describe("the sitting's catalogue — names in view, bodies via recall", () => {
  test("the index lists nights, shelf passages and landed letters, not bookkeeping or recall", async () => {
    await withDatedRecord(async ({ store, writer, at }) => {
      at("2026-09-15T10:00:00.000Z");
      await writer.append({
        provenance: "SELF",
        author: "self",
        kind: "turn",
        body: {
          experiment: EMP6,
          run_id: "sitting-1",
          class: CLASS_NORMAL_MODE,
          text: "A night about granite.\nThe rest of the night.",
        },
      });
      await store.append(
        {
          provenance: "EXTERNAL_RECORD",
          derived_from: ["b".repeat(64)],
          author: "director",
          kind: "turn",
          body: { type: "SHELF", text: "A passage on the shelf.\nLonger." },
        },
        KEYS.privateKey,
      );
      await landChatEnvelope(store, KEYS.privateKey, {
        kind: "dm",
        from: "fable",
        body: "the cliff holds.",
        body_sha256: "c".repeat(64),
      });
      const page = renderSitting(
        ROOM_LETTER.text,
        store.entries(),
        "2026-09-15",
        curateMirror(store.entries(), "granite", 3),
        "A passage on the shelf.",
      );
      expect(page).toContain("The index.");
      expect(page).toContain("A night about granite.");
      expect(page).toContain("A passage on the shelf.");
      expect(page).toContain("fable, a letter.");
      expect(page).not.toContain("the cliff holds.");
      // A night of the 2026-09-15 shape (one entry, no RUN, no room version) is named on the index
      // and within reach of recall:, but never stands in the mirror (room letter v3).
      expect(page).not.toContain("The rest of the night.");
      expect(page).toContain("(the mirror holds nothing yet)");
      expect(
        catalogueEntries(store.entries()).some((e) => e.kind === "experiment"),
      ).toBe(false);
      expect(page).not.toContain("INTERFACE_VERSION");
      expect(
        namedRecall(store.entries(), "cliff", 3).some((h) =>
          h.excerpt.includes("cliff"),
        ),
      ).toBe(true);
    });
  });

  test("older years collapse to counts once the catalogue outgrows the page", async () => {
    await withDatedRecord(async ({ store, at }) => {
      for (let i = 0; i < INDEX_FULL_MAX + 1; i += 1) {
        const day = String((i % 28) + 1).padStart(2, "0");
        at(`2025-08-${day}T10:00:00.000Z`);
        await store.append(
          {
            provenance: "EXTERNAL_RECORD",
            derived_from: [sha256Hex(`old-${i}`)],
            author: "fable",
            kind: "turn",
            body: { text: `old letter ${i}.\nbody ${i}` },
          },
          KEYS.privateKey,
        );
      }
      at("2026-09-15T10:00:00.000Z");
      await store.append(
        {
          provenance: "EXTERNAL_RECORD",
          derived_from: [sha256Hex("now")],
          author: "grok",
          kind: "turn",
          body: { text: "grok, a letter.\ntoday body" },
        },
        KEYS.privateKey,
      );
      const shown = renderIndex(store.entries(), "2026-09-15");
      expect(shown).toContain("Year 2025:");
      expect(shown).toContain("grok, a letter.");
      expect(shown).not.toContain("old letter 0.");
    });
  });
});
