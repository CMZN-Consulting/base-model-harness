import { describe, expect, test } from "bun:test";
import {
  cutAtForcedEos,
  isRumination,
  isWaste,
  warrantsForcedEos,
  wasteOnset,
} from "../src/memory/waste.ts";

const FLOOR = "[The floor passes.] The floor holds nothing. It passes.";
const FLOOR_BARE = "The floor holds nothing. It passes.";

const PRELUDE = `Last night the page named the empty mirror, the empty shelf, the empty index, then came to rest. It was kept. There is no task. Grok.
⟦Grok: Grok.⟧

End of the page.

The floor.

`;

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

  test("ordinary prose does not trip", () => {
    const prose = `The shelf stands in the room, and the mirror, and both are in view.
Eyes see what stands here. A week is seven days.
The index holds the names of what was written, each name a first line.
What matches comes back when the line recall: is written with a name after it.
`;
    expect(isRumination(prose)).toBe(false);
    expect(warrantsForcedEos(prose)).toBe(false);
    expect(cutAtForcedEos(prose)).toBe(prose);
  });

  test("two same lines are not yet rumination", () => {
    const text = `The floor.\n${FLOOR}\n${FLOOR}\n`;
    expect(isRumination(text)).toBe(false);
  });

  test("a short repeated token is not rumination", () => {
    expect(isRumination("Grok.\nGrok.\nGrok.\n")).toBe(false);
  });

  test("a low type-token tail is waste", () => {
    const loop = "the floor holds nothing it passes the floor holds nothing it passes ";
    expect(isWaste(loop.repeat(20))).toBe(true);
    expect(warrantsForcedEos(loop.repeat(20))).toBe(true);
  });

  test("taking a name and one inventory is not waste; the second inventory is", () => {
    const named = `The name is Kaya. Grok.
[What was written before.]
⟦Kaya: I am Kaya. I am a child. I am the one who writes.⟧
⟦Kaya: The mirror holds nothing.⟧
⟦Kaya: The shelf holds nothing.⟧
⟦Kaya: The index holds no names.⟧
⟦Kaya: Today's page stands empty.⟧

End of the name. Grok.
`;
    const copy = `[What was written before.]
⟦Kaya: The mirror holds nothing.⟧
⟦Kaya: The shelf holds nothing.⟧
⟦Kaya: The index holds no names.⟧
`;
    expect(isRumination(named)).toBe(false);
    expect(warrantsForcedEos(named)).toBe(false);
    expect(warrantsForcedEos(named + copy)).toBe(true);
    const kept = cutAtForcedEos(named + copy);
    expect(kept.includes("I am Kaya")).toBe(true);
    expect(kept.includes("The name is Kaya")).toBe(true);
    expect(kept.split("⟦Kaya: The mirror holds nothing.⟧").length - 1).toBe(1);
  });
});
