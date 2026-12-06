/**
 * EMP-5 frames: the scaffold type the four forms, the divergence reader and the single-pass
 * control are sampled through, and the pure renderers that turn a frame and an item into a
 * prompt. A frame is data. Every model-facing string lives in a frame definition; this file adds
 * none, so what the Model reads is exactly what the frame hash discloses (I4).
 */
import { scaffoldHash, type Scaffold } from "../../sampler/scaffold.ts";

export const E_FORM_IDS = ["E1", "E2", "E3", "E4"] as const;
export type EFormId = (typeof E_FORM_IDS)[number];
export type FrameId = EFormId | "M1" | "S0";

/** A frame that ends in a claim and a confidence: E1–E4 and the single-pass control S0. */
export type AnswerFrame = Scaffold & {
  readonly id: EFormId | "S0";
  /** Not model-facing: the form's name for the record. */
  readonly form: string;
  /** Appended after the kept text; `{{options}}` is the item's options. */
  readonly readout: string;
};

export type EFrame = AnswerFrame & {
  readonly id: EFormId;
  /** Model-facing only when M1 is shown the permutation (§9.2): `{{form_label}}` in M1's slot. */
  readonly formLabel: string;
};

export type M1Frame = Scaffold & {
  readonly id: "M1";
  readonly form: string;
  /** One block per E-pass, in the run's permutation. `{{letter}}`, `{{text}}`, and in `shown` also `{{form_label}}`. */
  readonly slot: { readonly hidden: string; readonly shown: string };
};

export type Frame = AnswerFrame | M1Frame;

export type QuestionItem = {
  readonly id: string;
  readonly question: string;
  /** The closed answer set; the claim is one of these. */
  readonly options: readonly string[];
  readonly answer: string;
};

/** One E-pass as M1 reads it: the pass's own words, and the label the slot may show. */
export type M1Slot = {
  readonly letter: string;
  readonly formLabel: string;
  readonly text: string;
};

export function frameHash(frame: Frame): string {
  return scaffoldHash(frame);
}

const PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

/**
 * Fill `{{name}}` placeholders in one pass. Values are inserted literally and never rescanned, so a
 * question or a pass text that itself contains `{{…}}` cannot pull anything into the prompt. Every
 * placeholder needs a value and every value needs a placeholder.
 */
export function fill(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  const used = new Set<string>();
  const filled = template.replace(PLACEHOLDER, (_match, name: string) => {
    const value = values[name];
    if (value === undefined)
      throw new TypeError(`template placeholder {{${name}}} has no value`);
    used.add(name);
    return value;
  });
  for (const name of Object.keys(values)) {
    if (!used.has(name))
      throw new TypeError(`value "${name}" has no placeholder in the template`);
  }
  return filled;
}

/** "Yes or No"; "A, B, C or D". */
export function renderOptions(options: readonly string[]): string {
  if (options.length < 2)
    throw new RangeError("an item needs at least two options");
  return options.length === 2
    ? `${options[0]} or ${options[1]}`
    : `${options.slice(0, -1).join(", ")} or ${options[options.length - 1]}`;
}

/** The prompt of an E-pass or of S0: the frame around the question, then the self tag. */
export function answerPrompt(frame: AnswerFrame, item: QuestionItem): string {
  return fill(frame.preamble, { question: item.question }) + frame.selfTag;
}

export function readoutSuffix(frame: AnswerFrame, item: QuestionItem): string {
  return fill(frame.readout, { options: renderOptions(item.options) });
}

/** M1's prompt: the frame around the question, one slot per E-pass in the given order, the self tag. */
export function m1Prompt(
  frame: M1Frame,
  item: QuestionItem,
  slots: readonly M1Slot[],
  showPermutation: boolean,
): string {
  const blocks = slots.map((slot) =>
    showPermutation
      ? fill(frame.slot.shown, {
          letter: slot.letter,
          form_label: slot.formLabel,
          text: slot.text,
        })
      : fill(frame.slot.hidden, { letter: slot.letter, text: slot.text }),
  );
  return (
    fill(frame.preamble, { question: item.question }) +
    blocks.join("") +
    frame.selfTag
  );
}
