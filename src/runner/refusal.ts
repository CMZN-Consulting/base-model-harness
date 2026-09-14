/** A run the harness will not make, or a record it will not write. `rule` names the invariant. */
export class Emp5Refusal extends Error {
  override readonly name = "Emp5Refusal";
  constructor(
    readonly rule: string,
    readonly reason: string,
  ) {
    super(`EMP-5 refused (${rule}): ${reason}`);
  }
}
