/**
 * The history repo (spec EMP6 §K.3, §L.5): a separate git repository on the host, never mounted into
 * a container and without a remote, holding one commit per sleep for the director's review — blame,
 * word diffs, `git diff day-6 day-7 -- headers/`. The record stays the source of truth: every file
 * committed must equal its view of the record byte for byte, or the commit is refused and the
 * refusal is a signed chain entry. Nothing in the runner or in any prompt reads this repository.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { canonicalize, sha256Hex } from "../record/canonical.ts";
import type { Entry } from "../record/entry.ts";
import { SLOT_MARKER } from "../scaffolds/emp6/mm.ts";
import { bodyFields } from "./emp5-record.ts";
import { currentHeader, MODES } from "./emp6-headers.ts";
import { EMP6, type Emp6Writer } from "./emp6-record.ts";
import { keptHashes, titleOf, weekEvents } from "./emp6-stores.ts";

export const HISTORY_ROLES = ["harness", "mm", "director"] as const;
export type HistoryRole = (typeof HISTORY_ROLES)[number];

/** The files a day's commit holds, as the record shows them: path → exact bytes. */
export function historyViews(
  entries: readonly Entry[],
  today: string,
): Readonly<Record<string, string>> {
  const views: Record<string, string> = {};
  for (const mode of MODES) {
    const { header } = currentHeader(entries, mode);
    views[`headers/${mode}.json`] = canonicalize({
      mode: header.mode,
      head: header.head,
      cue: header.cue,
      interlocutorTag: header.interlocutorTag,
    });
    views[`headers/${mode}.lines.txt`] = sentenceLines(
      header.head + SLOT_MARKER + header.cue,
    );
  }
  const date = today.slice(0, 10);
  const dumps = entries.filter((entry) => {
    const body = bodyFields(entry.body);
    return (
      entry.kind === "consolidation" &&
      body?.["type"] === "MM_DUMP" &&
      entry.ts.startsWith(date)
    );
  });
  views["daily/today.txt"] = dumps
    .map((entry) => `${String(bodyFields(entry.body)?.["text"])}\n`)
    .join("\n");
  views["weekly/week.txt"] = weekEvents(entries, today)
    .flatMap((day) => day.lines.map((line) => `${day.date} ${line}\n`))
    .join("");
  const kept = keptHashes(entries);
  views["longterm/kept.txt"] = entries
    .filter((entry) => kept.has(entry.hash))
    .map((entry) => `${entry.hash} ${titleOf(entry)}\n`)
    .join("");
  return views;
}

/** One sentence to a line, for git blame. */
export function sentenceLines(text: string): string {
  const lines = text
    .split(/(?<=[.?!])\s+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.map((line) => `${line}\n`).join("");
}

export type HistoryCommit =
  | {
      readonly status: "committed";
      readonly commit: string;
      readonly tag: string;
    }
  | { readonly status: "refused"; readonly entry: Entry };

export async function commitHistory(
  writer: Emp6Writer,
  commit: {
    readonly repoDir: string;
    readonly day: number;
    readonly today: string;
    readonly role: HistoryRole;
    /** What is about to be committed: path → bytes. Checked against historyViews first. */
    readonly files: Readonly<Record<string, string>>;
  },
): Promise<HistoryCommit> {
  if (!(HISTORY_ROLES as readonly string[]).includes(commit.role)) {
    throw new Error(`history role must be one of ${HISTORY_ROLES.join(", ")}`);
  }
  const entries = writer.entries();
  const views = historyViews(entries, commit.today);
  const paths = [
    ...new Set([...Object.keys(views), ...Object.keys(commit.files)]),
  ].sort();
  const mismatches = paths
    .filter((path) => views[path] !== commit.files[path])
    .map((path) => ({
      path,
      expected_sha256:
        views[path] === undefined ? null : sha256Hex(views[path] as string),
      actual_sha256:
        commit.files[path] === undefined
          ? null
          : sha256Hex(commit.files[path] as string),
    }));
  if (mismatches.length > 0) {
    const entry = await writer.append({
      provenance: "SELF",
      author: "harness",
      kind: "experiment",
      body: {
        experiment: EMP6,
        type: "HISTORY_REFUSAL",
        day: commit.day,
        role: commit.role,
        mismatches,
      },
    });
    return { status: "refused", entry };
  }
  for (const [path, bytes] of Object.entries(commit.files)) {
    const target = join(commit.repoDir, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, "utf8");
  }
  const mirrored = [
    ...MODES.map(
      (mode) =>
        `${mode} ${currentHeader(entries, mode).hash} ${currentHeader(entries, mode).entry.hash}`,
    ),
    ...entries
      .filter(
        (entry) =>
          entry.kind === "consolidation" &&
          entry.ts.startsWith(commit.today.slice(0, 10)),
      )
      .map((entry) => `entry ${entry.hash}`),
  ];
  const git = (...args: string[]): string => {
    const run = Bun.spawnSync(
      [
        "git",
        "-C",
        commit.repoDir,
        "-c",
        "commit.gpgsign=false",
        "-c",
        "tag.gpgsign=false",
        ...args,
      ],
      { stderr: "pipe" },
    );
    if (run.exitCode !== 0)
      throw new Error(`history repo: git ${args[0]}: ${run.stderr.toString()}`);
    return run.stdout.toString().trim();
  };
  git("add", "-A");
  git(
    "-c",
    `user.name=${commit.role}`,
    "-c",
    `user.email=${commit.role}@history.invalid`,
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    `day ${commit.day}`,
    "-m",
    mirrored.join("\n"),
  );
  const tag = `day-${commit.day}`;
  git("tag", tag);
  return { status: "committed", commit: git("rev-parse", "HEAD"), tag };
}
