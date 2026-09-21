# Wave status

**wave-1: unlocked**

The masthead sentence in PROTOCOL.md is the target, not a fact.

## On the index (2026-09-21)

| layer | rows |
| --- | ---: |
| index total | 14,616 |
| v0 linked | 350 |
| dump seed | 31 |
| include / exclude / pending | 1,081 / 3,260 / 10,274 |
| dual-screen agree / await human | 3,749 / 0 |
| still unscreened (have an abstract) | 10,274 |
| no abstract → `unretrievable` | 1,620 (15 PubMed + 1,605 OpenAlex) |

## Cells

| cell | state |
| --- | --- |
| PubMed C1–C5 | ingested; dual-screen finished, disagreements tied |
| arXiv C5 | ingested 2,224 (2,217 new) |
| OpenAlex C2 | ingested 2,089 |
| OpenAlex C3 | ingested 1,872 |
| OpenAlex C4 | ingested 2,616 |
| OpenAlex C5 | ingested 5,271 |
| OpenAlex C1 | **not on the index.** Scratch holds 6,395 / ~7,780 hits, 32 pages, cursor saved. Next page returned 429. |
| Crossref | unrun:not-boolean |

OpenAlex’s anonymous daily budget on this egress is exhausted. The API said it resets at **midnight UTC**. Resume with:

```
bun corpus/tools/harvest.ts --i-am-starting-wave-1 --only C1.openalex
```

That command skips cells already on the index and continues C1 from the scratch file.

## Why it is not locked

1. OpenAlex C1 is incomplete. Crossref did not run.
2. Retrieved rows with abstracts are still being dual-screened. Batches `035`–`058` are done; `059` onward are not.
3. The 212 disagreements have a tie-break in `corpus/screen/human/rulings-*.jsonl` (32 include, 180 exclude). Overturn any line by replacing its `human` value.
4. New includes are not dossiered or umbrella-covered.
5. Verdicts remain inherited.
6. PsycINFO / Web of Science have not run.

## Checkpoint 2026-09-21

`corpus/prisma/checkpoint-2026-09-21.json`. The protocol is formal. The index is not a locked corpus. 1,112 rows already join two sediments. 1,279 same-title, same-year groups are still split, mostly arXiv beside OpenAlex, because a DOI on one side hides the title key. Eleven v0 works are stored twice under one DOI. Two dump seeds (Winawer 2007, Ramírez-Esparza 2006) sit beside their wave-1 rows. No primary is marked umbrella-covered.

## Sitting

No digest. The index is not on the shelf.
