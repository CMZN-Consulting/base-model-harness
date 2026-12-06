/**
 * Night stamp: HMAC-SHA256 over the canonical form of a payload. A question leaves the harness
 * stamped; an answer is accepted only if it carries a stamp the harness can verify, so what is
 * recorded as `night_q` / `night_a` is what was actually asked and answered. The key is the
 * host's; this module receives it as an argument and never reads it from anywhere.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { canonicalize, type JsonValue } from "../record/canonical.ts";

export const STAMP_ALGORITHM = "HMAC-SHA256";

export type StampKey = string | Uint8Array;

export type Stamped<T extends JsonValue = JsonValue> = {
  readonly payload: T;
  /** 64 lowercase hex characters. */
  readonly stamp: string;
};

const STAMP_HEX = /^[0-9a-f]{64}$/;

function mac(key: StampKey, payload: JsonValue): Buffer {
  if (key.length === 0) throw new RangeError("stamp key must not be empty");
  return createHmac("sha256", key).update(canonicalize(payload)).digest();
}

export function createStamp<T extends JsonValue>(
  key: StampKey,
  payload: T,
): Stamped<T> {
  return { payload, stamp: mac(key, payload).toString("hex") };
}

/** Constant-time verification; malformed stamps fail closed. */
export function verifyStamp<T extends JsonValue>(
  key: StampKey,
  stamped: Stamped<T>,
): boolean {
  if (typeof stamped.stamp !== "string" || !STAMP_HEX.test(stamped.stamp))
    return false;
  const given = Buffer.from(stamped.stamp, "hex");
  const expected = mac(key, stamped.payload);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
