# Claim-complete corpus

This tree is the machine: frozen queries, the hashed protocol, the row index, and the fetch and screen tools. The reader copy of the prose — protocol, wave status, verdicts, dump notes, and the census — is `basemodel/metacognition/` in `endurance-desk-docs`. Do not edit that shelf in place. The sitting does not read either tree.

Wave-1 is **unlocked**. See `WAVE-STATUS.md` and `PROTOCOL.md`.

```
PROTOCOL.md            frozen rules; amendments append
MANIFEST.json          sha256 of PROTOCOL + queries + exclusion vocabulary
queries/               one frozen Boolean query per claim per database
v0/                    untouched import of the 2026-09-06 artifact
index.jsonl            Layer A — one row per work
umbrellas/             Layer B — existing SRs cover clusters
dossiers/              Layer C — v0 + dump includes + later uncovered includes
prisma/                flow tables; wave-1 retrieved = 0
numbers.jsonl          second-agent ledger (v0 inherited)
verdicts/              inherited, not locked
screen/                dual-screen prompts A and B
notes/                 dump parse; C1 split
tools/                 fetch, normalize, dedup, screen, hash, build
```

```
bun corpus/tools/build.ts          # rebuild dossiers, umbrellas, dump rows, hashes
bun corpus/tools/hash-manifest.ts  # rewrite MANIFEST.json from bytes on disk
bun corpus/tools/fetch.ts --claim C1 --database openalex --max 0
```

Live wave-1 ingest refuses to write unless `--write --i-am-starting-wave-1` is passed.
