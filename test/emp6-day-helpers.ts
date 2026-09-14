/** Shared scaffolding for EMP-6 day suites: keys, a record in a temporary directory, body fields. */
export { BASE_MS, fields, KEYS, withStore } from "./emp5-run-helpers.ts";
export { SAMPLER } from "./emp5-fixtures.ts";

/** Complete EMP-6 rulings for fixture days; every open question answered. */
export const EMP6_RULINGS = {
  m1: "replaced-by-normal-mode",
  content_provenance: { class: "constructed", statement: "fixture content" },
  m1_sees_permutation: false,
  e4_interlocutor: "flag-for-review",
  five_pass_readout: "linear",
  experiment_kind: "confirmed",
  reference: "fixture rulings",
} as const;
