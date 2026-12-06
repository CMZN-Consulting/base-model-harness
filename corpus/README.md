# Claim-complete corpus

This tree is the machine: frozen queries and the fetch and screen tools. The prose, the study records (`index.jsonl`, `numbers.jsonl`, `v0-entries.jsonl`), and all of Layer C and Layer B (the dossiers and the umbrellas), the PRISMA tables, the harvest scratch, the v0 import, the machine's verdict and dump-seed records, and the dual screen's prompts, both vote sets, the human rulings and the disagreements file live only in `endurance-desk-docs` at `basemodel/metacognition/`. Nothing of the screening material is here any more: the last chunk landed on 2026-09-24. The sitting does not read either tree.

Wave-1 is **unlocked**. Status and rules are on that shelf.

```
MANIFEST.json          sha256 of the frozen queries and the exclusion vocabulary
queries/               one frozen Boolean query per claim per database
v0/                    the untouched 2026-09-06 import, on the desk shelf since 2026-09-23 (nothing here)
index.jsonl            on the desk shelf — Layer A, one row per work
umbrellas/             Layer B, on the desk shelf since 2026-09-23 (nothing here)
dossiers/              Layer C, all of it on the desk shelf since 2026-09-23 (nothing here)
prisma/                flow tables and the harvest scratch, on the desk shelf since 2026-09-23 (nothing here)
numbers.jsonl          on the desk shelf — second-agent ledger (v0 inherited)
screen/                gone since 2026-09-24: the input batches, the prompts, both vote sets, the rulings and the disagreements file are on the desk shelf since 2026-09-23
tools/                 fetch, normalize, dedup, screen, hash, build
```

```
bun corpus/tools/build.ts          # rebuild dossiers, umbrellas, dump rows, hashes
bun corpus/tools/hash-manifest.ts  # rewrite MANIFEST.json from bytes on disk
bun corpus/tools/fetch.ts --claim C1 --database openalex --max 0
```

Live wave-1 ingest refuses to write unless `--write --i-am-starting-wave-1` is passed.

Public CI tests the corpus tools with synthetic rows and checks the committed manifest. When `endurance-desk-docs` is checked out beside the harness, `bun test` also runs three checks against the private shelf. Run `bun run test:desk` to require those records explicitly.
