/**
 * The director's hand on the pages of method (R4, R5; the gate of 2026-09-18): list each way's
 * versions with what is in force and what is pending; keep a pending rewrite so it stands from the
 * next reach; correct one by restoring an earlier version, with the fact line the page will show.
 * A reason may be given for the record; it never reaches the page.
 *
 *   bun run sitting:pages                       list
 *   bun run sitting:pages keep MODE VERSION [-- reason…]
 *   bun run sitting:pages correct MODE TO_VERSION [-- reason…]
 */
import { createPrivateKey } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { RecordStore } from "../record/store.ts";
import { fill } from "../scaffolds/emp5/frame.ts";
import { RESET_LINE } from "../scaffolds/emp6/facts.ts";
import { emp6LaneHash } from "../scaffolds/emp6/index.ts";
import { MODES, type Mode } from "../scaffolds/emp6/modes.ts";
import {
  headerInForce,
  headerSeries,
  recordDecision,
  resetHeader,
} from "./emp6-headers.ts";
import { Emp6Writer } from "./emp6-record.ts";

const ROOT = join(import.meta.dir, "../..");
const RECORD =
  process.env["SITTING_RECORD"] ?? join(ROOT, "data/sitting/record.ndjson");
const KEY_PATH =
  process.env["SITTING_KEY"] ?? join(ROOT, "data/sitting/ed25519.pem");

function modeOf(value: string | undefined): Mode {
  if (value === undefined || !(MODES as readonly string[]).includes(value)) {
    throw new Error(`a page is one of: ${MODES.join(", ")}`);
  }
  return value as Mode;
}

const [command, modeArg, versionArg, ...rest] = process.argv.slice(2);
const store = await RecordStore.open(RECORD);
if (command === undefined || command === "list") {
  for (const mode of MODES) {
    const series = headerSeries(store.entries(), mode);
    const force = headerInForce(store.entries(), mode);
    console.log(
      `${mode}: ${series.length} version(s); in force v${force.version}; pending ${force.pending.map((v) => `v${v.version}`).join(" ") || "none"}`,
    );
    for (const v of series) {
      const restores = (v.entry.body as { restores?: number }).restores;
      console.log(
        `   v${v.version} ${v.entry.ts} ${v.hash.slice(0, 16)}${restores !== undefined ? ` (restores v${restores})` : ""}${v.version === force.version ? "  <- in force" : ""}`,
      );
    }
  }
} else {
  const signer = createPrivateKey(await readFile(KEY_PATH, "utf8"));
  const writer = new Emp6Writer(store, signer, emp6LaneHash());
  const mode = modeOf(modeArg);
  const version = Number(versionArg);
  if (!Number.isInteger(version) || version < 1)
    throw new Error("a version is a positive integer");
  const reason = rest
    .join(" ")
    .replace(/^--\s*/, "")
    .trim();
  if (command === "keep") {
    const entry = await recordDecision(writer, {
      mode,
      version,
      decision: "keep",
      author: "director",
      ...(reason.length > 0 ? { reason } : {}),
    });
    console.log(
      `kept ${mode} v${version} (${entry.hash.slice(0, 16)}); it stands from the next reach`,
    );
  } else if (command === "correct") {
    const outcome = await resetHeader(writer, {
      mode,
      toVersion: version,
      author: "director",
      factLine: (n) => fill(RESET_LINE, { mode, n: String(n) }),
      ...(reason.length > 0 ? { reason } : {}),
    });
    if (outcome.status === "accepted") {
      console.log(
        `${mode} restored to v${version} as v${outcome.version.version} (${outcome.version.entry.hash.slice(0, 16)})`,
      );
    } else {
      console.log(
        `refused: ${outcome.status === "refused" ? outcome.reason : "unchanged"}`,
      );
    }
  } else {
    throw new Error(
      "commands: list | keep MODE VERSION | correct MODE TO_VERSION",
    );
  }
}
