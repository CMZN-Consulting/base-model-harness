import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RecordStore } from "../src/record/store.ts";
import { isHex64, sha256Hex } from "../src/record/canonical.ts";
import {
  assertNotProductionBus,
  chatPageText,
  chatTitle,
  foreignHashOf,
  landChatEnvelope,
  landChatEnvelopeDetailed,
  parseChatEnvelope,
  signChatWsUrl,
  resolveChatWsUrl,
} from "../src/runner/sitting-chat.ts";
import { KEYS } from "./emp6-day-helpers.ts";

describe("sitting chat landing", () => {
  test("titles name the letter; bodies stay off the title line", () => {
    expect(chatTitle("dm", "fable")).toBe("fable, a letter.");
    expect(chatTitle("feed", "grok")).toBe("grok, on the feed.");
    expect(
      chatPageText({ kind: "dm", from: "fable", body: "the cliff holds." }),
    ).toBe("fable, a letter.\nthe cliff holds.");
  });

  test("hello acks and errors are not envelopes", () => {
    expect(parseChatEnvelope({ ok: true, id: "room-a" })).toBeUndefined();
    expect(parseChatEnvelope({ ok: false, error: "taken" })).toBeUndefined();
    expect(
      parseChatEnvelope({
        kind: "dm",
        from: "fable",
        body: "hi",
        body_sha256: "a".repeat(64),
      }),
    ).toEqual({
      kind: "dm",
      from: "fable",
      body: "hi",
      body_sha256: "a".repeat(64),
    });
  });

  test("HMAC signs ts and sig the way mycelium_hmac does", () => {
    const signed = signChatWsUrl("ws://127.0.0.1:9210/chat/ws", "secret");
    const url = new URL(signed);
    expect(url.searchParams.get("ts")).toMatch(/^[0-9]+$/);
    expect(url.searchParams.get("sig")).toMatch(/^[0-9a-f]{64}$/);
    expect(signChatWsUrl("ws://127.0.0.1:9210/chat/ws", "")).toBe(
      "ws://127.0.0.1:9210/chat/ws",
    );
  });

  test("CHAT_TARGET local vs host; host URL is never defaulted", () => {
    expect(resolveChatWsUrl({})).toBe("ws://127.0.0.1:9210/chat/ws");
    expect(
      resolveChatWsUrl({ CHAT_WS_URL: "ws://127.0.0.1:9211/chat/ws" }),
    ).toBe("ws://127.0.0.1:9211/chat/ws");
    expect(
      resolveChatWsUrl({
        CHAT_TARGET: "host",
        CHAT_WS_URL_HOST: "ws://10.0.0.9:9210/chat/ws",
      }),
    ).toBe("ws://10.0.0.9:9210/chat/ws");
    expect(() => resolveChatWsUrl({ CHAT_TARGET: "host" })).toThrow(
      /CHAT_WS_URL_HOST/,
    );
  });

  test("the production chat bus is refused in every mode (never the production bus, 2026-09-18)", () => {
    expect(() =>
      resolveChatWsUrl({ CHAT_WS_URL: "ws://127.0.0.1:9110/chat/ws" }),
    ).toThrow(/production chat bus/);
    expect(() =>
      resolveChatWsUrl({
        CHAT_TARGET: "host",
        CHAT_WS_URL_HOST: "ws://10.0.0.9:9110/chat/ws",
      }),
    ).toThrow(/production chat bus/);
    expect(() => assertNotProductionBus("ws://127.0.0.1:9110/chat/ws")).toThrow(
      /9110/,
    );
    expect(assertNotProductionBus("ws://127.0.0.1:9210/chat/ws")).toBe(
      "ws://127.0.0.1:9210/chat/ws",
    );
  });

  test("a letter is sanitized at ingest: the stripping is its own entry, the letter carries the clean text", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sitting-chat-"));
    try {
      const store = await RecordStore.open(join(dir, "record.ndjson"));
      const raw = "the cliff holds.<!-- and so does this hidden text -->\u200b";
      const landed = await landChatEnvelopeDetailed(store, KEYS.privateKey, {
        kind: "dm",
        from: "fable",
        body: raw,
      });
      expect(landed.stripLog?.kind).toBe("strip_log");
      expect(landed.stripLog?.provenance).toBe("SELF");
      expect(landed.stripLog!.seq).toBeLessThan(landed.letter.seq);
      const log = (landed.stripLog!.body as { strip_log: { rule: string }[] })
        .strip_log;
      expect(log.map((row) => row.rule)).toEqual([
        "html_comment",
        "hidden_unicode",
      ]);
      const body = landed.letter.body as {
        text: string;
        raw_sha256: string;
        strip_log_hash: string;
      };
      expect(body.text).toBe("fable, a letter.\nthe cliff holds.");
      expect(body.raw_sha256).toBe(sha256Hex(raw));
      expect(body.strip_log_hash).toBe(landed.stripLog!.hash);
      expect(landed.letter.derived_from).toEqual([sha256Hex(raw)]);
      const clean = await landChatEnvelopeDetailed(store, KEYS.privateKey, {
        kind: "dm",
        from: "grok",
        body: "nothing hidden here.",
      });
      expect(clean.stripLog).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a landed letter is EXTERNAL_RECORD with a foreign hash", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sitting-chat-"));
    try {
      const store = await RecordStore.open(join(dir, "record.ndjson"));
      const env = {
        kind: "dm",
        from: "fable",
        body: "the cliff holds.",
        body_sha256: "d".repeat(64),
      };
      const entry = await landChatEnvelope(store, KEYS.privateKey, env);
      expect(entry.provenance).toBe("EXTERNAL_RECORD");
      expect(entry.derived_from).toEqual(["d".repeat(64)]);
      expect(isHex64(foreignHashOf(env))).toBe(true);
      const body = entry.body as { text: string };
      expect(body.text.startsWith("fable, a letter.")).toBe(true);
      expect(body.text).toContain("the cliff holds.");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
