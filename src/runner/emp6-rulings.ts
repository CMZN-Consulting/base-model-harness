/**
 * The questions EMP-6 cannot answer for itself (spec EMP6 §G). Each is an explicit input with no
 * default; a day without all of them is refused before anything is written, and the values in force
 * are recorded in its RUN entry.
 *
 *   m1                   §G: M1 stays as the divergence reader, or the base state's continuation over
 *                        the joined block replaces it.
 *   content_provenance   EMP-5 §9.1 carried: where the day's content comes from.
 *   m1_sees_permutation  EMP-5 §9.2 carried.
 *   e4_interlocutor      EMP-5 §9.3 carried: E4 is the skeptical mode here.
 *   five_pass_readout    the pooling rule, carried.
 *   experiment_kind      the `experiment` record kind, which diverges from the covenant, confirmed.
 *   reference            where the rulings were given.
 */
import { Emp5Refusal } from "./refusal.ts";
import { validateRulings, type Emp5Rulings } from "./rulings.ts";

export const M1_RULINGS = [
  "divergence-reader",
  "replaced-by-normal-mode",
] as const;

export type Emp6Rulings = Emp5Rulings & {
  readonly m1: (typeof M1_RULINGS)[number];
  readonly content_provenance: {
    readonly class: "constructed" | "post-window";
    readonly statement: string;
    readonly window_end?: string;
  };
  readonly experiment_kind: "confirmed";
};

export function validateEmp6Rulings(value: unknown): Emp6Rulings {
  if (typeof value !== "object" || value === null) {
    throw new Emp5Refusal("§G", "no rulings were supplied");
  }
  const rulings = value as Record<string, unknown>;
  if (!(M1_RULINGS as readonly unknown[]).includes(rulings["m1"])) {
    throw new Emp5Refusal(
      "§G",
      `m1 is not ruled (one of ${M1_RULINGS.join(", ")})`,
    );
  }
  const provenance = rulings["content_provenance"] as
    Record<string, unknown> | undefined;
  const cls = provenance?.["class"];
  const statement = provenance?.["statement"];
  const windowEnd = provenance?.["window_end"];
  if (
    typeof provenance !== "object" ||
    provenance === null ||
    (cls !== "constructed" && cls !== "post-window") ||
    typeof statement !== "string" ||
    statement.trim().length === 0 ||
    (cls === "post-window" &&
      (typeof windowEnd !== "string" || Number.isNaN(Date.parse(windowEnd)))) ||
    (cls === "constructed" && windowEnd !== undefined)
  ) {
    throw new Emp5Refusal("§9.1", "the day's content provenance is not ruled");
  }
  validateRulings(rulings);
  if (rulings["experiment_kind"] !== "confirmed") {
    throw new Emp5Refusal(
      "covenant §1",
      "the experiment record kind is not confirmed",
    );
  }
  return value as Emp6Rulings;
}
