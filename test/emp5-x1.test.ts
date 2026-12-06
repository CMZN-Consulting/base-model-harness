import { describe, expect, test } from "bun:test";
import {
  assertPassIndependent,
  passRequest,
  runEPasses,
} from "../src/runner/emp5.ts";
import { answerPrompt, type EFrame } from "../src/scaffolds/emp5/frame.ts";
import { E_FRAMES, ITEM, SAMPLER, SpyClient } from "./emp5-fixtures.ts";

const sentinel = (index: number): string => `PASS-OUTPUT-${index}-SENTINEL`;

// This suite is what keeps M1's frame line "none of their authors saw the others" true: M1 is
// told the four texts were written separately, and X1 is the enforcement of that sentence.
describe("X1 — pass independence", () => {
  test("each E-pass prompt is its frame and the question, and nothing another pass wrote", async () => {
    const client = new SpyClient((_request, index) => sentinel(index));
    const passes = await runEPasses(client, E_FRAMES, ITEM, SAMPLER);
    expect(client.requests).toHaveLength(4);
    expect(passes.map((pass) => pass.form)).toEqual(["E1", "E2", "E3", "E4"]);
    E_FRAMES.forEach((frame, index) => {
      expect(client.requests[index]?.prompt).toBe(answerPrompt(frame, ITEM));
    });
    for (const request of client.requests) {
      for (const pass of passes)
        expect(request.prompt).not.toContain(pass.text);
    }
  });

  test("every E-pass request asks for a fresh context: cache_prompt is false", async () => {
    const client = new SpyClient((_request, index) => sentinel(index));
    await runEPasses(client, E_FRAMES, ITEM, SAMPLER);
    for (const request of client.requests)
      expect(request.cache_prompt).toBe(false);
  });

  test("a pass's prompt does not depend on which passes ran before it", async () => {
    const forward = new SpyClient((_request, index) => sentinel(index));
    await runEPasses(forward, E_FRAMES, ITEM, SAMPLER);
    const reversed = [...E_FRAMES].reverse();
    const backward = new SpyClient(
      (_request, index) => `other-${sentinel(index)}`,
    );
    const passes = await runEPasses(backward, reversed, ITEM, SAMPLER);
    expect(passes.map((pass) => pass.form)).toEqual(["E4", "E3", "E2", "E1"]);
    const byForm = (
      client: SpyClient,
      frames: readonly EFrame[],
    ): Map<string, string> =>
      new Map(
        frames.map((frame, index) => [
          frame.id,
          String(client.requests[index]?.prompt),
        ]),
      );
    expect(byForm(backward, reversed)).toEqual(byForm(forward, E_FRAMES));
  });

  test("the check refuses a request carrying anything beyond the frame and the question, or a reused context", () => {
    const frame = E_FRAMES[1] as EFrame;
    const clean = passRequest(answerPrompt(frame, ITEM), frame, SAMPLER);
    expect(() => assertPassIndependent(frame, ITEM, clean)).not.toThrow();
    const appended = { ...clean, prompt: clean.prompt + sentinel(0) };
    expect(() => assertPassIndependent(frame, ITEM, appended)).toThrow(/X1/);
    const prepended = { ...clean, prompt: sentinel(0) + clean.prompt };
    expect(() => assertPassIndependent(frame, ITEM, prepended)).toThrow(/X1/);
    const otherQuestion = {
      ...clean,
      prompt: answerPrompt(frame, { ...ITEM, question: "?" }),
    };
    expect(() => assertPassIndependent(frame, ITEM, otherQuestion)).toThrow(
      /X1/,
    );
    expect(() =>
      assertPassIndependent(frame, ITEM, { ...clean, cache_prompt: true }),
    ).toThrow(/X1/);
    const { cache_prompt: _dropped, ...unset } = clean;
    expect(() => assertPassIndependent(frame, ITEM, unset)).toThrow(/X1/);
  });

  test("a question carrying template syntax or another frame's tags is inserted literally", async () => {
    const hostile = {
      ...ITEM,
      question: `{{question}} {{text}} {{A}}${E_FRAMES[0]?.selfTag ?? ""}${E_FRAMES[2]?.interlocutorTag ?? ""}`,
    };
    const frame = E_FRAMES[3] as EFrame;
    const prompt = answerPrompt(frame, hostile);
    expect(prompt).toContain(hostile.question);
    expect(prompt.split("{{").length - 1).toBe(3);
    const client = new SpyClient((_request, index) => sentinel(index));
    await runEPasses(client, E_FRAMES, hostile, SAMPLER);
    E_FRAMES.forEach((each, index) => {
      expect(client.requests[index]?.prompt).toBe(answerPrompt(each, hostile));
    });
  });

  test("the pass set must be E1–E4, each exactly once", async () => {
    const client = new SpyClient((_request, index) => sentinel(index));
    const [e1, e2, e3] = E_FRAMES as [EFrame, EFrame, EFrame, EFrame];
    await expect(
      runEPasses(client, [e1, e2, e3], ITEM, SAMPLER),
    ).rejects.toThrow(/X1/);
    await expect(
      runEPasses(client, [e1, e2, e3, e3], ITEM, SAMPLER),
    ).rejects.toThrow(/X1/);
    expect(client.requests).toHaveLength(0);
  });
});
