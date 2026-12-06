/**
 * Digest32 — the only thing the anchoring interface accepts (RECORD_FORMAT §4). It can be
 * constructed from a 32-byte buffer and from nothing else; the brand keeps an arbitrary
 * Uint8Array or string out at the type level, the length check keeps it out at runtime.
 */

declare const digest32Brand: unique symbol;

export type Digest32 = Uint8Array & { readonly [digest32Brand]: true };

export const DIGEST_BYTES = 32;

export function digest32(bytes: Uint8Array): Digest32 {
  if (bytes.length !== DIGEST_BYTES) {
    throw new RangeError(
      `a digest is exactly ${DIGEST_BYTES} bytes, got ${bytes.length}`,
    );
  }
  return Uint8Array.from(bytes) as Digest32;
}

export function digest32FromHex(hex: string): Digest32 {
  if (!/^[0-9a-f]{64}$/i.test(hex))
    throw new RangeError("a digest in hex is exactly 64 hex characters");
  return digest32(Uint8Array.from(Buffer.from(hex, "hex")));
}

export function digest32ToHex(digest: Digest32): string {
  return Buffer.from(digest).toString("hex");
}
