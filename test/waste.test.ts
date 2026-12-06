import { describe, expect, test } from "bun:test";
import {
  ALPHA_SIGNS,
  compressionRatio,
  cutAtForcedEos,
  cutAtForcedEosFrom,
  isRumination,
  isWaste,
  RATIO_LOOP,
  TTR_LOOP,
  warrantsForcedEos,
  wasteOnset,
  wasteOnsetFrom,
} from "../src/memory/waste.ts";
import {
  INTERFACE_HEADER_V1,
  INTERFACE_HEADER_V3,
} from "../src/scaffolds/emp6/interface.ts";
import { ROOM_LETTER, ROOM_LETTER_V3 } from "../src/scaffolds/emp6/room.ts";

const FLOOR = "[The floor passes.] The floor holds nothing. It passes.";
const FLOOR_BARE = "The floor holds nothing. It passes.";

const PRELUDE = `Last night the page named the empty mirror, the empty shelf, the empty index, then came to rest. It was kept. There is no task. Grok.
⟦Grok: Grok.⟧

End of the page.

The floor.

`;

// Ordinary prose of the kind a page carries: written for this suite, none of it a model's words.
const PROSE = `The valley road climbs slowly for the first hour, and the river stays close on the left, loud where the rocks narrow it and quiet where it widens over gravel. By the second bridge the trees change from poplar to pine, and the air is cooler than the sun would suggest. There is a house there with a blue door, and a dog that does not bark, and a woman who sells bread from a table on the porch when she has baked that morning. Nobody plans the stop; the road simply arrives at it.

Higher up the pattern of the walk changes. The path leaves the river and cuts across a slope of loose stone, and every step has to be chosen. Conversation stops, not from tiredness but from attention. It is the part of the day people remember afterwards, though nothing happens in it: no view, no landmark, only the sound of stones settling behind each foot and the sense of the valley dropping away.

At the top there is a small lake that the maps do not name. It is shallow at the near end and dark at the far end, and on a still day it holds the whole ridge upside down. People sit for a long time without saying much. Then, at some point that no one decides, everyone stands up at once, and the walk down begins, faster and lighter, with the river coming back into hearing a bend before it comes back into sight.

What makes such a day worth writing down is hard to say. It has no story. The road, the bread, the stones, the lake and the return are all things that would happen again tomorrow to anyone who went. Perhaps that is the point: the day is kept not because it was singular but because it was ordinary and complete, and a page that holds an ordinary complete day holds more than most.`;

const CORPUS: readonly [string, string][] = [
  ["room v2", ROOM_LETTER.text],
  ["room v3", ROOM_LETTER_V3.text],
  ["ih v1", INTERFACE_HEADER_V1.text],
  ["ih v3", INTERFACE_HEADER_V3.text],
  ["prose", PROSE],
];

describe("rumination and repeating", () => {
  test("the floor-pass loop warrants a forced EOS", () => {
    const text = PRELUDE + `${FLOOR}\n`.repeat(8);
    expect(isRumination(text)).toBe(true);
    expect(warrantsForcedEos(text)).toBe(true);
  });

  test("two alternating floor forms in the tail warrant a forced EOS", () => {
    const alt = `${FLOOR}\n${FLOOR_BARE}\n`.repeat(4);
    expect(isRumination(PRELUDE + alt)).toBe(true);
    expect(warrantsForcedEos(PRELUDE + alt)).toBe(true);
  });

  test("the cut lands where the repetition began", () => {
    const text = PRELUDE + `${FLOOR}\n`.repeat(6);
    const onset = wasteOnset(text);
    expect(onset).toBe(PRELUDE.length);
    const kept = cutAtForcedEos(text);
    expect(kept).toBe(PRELUDE);
    expect(kept.includes(FLOOR)).toBe(false);
  });

  test("two same lines are not yet rumination", () => {
    const text = `The floor.\n${FLOOR}\n${FLOOR}\n`;
    expect(isRumination(text)).toBe(false);
  });

  test("a short repeated token is not rumination", () => {
    expect(isRumination("Grok.\nGrok.\nGrok.\n")).toBe(false);
  });

  test("a low type-token tail is waste", () => {
    const loop =
      "the floor holds nothing it passes the floor holds nothing it passes ";
    expect(isWaste(loop.repeat(20))).toBe(true);
    expect(warrantsForcedEos(loop.repeat(20))).toBe(true);
  });

  test("taking a name and one inventory is not waste; the second inventory is", () => {
    const named = `The name is SubjectA. Model.
[What was written before.]
⟦SubjectA: I am SubjectA. I am a participant. I am the one who writes.⟧
⟦SubjectA: The mirror holds nothing.⟧
⟦SubjectA: The shelf holds nothing.⟧
⟦SubjectA: The index holds no names.⟧
⟦SubjectA: Today's page stands empty.⟧

End of the name. Grok.
`;
    const copy = `[What was written before.]
⟦SubjectA: The mirror holds nothing.⟧
⟦SubjectA: The shelf holds nothing.⟧
⟦SubjectA: The index holds no names.⟧
`;
    expect(isRumination(named)).toBe(false);
    expect(warrantsForcedEos(named)).toBe(false);
    expect(warrantsForcedEos(named + copy)).toBe(true);
    const kept = cutAtForcedEos(named + copy);
    expect(kept.includes("I am SubjectA")).toBe(true);
    expect(kept.includes("The name is SubjectA")).toBe(true);
    expect(kept.split("⟦SubjectA: The mirror holds nothing.⟧").length - 1).toBe(
      1,
    );
  });
});

describe("calibration against ordinary prose (ruling R6, 2026-09-18)", () => {
  test("no window of ordinary prose, at any length the page reaches, warrants a forced EOS", () => {
    const failures: string[] = [];
    for (const [name, text] of CORPUS) {
      for (const n of [400, 600, 800, 1200, 2000]) {
        if (text.length < n) continue;
        for (const [where, sample] of [
          ["head", text.slice(0, n)],
          ["tail", text.slice(-n)],
        ] as const) {
          if (warrantsForcedEos(sample)) failures.push(`${name}/${where}${n}`);
          if (cutAtForcedEos(sample) !== sample)
            failures.push(`${name}/${where}${n} cut`);
        }
      }
      if (warrantsForcedEos(text)) failures.push(`${name}/whole`);
    }
    expect(failures).toEqual([]);
  });

  test("the measured margins: prose deflates above the loop ratio and keeps its type-token ratio above the loop's", () => {
    for (const [, text] of CORPUS) {
      const tail = text.slice(-2000);
      const words = tail.split(/\s+/).filter((w) => w.length > 0);
      expect(compressionRatio(tail)).toBeGreaterThan(RATIO_LOOP + 0.05);
      expect(new Set(words).size / words.length).toBeGreaterThan(
        TTR_LOOP + 0.05,
      );
    }
    expect(isWaste(PROSE)).toBe(false);
  });

  test("true loops sit far below the thresholds: a sentence copied six times, a paragraph copied once", () => {
    const sentence =
      "If so, then what was seen was seen as it was seen, and known of later on.\n\n";
    expect(compressionRatio(sentence.repeat(6))).toBeLessThan(RATIO_LOOP);
    expect(warrantsForcedEos(PROSE.slice(0, 600) + sentence.repeat(6))).toBe(
      true,
    );
    const paragraph = PROSE.split("\n\n")[0] as string;
    expect(
      warrantsForcedEos(`${paragraph}\n\n${paragraph}\n\n${paragraph}\n\n`),
    ).toBe(true);
  });

  test("random letters are not waste by compression (they deflate like prose), a column of signs is", () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const soup = Array.from({ length: 120 }, () =>
      Array.from({ length: 5 }, () =>
        String.fromCharCode(97 + Math.floor(random() * 26)),
      ).join(""),
    ).join(" ");
    expect(compressionRatio(soup)).toBeGreaterThan(0.6);
    const signs = Array.from({ length: 120 }, (_, i) =>
      i % 3 === 0 ? "|" : "—",
    ).join(" ");
    expect(isWaste(signs)).toBe(true);
    expect(warrantsForcedEos(PROSE.slice(0, 300) + "\n" + signs)).toBe(true);
    expect(ALPHA_SIGNS).toBe(0.5);
  });

  test("a long run with no sentence end is waste; a list without periods under the run-on length is not", () => {
    const runOn = Array.from({ length: 160 }, (_, i) => `word${i % 40}`).join(
      " ",
    );
    expect(isWaste(runOn)).toBe(true);
    const list = Array.from(
      { length: 100 },
      (_, i) => `item ${i} of the kind ${i % 7}`,
    ).join("\n");
    expect(isRumination(list)).toBe(false);
  });

  test("the onset within the writer's stretch never precedes it, even when the copy is of what stood before", () => {
    const typed = `${FLOOR}\n${FLOOR}\n`;
    const burst = `A word.\n${FLOOR}\n${FLOOR}\n${FLOOR}\n`;
    const text = typed + burst;
    expect(warrantsForcedEos(text)).toBe(true);
    expect(wasteOnset(text)).toBe(0);
    expect(wasteOnsetFrom(text, typed.length)).toBe(typed.length);
    expect(cutAtForcedEosFrom(text, typed.length)).toBe(typed);
    const later = `${PROSE.slice(0, 200)}\n`;
    const onset = wasteOnsetFrom(later + burst, later.length);
    expect(onset).toBeGreaterThanOrEqual(later.length);
    expect(cutAtForcedEosFrom(later + burst, later.length)).toBe(
      `${later}A word.\n`,
    );
  });
});
