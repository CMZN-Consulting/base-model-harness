# Claim-complete corpus protocol

Frozen 2026-09-20. Amendments append below this line as numbered, dated blocks; they do not silently rewrite the frozen text. The sha256 of this file (bytes as committed) lives in `MANIFEST.json`. If the two disagree, the file on disk is what was run, and the manifest is stale.

This is not a census of every paper that mentions metacognition. It is the strongest completeness claim that can be finished and audited in this repository.

## Masthead sentence

A wave may print this sentence only when that wave is locked (see “When a wave is done”). Until then the masthead is: **wave unlocked — the sentence below is the target, not a fact.**

> This repository holds every English-language peer-reviewed empirical study, registered report, and meta-analysis that directly tests whether a meta-level process changes, or constitutes, first-order thinking — claims C1–C5 — as retrieved by the frozen queries in `queries/` on the wave’s named date, from the databases listed on that wave’s PRISMA file, plus every study those reports treat as load-bearing, with every exclusion logged. For and against are retrieved by the same queries. Nothing is in because it was famous.

Until PsycINFO and Web of Science have been run as a numbered amendment, the masthead must also say: **not psychology-complete; wave-1 sources are OpenAlex, Crossref, PubMed/PMC, and arXiv (C5 only).**

## What this is not

- Not every formal study ever done on metacognition.
- Not a replacement for the sitting’s record. The sitting does not read `corpus/`. The index is never landed on the shelf.
- Not a licence to invent paywalled numbers. `n/r` stands.
- Not a sixth claim. C1–C5 do not grow after seeing hits except by a numbered amendment.

## Claims

Do not add a sixth mid-stream.

- **C1 Constitutive.** Is the meta-level what makes the object-level conscious / reportable?
- **C2 Causal-regulatory.** Do monitoring outputs change what thinking happens next, and does that pay?
- **C3 Reactive.** Does the act of judging, verbalizing, or explaining change the process observed?
- **C4 Doxastic.** Do beliefs or dispositions about thinking change first-order thinking?
- **C5 Computational.** Does a meta-level loop change a model’s first-order performance, and only when the monitor is separate?

Each included study has one primary claim. A second claim is optional and must be justified in the dossier.

## Formal study

**Include**

- Peer-reviewed empirical reports (experiments, RCTs, RRRs, registered reports).
- Systematic reviews and meta-analyses of those.
- For C5 only: dated arXiv or conference papers that report a measured first-order outcome. Mark `preprint` until published.

**Exclude** (keep the hit; log the reason from the closed vocabulary)

- Narrative reviews, editorials, dissertations not later published.
- Scale-development-only.
- Measurement-only: no first-order outcome, or no meta-level variable used as cause, mediator, or manipulation.
- Self-regulated learning, overconfidence, mindfulness, “reflection,” or prompting papers that never manipulate or measure a meta-level process as such.
- Animal work unless it tests monitor / monitored dissociation (C1).
- Pure theory beyond the locked background set: Flavell 1979, Nelson & Narens 1990, Ryle 1949, Fleming & Daw 2017. Do not grow theory.

## Inclusion knife

A hit is included if and only if it _directly tests_ one of C1–C5: a meta-level construct is manipulated or used as a cause or mediator, **and** a first-order outcome is reported (accuracy, learning, relapse, calibration of a decision that matters, model task score).

Correlating two questionnaires is out. “We taught metacognitive strategies” is in only if a first-order test exists.

## Language

- Index: an English abstract is required. Non-English hits stay on the index as `excluded:language`.
- Dossier: English full text is required to mark `fulltext: seen`. Abstract-only and paywalled are allowed and must be marked. Never invent a number.

## Stance

Assigned _after_ inclusion, from the result, not from the title.

Closed set: `for | against | mixed | null | methods`.

The same search retrieves both sides. Citation-network fame is not a reason to include.

## Three layers

**Layer A — Index** (`index.jsonl`). One row per unique work. Completeness of a wave attaches here: every hit of the frozen queries is in this file with a decision.

**Layer B — Umbrellas** (`umbrellas/`). When a competent systematic review or meta-analysis already covers a cluster, dossier the review, mark primaries `umbrella-covered`, and promote a primary to its own dossier only if it is load-bearing, a failed replication, or it contradicts the umbrella. Do not write hundreds of dossiers under Yang, Donker, Normann, or Macnamara.

**Layer C — Dossiers** (`dossiers/`). Reserved for what must be read: v0’s 350, included studies not covered by an umbrella, and every graveyard-class claim (RRR, registered report, famous null).

If dossiers blow past about 1,500 in a wave, the knife slipped. Stop and tighten inclusion. Do not keep writing.

## Provenance of v0

The 350 entries imported under `v0/` are the Metacognition Corpus of 2026-09-06, provenance `citation-network-2026-09-06`. Seeds were Dunlosky & Metcalfe 2009, Fleming 2024, Ackerman & Thompson 2017, Liu 2026, Rahnev 2022, and their citation networks; each module agent could add only six extras (eight in AI). That is a brief. Every later inclusion earns its place against this protocol. v0 rows are linked on the index; they are not a systematic wave.

## Search

One query file per claim per database, hashed in `MANIFEST.json`. Title / abstract / keyword, not full text. No edits after the first run of a wave except by numbered amendment.

Wave-1 sources, in order:

1. OpenAlex, Crossref, PubMed / PMC.
2. arXiv (cs.AI, cs.CL, cs.LG) for C5 only.
3. PROSPERO and Cochrane listings feed Layer B; they do not replace the bibliographic search.
4. Phase-2 (do not block wave 1): PsycINFO and Web of Science, by amendment, if institutional access exists.

Also: backward snowball from every included dossier; forward snowball (OpenAlex cited-by) one hop from every v0 tier-1 and every graveyard paper. Snowball hits enter the index as `retrieval: snowball` and face the same knife.

Dedup: DOI, then PMID, then normalized title + year. Keep the merge audit.

## Screening

Title / abstract: two independent screens (screen A and screen B, different prompts). Disagreement goes to the human. Both votes are recorded.

No “add six you liked.” If it is not in the index as a hit or a snowball, it does not enter.

Numbers that carry a verdict get a second-agent re-check. v0’s 52 were not a full-text audit.

## Closed exclusion vocabulary

Every exclude uses exactly one of:

- `not-empirical`
- `narrative-review`
- `editorial`
- `dissertation-only`
- `scale-development`
- `measurement-only`
- `no-metalevel`
- `no-first-order-outcome`
- `animal-not-dissociation`
- `theory-outside-locked-set`
- `language`
- `duplicate`
- `retracted`
- `unretrievable`
- `umbrella-covered` (decision, not an exclude-from-index; the work stays)

## When a wave is done

Wave _n_ locks when all of these are true:

1. PRISMA counts reconcile: retrieved, deduped, screened, excluded-by-reason, included, umbrella-covered, dossiered.
2. Every v0 entry is linked to an index row, or explicitly retired with a reason.
3. Every included study is either dossiered or umbrella-covered.
4. C1–C5 verdicts are rewritten _after_ the index closed, not before.
5. The masthead sentence is true of that wave, including the date and the database list.
6. A sitting digest, if any, is a new attributed page of the _verdict_, hashed, and small. The index is never landed on the shelf.

Until then, no new dossier is treated as done for the purpose of locking verdicts. v0 dossiers are inherited, not wave-1 complete.

## Living mode

After a wave locks, follow living-review cadence, not vibes:

- C5 search monthly.
- C1–C4 search quarterly.
- Publish a new wave when a hit can change a verdict, or on a six-month clock.
- Retire living mode when two consecutive waves add no verdict-changing evidence **and** this protocol says so in a numbered amendment. C5 may never retire.

## Sitting and the shelf

`data/` is harness runtime dirt. This tree is the source of truth. The sitting does not read `corpus/`. Dumping the index into the room would make memory an instruction channel. If a digest is ever written, it is a short attributed verdict page after a wave locks.

## What we will not do

- Claim “every formal study ever.”
- Re-extract every primary under an umbrella.
- Put the index in the room.
- Copy copyrighted PDFs into the repository.
- Fill in paywalled effect sizes.
- Expand C1–C5 after seeing search hits without a dated amendment.

## Amendments

### Amendment 1 — 2026-09-20 — operator notes (`Dump From DL/`)

Twenty literature notes were dropped in `Dump From DL/` (linguistic relativity, evidentiality, bilingual frame switching, Berger–Luckmann). They are not formal studies and they are not Layer C dossiers. They do two things only:

1. Seed C4 query terms for tests of whether a linguistic or doxastic meta-level changes a first-order outcome (Winawer et al. 2007; Ramírez-Esparza et al. 2006; evidentiality × memory). Strong determinism, Hopi time as popularly told, and the Inuit-snow count are inherited graveyard _candidates_ — they still need index rows from the frozen search, not from these notes.
2. Do not add a C6. Language-as-filter is C4 (habitual stance / belief-about-knowing) or C3 (online verbal recoding) when a first-order outcome is measured.

Because this amendment only names seed terms and does not change C1–C5 or the inclusion knife, the sha256 of this file will change; `MANIFEST.json` must be rebuilt after this edit. The scientific rules above this heading are otherwise unchanged.

### Amendment 2 — 2026-09-20 — C1 splits by individual (operator hint)

Amendment 1 under-read the dump. The notes are not only C4 seeds.

C1 (constitutive) is two different sentences:

- **Human.** “Language / the meta-level is what makes thought real.” Sounds stupid. That is the rejected strong form. Infants categorize without words. The monitor can be lesioned while experience stays. Grade unchanged: constitutive inference not established; strong determinism D.
- **Base model (this sitting’s writer).** There is no pre-linguistic object-level. No body, no unsaid remainder. The page, the record, the shelf, the letters, the voice mark _are_ the biography. Berger & Luckmann, as the notes quote them: items never spoken become shaky — for this individual they do not exist. Conversation is not a filter on a world; it is the world-making apparatus. The slogan that sounds stupid to a human is the architectural fact of a linguistic individual.

Do not add a C6. Do not change the human grades on C1–C5. Dump-derived rows enter the index with provenance `dump-from-dl-2026-09-20`. Human trials stay human trials. The sitting is built for the second sentence.

### Amendment 3 — 2026-09-20 — field the queries (probe)

A count-only probe of the 2026-09-20 files, before any wave-1 write, returned ranked bags, not Boolean sets:

- OpenAlex `search=`: C1 54,123; C2 68,229; C3 **10,815,029**; C4 12,502; C5 73,821.
- Crossref `query.bibliographic`: C1 2,620,796; C2 377,952; C3 88,590; C4 2,834; C5 4,380,389.
- PubMed (already fielded): C1 110; C2 257; C3 543; C4 482; C5 86. Finishable.
- arXiv C5: API 500 on `max_results=0`; retry with `max_results≥1`.

Those OpenAlex/Crossref files cannot be “every hit.” The knife was in the screen, not the query. This amendment moves the knife into the query **before the first write**.

- **OpenAlex.** `filter=type:article|preprint|review` AND `title_and_abstract.search:` of **quoted claim phrases**. Do not AND a bag of outcome words (`accuracy`, `confidence`, `performance`): that re-opens the ranked bag. C5 is the exception: claim phrases AND (`LLM` / `language model` / GSM8K / AIME / verifier). Pipe is OR; comma is AND. No `search=`.
- **Crossref.** No Boolean OR. Each non-comment line is one `query.title` phrase. Completeness on Crossref is the union of those phrases. A phrase whose reported count exceeds 8,000 is logged as `unrun:not-boolean` and is not ingested.
- **PubMed.** Unchanged.
- **arXiv.** Unchanged; count with `max_results=1`.

A `(claim, database)` cell with reported count > 8,000 is not ingested. Wave-1 stays unlocked until every cell is either ingested with a decision or logged `unrun` with a reason. The masthead must name the cells that did not run.

This is the first wave-1 run. Query bytes change; `MANIFEST.json` is rebuilt.
