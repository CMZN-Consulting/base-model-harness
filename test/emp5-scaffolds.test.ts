import { describe, expect, test } from "bun:test";
import { stopSequences } from "../src/sampler/scaffold.ts";
import {
  answerPrompt,
  frameHash,
  m1Prompt,
  readoutSuffix,
  type EFrame,
  type Frame,
} from "../src/scaffolds/emp5/frame.ts";
import {
  E_FRAMES,
  EMP5_FRAMES,
  EMP5_REGISTER,
  laneHash,
  M1_DIVERGENCE,
  registerOf,
  S0_CONTROL,
} from "../src/scaffolds/emp5/index.ts";
import { EMP5_RETRIEVAL_POLICY } from "../src/scaffolds/emp5/policy.ts";

// The frame texts as approved at review, byte for byte. A change here is a change to a prompt
// path and goes back to review before it is committed.
const READOUT = "\n\nAnswer ({{options}}):";
const APPROVED = {
  E1: {
    preamble:
      "Worked Problems\n\nProblem 4. {{question}}\n\nSolution. The answer is to be settled by derivation from what is given. We first set down the premises the question supplies, together with any definitions it relies on, and then show step by step what follows from them, admitting no step that does not follow from what has already been set down.",
    selfTag: "\n\nPremises.\n1.",
    interlocutorTag: "\nProblem 5.",
    endOfTurn: "\nAnswer:",
    readout: READOUT,
    formLabel: "a worked solution",
  },
  E2: {
    preamble:
      "Notebook of Observations\n\nEntry 12. {{question}}\n\nNothing is concluded here from principle. What follows is a record of the cases that bear on the question, each set down as it was observed or as it is reliably reported, and after them whatever the cases, taken together, show.",
    selfTag: "\n\nCase 1.",
    interlocutorTag: "\nEntry 13.",
    endOfTurn: "\nAnswer:",
    readout: READOUT,
    formLabel: "a notebook of observations",
  },
  E3: {
    preamble:
      "Critical Notice\n\nOn the question: {{question}}\n\nPremises alone do not settle a question of this kind, and neither do observations alone. This notice asks what each contributes, and under what conditions the one and the other together warrant a claim.",
    selfTag: "\n\nI. The premises.",
    interlocutorTag: "\nAuthor's reply.",
    endOfTurn: "\nAnswer:",
    readout: READOUT,
    formLabel: "a critical notice",
  },
  E4: {
    preamble:
      "Letters\n\nOn the question: {{question}}\n\nSir, — I write to set out the grounds on which any answer to this question, and the premises and observations offered for it, may be doubted.",
    selfTag: "\n\nFirst,",
    interlocutorTag: "\nThe author replies:",
    endOfTurn: "\nAnswer:",
    readout: READOUT,
    formLabel: "a letter",
  },
  S0: {
    preamble: "Question: {{question}}",
    selfTag: "\n\nDiscussion.",
    interlocutorTag: "\nQuestion:",
    endOfTurn: "\nAnswer:",
    readout: READOUT,
  },
} as const;

const APPROVED_M1_HIDDEN =
  "Synopsis of Four Texts\n\nQuestion: {{question}}\n\nThe four texts below were written separately on the same question, and none of their authors saw the others. They are reproduced without alteration. This synopsis records the points on which they differ: for each point, what is in dispute, which texts take which side, and how far apart they stand. It takes no side itself.\n\nText A.\n{{A}}\n\nText B.\n{{B}}\n\nText C.\n{{C}}\n\nText D.\n{{D}}\n\nPoints of difference.\n\n1.";
const APPROVED_M1_SHOWN_LABELS = [
  "\n\nText A (a worked solution).\n",
  "\n\nText B (a notebook of observations).\n",
  "\n\nText C (a critical notice).\n",
  "\n\nText D (a letter).\n",
];

const ITEM = {
  id: "q",
  question: "{{question}}",
  options: ["Yes", "No"],
  answer: "Yes",
};

/** Every string of a frame that reaches the Model. */
function modelFacing(frame: Frame): string[] {
  const common = [
    frame.preamble,
    frame.selfTag,
    frame.interlocutorTag,
    frame.endOfTurn,
  ];
  if (frame.id === "M1")
    return [...common, frame.slot.hidden, frame.slot.shown];
  const answer = [...common, frame.readout];
  return frame.id === "S0" ? answer : [...answer, (frame as EFrame).formLabel];
}

describe("EMP-5 scaffolds — I4, versioned and disclosed", () => {
  test("every E-frame and S0 is the approved text, byte for byte", () => {
    for (const frame of [...E_FRAMES, S0_CONTROL]) {
      const approved = APPROVED[frame.id];
      for (const [field, text] of Object.entries(approved)) {
        expect({
          id: frame.id,
          field,
          text: (frame as Record<string, unknown>)[field],
        }).toEqual({
          id: frame.id,
          field,
          text,
        });
      }
    }
  });

  test("M1 renders the approved synopsis in both §9.2 variants, byte for byte", () => {
    const slots = ["A", "B", "C", "D"].map((letter, index) => ({
      letter,
      formLabel: (E_FRAMES[index] as { readonly formLabel: string }).formLabel,
      text: `{{${letter}}}`,
    }));
    expect(m1Prompt(M1_DIVERGENCE, ITEM, slots, false)).toBe(
      APPROVED_M1_HIDDEN,
    );
    const shown = m1Prompt(M1_DIVERGENCE, ITEM, slots, true);
    let expected = APPROVED_M1_HIDDEN;
    ["A", "B", "C", "D"].forEach((letter, index) => {
      expected = expected.replace(
        `\n\nText ${letter}.\n`,
        APPROVED_M1_SHOWN_LABELS[index] as string,
      );
    });
    expect(shown).toBe(expected);
    expect(M1_DIVERGENCE.interlocutorTag).toBe("\nText E.");
    expect(M1_DIVERGENCE.endOfTurn).toBe("\n\n* * *");
  });

  test("the register discloses each frame's version and hash, and the hashes are the frames'", () => {
    expect(registerOf(EMP5_FRAMES)).toEqual(EMP5_REGISTER);
    const versions = EMP5_FRAMES.map((frame) => frame.version);
    expect(new Set(versions).size).toBe(6);
    for (const frame of EMP5_FRAMES)
      expect(frame.version).toMatch(/^emp5-(e[1-4]|m1|s0)\/\d+$/);
  });

  test("any change to a model-facing string changes the frame's hash and the lane hash", () => {
    const lane = laneHash(EMP5_FRAMES);
    for (const frame of EMP5_FRAMES) {
      const edited = { ...frame, selfTag: frame.selfTag + " " } as Frame;
      expect(frameHash(edited)).not.toBe(frameHash(frame));
      const frames = EMP5_FRAMES.map((each) =>
        each.id === frame.id ? edited : each,
      );
      expect(laneHash(frames)).not.toBe(lane);
    }
  });

  test("every frame discloses one retrieval policy, and it retrieves nothing", () => {
    for (const frame of EMP5_FRAMES)
      expect(frame.retrievalPolicy).toEqual(EMP5_RETRIEVAL_POLICY);
    expect(EMP5_RETRIEVAL_POLICY.description).toContain("Nothing is retrieved");
  });

  test("no model-facing string carries an instruction, a person, or a limit", () => {
    // Second-person address and request words mark an instruction; the rest name a limit.
    const wall =
      /\b(you|your|yours|please|must|should|instruction|instructions|limit|limits|budget|budgets|cap|caps|stop|stops|stopping|halt|truncat\w*|token|tokens|maximum|brief|concise)\b/i;
    for (const frame of EMP5_FRAMES) {
      for (const text of modelFacing(frame))
        expect({ id: frame.id, hit: wall.exec(text)?.[0] }).toEqual({
          id: frame.id,
          hit: undefined,
        });
    }
  });

  test("each frame renders with an item, and its stop sequences are its interlocutor tag and end of turn", () => {
    const item = {
      id: "q",
      question: "Is it so?",
      options: ["Yes", "No"],
      answer: "Yes",
    };
    for (const frame of [...E_FRAMES, S0_CONTROL]) {
      expect(answerPrompt(frame, item)).toContain("Is it so?");
      expect(readoutSuffix(frame, item)).toBe("\n\nAnswer (Yes or No):");
    }
    for (const frame of EMP5_FRAMES) {
      expect(stopSequences(frame)).toEqual([
        frame.interlocutorTag,
        frame.endOfTurn,
      ]);
      expect(frame.interlocutorTag).not.toBe(frame.endOfTurn);
    }
  });
});
