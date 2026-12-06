import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { loadQueryFiles } from "./query-files.ts";

export const CORPUS_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const HASHED_STATIC = ["exclusion-vocabulary.json"] as const;

export function sha256Bytes(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function hashFile(path: string): Promise<string> {
  return sha256Bytes(await readFile(path));
}

export type Manifest = {
  frozen: string;
  note: string;
  files: Record<string, string>;
};

export async function buildManifest(root = CORPUS_ROOT): Promise<Manifest> {
  const files: Record<string, string> = {};
  for (const name of HASHED_STATIC) {
    files[name] = await hashFile(join(root, name));
  }
  const queries = await loadQueryFiles(join(root, "queries"));
  for (const query of queries) {
    files[relative(root, query.path)] = await hashFile(query.path);
  }
  return {
    frozen: "2026-09-20",
    note: "Hashes are sha256 of file bytes as committed. Query files are frozen at the first wave-1 run. PROTOCOL.md moved to endurance-desk-docs basemodel/metacognition/PROTOCOL.md; sha256 at the move was c606b62857f0a9bf9156efa0298fa5a749028223ed615c0233dc37866c5ed929.",
    files,
  };
}

export async function writeManifest(root = CORPUS_ROOT): Promise<Manifest> {
  const manifest = await buildManifest(root);
  await writeFile(
    join(root, "MANIFEST.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  return manifest;
}

export async function verifyManifest(root = CORPUS_ROOT): Promise<{
  ok: boolean;
  mismatches: string[];
}> {
  const expected = JSON.parse(
    await readFile(join(root, "MANIFEST.json"), "utf8"),
  ) as Manifest;
  const actual = await buildManifest(root);
  const mismatches: string[] = [];
  const keys = new Set([
    ...Object.keys(expected.files),
    ...Object.keys(actual.files),
  ]);
  for (const key of keys) {
    if (expected.files[key] !== actual.files[key]) mismatches.push(key);
  }
  return { ok: mismatches.length === 0, mismatches };
}

if (import.meta.main) {
  const manifest = await writeManifest();
  const keys = Object.keys(manifest.files).sort();
  console.log(`wrote MANIFEST.json (${keys.length} files)`);
  for (const key of keys) console.log(`  ${manifest.files[key]}  ${key}`);
}
