/**
 * NDJSON append-only store (RECORD_FORMAT §1): one canonical JSON object per line.
 *
 * The class has exactly two mutating paths into the file — `open` (read) and `append` (one line,
 * O_APPEND, fsync). There is no delete, update, truncate or rewrite; an edit or a removal made by
 * any other means is detected by `verify()` through the hash chain. Anchors (src/anchor) are what
 * make a silent truncation of the tail detectable; the chain alone cannot.
 */
import type { KeyObject } from "node:crypto";
import { mkdir, open, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { RecordIntegrityError } from "../errors.ts";
import { canonicalize } from "./canonical.ts";
import { isoNow, makeEntry, signEntry, verifyChain, type ChainCheck } from "./chain.ts";
import { isEntryShape, type Entry, type EntryDraft } from "./entry.ts";

export function parseNdjson(text: string): Entry[] {
  const entries: Entry[] = [];
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string;
    if (line.length === 0) {
      if (index === lines.length - 1) break; // trailing newline
      throw new RecordIntegrityError(index, "empty line inside the record");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new RecordIntegrityError(index, "line is not JSON");
    }
    if (!isEntryShape(parsed)) throw new RecordIntegrityError(index, "line is not an entry");
    entries.push(parsed);
  }
  return entries;
}

export class RecordStore {
  private constructor(
    readonly path: string,
    private readonly chain: Entry[],
    private readonly clock: () => string,
  ) {}

  /** Open (or create) a record file. An existing file must verify, or opening fails. */
  static async open(path: string, clock: () => string = isoNow): Promise<RecordStore> {
    await mkdir(dirname(path), { recursive: true });
    let text = "";
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const entries = parseNdjson(text);
    const check = verifyChain(entries);
    if (!check.ok) throw new RecordIntegrityError(check.seq, check.reason);
    return new RecordStore(path, entries, clock);
  }

  get length(): number {
    return this.chain.length;
  }

  entries(): readonly Entry[] {
    return this.chain.slice();
  }

  head(): Entry | undefined {
    return this.chain[this.chain.length - 1];
  }

  /**
   * Append one entry: validate against the chain, sign it when a key is given (Ed25519 over the
   * hash, which the signature does not enter), write one line with O_APPEND, fsync, then adopt.
   */
  async append(draft: EntryDraft, signer?: KeyObject): Promise<Entry> {
    const unsigned = makeEntry(this.chain, draft, this.clock);
    const entry = signer === undefined ? unsigned : signEntry(unsigned, signer);
    const handle = await open(this.path, "a");
    try {
      await handle.writeFile(canonicalize(entry) + "\n", "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    this.chain.push(entry);
    return entry;
  }

  /** Re-read the file and verify it independently of the in-memory chain. */
  async verify(): Promise<ChainCheck> {
    const text = await readFile(this.path, "utf8");
    const onDisk = parseNdjson(text);
    const check = verifyChain(onDisk);
    if (check.ok && check.height !== this.chain.length) {
      return {
        ok: false,
        seq: Math.min(check.height, this.chain.length),
        reason: `on-disk height ${check.height} differs from in-memory height ${this.chain.length}`,
      };
    }
    return check;
  }
}
