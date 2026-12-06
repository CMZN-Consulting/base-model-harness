import { describe, expect, test } from "bun:test";
import {
  completedHandOver,
  REACH_BLOCK_GRAMMAR,
  RECALL_GRAMMAR,
} from "../src/runner/sitting-reach.ts";
import { gatherBlock, joinBlock } from "../src/runner/emp6-day.ts";
import {
  HAND_OVER,
  RETURN_LINE,
  SPEAKERS,
} from "../src/scaffolds/emp6/markers.ts";
import { ORIGINAL_HEADERS } from "../src/scaffolds/emp6/index.ts";

describe("sitting reach and recall openers", () => {
  test("a completed hand-over gathers the reach: lines above it", () => {
    const page = `a question stands.\nreach: empiricist\nreach: skeptical\n${HAND_OVER}\n`;
    const before = completedHandOver(page);
    expect(before).toBe(
      "a question stands.\nreach: empiricist\nreach: skeptical",
    );
    const gathered = gatherBlock(before!);
    expect(gathered.requests.map((request) => request.name)).toEqual([
      "empiricist",
      "skeptical",
    ]);
  });

  test("an unfinished floor line is not a hand-over", () => {
    expect(completedHandOver(`reach: critical\n${HAND_OVER}`)).toBeUndefined();
    expect(completedHandOver("reach: critical\n")).toBeUndefined();
  });

  test("the join names each way and returns the floor", () => {
    const joined = joinBlock([
      {
        kind: "turn",
        mode: "empiricist",
        header: ORIGINAL_HEADERS.empiricist,
        kept: "the pot boiled sooner.",
      },
    ]);
    expect(joined).toContain(SPEAKERS.empiricist);
    expect(joined).toContain("the pot boiled sooner.");
    expect(joined.endsWith(`${RETURN_LINE}\n`)).toBe(true);
  });

  test("the opener grammars name recall and the five ways", () => {
    expect(RECALL_GRAMMAR).toContain("recall: ");
    expect(REACH_BLOCK_GRAMMAR).toContain("abductive");
    expect(REACH_BLOCK_GRAMMAR).toContain(HAND_OVER);
  });
});
