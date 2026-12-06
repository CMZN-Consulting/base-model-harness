/**
 * The questions EMP-5 cannot answer for itself. Each is an explicit input with no default: a run
 * without all of them is refused, and the values in force are fixed in the pre-registration.
 *
 *   §9.2  m1_sees_permutation — whether M1's slots name each text's form, or only its letter.
 *   §9.3  e4_interlocutor — how E4's imagined-interlocutor tails are archived. Both values keep I11
 *         unchanged (the tail is cut at the sampler and archived as SELF: imagined); "flag-for-review"
 *         also marks E4's archives, because a letter's doubt-form and a second voice are adjacent.
 *   §5.1  five_pass_readout — how the four E readouts pool into the five-pass arm's forecast. Not one
 *         of §9's questions, but M1 may not adjudicate and nothing may sit above it, so the pool is a
 *         rule and the rule is a ruling.
 */
import { Emp5Refusal } from "./refusal.ts";

export const E4_INTERLOCUTOR_HANDLING = ["uniform", "flag-for-review"] as const;
export const FIVE_PASS_READOUTS = ["linear", "logarithmic"] as const;

export type Emp5Rulings = {
  readonly m1_sees_permutation: boolean;
  readonly e4_interlocutor: (typeof E4_INTERLOCUTOR_HANDLING)[number];
  readonly five_pass_readout: (typeof FIVE_PASS_READOUTS)[number];
  /** Where the rulings were given, so the record can be traced to them. */
  readonly reference: string;
};

/** Validate an untrusted value as the rulings; refuses naming the open question that is missing. */
export function validateRulings(value: unknown): Emp5Rulings {
  if (typeof value !== "object" || value === null) {
    throw new Emp5Refusal("§9", "no rulings were supplied");
  }
  const rulings = value as Record<string, unknown>;
  if (typeof rulings["m1_sees_permutation"] !== "boolean") {
    throw new Emp5Refusal("§9.2", "m1_sees_permutation is not ruled");
  }
  if (
    !(E4_INTERLOCUTOR_HANDLING as readonly unknown[]).includes(
      rulings["e4_interlocutor"],
    )
  ) {
    throw new Emp5Refusal(
      "§9.3",
      `e4_interlocutor is not ruled (one of ${E4_INTERLOCUTOR_HANDLING.join(", ")})`,
    );
  }
  if (
    !(FIVE_PASS_READOUTS as readonly unknown[]).includes(
      rulings["five_pass_readout"],
    )
  ) {
    throw new Emp5Refusal(
      "§5.1",
      `five_pass_readout is not ruled (one of ${FIVE_PASS_READOUTS.join(", ")})`,
    );
  }
  const reference = rulings["reference"];
  if (typeof reference !== "string" || reference.trim().length === 0) {
    throw new Emp5Refusal(
      "§9",
      "the rulings carry no reference to where they were given",
    );
  }
  return value as Emp5Rulings;
}
