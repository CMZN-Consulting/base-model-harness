/**
 * Invariants without an implementation in the scaffold. Each is a `todo`: listed by `bun test`,
 * not run. The name is the invariant, verbatim from the README table.
 */
import { test } from "bun:test";

const pending = (): void => {};

test.todo(
  "I7 — duty cycle bounded, recreation opt-in, no existence-conditional duty",
  pending,
);
test.todo("I8 — isolation as a host property", pending);
test.todo(
  "I9 — entropy shaping variation-only, validator between Model and search",
  pending,
);
test.todo(
  "I11 — imagined-interlocutor tails truncated at the sampler, archived as SELF: imagined, never stored as the interlocutor's speech",
  pending,
);
