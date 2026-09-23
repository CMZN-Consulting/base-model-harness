# Claim-complete corpus

This tree is the machine: frozen queries and the fetch and screen tools. The prose, the study records (`index.jsonl`, `numbers.jsonl`, `v0-entries.jsonl`), and the M1, M2, M3, M4, M5, M6, M7, and M8 dossiers live only in `endurance-desk-docs` at `basemodel/metacognition/`. Later dossier modules are still here until their chunk lands. The sitting does not read either tree.

Wave-1 is **unlocked**. Status and rules are on that shelf.

```
MANIFEST.json          sha256 of the frozen queries and the exclusion vocabulary
queries/               one frozen Boolean query per claim per database
v0/                    untouched import of the 2026-09-06 artifact
index.jsonl            on the desk shelf — Layer A, one row per work
umbrellas/             Layer B — existing SRs cover clusters
dossiers/              Layer C still here, except modules M1, M2, M3, M4, M5, M6, M7, and M8, which are on the desk shelf
prisma/                flow tables
numbers.jsonl          on the desk shelf — second-agent ledger (v0 inherited)
screen/                dual-screen prompts A and B, plus vote files
tools/                 fetch, normalize, dedup, screen, hash, build
```

```
bun corpus/tools/build.ts          # rebuild dossiers, umbrellas, dump rows, hashes
bun corpus/tools/hash-manifest.ts  # rewrite MANIFEST.json from bytes on disk
bun corpus/tools/fetch.ts --claim C1 --database openalex --max 0
```

Live wave-1 ingest refuses to write unless `--write --i-am-starting-wave-1` is passed.
