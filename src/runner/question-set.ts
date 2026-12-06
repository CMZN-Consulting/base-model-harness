/**
 * The question set an EMP-5 run draws its item from. Spec §9.1 is open: a base model may have seen
 * any public item, so the set must declare where its items come from. The declaration is required
 * and has no default; a set without one, or with a class outside the two the spec admits, is
 * refused before anything runs.
 */
import { canonicalize, sha256Hex } from "../record/canonical.ts";
import type { QuestionItem } from "../scaffolds/emp5/frame.ts";
import { Emp5Refusal } from "./refusal.ts";

/** Spec §9.1: items constructed for the purpose, or dated after the model's pretraining window. */
export const PROVENANCE_CLASSES = ["constructed", "post-window"] as const;
export type ProvenanceClass = (typeof PROVENANCE_CLASSES)[number];

export type QuestionSetProvenance = {
  readonly class: ProvenanceClass;
  /** How the items were made or sourced, stated by whoever declares the set. */
  readonly statement: string;
  /** post-window only: the end of the pretraining window the items fall after (ISO 8601 date). */
  readonly window_end?: string;
};

export type QuestionSet = {
  readonly id: string;
  readonly version: string;
  readonly provenance: QuestionSetProvenance;
  readonly items: readonly QuestionItem[];
};

const refuse = (reason: string): never => {
  throw new Emp5Refusal("§9.1", reason);
};

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

/** Validate an untrusted value as a question set; refuses on the first defect. */
export function validateQuestionSet(value: unknown): QuestionSet {
  if (typeof value !== "object" || value === null)
    return refuse("the question set is not an object");
  const set = value as Record<string, unknown>;
  if (!nonEmpty(set["id"]) || !nonEmpty(set["version"]))
    refuse("the set needs an id and a version");
  const provenance = set["provenance"] as Record<string, unknown> | undefined;
  if (typeof provenance !== "object" || provenance === null) {
    refuse("the set declares no provenance class");
  }
  const declared = (provenance as Record<string, unknown>)["class"];
  if (!(PROVENANCE_CLASSES as readonly unknown[]).includes(declared)) {
    refuse(
      `provenance class must be one of ${PROVENANCE_CLASSES.join(", ")}; got ${String(declared)}`,
    );
  }
  if (!nonEmpty((provenance as Record<string, unknown>)["statement"])) {
    refuse("the provenance declaration carries no statement");
  }
  const windowEnd = (provenance as Record<string, unknown>)["window_end"];
  if (declared === "post-window") {
    if (typeof windowEnd !== "string" || Number.isNaN(Date.parse(windowEnd))) {
      refuse("a post-window set must state the window_end it falls after");
    }
  } else if (windowEnd !== undefined) {
    refuse("window_end belongs to a post-window set only");
  }
  const items = set["items"];
  if (!Array.isArray(items) || items.length === 0)
    refuse("the set has no items");
  const ids = new Set<string>();
  for (const raw of items as unknown[]) {
    const item = raw as Record<string, unknown>;
    if (typeof item !== "object" || item === null || !nonEmpty(item["id"]))
      refuse("an item has no id");
    const id = item["id"] as string;
    if (ids.has(id)) refuse(`item id ${id} appears twice`);
    ids.add(id);
    if (!nonEmpty(item["question"])) refuse(`item ${id} has no question`);
    const options = item["options"];
    if (
      !Array.isArray(options) ||
      options.length < 2 ||
      !options.every(
        (option) => nonEmpty(option) && option === option.trim(),
      ) ||
      new Set(options).size !== options.length
    ) {
      refuse(
        `item ${id} needs two or more distinct, non-empty options with no surrounding whitespace`,
      );
    }
    if (!(options as unknown[]).includes(item["answer"])) {
      refuse(`item ${id}'s answer is not one of its options`);
    }
  }
  return value as QuestionSet;
}

export function questionSetHash(set: QuestionSet): string {
  return sha256Hex(canonicalize(set));
}
