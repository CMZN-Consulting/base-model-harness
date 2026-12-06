import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { INDEX_PATH } from "./desk-paths.ts";
import { CORPUS_ROOT } from "./hash-manifest.ts";
import { getText } from "./fetch.ts";
import { readIndex, writeIndex } from "./index-io.ts";

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export function abstractsFromXml(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  const articles = xml.split("<PubmedArticle>");
  for (const chunk of articles.slice(1)) {
    const pmid = /<PMID[^>]*>(\d+)<\/PMID>/.exec(chunk)?.[1];
    if (pmid === undefined) continue;
    const texts = [
      ...chunk.matchAll(/<AbstractText\b[^>]*>([\s\S]*?)<\/AbstractText>/g),
    ].map((match) =>
      (match[1] ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
        .replace(/\s+/g, " ")
        .trim(),
    );
    const joined = texts.filter((part) => part.length > 0).join(" ");
    if (joined.length > 0) out.set(pmid, joined);
  }
  return out;
}

if (import.meta.main) {
  const indexPath = INDEX_PATH;
  const rows = await readIndex(indexPath);
  const need = rows
    .map((row, index) => ({ row, index }))
    .filter(
      (item) =>
        item.row.pmid !== null &&
        (item.row.abstract === undefined ||
          item.row.abstract === null ||
          item.row.abstract.length === 0) &&
        item.row.retrieval.some(
          (retr) => retr.database === "pubmed" && retr.wave === "wave-1",
        ),
    );
  let filled = 0;
  let missing = 0;
  for (let i = 0; i < need.length; i += 50) {
    const chunk = need.slice(i, i + 50);
    const ids = chunk.map((item) => item.row.pmid as string);
    const url = new URL(
      "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi",
    );
    url.searchParams.set("db", "pubmed");
    url.searchParams.set("id", ids.join(","));
    url.searchParams.set("retmode", "xml");
    url.searchParams.set("rettype", "abstract");
    const xml = await getText(url.toString());
    const found = abstractsFromXml(xml);
    for (const item of chunk) {
      const text = found.get(item.row.pmid as string);
      if (text === undefined) {
        missing += 1;
        continue;
      }
      rows[item.index] = { ...item.row, abstract: text };
      filled += 1;
    }
    await writeIndex(indexPath, rows);
    console.log(
      `abstracts ${Math.min(i + 50, need.length)}/${need.length} filled ${filled}`,
    );
    await sleep(400);
  }
  await writeFile(
    join(CORPUS_ROOT, "prisma", "pubmed-abstracts.json"),
    `${JSON.stringify({ at: new Date().toISOString(), tried: need.length, filled, missing }, null, 2)}\n`,
  );
  console.log(JSON.stringify({ tried: need.length, filled, missing }));
}
