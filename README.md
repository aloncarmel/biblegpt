# biblegpt

The Hebrew Bible (Tanakh) as a navigable knowledge graph and reader, built with the same
pipeline approach as Yad Kehilot's Yizkor books.

- `data/sources/oshb-wlc/`: Westminster Leningrad Codex (Open Scriptures Hebrew Bible), OSIS XML, 39 books, 23,213 verses, with lemma and morphology per word. Canonical text.
- `data/sources/htext-tanakh/`: HeOCR htext tanakh-v1.1 lines (plain + niqqud) with line → verse indexes. Partial (see `coverage.json`).
- `scripts/check_htext_coverage.py`: measures htext coverage against the WLC.
- `docs/plan-and-cost.md`: pipeline, site plan and OpenAI cost estimate.
- `docs/genesis-pilot.md`: Genesis pilot results, measured cost, and how to run a book.
- `scripts/`: the pipeline (ingest → extract → resolve → adjudicate → enrich → build-site), metered and capped.
- `data/processed/`: ingested text for all 39 books; Genesis graph, adjudication and guides.
- `web/`: the reader site (open `web/index.html` through any static server, e.g. `python3 -m http.server -d web`).
- `worker/`: the Cloudflare Worker at https://biblegpt.alontest.workers.dev. It reads `web/` and `web/data/` from this repository on GitHub at `DATA_REF` (set in `worker/wrangler.jsonc`), caches them at the edge for 5 minutes, and serves the reader with real URLs (`/book/genesis/12`, `/e/genesis/abraham`, `/entities/genesis`, `/read/genesis`, `/search?q=`). Pushing new data updates the site without a redeploy; the repository must be public. Deploy changes to the Worker itself with `scripts/deploy-worker.sh`.

Credits: WLC text is public domain. OSHB lemma/morphology is CC BY 4.0, from the Open Scriptures Hebrew Bible Project (https://github.com/openscriptures/morphhb). htext tanakh is CC0 (https://huggingface.co/datasets/HeOCR/htext-tanakh). English: JPS 1917 (public domain) via Sefaria. Proper-noun glosses: Open Scriptures HebrewLexicon (Strong's).
