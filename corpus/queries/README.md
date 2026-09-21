# Frozen queries

One file per claim per database. Bytes hashed in `../MANIFEST.json`. Do not edit after the first wave-1 run except by a numbered PROTOCOL amendment.

Amendment 3 (2026-09-20) fielded OpenAlex and Crossref after a count probe showed `search=` / `query.bibliographic` are ranked bags.

Format: comments start with `#`. Remaining lines are the query.

Databases:

- `openalex` — one `filter=...` line (type + title_and_abstract.search AND title_and_abstract.search)
- `crossref` — one `query.title` phrase per line; the set is the union
- `pubmed` — PubMed query language (unchanged)
- `arxiv` — arXiv API `search_query` (C5 only)
