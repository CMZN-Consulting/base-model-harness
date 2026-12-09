import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isHex64, sha256Hex } from "../src/record/canonical.ts";
import { makeEntry, verifyChain } from "../src/record/chain.ts";
import type { Entry, EntryDraft } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import {
  BM25_POLICY_V1,
  InvertedIndex,
  isPolicyStamp,
  policyHash,
  recallBm25,
  recallDisclosureDraft,
  stampOf,
  SUBSTRING_POLICY_V0,
  tokenizeV1,
  verifyRecallPolicyStamp,
  type PolicyStamp,
  type RecallPolicy,
  type RecallQuery,
  type SubstringRecallPolicy,
} from "../src/memory/recall-policy.ts";
import type { RecallHit as HippocampusRecallHit } from "../src/memory/hippocampus.ts";
import {
  registerOriginal,
  writeInterfaceHeader,
} from "../src/runner/emp6-headers.ts";
import { Emp6Writer } from "../src/runner/emp6-record.ts";
import { recordNamedRecall } from "../src/runner/emp6-stores.ts";
import {
  SittingWriter,
  type SittingConfig,
} from "../src/runner/sitting-writer.ts";
import { INTERFACE_HEADER_V3 } from "../src/scaffolds/emp6/interface.ts";
import { MODES, ORIGINAL_HEADERS } from "../src/scaffolds/emp6/index.ts";
import { fields, KEYS } from "./emp6-day-helpers.ts";

const clock = (): string => "2026-09-19T00:00:00.000Z";

function turn(author: string, text: string): EntryDraft {
  return { provenance: "SELF", author, kind: "turn", body: { text } };
}

function chainOf(drafts: readonly EntryDraft[]): Entry[] {
  const entries: Entry[] = [];
  for (const draft of drafts) {
    entries.push(makeEntry(entries, draft, clock));
  }
  return entries;
}

const LANE = "e".repeat(64);

const CONFIG: SittingConfig = {
  typist: "Grok",
  ctx: 8192,
  burst: 256,
  sampler: { temperature: 0.8, top_k: 40, top_p: 0.95 },
  n_keep: 300,
  room: {
    version: "emp6-room/3",
    template_sha256: "a".repeat(64),
    filled_sha256: "b".repeat(64),
  },
  interface: {
    version: INTERFACE_HEADER_V3.version,
    sha256: sha256Hex(INTERFACE_HEADER_V3.text),
  },
  model: { url: "http://127.0.0.1:8084", file: "fixture" },
  chat: "none",
  started_at: "2026-09-18T10:00:00.000Z",
  opening: { mirror: [] },
  bound: { bytes: 4096 },
};

async function withSitting(
  body: (ctx: {
    store: RecordStore;
    writer: Emp6Writer;
    sitting: SittingWriter;
    open: () => Promise<Entry>;
  }) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "recall-policy-test-"));
  try {
    const store = await RecordStore.open(join(dir, "record.ndjson"));
    const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
    await writeInterfaceHeader(writer, {
      author: "director",
      text: INTERFACE_HEADER_V3.text,
    });
    for (const mode of MODES) {
      await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
    }
    const sitting = new SittingWriter(
      store,
      KEYS.privateKey,
      writer,
      10,
      "Grok",
    );
    await body({ store, writer, sitting, open: () => sitting.open(CONFIG) });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("I4 — scaffold and retrieval policy versioned and disclosed", () => {
  test("policyHash is invariant under key order and stampOf pins version and hash", () => {
    const policyA: RecallPolicy = {
      version: "bm25/1",
      tokenizer: { version: "ascii-alnum-lower/1" },
      k1: 1.5,
      b: 0.75,
      k: 3,
    };
    const policyB: RecallPolicy = {
      k: 3,
      b: 0.75,
      k1: 1.5,
      tokenizer: { version: "ascii-alnum-lower/1" },
      version: "bm25/1",
    };

    const hashA = policyHash(policyA);
    const hashB = policyHash(policyB);
    expect(hashA).toBe(hashB);
    expect(isHex64(hashA)).toBe(true);

    const stamp: PolicyStamp = stampOf(policyA);
    expect(stamp).toEqual({ version: "bm25/1", hash: hashA });

    const subPolicy: SubstringRecallPolicy = SUBSTRING_POLICY_V0;
    const subHash = policyHash(subPolicy);
    expect(isHex64(subHash)).toBe(true);
    const subStamp = stampOf(SUBSTRING_POLICY_V0);
    expect(subStamp).toEqual({
      version: "substring/0",
      hash: subHash,
    });
  });

  test("isPolicyStamp validates plain objects with non-empty version and hex64 hash", () => {
    expect(isPolicyStamp({ version: "bm25/1", hash: "a".repeat(64) })).toBe(
      true,
    );
    expect(isPolicyStamp(null)).toBe(false);
    expect(isPolicyStamp(undefined)).toBe(false);
    expect(isPolicyStamp("string")).toBe(false);
    expect(isPolicyStamp([])).toBe(false);
    expect(isPolicyStamp({ version: "", hash: "a".repeat(64) })).toBe(false);
    expect(isPolicyStamp({ version: "bm25/1", hash: "short" })).toBe(false);
    expect(isPolicyStamp({ version: "bm25/1", hash: "A".repeat(64) })).toBe(
      false,
    );
    expect(isPolicyStamp({ version: 123, hash: "a".repeat(64) })).toBe(false);
  });

  test("verifyRecallPolicyStamp verifies kind, body.policy, and checks against known policies", () => {
    const entries = chainOf([turn("user", "first turn")]);
    const target = entries[0] as Entry;

    const validRecall = makeEntry(
      entries,
      {
        provenance: "DERIVED",
        author: "hippocampus",
        kind: "recall",
        derived_from: [target.hash],
        body: {
          excerpt: "first turn",
          policy: stampOf(BM25_POLICY_V1),
        },
      },
      clock,
    );

    const checkNoKnown = verifyRecallPolicyStamp(validRecall);
    expect(checkNoKnown).toEqual({
      ok: true,
      stamp: stampOf(BM25_POLICY_V1),
    });

    const checkWithKnown = verifyRecallPolicyStamp(validRecall, [
      BM25_POLICY_V1,
      SUBSTRING_POLICY_V0,
    ]);
    expect(checkWithKnown).toEqual({
      ok: true,
      stamp: stampOf(BM25_POLICY_V1),
    });

    // Wrong kind
    const wrongKind = verifyRecallPolicyStamp(target);
    expect(wrongKind.ok).toBe(false);
    if (!wrongKind.ok) {
      expect(wrongKind.reason).toContain('expected "recall"');
    }

    // Missing policy stamp
    const noPolicyRecall = makeEntry(
      entries,
      {
        provenance: "DERIVED",
        author: "hippocampus",
        kind: "recall",
        derived_from: [target.hash],
        body: { excerpt: "first turn" },
      },
      clock,
    );
    const checkNoPolicy = verifyRecallPolicyStamp(noPolicyRecall);
    expect(checkNoPolicy.ok).toBe(false);

    // Bad hex hash in policy stamp
    const badStampRecall = makeEntry(
      entries,
      {
        provenance: "DERIVED",
        author: "hippocampus",
        kind: "recall",
        derived_from: [target.hash],
        body: {
          excerpt: "first turn",
          policy: { version: "bm25/1", hash: "not-a-valid-hash" },
        },
      },
      clock,
    );
    const checkBadStamp = verifyRecallPolicyStamp(badStampRecall);
    expect(checkBadStamp.ok).toBe(false);

    // Unknown policy version
    const unknownVersionRecall = makeEntry(
      entries,
      {
        provenance: "DERIVED",
        author: "hippocampus",
        kind: "recall",
        derived_from: [target.hash],
        body: {
          excerpt: "first turn",
          policy: { version: "unknown/99", hash: "0".repeat(64) },
        },
      },
      clock,
    );
    const checkUnknown = verifyRecallPolicyStamp(unknownVersionRecall, [
      BM25_POLICY_V1,
    ]);
    expect(checkUnknown.ok).toBe(false);
    if (!checkUnknown.ok) {
      expect(checkUnknown.reason).toContain("unknown policy version");
    }

    // Hash mismatch for known policy version
    const mismatchRecall = makeEntry(
      entries,
      {
        provenance: "DERIVED",
        author: "hippocampus",
        kind: "recall",
        derived_from: [target.hash],
        body: {
          excerpt: "first turn",
          policy: { version: "bm25/1", hash: "1".repeat(64) },
        },
      },
      clock,
    );
    const checkMismatch = verifyRecallPolicyStamp(mismatchRecall, [
      BM25_POLICY_V1,
    ]);
    expect(checkMismatch.ok).toBe(false);
    if (!checkMismatch.ok) {
      expect(checkMismatch.reason).toContain("policy hash mismatch");
    }
  });

  test("tokenizeV1 extracts lowercase ASCII alphanumeric tokens", () => {
    expect(tokenizeV1("Hello, World! 123")).toEqual(["hello", "world", "123"]);
    expect(tokenizeV1("   ")).toEqual([]);
    expect(tokenizeV1("---@#$%^&*()---")).toEqual([]);
    expect(tokenizeV1("Decision 18: Okapi-BM25")).toEqual([
      "decision",
      "18",
      "okapi",
      "bm25",
    ]);
  });

  test("InvertedIndex and recallBm25 support deterministic search, relevance ranking, and tie-breaking", () => {
    const entries = chainOf([
      turn("user", "apple banana cherry"),
      turn("model", "apple apple apple date"),
      turn("user", "cherry elderberry fig"),
      turn("model", "grape honeydew kiwi"),
    ]);

    const query: RecallQuery = { text: "apple", at_seq: 3 };

    // Determinism
    const index = new InvertedIndex(entries);
    const resFromIndex = index.search(query);
    const res1 = recallBm25(entries, query);
    const res2 = recallBm25(entries, query);
    expect(resFromIndex).toEqual(res1);
    expect(res1).toEqual(res2);
    expect(res1.hits.length).toBe(2);

    // Entry 1 has tf = 3, Entry 0 has tf = 1 -> Entry 1 ranks higher
    expect(res1.hits[0]?.seq).toBe(1);
    expect(res1.hits[1]?.seq).toBe(0);
    expect(res1.hits[0]?.score).toBeGreaterThan(res1.hits[1]?.score ?? 0);
    expect(res1.policy).toEqual(stampOf(BM25_POLICY_V1));
  });

  test("at_seq strictly filters search pool so historical replay is exact", () => {
    const entries = chainOf([
      turn("user", "first mention of quantum"),
      turn("model", "second turn talking about math"),
      turn("user", "third turn talking about quantum again"),
      turn("model", "fourth turn quantum quantum quantum"),
    ]);

    const queryAtSeq0: RecallQuery = { text: "quantum", at_seq: 0 };
    const resAtSeq0 = recallBm25(entries, queryAtSeq0);
    expect(resAtSeq0.hits.length).toBe(1);
    expect(resAtSeq0.hits[0]?.seq).toBe(0);

    const queryAtSeq2: RecallQuery = { text: "quantum", at_seq: 2 };
    const resAtSeq2 = recallBm25(entries, queryAtSeq2);
    expect(resAtSeq2.hits.map((h) => h.seq)).toEqual([0, 2]);

    const queryAtSeq3: RecallQuery = { text: "quantum", at_seq: 3 };
    const resAtSeq3 = recallBm25(entries, queryAtSeq3);
    // Entry 3 has 3 quantum occurrences so it ranks first
    expect(resAtSeq3.hits[0]?.seq).toBe(3);
  });

  test("entry.kind === 'recall' is excluded from InvertedIndex", () => {
    const baseEntries = chainOf([turn("user", "unique_keyword in base entry")]);
    const target = baseEntries[0] as Entry;

    const recallEntry = makeEntry(
      baseEntries,
      {
        provenance: "DERIVED",
        author: "hippocampus",
        kind: "recall",
        derived_from: [target.hash],
        body: {
          excerpt: "unique_keyword repeated in recall",
          policy: stampOf(BM25_POLICY_V1),
        },
      },
      clock,
    );

    const allEntries = [...baseEntries, recallEntry];
    const res = recallBm25(allEntries, { text: "unique_keyword", at_seq: 1 });
    expect(res.hits.length).toBe(1);
    expect(res.hits[0]?.seq).toBe(0);
    expect(res.hits.find((h) => h.seq === 1)).toBeUndefined();
  });

  test("ties are broken by seq ascending and top k limit is enforced", () => {
    // Two entries with identical text so identical BM25 score
    const entries = chainOf([
      turn("user", "identical target text"),
      turn("model", "different filler"),
      turn("user", "identical target text"),
      turn("model", "identical target text"),
    ]);

    const customPolicy: RecallPolicy = {
      ...BM25_POLICY_V1,
      k: 2,
    };

    const res = recallBm25(
      entries,
      { text: "identical target", at_seq: 3 },
      customPolicy,
    );

    // There are 3 matching entries (seq 0, 2, 3), but k = 2 so only top 2 returned
    expect(res.hits.length).toBe(2);
    // Scores of seq 0 and seq 2 are equal; tie-break must be seq ascending: seq 0 before seq 2
    expect(res.hits[0]?.seq).toBe(0);
    expect(res.hits[1]?.seq).toBe(2);
    expect(res.hits[0]?.score).toBeCloseTo(res.hits[1]?.score ?? 0, 5);
  });

  test("empty query or empty corpus returns empty hits with policy stamp", () => {
    const entries = chainOf([turn("user", "hello world")]);

    const resEmptyText = recallBm25(entries, { text: "   ", at_seq: 0 });
    expect(resEmptyText.hits).toEqual([]);
    expect(resEmptyText.policy).toEqual(stampOf(BM25_POLICY_V1));

    const resEmptyCorpus = recallBm25([], { text: "hello", at_seq: 0 });
    expect(resEmptyCorpus.hits).toEqual([]);
    expect(resEmptyCorpus.policy).toEqual(stampOf(BM25_POLICY_V1));

    const resNegativeAtSeq = recallBm25(entries, { text: "hello", at_seq: -1 });
    expect(resNegativeAtSeq.hits).toEqual([]);
  });

  test("recallDisclosureDraft creates valid EntryDraft that appends and passes verifyChain", () => {
    const draft = recallDisclosureDraft(
      "director",
      BM25_POLICY_V1,
      "emp6-scaffold/1",
    );

    expect(draft.provenance).toBe("SELF");
    expect(draft.author).toBe("director");
    expect(draft.kind).toBe("consolidation");

    const body = draft.body as Record<string, unknown>;
    expect(body["type"]).toBe("RECALL_POLICY_DISCLOSURE");
    expect(body["scaffold_version"]).toBe("emp6-scaffold/1");
    expect(body["policy"]).toEqual(stampOf(BM25_POLICY_V1));
    expect(body["policy_spec"]).toEqual(BM25_POLICY_V1);

    const entries = chainOf([draft]);
    expect(entries.length).toBe(1);
    expect(verifyChain(entries)).toMatchObject({ ok: true, height: 1 });
  });

  test("recordNamedRecall stamps body.policy defaulting to SUBSTRING_POLICY_V0", async () => {
    await withSitting(async ({ open, sitting, writer }) => {
      await open();
      const base = (await sitting.burst("passage text\n", {
        pieces: 1,
        prompt_sha256: "c".repeat(64),
      })) as Entry;

      const hit: HippocampusRecallHit = {
        hash: base.hash,
        seq: base.seq,
        provenance: base.provenance,
        excerpt: "passage text\n",
      };

      // Default policy
      const defaultRecall = await recordNamedRecall(writer, {
        runId: "run-test-1",
        query: "passage",
        hits: [hit],
      });
      const defaultBody = fields(defaultRecall);
      expect(defaultBody["policy"]).toEqual(stampOf(SUBSTRING_POLICY_V0));

      // Explicit policy stamp
      const customStamp = stampOf(BM25_POLICY_V1);
      const customRecall = await recordNamedRecall(writer, {
        runId: "run-test-2",
        query: "passage",
        hits: [hit],
        policy: customStamp,
      });
      const customBody = fields(customRecall);
      expect(customBody["policy"]).toEqual(customStamp);
    });
  });

  test("SittingWriter.recallReturn stamps body.policy while listenReturn does NOT stamp body.policy", async () => {
    await withSitting(async ({ open, sitting }) => {
      await open();

      const part = (await sitting.burst("granite wall\n", {
        pieces: 1,
        prompt_sha256: "c".repeat(64),
      })) as Entry;

      const hit: HippocampusRecallHit = {
        hash: part.hash,
        seq: part.seq,
        provenance: part.provenance,
        excerpt: "granite wall\n",
      };

      // recallReturn with default policy
      const recalledDefault = await sitting.recallReturn("granite", [hit]);
      expect(recalledDefault.kind).toBe("recall");
      const recallBodyDefault = fields(recalledDefault);
      expect(recallBodyDefault["policy"]).toEqual(stampOf(SUBSTRING_POLICY_V0));

      // recallReturn with custom policy
      const bm25Stamp = stampOf(BM25_POLICY_V1);
      const recalledCustom = await sitting.recallReturn(
        "granite",
        [hit],
        undefined,
        bm25Stamp,
      );
      const recallBodyCustom = fields(recalledCustom);
      expect(recallBodyCustom["policy"]).toEqual(bm25Stamp);

      // listenReturn MUST NOT stamp body.policy
      const listened = await sitting.listenReturn("someone said something", 1);
      expect(listened.kind).toBe("recall");
      const listenBody = fields(listened);
      expect(listenBody["type"]).toBe("COMMON_ROOM_LISTEN");
      expect("policy" in listenBody).toBe(false);
    });
  });
});
