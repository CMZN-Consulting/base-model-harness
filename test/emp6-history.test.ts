import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "../src/record/canonical.ts";
import { verifyEntrySignature } from "../src/record/chain.ts";
import {
  currentHeader,
  proposeEdit,
  registerOriginal,
  writeInterfaceHeader,
} from "../src/runner/emp6-headers.ts";
import {
  commitHistory,
  historyViews,
  sentenceLines,
} from "../src/runner/emp6-history.ts";
import { Emp6Writer } from "../src/runner/emp6-record.ts";
import {
  INTERFACE_HEADER_V1,
  MODES,
  ORIGINAL_HEADERS,
} from "../src/scaffolds/emp6/index.ts";
import { SLOT_MARKER } from "../src/scaffolds/emp6/mm.ts";
import { fields, KEYS, withStore } from "./emp6-day-helpers.ts";

const LANE = "9".repeat(64);
const TODAY = "2026-09-14";

function git(dir: string, ...args: string[]): string {
  const run = Bun.spawnSync(["git", "-C", dir, ...args], { stderr: "pipe" });
  if (run.exitCode !== 0)
    throw new Error(`git ${args.join(" ")}: ${run.stderr.toString()}`);
  return run.stdout.toString().trim();
}

async function withHistory(
  body: (ctx: { writer: Emp6Writer; repoDir: string }) => Promise<void>,
): Promise<void> {
  const repoDir = await mkdtemp(join(tmpdir(), "emp6-history-"));
  try {
    git(repoDir, "init", "-q");
    await withStore(async (store) => {
      const writer = new Emp6Writer(store, KEYS.privateKey, LANE);
      await writeInterfaceHeader(writer, {
        author: "director",
        text: INTERFACE_HEADER_V1.text,
      });
      for (const mode of MODES)
        await registerOriginal(writer, ORIGINAL_HEADERS[mode]);
      await body({ writer, repoDir });
    });
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
}

describe("EMP-6 history repo (§K.3, §L.5)", () => {
  test("the views hold each header's exact bytes, hashing to its record hash, and a one-sentence-per-line copy", async () => {
    await withHistory(async ({ writer }) => {
      await proposeEdit(writer, {
        mode: "critical",
        author: "mm",
        page: `A first sentence. A second one? ${SLOT_MARKER}\n\nA cue.`,
        slotMarker: SLOT_MARKER,
        day: [],
        bound: "none",
      });
      const views = historyViews(writer.entries(), TODAY);
      for (const mode of MODES) {
        expect(sha256Hex(views[`headers/${mode}.json`] as string)).toBe(
          currentHeader(writer.entries(), mode).hash,
        );
        expect(views[`headers/${mode}.lines.txt`]).toBeString();
      }
      expect(views["headers/critical.lines.txt"]).toBe(
        sentenceLines(
          `A first sentence. A second one? ${SLOT_MARKER}\n\nA cue.`,
        ),
      );
      expect(sentenceLines("One. Two? Three! Four")).toBe(
        "One.\nTwo?\nThree!\nFour\n",
      );
      expect(Object.keys(views).some((path) => path.startsWith("daily/"))).toBe(
        true,
      );
      expect(
        Object.keys(views).some((path) => path.startsWith("weekly/")),
      ).toBe(true);
      expect(
        Object.keys(views).some((path) => path.startsWith("longterm/")),
      ).toBe(true);
    });
  });

  test("a commit whose bytes equal the record view is made by role, names the day and the record hashes, and is tagged", async () => {
    await withHistory(async ({ writer, repoDir }) => {
      const views = historyViews(writer.entries(), TODAY);
      const outcome = await commitHistory(writer, {
        repoDir,
        day: 3,
        today: TODAY,
        role: "mm",
        files: views,
      });
      expect(outcome.status).toBe("committed");
      expect(git(repoDir, "log", "-1", "--format=%an")).toBe("mm");
      const message = git(repoDir, "log", "-1", "--format=%B");
      expect(message).toContain("day 3");
      for (const mode of MODES)
        expect(message).toContain(currentHeader(writer.entries(), mode).hash);
      expect(git(repoDir, "tag", "--list")).toBe("day-3");
      for (const [path, bytes] of Object.entries(views)) {
        expect(await readFile(join(repoDir, path), "utf8")).toBe(bytes);
      }
    });
  });

  test("a commit whose bytes differ from the record view is refused, the refusal is a signed chain entry, and the repo is untouched", async () => {
    await withHistory(async ({ writer, repoDir }) => {
      const views = historyViews(writer.entries(), TODAY);
      const first = await commitHistory(writer, {
        repoDir,
        day: 1,
        today: TODAY,
        role: "harness",
        files: views,
      });
      expect(first.status).toBe("committed");
      const commits = git(repoDir, "rev-list", "--count", "HEAD");
      const drifted = {
        ...views,
        "headers/skeptical.json": `${views["headers/skeptical.json"]} `,
      };
      const extra = { ...views, "headers/unreviewed.txt": "text" };
      const { ["weekly/week.txt"]: _missing, ...missing } = views;
      for (const files of [drifted, extra, missing]) {
        const outcome = await commitHistory(writer, {
          repoDir,
          day: 2,
          today: TODAY,
          role: "mm",
          files,
        });
        expect(outcome.status).toBe("refused");
        if (outcome.status !== "refused") return;
        expect(fields(outcome.entry)).toMatchObject({
          type: "HISTORY_REFUSAL",
          day: 2,
        });
        expect(verifyEntrySignature(outcome.entry, KEYS.publicKey)).toBe(true);
      }
      expect(git(repoDir, "rev-list", "--count", "HEAD")).toBe(commits);
      expect(git(repoDir, "status", "--porcelain")).toBe("");
      expect(git(repoDir, "tag", "--list")).toBe("day-1");
    });
  });

  test("a role outside harness, mm and director is refused before anything is written", async () => {
    await withHistory(async ({ writer, repoDir }) => {
      const views = historyViews(writer.entries(), TODAY);
      await expect(
        commitHistory(writer, {
          repoDir,
          day: 1,
          today: TODAY,
          role: "score" as never,
          files: views,
        }),
      ).rejects.toThrow(/role/);
      expect(
        Bun.spawnSync(["git", "-C", repoDir, "rev-parse", "HEAD"]).exitCode,
      ).not.toBe(0);
    });
  });

  test("no module that builds a prompt or runs a day reads the history repo", async () => {
    const dir = new URL("../src/runner", import.meta.url).pathname;
    for (const file of await readdir(dir)) {
      if (!file.endsWith(".ts") || file === "emp6-history.ts") continue;
      const source = await readFile(join(dir, file), "utf8");
      expect({ file, reads: source.includes("emp6-history") }).toEqual({
        file,
        reads: false,
      });
    }
  });
});
