import { describe, expect, test } from "bun:test";
import { validateEmp6Rulings } from "../src/runner/emp6-rulings.ts";
import { EMP6_RULINGS } from "./emp6-day-helpers.ts";

describe("EMP-6 §G — no open question is defaulted", () => {
  test("complete rulings are accepted as given", () => {
    expect(validateEmp6Rulings(EMP6_RULINGS)).toEqual(EMP6_RULINGS);
  });

  test("each missing or malformed ruling is refused, naming the question it leaves open", () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ m1: undefined }, /§G.*m1/],
      [{ m1: "both" }, /§G.*m1/],
      [{ content_provenance: undefined }, /§9\.1/],
      [
        { content_provenance: { class: "public-benchmark", statement: "x" } },
        /§9\.1/,
      ],
      [
        { content_provenance: { class: "post-window", statement: "x" } },
        /§9\.1/,
      ],
      [
        { content_provenance: { class: "constructed", statement: "" } },
        /§9\.1/,
      ],
      [{ m1_sees_permutation: undefined }, /§9\.2/],
      [{ e4_interlocutor: undefined }, /§9\.3/],
      [{ five_pass_readout: undefined }, /§5\.1/],
      [{ experiment_kind: undefined }, /kind/],
      [{ experiment_kind: "assumed" }, /kind/],
      [{ reference: "" }, /§9/],
    ];
    for (const [change, rule] of cases) {
      const rulings = { ...EMP6_RULINGS, ...change } as Record<string, unknown>;
      for (const key of Object.keys(change))
        if (change[key] === undefined) delete rulings[key];
      expect(() => validateEmp6Rulings(rulings)).toThrow(rule);
    }
    expect(() => validateEmp6Rulings(undefined)).toThrow();
  });
});
