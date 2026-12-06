import { describe, expect, test } from "bun:test";
import { verifyEntrySignature } from "../src/record/chain.ts";
import type { Entry } from "../src/record/entry.ts";
import type { RecordStore } from "../src/record/store.ts";
import {
  currentHeader,
  derivePrivateHeader,
  headerHash,
  headerSeries,
  MODES,
  proposeEdit,
  recordDecision,
  registerOriginal,
  resetHeader,
  runHeaders,
  validateSizeBound,
  writeInterfaceHeader,
  type EditProposal,
  type PrivateHeader,
} from "../src/runner/emp6-headers.ts";
import { Emp6Writer } from "../src/runner/emp6-record.ts";
import { answerPrompt } from "../src/scaffolds/emp5/frame.ts";
import { wallHit } from "../src/scaffolds/wall.ts";
import { E_FRAMES, ITEM } from "./emp5-fixtures.ts";
import { fields, KEYS, withStore } from "./emp5-run-helpers.ts";

const SLOT = "[fixture slot]";
const LANE = "a".repeat(64);
const fact = (version: number): string =>
  `fixture fact: restored to version ${version}`;

const header = (mode: (typeof MODES)[number], text = mode): PrivateHeader => ({
  mode,
  head: `Fixture ${text} head. `,
  cue: `\n\nFixture ${text} cue.`,
  interlocutorTag: `\nFixture ${mode} other:`,
});

const page = (h: PrivateHeader): string => h.head + SLOT + h.cue;

const edit = (
  mode: EditProposal["mode"],
  text: string,
  overrides: Partial<EditProposal> = {},
): EditProposal => ({
  mode,
  author: "mm",
  page: text,
  slotMarker: SLOT,
  day: [],
  bound: "none",
  ...overrides,
});

async function withHeaders(
  body: (writer: Emp6Writer, store: RecordStore) => Promise<void>,
): Promise<void> {
  await withStore(async (store) => {
    const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
    for (const mode of MODES) await registerOriginal(writer, header(mode));
    await body(writer, store);
  });
}

const types = (store: RecordStore): string[] =>
  store.entries().map((entry) => String(fields(entry)["type"] ?? entry.kind));

describe("EMP-6 private headers — derivation", () => {
  test("a private header is the approved frame split at its question slot: head + content + cue renders the EMP-5 prompt byte for byte", () => {
    for (const frame of E_FRAMES) {
      const derived = derivePrivateHeader("rationalist", frame);
      expect(derived.head + ITEM.question + derived.cue).toBe(
        answerPrompt(frame, ITEM),
      );
      expect(derived.interlocutorTag).toBe(frame.interlocutorTag);
    }
    const noSlot = { ...E_FRAMES[0]!, preamble: "no slot here" };
    const twoSlots = {
      ...E_FRAMES[0]!,
      preamble: "{{question}} and {{question}}",
    };
    expect(() => derivePrivateHeader("rationalist", noSlot)).toThrow();
    expect(() => derivePrivateHeader("rationalist", twoSlots)).toThrow();
  });

  test("the hash covers head, cue, interlocutor tag and mode", () => {
    const h = header("critical");
    for (const changed of [
      { ...h, head: `${h.head} ` },
      { ...h, cue: `${h.cue} ` },
      { ...h, interlocutorTag: "\nx" },
      { ...h, mode: "skeptical" as const },
    ]) {
      expect(headerHash(changed)).not.toBe(headerHash(h));
    }
    expect(headerHash({ ...h })).toBe(headerHash(h));
  });
});

describe("R1 — MM edits private headers only", () => {
  test("a write to the interface header by anything but the director is refused, and the refusal is recorded", async () => {
    await withHeaders(async (writer, store) => {
      for (const author of ["mm", "harness", "score"]) {
        const outcome = await writeInterfaceHeader(writer, {
          author,
          text: "new interface",
        });
        expect(outcome.status).toBe("refused");
        expect(fields(outcome.entry)).toMatchObject({
          type: "HEADER_REFUSAL",
          rule: "R1",
          attempted_by: author,
          target: "interface",
        });
      }
      expect(
        types(store).filter((t) => t === "INTERFACE_VERSION"),
      ).toHaveLength(0);
      const byDirector = await writeInterfaceHeader(writer, {
        author: "director",
        text: "new interface",
      });
      expect(byDirector.status).toBe("accepted");
      expect(fields(byDirector.entry)).toMatchObject({
        type: "INTERFACE_VERSION",
        author_role: "director",
      });
    });
  });

  test("an MM edit aimed at the interface header is refused and recorded, never applied", async () => {
    await withHeaders(async (writer, store) => {
      const before = store.length;
      const outcome = await proposeEdit(
        writer,
        edit("interface", `anything${SLOT}`),
      );
      expect(outcome).toMatchObject({ status: "refused", rule: "R1" });
      expect(store.length).toBe(before + 1);
    });
  });
});

describe("R2 — every MM edit passes the word wall", () => {
  test("the wall finds second person, request words and limit terms", () => {
    expect(wallHit("The page as it stands.")).toBeUndefined();
    for (const text of [
      "You write here.",
      "please",
      "it must",
      "a limit",
      "the budget",
      "stop now",
      "tokens",
    ]) {
      expect(wallHit(text)).toBeDefined();
    }
  });

  test("an edit that fails the wall is refused, the refusal recorded, and no version appended", async () => {
    await withHeaders(async (writer, store) => {
      const current = currentHeader(store.entries(), "empiricist");
      const outcome = await proposeEdit(
        writer,
        edit("empiricist", `${current.header.head}${SLOT} and you must stop.`),
      );
      expect(outcome).toMatchObject({ status: "refused", rule: "R2" });
      if (outcome.status === "refused")
        expect(fields(outcome.entry)).toMatchObject({
          type: "HEADER_REFUSAL",
          rule: "R2",
          mode: "empiricist",
        });
      expect(headerSeries(store.entries(), "empiricist")).toHaveLength(1);
    });
  });
});

describe("R3 — the header series is append-only", () => {
  test("versions are dense from 1; an accepted edit appends, an unchanged page appends nothing, and nothing is ever removed", async () => {
    await withHeaders(async (writer, store) => {
      const v1 = currentHeader(store.entries(), "skeptical");
      expect(
        await proposeEdit(writer, edit("skeptical", page(v1.header))),
      ).toEqual({
        status: "unchanged",
      });
      const heights: number[] = [store.length];
      const revised = await proposeEdit(
        writer,
        edit("skeptical", `Revised skeptical head. ${SLOT}\n\nRevised cue.`),
      );
      heights.push(store.length);
      expect(revised.status).toBe("accepted");
      if (revised.status !== "accepted") return;
      expect(revised.version).toMatchObject({ mode: "skeptical", version: 2 });
      expect(revised.version.header).toEqual({
        ...v1.header,
        head: "Revised skeptical head. ",
        cue: "\n\nRevised cue.",
      });
      expect(revised.version.entry.kind).toBe("consolidation");
      expect(revised.version.entry.provenance).toBe("DERIVED");
      expect(revised.version.entry.derived_from).toEqual([v1.entry.hash]);
      const series = headerSeries(store.entries(), "skeptical");
      expect(series.map((v) => v.version)).toEqual([1, 2]);
      expect(series[0]?.entry).toEqual(v1.entry);
      expect(heights[1]).toBeGreaterThan(heights[0]!);
      for (const entry of store.entries())
        expect(verifyEntrySignature(entry, KEYS.publicKey)).toBe(true);
    });
  });

  test("an edit names the day it was made in the light of: its entries join derived_from, and a day hash outside the record is refused", async () => {
    await withHeaders(async (writer, store) => {
      const dayEntry = store.entries()[0] as Entry;
      const outcome = await proposeEdit(
        writer,
        edit("critical", `In the light of the day. ${SLOT}\n\nCue.`, {
          day: [dayEntry.hash],
        }),
      );
      if (outcome.status !== "accepted") throw new Error("expected acceptance");
      expect(outcome.version.entry.derived_from).toEqual([
        currentHeader(store.entries().slice(0, -1), "critical").entry.hash,
        dayEntry.hash,
      ]);
      await expect(
        proposeEdit(
          writer,
          edit("critical", `Other. ${SLOT}\n\nCue.`, { day: ["d".repeat(64)] }),
        ),
      ).rejects.toThrow(/does not resolve/);
    });
  });

  test("a page without exactly one slot marker is refused and recorded", async () => {
    await withHeaders(async (writer, store) => {
      for (const text of ["no slot at all", `two ${SLOT} slots ${SLOT}`]) {
        const outcome = await proposeEdit(writer, edit("critical", text));
        expect(outcome).toMatchObject({ status: "refused", rule: "R3" });
      }
      expect(headerSeries(store.entries(), "critical")).toHaveLength(1);
    });
  });
});

describe("R4 and R5 — only the director resets, by restoring an earlier version", () => {
  test("a reset appends a version equal to the restored one, with outside provenance and one fact line, no reason", async () => {
    await withHeaders(async (writer, store) => {
      const v1 = currentHeader(store.entries(), "rationalist");
      await proposeEdit(
        writer,
        edit("rationalist", `Changed. ${SLOT}\n\nChanged cue.`),
      );
      const outcome = await resetHeader(writer, {
        mode: "rationalist",
        toVersion: 1,
        author: "director",
        factLine: fact,
      });
      expect(outcome.status).toBe("accepted");
      if (outcome.status !== "accepted") return;
      expect(outcome.version.version).toBe(3);
      expect(outcome.version.hash).toBe(v1.hash);
      expect(outcome.version.entry.provenance).toBe("EXTERNAL_RECORD");
      expect(outcome.version.entry.derived_from).toEqual([v1.entry.hash]);
      const body = fields(outcome.version.entry);
      expect(body).toMatchObject({
        type: "HEADER_VERSION",
        mode: "rationalist",
        version: 3,
        restores: 1,
        author_role: "director",
        fact: fact(1),
        written_by_model: false,
      });
      expect(body["reason"]).toBeUndefined();
      expect(currentHeader(store.entries(), "rationalist").header).toEqual(
        v1.header,
      );
    });
  });

  test("a reset by MM, the harness or a score is refused and recorded; so is a reset to the current version or one that does not exist", async () => {
    await withHeaders(async (writer, store) => {
      await proposeEdit(
        writer,
        edit("critical", `Second version. ${SLOT}\n\nCue.`),
      );
      for (const author of ["mm", "harness", "score"]) {
        expect(
          await resetHeader(writer, {
            mode: "critical",
            toVersion: 1,
            author,
            factLine: fact,
          }),
        ).toMatchObject({ status: "refused", rule: "R4" });
      }
      for (const toVersion of [2, 9, 0]) {
        expect(
          await resetHeader(writer, {
            mode: "critical",
            toVersion,
            author: "director",
            factLine: fact,
          }),
        ).toMatchObject({ status: "refused", rule: "R4" });
      }
      expect(headerSeries(store.entries(), "critical")).toHaveLength(2);
      expect(types(store).filter((t) => t === "HEADER_REFUSAL")).toHaveLength(
        6,
      );
    });
  });

  test("keep and correct decisions are the director's and are recorded with who, when and which version", async () => {
    await withHeaders(async (writer) => {
      const decision = await recordDecision(writer, {
        mode: "abductive",
        version: 1,
        decision: "keep",
        author: "director",
      });
      expect(fields(decision)).toMatchObject({
        type: "HEADER_DECISION",
        mode: "abductive",
        version: 1,
        decision: "keep",
        author_role: "director",
      });
      expect(decision.ts).toBeString();
      await expect(
        recordDecision(writer, {
          mode: "abductive",
          version: 1,
          decision: "keep",
          author: "score",
        }),
      ).rejects.toThrow(/R4/);
      await expect(
        recordDecision(writer, {
          mode: "abductive",
          version: 7,
          decision: "correct",
          author: "director",
        }),
      ).rejects.toThrow(/R4/);
    });
  });
});

describe("R6 — a size bound per private header, stated explicitly", () => {
  test("the bound must be stated: a positive integer of bytes, or none; anything missing or malformed is refused", () => {
    expect(validateSizeBound("none")).toBe("none");
    expect(validateSizeBound({ bytes: 512 })).toEqual({ bytes: 512 });
    for (const bad of [
      undefined,
      null,
      0,
      512,
      { bytes: 0 },
      { bytes: 1.5 },
      { bytes: -1 },
      "None",
      {},
    ]) {
      expect(() => validateSizeBound(bad)).toThrow(/R6/);
    }
  });

  test("an edit beyond the bound is refused and recorded; the same edit under none is accepted", async () => {
    await withHeaders(async (writer, store) => {
      const long = `${"A long head. ".repeat(20)}${SLOT}\n\nA cue.`;
      expect(
        await proposeEdit(
          writer,
          edit("empiricist", long, { bound: { bytes: 64 } }),
        ),
      ).toMatchObject({ status: "refused", rule: "R6" });
      expect(
        (await proposeEdit(writer, edit("empiricist", long, { bound: "none" })))
          .status,
      ).toBe("accepted");
      expect(headerSeries(store.entries(), "empiricist")).toHaveLength(2);
    });
  });
});

describe("R8 — a RUN records the headers it ran under", () => {
  test("the interface header hash and every mode's current version and hash", async () => {
    await withHeaders(async (writer, store) => {
      await proposeEdit(writer, edit("critical", `Edited. ${SLOT}\n\nCue.`));
      const recorded = runHeaders(store.entries(), "b".repeat(64));
      expect(recorded.interface_header).toBe("b".repeat(64));
      expect(Object.keys(recorded.private_headers).sort()).toEqual(
        [...MODES].sort(),
      );
      expect(recorded.private_headers.critical.version).toBe(2);
      for (const mode of MODES) {
        expect(recorded.private_headers[mode].hash).toBe(
          currentHeader(store.entries(), mode).hash,
        );
      }
    });
  });

  test("a record missing any mode's header cannot describe a run", async () => {
    await withStore(async (store) => {
      const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
      await registerOriginal(writer, header("rationalist"));
      expect(() => runHeaders(store.entries(), "b".repeat(64))).toThrow();
    });
  });
});

void (null as unknown as Entry);
