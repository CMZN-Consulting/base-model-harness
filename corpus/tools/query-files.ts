import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CLAIMS,
  DATABASES,
  type Claim,
  type Database,
  type QueryFile,
} from "./schema.ts";

const CLAIM_SET = new Set<string>(CLAIMS);
const DB_SET = new Set<string>(DATABASES);

export function parseQueryLines(text: string): string[] {
  const parts: string[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    parts.push(trimmed);
  }
  return parts;
}

export function parseQueryText(text: string): string {
  return parseQueryLines(text).join(" ").replace(/\s+/g, " ").trim();
}

export function parseQueryFilename(
  name: string,
): { claim: Claim; database: Database } | null {
  const match = /^c([1-5])\.([a-z]+)\.txt$/.exec(name);
  if (match === null) return null;
  const n = match[1];
  const database = match[2];
  if (n === undefined || database === undefined) return null;
  const claim = `C${n}`;
  if (!CLAIM_SET.has(claim) || !DB_SET.has(database)) return null;
  return { claim: claim as Claim, database: database as Database };
}

export async function loadQueryFiles(
  dir: string,
): Promise<readonly QueryFile[]> {
  const names = (await readdir(dir))
    .filter((name) => name.endsWith(".txt"))
    .sort();
  const files: QueryFile[] = [];
  for (const name of names) {
    const parsed = parseQueryFilename(name);
    if (parsed === null) continue;
    const path = join(dir, name);
    const text = await readFile(path, "utf8");
    const lines = parseQueryLines(text);
    const query = parseQueryText(text);
    if (query.length === 0) throw new Error(`empty query: ${name}`);
    files.push({ ...parsed, path, query, lines });
  }
  return files;
}
