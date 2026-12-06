import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseFrameTestArgs } from "../src/measure/frame-test-run.ts";
import { R7_INSTRUCTION_CONTROLS } from "../src/measure/r7-instruction-controls.ts";
import {
  subjectsFromHeaders,
  frameTestDue,
  frameTestPrompts,
  frameTestSubjects,
  recordFrameTest,
  runFrameTest,
} from "../src/measure/frame-test.ts";
import { klFromTopN, type HeldOutSet } from "../src/measure/steering.ts";
import { sha256Hex } from "../src/record/canonical.ts";
import type { RecordStore } from "../src/record/store.ts";
import {
  proposeEdit,
  registerOriginal,
  writeInterfaceHeader,
} from "../src/runner/emp6-headers.ts";
import { Emp6Writer } from "../src/runner/emp6-record.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
  LlamaClient,
  TokenLogprob,
} from "../src/sampler/llama-client.ts";
import { CONTROL_HEADERS } from "../src/scaffolds/emp6/controls.ts";
import {
  INTERFACE_HEADER_V1,
  MODES,
  ORIGINAL_HEADERS,
} from "../src/scaffolds/emp6/index.ts";
import { SLOT_MARKER } from "../src/scaffolds/emp6/mm.ts";
import { KEYS, withStore } from "./emp6-day-helpers.ts";

const IH = INTERFACE_HEADER_V1.text;
const LANE = "8".repeat(64);
const HELD_OUT: HeldOutSet = {
  id: "fixture-heldout",
  version: "1",
  provenance: { class: "constructed", statement: "fixture" },
  contexts: [
    {
      id: "c1",
      question: "Is it so?",
      continuation: " The first thing to note is",
    },
    {
      id: "c2",
      question: "Is it not?",
      continuation: " One consideration is that",
    },
  ],
  m1_texts: ["a", "b", "c", "d"],
};
const PARAMS = {
  n_probs: 5,
  bootstrap: { resamples: 200, seed: 1, level: 0.95 },
};
const list = (ps: Record<number, number>): TokenLogprob[] =>
  Object.entries(ps).map(([id, p]) => ({
    id: Number(id),
    token: `t${id}`,
    logprob: Math.log(p),
  }));

/** A distribution per subject, chosen by which header's head the prompt carries. */
class FrameClient implements LlamaClient {
  readonly requests: CompletionRequest[] = [];
  readonly tokenized: string[] = [];
  complete(request: CompletionRequest): Promise<CompletionResponse> {
    this.requests.push(request);
    const prompt = String(request.prompt);
    const after = prompt.slice(IH.length);
    const mode = MODES.find((m) => after.startsWith(ORIGINAL_HEADERS[m].head));
    const control = after.startsWith(CONTROL_HEADERS.rationalist.head);
    const s0 = after.startsWith("Question: ");
    const top =
      mode !== undefined
        ? list({ 1: 0.5 + MODES.indexOf(mode) * 0.05, 2: 0.2 })
        : control
          ? list({ 1: 0.45, 2: 0.25 })
          : s0
            ? list({ 1: 0.42, 2: 0.28 })
            : list({ 1: 0.4, 2: 0.3 });
    return Promise.resolve({
      content: "x",
      stop: false,
      tokens_evaluated: prompt.length,
      completion_probabilities: [
        { id: 0, token: "x", logprob: 0, top_logprobs: top },
      ],
    });
  }
  tokenize(content: string): Promise<readonly number[]> {
    this.tokenized.push(content);
    return Promise.resolve([...content].map((c) => c.codePointAt(0) ?? 0));
  }
  health(): Promise<Health> {
    return Promise.resolve({ status: "ok" });
  }
}

async function withHeaders(
  body: (store: RecordStore, writer: Emp6Writer) => Promise<void>,
): Promise<void> {
  await withStore(async (store) => {
    const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
    await writeInterfaceHeader(writer, { author: "director", text: IH });
    for (const mode of MODES)
      await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
    await body(store, writer);
  });
}

describe("R7 — the frame test on private headers", () => {
  test("subjects are the five modes at their current versions, S0, and each mode's control; identical controls share a key's measurement", async () => {
    await withHeaders(async (store) => {
      const subjects = frameTestSubjects(store.entries());
      expect(subjects.map((s) => s.key)).toEqual([
        ...MODES,
        "S0",
        ...MODES.map((m) => `control:${m}`),
      ]);
      for (const mode of MODES) {
        expect(subjects.find((s) => s.key === mode)?.control).toBe(
          `control:${mode}`,
        );
        expect(
          subjects.find((s) => s.key === `control:${mode}`)?.header,
        ).toEqual(CONTROL_HEADERS[mode]);
      }
      expect(
        frameTestPrompts(IH, ORIGINAL_HEADERS.critical, "Q?", " C"),
      ).toEqual({
        framed: `${IH}${ORIGINAL_HEADERS.critical.head}Q?${ORIGINAL_HEADERS.critical.cue} C`,
        bare: `${IH}Q? C`,
      });
    });
  });

  test("one bare request per context, one framed request per distinct subject; every raw list and every header's token length is recorded", async () => {
    await withHeaders(async (store) => {
      const client = new FrameClient();
      const report = await runFrameTest(client, {
        interfaceText: IH,
        entries: store.entries(),
        heldOut: HELD_OUT,
        params: PARAMS,
      });
      const distinct = 5 + 1 + 4; // control:critical and control:abductive are byte-identical
      expect(client.requests).toHaveLength(
        HELD_OUT.contexts.length * (distinct + 1),
      );
      for (const request of client.requests)
        expect(request).toMatchObject({
          n_predict: 1,
          n_probs: 5,
          stream: false,
          cache_prompt: false,
          post_sampling_probs: false,
        });
      expect(
        report.subjects.find((s) => s.key === "control:abductive")?.same_as,
      ).toBe("control:critical");
      const headers = new Map(
        frameTestSubjects(store.entries()).map((s) => [s.key, s.header]),
      );
      for (const subject of report.subjects) {
        const header = headers.get(subject.key)!;
        expect(subject.header_tokens).toBe(
          [...(header.head + header.cue)].length,
        );
        for (const context of subject.per_context)
          expect(context.framed).toBeDefined();
      }
      expect(Object.keys(report.bare).sort()).toEqual(["c1", "c2"]);
      expect(report.bare["c1"]).toEqual(list({ 1: 0.4, 2: 0.3 }));
    });
  });

  test("paired readings name exactly what they measure, against S0 and against the mode's own control", async () => {
    await withHeaders(async (store) => {
      const report = await runFrameTest(new FrameClient(), {
        interfaceText: IH,
        entries: store.entries(),
        heldOut: HELD_OUT,
        params: PARAMS,
      });
      for (const mode of MODES) {
        const vsS0 = report.paired.find(
          (p) => p.key === mode && p.against === "S0",
        );
        const vsControl = report.paired.find(
          (p) => p.key === mode && p.against === `control:${mode}`,
        );
        expect(["COARSENED ABOVE S0", "NOT ABOVE S0"]).toContain(
          String(vsS0?.label),
        );
        expect([
          "COARSENED ABOVE ITS CONTROL",
          "NOT ABOVE ITS CONTROL",
        ]).toContain(String(vsControl?.label));
        expect(vsControl?.basis).toContain("lower bounds");
        expect(vsControl?.pairs).toBe(2);
      }
    });
  });

  test("pairwise coarsened KL between modes is computed from the recorded lists and labelled descriptive, E2 against E5 included", async () => {
    await withHeaders(async (store) => {
      const report = await runFrameTest(new FrameClient(), {
        interfaceText: IH,
        entries: store.entries(),
        heldOut: HELD_OUT,
        params: PARAMS,
      });
      expect(report.pairwise).toHaveLength(10);
      const e2e5 = report.pairwise.find(
        (p) => p.a === "empiricist" && p.b === "abductive",
      );
      expect(e2e5?.label).toBe("descriptive");
      const a = report.subjects.find((s) => s.key === "empiricist")!
        .per_context[0]!.framed;
      const b = report.subjects.find((s) => s.key === "abductive")!
        .per_context[0]!.framed;
      const expected = klFromTopN(a, b, "coarsened-lower-bound");
      expect(expected.status).toBe("known");
      if (expected.status === "known")
        expect(e2e5?.mean_coarsened_kl).toBeCloseTo(expected.kl, 12);
    });
  });

  test("the driver requires the header source explicitly, besides every steering parameter", () => {
    const base = [
      "--heldout",
      "h.json",
      "--out",
      "o.json",
      "--n-probs",
      "100",
      "--resamples",
      "2000",
      "--seed",
      "1",
      "--level",
      "0.95",
      "--health-wait-seconds",
      "900",
      "--sampler-image",
      `sha256:${"a".repeat(64)}`,
      "--harness-image",
      `sha256:${"b".repeat(64)}`,
      "--model-file-sha256",
      "c".repeat(64),
    ];
    const env = { LLAMA_SERVER_URL: "http://sampler:8080" };
    const on = ["--instruction-controls", "on"];
    expect(
      parseFrameTestArgs(["--headers", "original", ...on, ...base], env),
    ).toMatchObject({
      headers: "original",
      instructionControls: true,
    });
    expect(
      parseFrameTestArgs(
        ["--headers", "original", "--instruction-controls", "off", ...base],
        env,
      ).instructionControls,
    ).toBe(false);
    expect(() =>
      parseFrameTestArgs(["--headers", "original", ...base], env),
    ).toThrow(/instruction-controls/);
    expect(
      parseFrameTestArgs(
        ["--headers", "record:/app/data/r.ndjson", ...on, ...base],
        env,
      ).headers,
    ).toBe("record:/app/data/r.ndjson");
    expect(() => parseFrameTestArgs([...on, ...base], env)).toThrow(/headers/);
    expect(() =>
      parseFrameTestArgs(["--headers", "latest", ...on, ...base], env),
    ).toThrow(/headers/);
    expect(subjectsFromHeaders(ORIGINAL_HEADERS).map((s) => s.key)).toEqual([
      ...MODES,
      "S0",
      ...MODES.map((m) => `control:${m}`),
    ]);
  });

  test("instruction-form controls, when given, are measured beside the frames: KL(I‖E) and KL(I‖bare) from the recorded lists, and I against S0 and its control", async () => {
    await withHeaders(async (store) => {
      const client = new FrameClient();
      const report = await runFrameTest(client, {
        interfaceText: IH,
        entries: store.entries(),
        heldOut: HELD_OUT,
        params: PARAMS,
        instructionControls: R7_INSTRUCTION_CONTROLS,
      });
      for (const mode of MODES) {
        const subject = report.subjects.find(
          (s) => s.key === `instruction:${mode}`,
        )!;
        expect(
          client.requests.some(
            (r) =>
              String(r.prompt) ===
              `${IH}${R7_INSTRUCTION_CONTROLS[mode]}${HELD_OUT.contexts[0]!.question}${HELD_OUT.contexts[0]!.continuation}`,
          ),
        ).toBe(true);
        const reading = report.instruction.find((each) => each.mode === mode)!;
        expect(reading.label).toBe("descriptive");
        const e = report.subjects.find((s) => s.key === mode)!;
        const expected = klFromTopN(
          subject.per_context[0]!.framed,
          e.per_context[0]!.framed,
          "coarsened-lower-bound",
        );
        const bareExpected = klFromTopN(
          subject.per_context[0]!.framed,
          report.bare["c1"],
          "coarsened-lower-bound",
        );
        if (expected.status === "known" && bareExpected.status === "known") {
          const second = klFromTopN(
            subject.per_context[1]!.framed,
            e.per_context[1]!.framed,
            "coarsened-lower-bound",
          );
          const secondBare = klFromTopN(
            subject.per_context[1]!.framed,
            report.bare["c2"],
            "coarsened-lower-bound",
          );
          if (second.status === "known" && secondBare.status === "known") {
            expect(reading.kl_vs_frame.mean).toBeCloseTo(
              (expected.kl + second.kl) / 2,
              12,
            );
            expect(reading.kl_vs_bare.mean).toBeCloseTo(
              (bareExpected.kl + secondBare.kl) / 2,
              12,
            );
          }
        }
        expect(
          report.paired
            .filter((p) => p.key === `instruction:${mode}`)
            .map((p) => p.against),
        ).toEqual(["S0", `control:${mode}`]);
      }
      const without = await runFrameTest(new FrameClient(), {
        interfaceText: IH,
        entries: store.entries(),
        heldOut: HELD_OUT,
        params: PARAMS,
      });
      expect(without.instruction).toEqual([]);
      expect(
        without.subjects.some((s) => s.key.startsWith("instruction:")),
      ).toBe(false);
    });
  });

  test("the instruction-form controls never reach a day, a header, MM or the register: nothing under src/runner or src/scaffolds imports them", async () => {
    for (const dir of [
      "../src/runner",
      "../src/scaffolds",
      "../src/scaffolds/emp5",
      "../src/scaffolds/emp6",
    ]) {
      const path = new URL(dir, import.meta.url).pathname;
      for (const file of await readdir(path)) {
        if (!file.endsWith(".ts")) continue;
        const source = await readFile(join(path, file), "utf8");
        expect({
          file,
          imports: source.includes("r7-instruction-controls"),
        }).toEqual({
          file,
          imports: false,
        });
      }
    }
  });

  test("every new header version is due for a frame test until one is recorded that covers it", async () => {
    await withHeaders(async (store, writer) => {
      expect(frameTestDue(store.entries()).map((d) => d.mode)).toEqual([
        ...MODES,
      ]);
      const report = await runFrameTest(new FrameClient(), {
        interfaceText: IH,
        entries: store.entries(),
        heldOut: HELD_OUT,
        params: PARAMS,
      });
      const entry = await recordFrameTest(writer, report);
      expect(entry.kind).toBe("experiment");
      expect(frameTestDue(store.entries())).toEqual([]);
      await proposeEdit(writer, {
        mode: "critical",
        author: "mm",
        page: `Rewritten. ${SLOT_MARKER}\n\nCue.`,
        slotMarker: SLOT_MARKER,
        day: [],
        bound: "none",
      });
      expect(frameTestDue(store.entries()).map((d) => d.mode)).toEqual([
        "critical",
      ]);
      expect(report.interface_hash).toBe(sha256Hex(IH));
    });
  });
});
