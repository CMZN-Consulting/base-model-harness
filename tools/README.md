Originality-check tools

Two scripts, meant to run together on any night from any room in either lab
(`local-lab`, `basemodel-harness`): `originality_check.py` (Part A, local and
exact) and `infinigram_check.py` (Part C, an outside instrument). Both are read-only
against the lab they check and write their output only where you point `--outdir`,
never back into the lab. `verbatim_check.py` in this same directory is unrelated (a
byte-identical substring checker for the external `covenant` documents; pass the
checkout path explicitly as `python3 tools/verbatim_check.py /path/to/covenant`, since
omitting the argument falls back to a legacy workstation path).

originality_check.py

Compares one night's content against its own served page, every earlier night of
the same room, and the room's shelf (word 5-gram and 8-gram share, content-word
share, longest common consecutive run, a closeness ranking among earlier nights,
and a per-sentence copied / vocabulary-only / neither split).

```
python3 originality_check.py SEED [--room self] [--page PATH] [--outdir DIR]
```

`SEED` is the night's seed/day number. `--room` defaults to `self`; pass the room's
own name for any other room. `--page` is only needed if the served page isn't at
the usual `prefixes/wake-ROOM-d{SEED}w*.md` path. `--outdir` defaults to the
current directory and should point somewhere outside the lab (a scratchpad, or a
desk-docs report's own working folder) -- never pass a path under the lab itself.

infinigram_check.py

Queries the public infini-gram API (infini-gram.io) for the exact count of short
phrases across large open pretraining corpora (Dolma, RedPajama, the Pile, C4, and
others, depending on the index). A phrase's count of zero across a
multi-trillion-token index is stronger outside evidence of novelty than a web
search turning up nothing -- infini-gram counts exact substrings rather than
ranking crawled pages -- but it is still not proof: no lab model's own training
corpus has ever been published, these public corpora only partially overlap
whatever it actually saw, and every index infini-gram offers tokenizes with
Llama-2, which is a reasonable but unverified stand-in whenever the subject model
tokenizes differently (Llama 3.1, Granite, or anything else).

```
python3 infinigram_check.py phrases.txt [--index NAME] [--max-words N] [--outdir DIR]
```

`phrases.txt` is one phrase per line (blank lines and `#`-prefixed lines ignored).
The script refuses -- and sends nothing -- if any phrase is over `--max-words`
(default 10), the lab's own "File, don't feed" ceiling on any one query to an
outside tool; fix the phrase file and re-run rather than raise the limit. It does
not pick phrases for you: pull the most distinctive 4-to-8-word phrases from a
Part B web-search pass (or straight from the night) by hand, the same way each
originality-check report's Part B log already does, and put them one per line in
`phrases.txt`. `--index` defaults to the largest index offered as of 2026-09-18,
`v4_olmo-2-1124-13b-instruct_llama` (~4.6 trillion tokens); pass a different name
if a larger or more relevant index appears later -- infini-gram's own
documentation (`infini-gram.io`, `infini-gram.readthedocs.io/en/latest/api.html`)
lists what is currently offered and should be re-checked at each use, since a
"largest index" claim from an earlier run can go stale.

Together

Run `originality_check.py` first: its `--outdir` JSON report gives the local
numbers, and its extracted night text is where the Part B/Part C phrase list comes
from. Pick 20-30 distinctive phrases by hand from that text (5-9 words for a web
search, 4-8 words for infini-gram, per the tightest of the two ceilings when
reusing the same list for both), run a web search on them separately, then feed
the infini-gram-sized subset to `infinigram_check.py`. Neither script writes a
report on its own; both are inputs to whatever originality-check document you are
assembling by hand (see `basemodel-docs/basemodel/ORIGINALITY_CHECK_*.md` for the
report shape both were built for).
