#!/usr/bin/env python3
"""infini-gram exact-count check (Part C) for a base-model-lab room's night.

Queries the public infini-gram API (https://infini-gram.io) for the exact count of
short phrases across large open pretraining corpora (Dolma, RedPajama, the Pile, C4,
and others, depending on the index chosen). Used alongside originality_check.py
(Part A, the local exact check) as a second, independent, outside instrument: a
phrase's count of zero across a multi-trillion-token index is stronger outside
evidence of novelty than a web search turning up nothing, though still not proof
(see README.md in this directory for what it does and does not show).

Enforces the lab's rule 8, "File, don't feed," at the tool level: refuses to send
any phrase over --max-words words (default 10) rather than send it.

Usage:
    python3 infinigram_check.py phrases.txt [--index NAME] [--max-words N] [--outdir DIR]

phrases.txt: one phrase per line; blank lines and lines starting with # are ignored.
Each phrase must already be within the word limit -- this script checks and refuses
oversized phrases, it does not truncate them for you (a truncated phrase is not the
phrase you meant to check).
"""

import argparse
import json
import sys
import urllib.error
import urllib.request

API_URL = "https://api.infini-gram.io/"

# Largest index offered as of 2026-09-18: ~4.6 trillion tokens, spanning Dolma,
# RedPajama, the Pile, and C4. Every index infini-gram offers tokenizes with
# Llama-2, not Llama-3 -- a reasonable but unverified stand-in when the subject
# model is Llama 3.1 (see the limits paragraph in README.md).
DEFAULT_INDEX = "v4_olmo-2-1124-13b-instruct_llama"


def load_phrases(path):
    phrases = []
    with open(path) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            phrases.append(line)
    return phrases


def count(phrase, index):
    body = json.dumps({"index": index, "query_type": "count", "query": phrase}).encode()
    req = urllib.request.Request(
        API_URL, data=body, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read())


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("phrases_file")
    ap.add_argument("--index", default=DEFAULT_INDEX)
    ap.add_argument(
        "--max-words",
        type=int,
        default=10,
        help="rule 8 ceiling; refuses longer phrases",
    )
    ap.add_argument("--outdir", default=".")
    args = ap.parse_args()

    phrases = load_phrases(args.phrases_file)

    oversized = [p for p in phrases if len(p.split()) > args.max_words]
    if oversized:
        print(
            f"REFUSING {len(oversized)} phrase(s) over the {args.max_words}-word limit:",
            file=sys.stderr,
        )
        for p in oversized:
            print(f"  ({len(p.split())} words) {p!r}", file=sys.stderr)
        print(
            "Fix phrases.txt (trim or split them) and re-run. Nothing was sent.",
            file=sys.stderr,
        )
        sys.exit(1)

    results = []
    for p in phrases:
        try:
            r = count(p, args.index)
            results.append(
                {
                    "phrase": p,
                    "count": r.get("count"),
                    "approx": r.get("approx"),
                    "index": args.index,
                }
            )
            print(f"{r.get('count'):>12}  approx={str(r.get('approx')):5}  {p}")
        except urllib.error.URLError as e:
            results.append({"phrase": p, "error": str(e), "index": args.index})
            print(f"ERROR  {p!r}: {e}")

    with open(f"{args.outdir}/infinigram_results.json", "w") as f:
        json.dump(
            {"index": args.index, "max_words": args.max_words, "results": results},
            f,
            indent=2,
        )
    print(f"\nWrote {args.outdir}/infinigram_results.json")


if __name__ == "__main__":
    main()
