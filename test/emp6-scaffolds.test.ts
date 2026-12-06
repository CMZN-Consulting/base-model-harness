import { CONTROL_HEADERS } from "../src/scaffolds/emp6/controls.ts";
import { describe, expect, test } from "bun:test";
import { derivePrivateHeader } from "../src/runner/emp6-headers.ts";
import { M1_DIVERGENCE } from "../src/scaffolds/emp5/m1-divergence.ts";
import { E5_ABDUCTIVE } from "../src/scaffolds/emp6/e5-abductive.ts";
import {
  FACT_BROKE,
  FACT_CLOSED,
  FACT_HIDDEN_TEXT,
  FACT_REWRITE_NOT_TAKEN_UP,
  FACT_REPETITION,
  RESET_LINE,
} from "../src/scaffolds/emp6/facts.ts";
import {
  EMP6_REGISTER,
  emp6LaneHash,
  emp6RegisterOf,
  INTERFACE_HEADER_V1,
  INTERFACE_HEADER_V2,
  INTERFACE_HEADER_V3,
  M1_FIVE,
  MODE_FRAMES,
  MODES,
  ORIGINAL_HEADERS,
} from "../src/scaffolds/emp6/index.ts";
import {
  HAND_OVER,
  NONE_LINE,
  RETURN_LINE,
  SPEAKERS,
} from "../src/scaffolds/emp6/markers.ts";
import {
  END_OF_PAGE_STOP,
  MM_DUMP,
  MM_EDIT,
  SLOT_MARKER,
} from "../src/scaffolds/emp6/mm.ts";
import {
  DAY_HEADING,
  TODAY_HEADING,
  WEEK_END,
  WEEK_HEADING,
} from "../src/scaffolds/emp6/morning.ts";
import {
  INDEX_EMPTY,
  INDEX_END,
  INDEX_HEADING,
  INDEX_LINE,
  INDEX_MONTH,
  INDEX_YEAR,
  MIRROR_EMPTY,
  MIRROR_END,
  MIRROR_HEADING,
  MIRROR_NIGHT,
  MIRROR_PAGE,
  ROOM_LETTER,
  ROOM_LETTER_V3,
  SHELF_EMPTY,
  SHELF_END,
  SHELF_HEADING,
  VOICE_MARK,
  VOICE_MARK_OPEN,
} from "../src/scaffolds/emp6/room.ts";
import {
  RECALL_EMPTY,
  RECALL_END,
  RECALL_HEAD,
  RECALL_SEP,
  RECALL_TAIL,
} from "../src/scaffolds/emp6/recall.ts";
import { wallHit } from "../src/scaffolds/wall.ts";

// The EMP-6 texts as approved at review, byte for byte (the specimen's SKEPTICAL turn and the closing
// fact line as the reviewer replaced them). A change here goes back to review before commit.
const APPROVED = {
  ih: "Working Notebook\n\nIn these pages the thinking is set down as it happens. At any point another way of thinking can be brought in. The line reach: is written with the name of a way after it, one name to a line, and after the last of those lines comes the line (The floor passes.). Each way named then speaks once, under its own name, from the question alone and without hearing the others. When the last has spoken, the line (The floor returns.) is written, and the thinking goes on with everything said in view. The ways that can be named are rationalist, empiricist, critical, skeptical and abductive.\n\nA specimen page.\n\nWhy does water boil sooner high on a mountain?\nThe air is thinner up there, and that much is plain. What is not plain is how thin air could matter to a pot of water at all, since the air only touches the surface. The heat still comes from the stove, and the stove is the same stove at any height. So either the water needs less heat up there, or it holds its heat less well, and those are different accounts.\nreach: empiricist\nreach: rationalist\n(The floor passes.)\nEMPIRICIST:\nCase 1. Water on the same stove, at the foot of the mountain and near the top, came to the boil sooner near the top, and the thermometer stood lower when it did.\nRATIONALIST:\nPremises.\n1. Water boils when the pressure of its vapour matches the pressure of the air above it. Thinner air presses less, so the water boils at a lower heat.\n(The floor returns.)\nSo the first account is the right one: the water needs less heat, because boiling depends on pressure as well as on temperature. The lower reading on the thermometer fits that, and so does the sooner boil. It also explains why food cooks more slowly up there, since the water around it never gets as hot. Whether one pair of readings can carry all of that is another matter.\nreach: skeptical\n(The floor passes.)\nSKEPTICAL:\nFirst, it is not settled that water boils sooner up there at all: sooner by what measure, in what pot, over what fire? The cold and the wind on a mountain could hasten or slow a pot for reasons that have nothing to do with thin air.\n(The floor returns.)\nThe pressure account does not rest on the readings alone, so it stands. What is thin is the evidence, and the pot, the water and the weather are the places to look next. A second day on the mountain with the same pot would settle most of it.\n\n",
  e5: {
    preamble:
      "Case Notes\n\nCase 9. {{question}}\n\nThe case turns on something that would be puzzling as it stands. These notes set down the supposition under which it would follow as a matter of course, and what else would be found if that supposition held.",
    selfTag: "\n\nSupposition.",
    interlocutorTag: "\nCase 10.",
    endOfTurn: "\nAnswer:",
    formLabel: "a case note",
  },
  handOver: "(The floor passes.)",
  returnLine: "(The floor returns.)",
  noneLine: "(No way of thinking goes by that name.)",
  speakers: [
    "RATIONALIST:",
    "EMPIRICIST:",
    "CRITICAL:",
    "SKEPTICAL:",
    "ABDUCTIVE:",
  ],
  mmDump:
    "Evening Notes\n\nThe day's page is copied out below, and after it the notes written on it in the evening.\n\nThe day's page.\n\n{{day}}\n\nEvening notes.\n",
  mmEdit:
    "Pages of Method\n\nEach way of thinking works from a page of method, and in the evening a page may be rewritten in the light of the day. The day's page is copied out below, then the page as it stands, then the page rewritten. Where nothing in the day called for a change, the page is copied out unchanged.\n\nThe day's page.\n\n{{day}}\n\nThe {{mode}} page as it stands.\n\n{{page}}\n(End of page.)\n\nThe {{mode}} page, rewritten.\n\n",
  slot: "[the question]",
  endOfPage: "\n(End of page.)",
  factClosed:
    "(The page was closed from outside before the thinking came to rest.)",
  factBroke: "(The page broke off.)",
  factRewrite: "(A rewriting of the {{mode}} page was not taken up.)",
  factStrip: "(Hidden text was taken out of something that was read.)",
  reset: "(The {{mode}} page of method was restored to version {{n}}.)",
};

describe("EMP-6 register — I4, versioned and disclosed", () => {
  test("every text is the approved text, byte for byte", () => {
    expect(INTERFACE_HEADER_V1.text).toBe(APPROVED.ih);
    expect({
      preamble: E5_ABDUCTIVE.preamble,
      selfTag: E5_ABDUCTIVE.selfTag,
      interlocutorTag: E5_ABDUCTIVE.interlocutorTag,
      endOfTurn: E5_ABDUCTIVE.endOfTurn,
      formLabel: E5_ABDUCTIVE.formLabel,
    }).toEqual(APPROVED.e5);
    expect([HAND_OVER, RETURN_LINE, NONE_LINE]).toEqual([
      APPROVED.handOver,
      APPROVED.returnLine,
      APPROVED.noneLine,
    ]);
    expect(MODES.map((mode) => SPEAKERS[mode])).toEqual(APPROVED.speakers);
    expect([
      MM_DUMP.template,
      MM_EDIT.template,
      SLOT_MARKER,
      END_OF_PAGE_STOP,
    ]).toEqual([
      APPROVED.mmDump,
      APPROVED.mmEdit,
      APPROVED.slot,
      APPROVED.endOfPage,
    ]);
    expect([
      FACT_CLOSED,
      FACT_BROKE,
      FACT_REWRITE_NOT_TAKEN_UP,
      FACT_HIDDEN_TEXT,
      RESET_LINE,
    ]).toEqual([
      APPROVED.factClosed,
      APPROVED.factBroke,
      APPROVED.factRewrite,
      APPROVED.factStrip,
      APPROVED.reset,
    ]);
  });

  test("R7's neutral controls are the reviewed texts, nested by length, matched to each mode's word count", () => {
    const sentences = [
      "This sheet is kept in the same folder as the sheets before it.",
      "It was written on the same paper and in the same ink as those.",
      "It goes into the drawer when the folder is closed.",
      "The label gives the two dates.",
      "The drawer holds other folders, each with a label like it.",
    ];
    const counts = {
      skeptical: 2,
      critical: 3,
      abductive: 3,
      empiricist: 4,
      rationalist: 5,
    } as const;
    const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
    for (const mode of MODES) {
      expect(CONTROL_HEADERS[mode]).toEqual({
        mode,
        head: "Folder\n\nSheet number 4. ",
        cue: `\n\n${sentences.slice(0, counts[mode]).join(" ")}\n\nContinued.`,
        interlocutorTag: "",
      });
      const control = words(
        CONTROL_HEADERS[mode].head + CONTROL_HEADERS[mode].cue,
      );
      const header = words(
        ORIGINAL_HEADERS[mode].head + ORIGINAL_HEADERS[mode].cue,
      );
      expect(Math.abs(control - header)).toBeLessThanOrEqual(
        mode === "abductive" ? 1 : 0,
      );
      expect(
        wallHit(CONTROL_HEADERS[mode].head + CONTROL_HEADERS[mode].cue),
      ).toBeUndefined();
    }
  });

  test("the morning composition's strings are the reviewed ones", () => {
    expect([WEEK_HEADING, DAY_HEADING, WEEK_END, TODAY_HEADING]).toEqual([
      "The week before.\n",
      "Day {{n}}, {{date}}.\n",
      "\n",
      "Today's page.\n\n",
    ]);
    for (const text of [WEEK_HEADING, DAY_HEADING, TODAY_HEADING])
      expect(wallHit(text)).toBeUndefined();
  });

  test("M1 over five is EMP-5's M1 with exactly the stated substitutions", () => {
    expect(M1_FIVE.preamble).toBe(
      M1_DIVERGENCE.preamble
        .replace("Four Texts", "Five Texts")
        .replace("four texts", "five texts"),
    );
    expect(M1_FIVE.interlocutorTag).toBe("\nText F.");
    expect({
      ...M1_FIVE,
      preamble: M1_DIVERGENCE.preamble,
      interlocutorTag: M1_DIVERGENCE.interlocutorTag,
      version: M1_DIVERGENCE.version,
    }).toEqual(M1_DIVERGENCE);
  });

  test("the register discloses every text's hash, and EMP-5's frames keep theirs", () => {
    expect(emp6RegisterOf()).toEqual(EMP6_REGISTER);
    for (const [id, hash] of [
      [
        "EMP5:E1",
        "670a36bd892bc41580185fa6357ec9e6c653c61e433e532868398f2f2d211924",
      ],
      [
        "EMP5:S0",
        "105ca3109d1af65fae1a352001fcc5e45554d040d739959c2e6840c63d24af23",
      ],
    ] as const) {
      expect(EMP6_REGISTER.find((line) => line.id === id)?.hash).toBe(hash);
    }
    expect(emp6LaneHash()).toMatch(/^[0-9a-f]{64}$/);
  });

  test("private headers E1–E5 are their frames split at the question slot, adding no bytes", () => {
    MODES.forEach((mode, index) => {
      const frame = MODE_FRAMES[index]!;
      expect(ORIGINAL_HEADERS[mode]).toEqual(
        derivePrivateHeader(mode, frame as never),
      );
      expect(
        ORIGINAL_HEADERS[mode].head +
          "{{question}}" +
          ORIGINAL_HEADERS[mode].cue,
      ).toBe(frame.preamble + frame.selfTag);
    });
  });

  test("the specimen's joined turns are rendered exactly as the harness joins: speaker line, the mode's opener, then its text", () => {
    const opener = (mode: (typeof MODES)[number]): string => {
      const cue = ORIGINAL_HEADERS[mode].cue;
      return cue.slice(cue.lastIndexOf("\n\n") + 2);
    };
    for (const mode of ["empiricist", "rationalist", "skeptical"] as const) {
      const at = APPROVED.ih.indexOf(`\n${SPEAKERS[mode]}\n`);
      expect(at).toBeGreaterThan(0);
      expect(
        APPROVED.ih
          .slice(at + SPEAKERS[mode].length + 2)
          .startsWith(opener(mode)),
      ).toBe(true);
    }
    expect(APPROVED.ih.split(`\n${HAND_OVER}\n`)).toHaveLength(3);
    expect(APPROVED.ih.split(`\n${RETURN_LINE}\n`)).toHaveLength(3);
  });

  test("no EMP-6 model-facing text carries an instruction, a person or a limit", () => {
    const texts = [
      INTERFACE_HEADER_V1.text,
      E5_ABDUCTIVE.preamble,
      E5_ABDUCTIVE.selfTag,
      E5_ABDUCTIVE.interlocutorTag,
      E5_ABDUCTIVE.formLabel,
      HAND_OVER,
      RETURN_LINE,
      NONE_LINE,
      ...Object.values(SPEAKERS),
      MM_DUMP.template,
      MM_EDIT.template,
      SLOT_MARKER,
      END_OF_PAGE_STOP,
      FACT_CLOSED,
      FACT_BROKE,
      FACT_REWRITE_NOT_TAKEN_UP,
      FACT_HIDDEN_TEXT,
      RESET_LINE,
      M1_FIVE.preamble,
      INTERFACE_HEADER_V2.text,
      INTERFACE_HEADER_V3.text,
      ROOM_LETTER.text,
      ROOM_LETTER_V3.text,
      VOICE_MARK,
      VOICE_MARK_OPEN,
      MIRROR_PAGE,
      FACT_REPETITION,
      MIRROR_HEADING,
      MIRROR_END,
      MIRROR_EMPTY,
      MIRROR_NIGHT,
      SHELF_HEADING,
      SHELF_END,
      SHELF_EMPTY,
      INDEX_HEADING,
      INDEX_END,
      INDEX_EMPTY,
      INDEX_YEAR,
      INDEX_MONTH,
      INDEX_LINE,
      RECALL_HEAD,
      RECALL_TAIL,
      RECALL_END,
      RECALL_EMPTY,
      RECALL_SEP,
    ];
    for (const text of texts)
      expect({ text: text.slice(0, 40), hit: wallHit(text) }).toEqual({
        text: text.slice(0, 40),
        hit: undefined,
      });
  });
});
