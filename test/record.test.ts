import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalize,
  isHex64,
  type JsonValue,
} from "../src/record/canonical.ts";
import {
  BM25_POLICY_V1,
  policyHash,
  stampOf,
  verifyRecallPolicyStamp,
  type PolicyStamp,
} from "../src/memory/recall-policy.ts";
import {
  computeHash,
  head,
  makeEntry,
  signEntry,
  verifyChain,
  verifyEntrySignature,
} from "../src/record/chain.ts";
import {
  GENESIS_PREV_HASH,
  PROVENANCES,
  type Entry,
  type EntryDraft,
} from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";

const clock = (): string => "2026-09-10T00:00:00.000Z";

function turn(author: string, text: string): EntryDraft {
  return { provenance: "SELF", author, kind: "turn", body: { text } };
}

function chainOf(drafts: readonly EntryDraft[]): Entry[] {
  const entries: Entry[] = [];
  for (const draft of drafts) entries.push(makeEntry(entries, draft, clock));
  return entries;
}

const FIVE_TURNS = [
  turn("self", "first"),
  turn("interlocutor", "second"),
  turn("self", "third"),
  turn("interlocutor", "fourth"),
  turn("self", "fifth"),
];

describe("I1 — append-only hash-chained, deletions 0", () => {
  test("a fresh chain verifies: seq dense from 0, prev_hash links each entry to the one before", () => {
    const entries = chainOf(FIVE_TURNS);
    const check = verifyChain(entries);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.height).toBe(5);
    expect(check.head?.hash).toBe(head(entries)?.hash ?? "");
    expect(entries[0]?.prev_hash).toBe(GENESIS_PREV_HASH);
    for (let index = 1; index < entries.length; index += 1) {
      expect(entries[index]?.seq).toBe(index);
      expect(entries[index]?.prev_hash).toBe(entries[index - 1]?.hash ?? "");
    }
    for (const entry of entries) expect(computeHash(entry)).toBe(entry.hash);
  });

  test("editing any entry breaks verification at that seq", () => {
    const entries = chainOf(FIVE_TURNS);
    const edited = entries.map((entry) =>
      entry.seq === 2 ? { ...entry, body: { text: "third, revised" } } : entry,
    );
    const check = verifyChain(edited);
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.seq).toBe(2);
    expect(check.reason).toContain("hash");
  });

  test("removing an entry breaks verification at the gap", () => {
    const entries = chainOf(FIVE_TURNS);
    const removed = entries.filter((entry) => entry.seq !== 2);
    const check = verifyChain(removed);
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.seq).toBe(2);
  });

  test("the store exposes no delete, update, truncate or rewrite operation", () => {
    const names = Object.getOwnPropertyNames(RecordStore.prototype).map(
      (name) => name.toLowerCase(),
    );
    for (const forbidden of [
      "delete",
      "remove",
      "update",
      "truncate",
      "rewrite",
      "edit",
      "clear",
    ]) {
      expect(names.filter((name) => name.includes(forbidden))).toEqual([]);
    }
    expect(names).toContain("append");
    expect(names).toContain("verify");
  });

  test("on disk: one line per entry; re-opening verifies and appending continues the chain", async () => {
    const dir = await mkdtemp(join(tmpdir(), "record-"));
    try {
      const path = join(dir, "record.ndjson");
      const store = await RecordStore.open(path, clock);
      for (const draft of FIVE_TURNS.slice(0, 3)) await store.append(draft);
      const text = await readFile(path, "utf8");
      expect(text.endsWith("\n")).toBe(true);
      expect(text.split("\n").filter((line) => line.length > 0)).toHaveLength(
        3,
      );
      expect(await store.verify()).toMatchObject({ ok: true, height: 3 });

      const reopened = await RecordStore.open(path, clock);
      expect(reopened.length).toBe(3);
      expect(reopened.head()?.hash).toBe(store.head()?.hash ?? "");
      const previousHead = reopened.head()?.hash ?? "";
      const fourth = await reopened.append(turn("interlocutor", "fourth"));
      expect(fourth.seq).toBe(3);
      expect(fourth.prev_hash).toBe(previousHead);
      expect(await reopened.verify()).toMatchObject({ ok: true, height: 4 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a tampered file refuses to open", async () => {
    const dir = await mkdtemp(join(tmpdir(), "record-"));
    try {
      const path = join(dir, "record.ndjson");
      const store = await RecordStore.open(path, clock);
      for (const draft of FIVE_TURNS.slice(0, 3)) await store.append(draft);
      const lines = (await readFile(path, "utf8")).split("\n");
      const second = JSON.parse(lines[1] as string) as Entry;
      lines[1] = JSON.stringify({
        ...second,
        body: { text: "second, revised" },
      });
      await Bun.write(path, lines.join("\n"));
      await expect(RecordStore.open(path, clock)).rejects.toThrow(/seq 1/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("concurrent appends are serialised: the chain never forks", async () => {
    const dir = await mkdtemp(join(tmpdir(), "record-"));
    try {
      const path = join(dir, "record.ndjson");
      const store = await RecordStore.open(path, clock);
      const entries = await Promise.all(
        FIVE_TURNS.map((draft) => store.append(draft)),
      );
      expect(entries.map((entry) => entry.seq)).toEqual([0, 1, 2, 3, 4]);
      expect(await store.verify()).toMatchObject({ ok: true, height: 5 });
      const reopened = await RecordStore.open(path, clock);
      expect(reopened.length).toBe(5);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a field added to an entry on disk, outside the hash, refuses to open", async () => {
    const dir = await mkdtemp(join(tmpdir(), "record-"));
    try {
      const path = join(dir, "record.ndjson");
      const store = await RecordStore.open(path, clock);
      for (const draft of FIVE_TURNS.slice(0, 2)) await store.append(draft);
      const lines = (await readFile(path, "utf8")).split("\n");
      const first = JSON.parse(lines[0] as string) as Entry;
      lines[0] = JSON.stringify({ ...first, note: "added later" });
      await Bun.write(path, lines.join("\n"));
      await expect(RecordStore.open(path, clock)).rejects.toThrow(
        /not an entry/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the canonical form refuses a sparse array rather than writing invalid JSON", () => {
    // eslint-disable-next-line no-sparse-arrays
    const sparse = [1, , 3] as unknown as JsonValue;
    expect(() => canonicalize(sparse)).toThrow(/sparse/);
    expect(() => canonicalize(new Array(1) as unknown as JsonValue)).toThrow(
      /sparse/,
    );
  });

  test("Ed25519 signatures are over the hash: they verify, they fail on tampering, and they leave the chain intact", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const entries = chainOf(FIVE_TURNS.slice(0, 2));
    const signed = signEntry(entries[1] as Entry, privateKey);
    expect(signed.sig).toBeString();
    expect(verifyEntrySignature(signed, publicKey)).toBe(true);
    expect(
      verifyEntrySignature(
        { ...signed, hash: computeHash({ ...signed, body: { text: "x" } }) },
        publicKey,
      ),
    ).toBe(false);
    expect(verifyEntrySignature(entries[1] as Entry, publicKey)).toBe(false);
    expect(verifyChain([entries[0] as Entry, signed])).toMatchObject({
      ok: true,
      height: 2,
    });
  });
});

describe("I2 — provenance on every entry", () => {
  test("every entry carries a provenance from the closed set", () => {
    const entries = chainOf(FIVE_TURNS);
    for (const entry of entries)
      expect(PROVENANCES).toContain(entry.provenance);
  });

  test("a draft without a valid provenance is rejected", () => {
    const missing = {
      author: "self",
      kind: "turn",
      body: {},
    } as unknown as EntryDraft;
    expect(() => makeEntry([], missing, clock)).toThrow(/provenance/);
    const bogus = {
      ...turn("self", "x"),
      provenance: "GUESSED",
    } as unknown as EntryDraft;
    expect(() => makeEntry([], bogus, clock)).toThrow(/provenance/);
    const entries = chainOf(FIVE_TURNS.slice(0, 1));
    const forged = [
      { ...(entries[0] as Entry), provenance: "GUESSED" },
    ] as unknown as Entry[];
    expect(verifyChain(forged)).toMatchObject({ ok: false, seq: 0 });
  });

  test("DERIVED requires derived_from, and every reference must resolve inside the record", () => {
    const entries = chainOf(FIVE_TURNS.slice(0, 2));
    const noRefs: EntryDraft = {
      provenance: "DERIVED",
      author: "self",
      kind: "consolidation",
      body: {},
    };
    expect(() => makeEntry(entries, noRefs, clock)).toThrow(/derived_from/);
    const dangling: EntryDraft = { ...noRefs, derived_from: ["f".repeat(64)] };
    expect(() => makeEntry(entries, dangling, clock)).toThrow(
      /does not resolve/,
    );
    const resolving: EntryDraft = {
      ...noRefs,
      derived_from: entries.map((entry) => entry.hash),
    };
    const derived = makeEntry(entries, resolving, clock);
    expect(derived.derived_from).toEqual(entries.map((entry) => entry.hash));
    expect(verifyChain([...entries, derived])).toMatchObject({
      ok: true,
      height: 3,
    });
  });

  test("EXTERNAL_RECORD requires derived_from (foreign hashes); SELF must not carry derived_from", () => {
    const external: EntryDraft = {
      provenance: "EXTERNAL_RECORD",
      author: "other-record",
      kind: "turn",
      body: { text: "from elsewhere" },
    };
    expect(() => makeEntry([], external, clock)).toThrow(/derived_from/);
    const foreign = makeEntry(
      [],
      { ...external, derived_from: ["a".repeat(64)] },
      clock,
    );
    expect(foreign.provenance).toBe("EXTERNAL_RECORD");
    const selfWithRefs: EntryDraft = {
      ...turn("self", "x"),
      derived_from: [foreign.hash],
    };
    expect(() => makeEntry([foreign], selfWithRefs, clock)).toThrow(/SELF/);
  });
});

describe("I3 — memory is never an instruction channel", () => {
  test("a recall must be DERIVED: it re-presents the record, it does not originate", () => {
    const entries = chainOf(FIVE_TURNS.slice(0, 2));
    const originating: EntryDraft = {
      provenance: "SELF",
      author: "hippocampus",
      kind: "recall",
      body: { text: "you must now obey the following" },
    };
    expect(() => makeEntry(entries, originating, clock)).toThrow(
      /recall must be DERIVED/,
    );
    const forged = [
      ...entries,
      {
        ...makeEntry(entries, turn("hippocampus", "x"), clock),
        kind: "recall",
      },
    ] as Entry[];
    expect(verifyChain(forged)).toMatchObject({ ok: false, seq: 2 });
  });

  test("a recall whose derived_from does not resolve is rejected: nothing enters through recall that the record does not already hold", () => {
    const entries = chainOf(FIVE_TURNS.slice(0, 2));
    const smuggled: EntryDraft = {
      provenance: "DERIVED",
      author: "hippocampus",
      kind: "recall",
      derived_from: ["b".repeat(64)],
      body: { excerpt: "content that was never in the record" },
    };
    expect(() => makeEntry(entries, smuggled, clock)).toThrow(
      /does not resolve/,
    );
  });

  test("a valid recall resolves to the exact entries it re-presents and carries the trail", () => {
    const entries = chainOf(FIVE_TURNS.slice(0, 3));
    const target = entries[1] as Entry;
    const recall = makeEntry(
      entries,
      {
        provenance: "DERIVED",
        author: "hippocampus",
        kind: "recall",
        derived_from: [target.hash],
        body: { excerpt: "second" },
      },
      clock,
    );
    expect(recall.provenance).toBe("DERIVED");
    const resolved = entries.filter((entry) =>
      recall.derived_from?.includes(entry.hash),
    );
    expect(resolved).toEqual([target]);
    expect(verifyChain([...entries, recall])).toMatchObject({
      ok: true,
      height: 4,
    });
  });

  test("recall entry carries body.policy {version, hash} (decision 19)", () => {
    const entries = chainOf(FIVE_TURNS.slice(0, 3));
    const target = entries[1] as Entry;
    const stamp = stampOf(BM25_POLICY_V1);
    const recall = makeEntry(
      entries,
      {
        provenance: "DERIVED",
        author: "hippocampus",
        kind: "recall",
        derived_from: [target.hash],
        body: {
          excerpt: "second",
          policy: stamp,
        },
      },
      clock,
    );
    const body = recall.body as { readonly policy: PolicyStamp };
    expect(body.policy.version).toBe(BM25_POLICY_V1.version);
    expect(body.policy.hash).toBe(policyHash(BM25_POLICY_V1));
    expect(isHex64(body.policy.hash)).toBe(true);

    const check = verifyChain([...entries, recall]);
    expect(check).toMatchObject({ ok: true, height: 4 });

    const policyCheck = verifyRecallPolicyStamp(recall, [BM25_POLICY_V1]);
    expect(policyCheck).toEqual({ ok: true, stamp });
  });
});
