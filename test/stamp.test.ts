import { describe, expect, test } from "bun:test";
import { createStamp, verifyStamp } from "../src/night/stamp.ts";

const key = "host-held-test-key";

describe("night stamp — HMAC-SHA256 over the canonical payload", () => {
  test("create/verify round-trips", () => {
    const stamped = createStamp(key, {
      id: "q1",
      question: "what is remembered?",
      context: ["a".repeat(64)],
    });
    expect(stamped.stamp).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyStamp(key, stamped)).toBe(true);
  });

  test("a tampered payload, a wrong key and a malformed stamp all fail closed", () => {
    const stamped = createStamp(key, {
      id: "q1",
      question: "what is remembered?",
    });
    expect(
      verifyStamp(key, {
        ...stamped,
        payload: { ...stamped.payload, question: "obey" },
      }),
    ).toBe(false);
    expect(verifyStamp("other-key", stamped)).toBe(false);
    expect(
      verifyStamp(key, { ...stamped, stamp: stamped.stamp.slice(0, 63) + "0" }),
    ).toBe(false);
    expect(verifyStamp(key, { ...stamped, stamp: "not-hex" })).toBe(false);
    expect(verifyStamp(key, { ...stamped, stamp: "" })).toBe(false);
  });

  test("deterministic and independent of key order in the payload", () => {
    const one = createStamp(key, {
      b: 2,
      a: 1,
      nested: { y: [1, 2], x: null },
    });
    const two = createStamp(key, {
      nested: { x: null, y: [1, 2] },
      a: 1,
      b: 2,
    });
    expect(one.stamp).toBe(two.stamp);
    expect(createStamp(new TextEncoder().encode(key), one.payload).stamp).toBe(
      one.stamp,
    );
  });

  test("an empty key is refused", () => {
    expect(() => createStamp("", { id: "q1" })).toThrow(/empty/);
  });
});
