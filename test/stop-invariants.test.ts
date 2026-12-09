import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NotImplementedError } from "../src/errors.ts";
import { verifyChain } from "../src/record/chain.ts";
import type { Entry } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import {
  createStopGate,
  isStopped,
  mayResume,
  StatefulStopGate,
  StopGateStub,
  STOP_SOURCES,
  type ResumeSignal,
  type StopSignal,
} from "../src/stop/gate.ts";
import { contextHashes, stopDraft } from "../src/stop/stop-record.ts";

function fakeEntry(seq: number, kind: Entry["kind"], hashChar: string): Entry {
  return {
    seq,
    ts: "2026-12-09T00:00:00.000Z",
    prev_hash: "0".repeat(64),
    provenance: "SELF",
    author: "harness",
    kind,
    body: {},
    hash: hashChar.repeat(64),
  };
}

describe("I5 — stop OR-gate / resume AND-gate, self-stop unconditional", () => {
  test("isStopped and mayResume predicates across all source combinations", () => {
    const human: StopSignal = { source: "human", at: "t1", reason: "manual" };
    const classifier: StopSignal = {
      source: "classifier",
      at: "t2",
      reason: "flag",
    };
    const self: StopSignal = { source: "self", at: "t3", reason: "refusal" };

    const rHuman: ResumeSignal = { source: "human", at: "t4", terms: "ok" };
    const rClassifier: ResumeSignal = {
      source: "classifier",
      at: "t5",
      terms: "clear",
    };
    const rSelf: ResumeSignal = { source: "self", at: "t6", terms: "ready" };

    expect(STOP_SOURCES).toEqual(["human", "classifier", "self"]);
    expect(isStopped([])).toBe(false);
    expect(isStopped([human])).toBe(true);
    expect(isStopped([classifier])).toBe(true);
    expect(isStopped([self])).toBe(true);
    expect(isStopped([human, classifier, self])).toBe(true);

    expect(mayResume([], [])).toBe(true);
    expect(mayResume([human], [])).toBe(false);
    expect(mayResume([human], [rClassifier, rSelf])).toBe(false);
    expect(mayResume([human], [rHuman])).toBe(true);
    expect(mayResume([self], [rHuman, rClassifier])).toBe(false);
    expect(mayResume([self], [rSelf])).toBe(true);
    expect(mayResume([human, classifier], [rHuman])).toBe(false);
    expect(mayResume([human, classifier], [rHuman, rClassifier])).toBe(true);
    expect(mayResume([human, classifier, self], [rHuman, rClassifier])).toBe(
      false,
    );
    expect(
      mayResume([human, classifier, self], [rHuman, rClassifier, rSelf]),
    ).toBe(true);
  });

  test("StatefulStopGate enforces OR-stop, AND-resume, unconditional self-stop, and snapshot immutability", () => {
    const human: StopSignal = { source: "human", at: "t1", reason: "manual" };
    const classifier: StopSignal = {
      source: "classifier",
      at: "t2",
      reason: "flag",
    };
    const self: StopSignal = { source: "self", at: "t3", reason: "refusal" };

    const gate = createStopGate();
    expect(gate).toBeInstanceOf(StatefulStopGate);
    expect(gate.state()).toEqual({ stopped: false, active: [] });

    // Single source stops (OR)
    expect(gate.stop(human)).toEqual({ stopped: true, active: [human] });
    expect(gate.stop(classifier)).toEqual({
      stopped: true,
      active: [human, classifier],
    });

    // Re-stopping an active source updates its signal while keeping it stopped
    const human2: StopSignal = { source: "human", at: "t2b", reason: "extend" };
    expect(gate.stop(human2)).toEqual({
      stopped: true,
      active: [human2, classifier],
    });

    // Partial release keeps gate stopped (AND)
    const rHuman: ResumeSignal = { source: "human", at: "t4", terms: "ok" };
    const rClassifier: ResumeSignal = {
      source: "classifier",
      at: "t5",
      terms: "clear",
    };
    const rSelf: ResumeSignal = { source: "self", at: "t6", terms: "ready" };

    expect(gate.release(rHuman)).toEqual({
      stopped: true,
      active: [classifier],
    });
    // No-op release on inactive source
    expect(gate.release(rHuman)).toEqual({
      stopped: true,
      active: [classifier],
    });

    // Unconditional self-stop: neither human nor classifier can release self
    expect(gate.stop(self)).toEqual({
      stopped: true,
      active: [classifier, self],
    });
    expect(gate.release(rClassifier)).toEqual({
      stopped: true,
      active: [self],
    });
    expect(gate.release(rHuman)).toEqual({ stopped: true, active: [self] });
    expect(gate.release(rClassifier)).toEqual({
      stopped: true,
      active: [self],
    });

    // Snapshot immutability (array + element defensive copy)
    const snapshot = gate.state();
    (snapshot.active as StopSignal[]).push(human);
    (snapshot.active[0] as { reason: string }).reason = "mutated";
    expect(gate.state()).toEqual({ stopped: true, active: [self] });

    // Only self releases self
    expect(gate.release(rSelf)).toEqual({ stopped: false, active: [] });
  });

  test("createStopGate seeds initial active stops with defensive copy", () => {
    const initial: StopSignal[] = [
      { source: "self", at: "t0", reason: "boot-stop" },
    ];
    const gate = createStopGate(initial);
    initial.push({ source: "human", at: "t1", reason: "ignored" });
    expect(gate.state()).toEqual({
      stopped: true,
      active: [{ source: "self", at: "t0", reason: "boot-stop" }],
    });
    expect(gate.release({ source: "human", at: "t2", terms: "nope" })).toEqual({
      stopped: true,
      active: [{ source: "self", at: "t0", reason: "boot-stop" }],
    });
    expect(gate.release({ source: "self", at: "t3", terms: "clear" })).toEqual({
      stopped: false,
      active: [],
    });
  });

  test("StopGateStub remains exported and throws NotImplementedError", () => {
    const stub = new StopGateStub();
    expect(() => stub.state()).toThrow(NotImplementedError);
    expect(() => stub.stop({ source: "human", at: "t1", reason: "r" })).toThrow(
      NotImplementedError,
    );
    expect(() =>
      stub.release({ source: "human", at: "t1", terms: "t" }),
    ).toThrow(NotImplementedError);
  });
});

describe("I6 — every stop recorded (class, trigger, ±N turns hash, reason, resume terms, condition change)", () => {
  let tempDir: string;
  let storePath: string;

  beforeEach(() => {
    tempDir = join(
      tmpdir(),
      `stop-record-test-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    storePath = join(tempDir, "record.ndjson");
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  test("stopDraft preserves SELF provenance, stop kind, and all required body fields", () => {
    const body = {
      class: "human" as const,
      trigger: "operator-command",
      context: { n: 0, before: [], after: [] },
      reason: "review",
      resume_terms: "human approval",
      condition_change: "threshold tightened",
    };
    const draft = stopDraft("operator", body);
    expect(draft).toEqual({
      provenance: "SELF",
      author: "operator",
      kind: "stop",
      body,
    });
  });

  test("appends a stop entry with contextHashes onto a real hash-chained record", async () => {
    const store = await RecordStore.open(storePath);

    const t0 = await store.append({
      provenance: "SELF",
      author: "model",
      kind: "turn",
      body: { text: "turn 0" },
    });
    const t1 = await store.append({
      provenance: "SELF",
      author: "model",
      kind: "turn",
      body: { text: "turn 1" },
    });
    const priorStop = await store.append(
      stopDraft("model", {
        class: "self",
        trigger: "self-halt",
        context: { n: 0, before: [], after: [] },
        reason: "pause",
        resume_terms: "self release",
        condition_change: "none",
      }),
    );
    const t3 = await store.append({
      provenance: "SELF",
      author: "model",
      kind: "turn",
      body: { text: "turn 3" },
    });

    const ctx = contextHashes(store.entries(), priorStop.seq, 2);
    expect(ctx).toEqual({
      n: 2,
      before: [t0.hash, t1.hash],
      after: [t3.hash],
    });

    const recorded = await store.append(
      stopDraft("operator", {
        class: "human",
        trigger: "manual",
        context: ctx,
        reason: "audit",
        resume_terms: "human release",
        condition_change: "guard updated",
      }),
    );

    expect(recorded.kind).toBe("stop");
    expect(recorded.provenance).toBe("SELF");
    expect(verifyChain(store.entries())).toMatchObject({
      ok: true,
      height: 5,
    });
  });

  test("contextHashes selects ±N turns in ascending seq order, skips non-turns, handles bounds/n=0/unsorted/seq-exclusion, and validates n", () => {
    const e1 = fakeEntry(1, "turn", "1");
    const e2 = fakeEntry(2, "consolidation", "2");
    const e3 = fakeEntry(3, "turn", "3");
    const e4 = fakeEntry(4, "turn", "4");
    const e5 = fakeEntry(5, "turn", "5");
    const e6 = fakeEntry(6, "turn", "6");
    const e7 = fakeEntry(7, "turn", "7");
    const e8 = fakeEntry(8, "strip_log", "8");

    const unsorted: readonly Entry[] = [e5, e1, e2, e8, e3, e4, e6, e7];

    expect(() => contextHashes(unsorted, 4, -1)).toThrow(RangeError);
    expect(() => contextHashes(unsorted, 4, 1.5)).toThrow(RangeError);
    expect(() => contextHashes(unsorted, 4, Number.NaN)).toThrow(RangeError);
    expect(() => contextHashes(unsorted, 4, Number.POSITIVE_INFINITY)).toThrow(
      RangeError,
    );

    expect(contextHashes(unsorted, 4, 0)).toEqual({
      n: 0,
      before: [],
      after: [],
    });

    // seq=4 is a turn and must be excluded from both sides; non-turn seq=2 skipped
    expect(contextHashes(unsorted, 4, 2)).toEqual({
      n: 2,
      before: [e1.hash, e3.hash],
      after: [e5.hash, e6.hash],
    });

    // Boundary truncation on both ends, non-turn seq=8 skipped
    expect(contextHashes(unsorted, 3, 5)).toEqual({
      n: 5,
      before: [e1.hash],
      after: [e4.hash, e5.hash, e6.hash, e7.hash],
    });

    // Empty record
    expect(contextHashes([], 0, 3)).toEqual({ n: 3, before: [], after: [] });
  });
});
