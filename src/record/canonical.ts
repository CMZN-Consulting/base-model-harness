import { createHash } from "node:crypto";

export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
/** `undefined` marks an absent optional key; it is omitted from the canonical form. */
export type JsonObject = { readonly [key: string]: JsonValue | undefined };

export const CANONICAL_FORM_VERSION = "1";

/**
 * Canonical form v1 (the `canonical(...)` of RECORD_FORMAT §2):
 *   - object keys sorted by UTF-16 code unit order; keys with value `undefined` omitted;
 *   - no whitespace; strings and keys serialised as by `JSON.stringify`;
 *   - numbers must be finite; `-0` is written as `0`;
 *   - arrays keep their order.
 * Two structurally equal values always produce the same bytes, whatever the key order.
 */
export function canonicalize(value: JsonValue): string {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new TypeError("canonical form: non-finite number");
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (let index = 0; index < value.length; index += 1) {
      if (!(index in value))
        throw new TypeError("canonical form: sparse array");
      items.push(canonicalize(value[index] as JsonValue));
    }
    return "[" + items.join(",") + "]";
  }
  if (typeof value !== "object") {
    throw new TypeError(
      `canonical form: unsupported value of type ${typeof value}`,
    );
  }
  const object = value as JsonObject;
  const keys = Object.keys(object)
    .filter((key) => object[key] !== undefined)
    .sort();
  return (
    "{" +
    keys
      .map(
        (key) =>
          JSON.stringify(key) + ":" + canonicalize(object[key] as JsonValue),
      )
      .join(",") +
    "}"
  );
}

/** SHA-256 of UTF-8 bytes (or raw bytes), as 64 lowercase hex characters. */
export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export const HEX64 = /^[0-9a-f]{64}$/;

export function isHex64(value: unknown): value is string {
  return typeof value === "string" && HEX64.test(value);
}
