/**
 * The common room's mailbox (bridge spec §2): what the always-on listener (`sitting-listen.ts`)
 * receives lands here, outside the signed record. A sitting reads it back for DM letters and for
 * `listen:`; the writer's memory holds only what she reaches for (spec §0, §3) — nothing here is
 * hers until a sitting pulls it in.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { sha256Hex } from "../record/canonical.ts";

export const MAILBOX_KINDS = ["dm", "group", "feed"] as const;
export type MailboxKind = (typeof MAILBOX_KINDS)[number];

export type MailboxRow = {
  readonly received_at: string;
  readonly from: string;
  readonly kind: MailboxKind;
  readonly group?: string;
  /** Sanitized at ingest (sitting-listen.ts); never the raw wire body. */
  readonly body: string;
  /** sha256 of `body`. */
  readonly sha256: string;
};

/** A mailbox row over an already-sanitized body; the hash is computed, never trusted from a caller. */
export function mailboxRow(fields: {
  readonly received_at: string;
  readonly from: string;
  readonly kind: MailboxKind;
  readonly group?: string;
  readonly body: string;
}): MailboxRow {
  return { ...fields, sha256: sha256Hex(fields.body) };
}

export function isMailboxKind(value: unknown): value is MailboxKind {
  return (
    typeof value === "string" &&
    (MAILBOX_KINDS as readonly string[]).includes(value)
  );
}

export function isMailboxRow(value: unknown): value is MailboxRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row["received_at"] === "string" &&
    typeof row["from"] === "string" &&
    isMailboxKind(row["kind"]) &&
    (row["group"] === undefined || typeof row["group"] === "string") &&
    typeof row["body"] === "string" &&
    typeof row["sha256"] === "string"
  );
}

/** Append one row, durably; the mailbox directory is created if this is the first row. */
export async function appendMailboxRow(
  path: string,
  row: MailboxRow,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(row)}\n`);
}

/** Every well-formed row of a mailbox file, in order. A missing file or a malformed line is empty/skipped, never thrown. */
export async function readMailboxRows(
  path: string,
): Promise<readonly MailboxRow[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return [];
  }
  const rows: MailboxRow[] = [];
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isMailboxRow(parsed)) rows.push(parsed);
    } catch {
      /* a malformed line never stops the read */
    }
  }
  return rows;
}

export type Allowlist = readonly string[];

/** §2's default: the room's ear keeps its own list, apart from the server's roster. */
export const DEFAULT_ALLOWLIST: Allowlist = [
  "arda",
  "opus",
  "manager",
  "l0",
  "l1",
  "r0",
  "r1",
  "fable",
];

export async function loadAllowlist(path: string): Promise<Allowlist> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    if (Array.isArray(parsed) && parsed.every((id) => typeof id === "string")) {
      return parsed as readonly string[];
    }
    return DEFAULT_ALLOWLIST;
  } catch {
    return DEFAULT_ALLOWLIST;
  }
}

export function isAllowed(from: string, allowlist: Allowlist): boolean {
  return allowlist.includes(from);
}

/** One line kept of what `listen:` showed (heard.ndjson): speaker, time, sha256 — never the words. */
export type HeardRow = {
  readonly speaker: string;
  readonly time: string;
  readonly sha256: string;
};

export async function appendHeardRow(
  path: string,
  row: HeardRow,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(row)}\n`);
}
