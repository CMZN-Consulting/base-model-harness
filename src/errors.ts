/** Thrown by every stub in the scaffold. The unit names the module and function. */
export class NotImplementedError extends Error {
  override readonly name = "NotImplementedError";
  constructor(readonly unit: string) {
    super(`not implemented in the scaffold: ${unit}`);
  }
}

export function notImplemented(unit: string): never {
  throw new NotImplementedError(unit);
}

/** Thrown when a record fails structural or chain validation. */
export class RecordIntegrityError extends Error {
  override readonly name = "RecordIntegrityError";
  constructor(
    readonly seq: number,
    readonly reason: string,
  ) {
    super(`record integrity violated at seq ${seq}: ${reason}`);
  }
}
