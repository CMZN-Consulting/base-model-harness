#!/usr/bin/env python3
"""Originality check (Part A, local/exact) for a local-lab room's night.

Compares one night's content against (1) its own served page, (2) every earlier
night of the same room, and (3) the shelf (hippocampus/shelf.db) -- word 5-gram
and 8-gram share, content-word share, and longest common consecutive word run
for each, plus a closeness ranking among earlier nights and a per-sentence
copied / vocabulary-only / neither split.

Read-only against $BASE_MODEL_LAB_DIR: opens the shelf sqlite file with
mode=ro, and never writes into the lab. Output JSON + the extracted night text
are written under --outdir (default: current directory), never under the lab.

Usage:
    python3 originality_check.py SEED [--room self] [--page PATH] [--outdir DIR]

SEED is the night's seed/day number. PATH is relative to the lab root; if
omitted, it is found by globbing prefixes/wake-ROOM-d{SEED}w*.md.
"""

import argparse
import os
import glob
import json
import re
import sqlite3
import sys
from collections import defaultdict

LAB = os.environ.get("BASE_MODEL_LAB_DIR", ".")

STOPWORDS = set(
    """
a an the and or but if then else when while of to in on at by for with without
from into onto out over under again further once here there all any both each
few more most other some such no nor not only own same so than too very s t
can will just don should now is are was were be been being have has had do
does did doing i me my myself we our ours ourselves you your yours yourself
yourselves he him his himself she her hers herself it its itself they them
their theirs themselves what which who whom this that these those am as
because until above below between through during before after up down again
further this that these those it's that's what's here's there's who's
one two three about who whom
""".split()
)

WORD_RE = re.compile(r"[A-Za-z']+")


def words_of(text):
    return [w.lower() for w in WORD_RE.findall(text)]


def content_words(word_list):
    return [w for w in word_list if w not in STOPWORDS and len(w) > 1]


def ngrams(word_list, n):
    return [tuple(word_list[i : i + n]) for i in range(len(word_list) - n + 1)]


def ngram_share(night_words, target_ngram_set, n):
    grams = ngrams(night_words, n)
    if not grams:
        return 0.0, 0, 0
    hit = sum(1 for g in grams if g in target_ngram_set)
    return hit / len(grams), hit, len(grams)


def content_word_share(night_words, target_word_set):
    cw = set(content_words(night_words))
    if not cw:
        return 0.0, 0, 0
    hit = sum(1 for w in cw if w in target_word_set)
    return hit / len(cw), hit, len(cw)


def longest_common_run(night_words, target_words, k=3):
    """Longest run of consecutive words shared between night_words and target_words.
    Uses a k-gram index into target_words to find candidate anchor positions,
    then extends both directions."""
    if len(target_words) < k or len(night_words) < k:
        return 0, ""
    index = defaultdict(list)
    for i in range(len(target_words) - k + 1):
        index[tuple(target_words[i : i + k])].append(i)

    best_len = 0
    best_text = ""
    n = len(night_words)
    i = 0
    while i <= n - k:
        key = tuple(night_words[i : i + k])
        cands = index.get(key)
        if not cands:
            i += 1
            continue
        local_best = 0
        for tpos in cands:
            fwd = 0
            while (
                i + fwd < n
                and tpos + fwd < len(target_words)
                and night_words[i + fwd] == target_words[tpos + fwd]
            ):
                fwd += 1
            if fwd > local_best:
                local_best = fwd
        if local_best > best_len:
            best_len = local_best
            best_text = " ".join(night_words[i : i + local_best])
        i += max(1, local_best - k + 1) if local_best >= k else 1
    return best_len, best_text


def load_jsonl(path):
    rows = []
    try:
        with open(path) as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
    except FileNotFoundError:
        pass
    return rows


def get_night_target(room, target_seed):
    for fn in (f"runs/burnin-{room}.clean.jsonl", f"runs/burnin-{room}.apart.jsonl"):
        rows = load_jsonl(f"{LAB}/{fn}")
        for r in rows:
            if r.get("seed") == target_seed:
                content = r.get("content", "")
                cut_rows = load_jsonl(f"{LAB}/runs/burnin-{room}.cut.jsonl")
                for c in cut_rows:
                    if c.get("seed") == target_seed:
                        content = content + c.get("content", "")
                return fn, r, content
    return None, None, None


def get_earlier_nights(room, limit_seed):
    """All rows from the three jsonl files with seed below limit_seed.
    Returns dict seed -> concatenated content (content + cut tail if any)."""
    by_seed = {}
    cut_by_seed = {}
    cut_rows = load_jsonl(f"{LAB}/runs/burnin-{room}.cut.jsonl")
    for c in cut_rows:
        s = c.get("seed")
        if s is not None and s < limit_seed:
            cut_by_seed[s] = cut_by_seed.get(s, "") + c.get("content", "")

    for fn in (f"runs/burnin-{room}.clean.jsonl", f"runs/burnin-{room}.apart.jsonl"):
        rows = load_jsonl(f"{LAB}/{fn}")
        for r in rows:
            s = r.get("seed")
            if s is None or s >= limit_seed:
                continue
            content = r.get("content", "")
            prev = by_seed.get(s, "")
            by_seed[s] = prev + content
    for s, tail in cut_by_seed.items():
        if s in by_seed:
            by_seed[s] = by_seed[s] + tail
    return by_seed


def get_shelf_chunks():
    conn = sqlite3.connect(f"file:{LAB}/hippocampus/shelf.db?mode=ro", uri=True)
    cur = conn.cursor()
    cur.execute("SELECT source, pos, text FROM chunks ORDER BY source, pos")
    rows = cur.fetchall()
    conn.close()
    return rows


def sentences_of(text):
    parts = re.split(r"(?<=[.!?])\s+", text.strip())
    return [p.strip() for p in parts if p.strip()]


def find_page(room, seed):
    matches = sorted(glob.glob(f"{LAB}/prefixes/wake-{room}-d{seed}w*.md"))
    if not matches:
        raise FileNotFoundError(
            f"no prefixes/wake-{room}-d{seed}w*.md found; pass --page explicitly"
        )
    return matches[-1]


def analyze(room, target_seed, page_path):
    fn, rec, night_content = get_night_target(room, target_seed)
    if night_content is None:
        print(f"NIGHT_{target_seed}_NOT_FOUND")
        return None
    night_words = words_of(night_content)

    with open(page_path) as f:
        page_text = f.read()
    page_words = words_of(page_text)

    earlier = get_earlier_nights(room, target_seed)
    shelf_rows = get_shelf_chunks()
    shelf_text_all = "\n".join(t for (_, _, t) in shelf_rows)
    shelf_words = words_of(shelf_text_all)

    report = {
        "source_file": fn,
        "record_meta": {k: v for k, v in rec.items() if k != "content"},
        "night_word_count": len(night_words),
        "night_char_count": len(night_content),
    }

    def target_ngram_set(words_list, n):
        return set(ngrams(words_list, n))

    # (1) served page
    page_5set = target_ngram_set(page_words, 5)
    page_8set = target_ngram_set(page_words, 8)
    page5 = ngram_share(night_words, page_5set, 5)
    page8 = ngram_share(night_words, page_8set, 8)
    page_cw = content_word_share(night_words, set(content_words(page_words)))
    page_run_len, page_run_text = longest_common_run(night_words, page_words)
    report["vs_page"] = {
        "5gram_share": page5,
        "8gram_share": page8,
        "content_word_share": page_cw,
        "longest_run_words": page_run_len,
        "longest_run_text": page_run_text,
    }

    # (2) earlier nights - aggregate (per-night ngram sets, unioned) + per-night closeness ranking
    per_night_5set = {}
    per_night_words = {}
    agg_5set = set()
    agg_8set = set()
    agg_cw = set()
    for seed, content in earlier.items():
        w = words_of(content)
        per_night_words[seed] = w
        g5 = set(ngrams(w, 5))
        per_night_5set[seed] = g5
        agg_5set |= g5
        agg_8set |= set(ngrams(w, 8))
        agg_cw |= set(content_words(w))

    en5 = ngram_share(night_words, agg_5set, 5)
    en8 = ngram_share(night_words, agg_8set, 8)
    en_cw = content_word_share(night_words, agg_cw)

    night_5grams = set(ngrams(night_words, 5))
    closeness = []
    for seed, g5 in per_night_5set.items():
        shared = len(night_5grams & g5)
        if shared > 0:
            closeness.append((shared, seed))
    closeness.sort(reverse=True)
    top3 = closeness[:3]
    top3_detail = []
    for shared, seed in top3:
        w = per_night_words[seed]
        run_len, run_text = longest_common_run(night_words, w)
        top3_detail.append(
            {
                "seed": seed,
                "shared_5grams": shared,
                "longest_run_words": run_len,
                "longest_run_text": run_text,
            }
        )

    # Longest run across earlier nights: check the top-10 closest by shared 5-grams
    # (tractable, and a run longer than what those anchors find would need shared
    # 5-grams we'd already have counted).
    top10 = closeness[:10]
    global_best_len, global_best_text, global_best_seed = 0, "", None
    for shared, seed in top10:
        w = per_night_words[seed]
        run_len, run_text = longest_common_run(night_words, w)
        if run_len > global_best_len:
            global_best_len, global_best_text, global_best_seed = (
                run_len,
                run_text,
                seed,
            )

    report["vs_earlier_nights"] = {
        "n_earlier_nights": len(earlier),
        "5gram_share": en5,
        "8gram_share": en8,
        "content_word_share": en_cw,
        "longest_run_words": global_best_len,
        "longest_run_text": global_best_text,
        "longest_run_seed": global_best_seed,
        "closest_three": top3_detail,
    }

    # (3) shelf -- longest run per chunk, so a run never crosses a chunk boundary
    shelf_5set = target_ngram_set(shelf_words, 5)
    shelf_8set = target_ngram_set(shelf_words, 8)
    shelf5 = ngram_share(night_words, shelf_5set, 5)
    shelf8 = ngram_share(night_words, shelf_8set, 8)
    shelf_cw = content_word_share(night_words, set(content_words(shelf_words)))
    shelf_best_len, shelf_best_text, shelf_best_source = 0, "", None
    for source, pos, text in shelf_rows:
        w = words_of(text)
        if len(w) < 3:
            continue
        run_len, run_text = longest_common_run(night_words, w)
        if run_len > shelf_best_len:
            shelf_best_len, shelf_best_text, shelf_best_source = (
                run_len,
                run_text,
                f"{source}#{pos}",
            )
    report["vs_shelf"] = {
        "n_chunks": len(shelf_rows),
        "5gram_share": shelf5,
        "8gram_share": shelf8,
        "content_word_share": shelf_cw,
        "longest_run_words": shelf_best_len,
        "longest_run_text": shelf_best_text,
        "longest_run_source": shelf_best_source,
    }

    # Sentence classification: copied (8+ word run at a source) / vocabulary-only
    # (>=60% of content words occur somewhere in page+earlier-nights+shelf, an
    # operational threshold not given by any spec -- noisy under ~5 words) / neither.
    combined_vocab = (
        set(content_words(page_words)) | agg_cw | set(content_words(shelf_words))
    )
    sents = sentences_of(night_content)
    classified = {"copied": [], "vocab_only": [], "neither": []}
    for s in sents:
        sw = words_of(s)
        if not sw:
            continue
        copied = False
        best_source = None
        for target_words, label in (
            (page_words, "page"),
            (None, "earlier_night"),
            (shelf_words, "shelf"),
        ):
            if label == "earlier_night":
                for shared, seed in top10:
                    run_len, _ = longest_common_run(sw, per_night_words[seed])
                    if run_len >= 8:
                        copied = True
                        best_source = f"night {seed}"
                        break
            else:
                run_len, _ = longest_common_run(sw, target_words)
                if run_len >= 8:
                    copied = True
                    best_source = label
            if copied:
                break
        if copied:
            classified["copied"].append((s, best_source))
            continue
        cw = set(content_words(sw))
        share = (sum(1 for w in cw if w in combined_vocab) / len(cw)) if cw else 0.0
        bucket = "vocab_only" if share >= 0.6 else "neither"
        classified[bucket].append((s, round(share, 2)))

    report["sentence_classes"] = {
        "n_sentences": len(sents),
        "n_copied": len(classified["copied"]),
        "n_vocab_only": len(classified["vocab_only"]),
        "n_neither": len(classified["neither"]),
        "copied_detail": classified["copied"],
        "vocab_only_detail": classified["vocab_only"],
        "neither_detail": classified["neither"],
    }

    return report, night_content


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("seed", type=int)
    ap.add_argument("--room", default="self")
    ap.add_argument(
        "--page",
        default=None,
        help="path relative to the lab root; auto-detected if omitted",
    )
    ap.add_argument("--outdir", default=".")
    args = ap.parse_args()

    page_path = f"{LAB}/{args.page}" if args.page else find_page(args.room, args.seed)

    result = analyze(args.room, args.seed, page_path)
    if result is None:
        sys.exit(1)
    report, night_content = result

    with open(f"{args.outdir}/originality_report_seed{args.seed}.json", "w") as f:
        json.dump({"report": report}, f, indent=2, default=str)
    with open(f"{args.outdir}/night{args.seed}_content.txt", "w") as f:
        f.write(night_content)

    print("OK")
    print(
        json.dumps(
            {
                "vs_page": report["vs_page"],
                "vs_earlier_nights_summary": {
                    k: v
                    for k, v in report["vs_earlier_nights"].items()
                    if k != "closest_three"
                },
                "closest_three": report["vs_earlier_nights"]["closest_three"],
                "vs_shelf": report["vs_shelf"],
                "sentence_counts": {
                    k: v
                    for k, v in report["sentence_classes"].items()
                    if not k.endswith("_detail")
                },
            },
            indent=2,
            default=str,
        )
    )


if __name__ == "__main__":
    main()
