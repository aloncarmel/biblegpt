# BibleGPT — knowledge-graph pipeline, reader site, and OpenAI cost

Date: 2026-12-04. Model: the kehilot (Yad Kehilot) Yizkor pipeline, adapted to the Tanakh.

## 1. The source (what is in `data/sources/`)

| Source | What it is | Use |
| --- | --- | --- |
| `oshb-wlc/` | Open Scriptures Hebrew Bible: the Westminster Leningrad Codex as OSIS XML, 39 books. Every word carries a Strong's-based lemma and morphology code. Paragraph markers (פ petuchah / ס setumah) are kept. | **The canonical text.** Complete: 23,213 verses, 929 chapters, 306,774 words. |
| `htext-tanakh/` | HeOCR's line corpus (the two files you linked), plain and pointed, with a line → verse index. | Secondary. Useful for OCR work, **not complete enough for a reader** (see below). |

The htext files are a *filtered* derivative built for OCR training, and lines were
removed to avoid overlap with evaluation sets. `scripts/check_htext_coverage.py` measures
it against the full WLC (`htext-tanakh/coverage.json`):

| htext subset | verses complete | verses partial | verses missing |
| --- | ---: | ---: | ---: |
| plain | 21,493 | 1,271 | 449 |
| niqqud | 21,533 | 1,234 | 446 |

That is ~7% of verses missing or truncated, so the pipeline and site read the OSHB text.
Licences: WLC text is public domain; OSHB lemma/morphology data is CC BY 4.0 (credit
"Open Scriptures Hebrew Bible Project"); htext is CC0.

Measured size (o200k tokenizer): plain Hebrew ≈ **630k tokens**; pointed (niqqud +
cantillation) ≈ **2.77M tokens**. The models only ever see plain text plus verse refs;
pointing is for display.

## 2. How kehilot maps onto the Bible

| Kehilot (Yizkor book) | BibleGPT |
| --- | --- |
| Corpus → Community → Book → Chapter → Page → Passage | Tanakh → Section (Torah / Nevi'im / Ketuvim) → Book → Chapter → Passage → Verse → Word |
| Page-bound OCR passages, ~800–1,500 tokens | Passages from the codex's own פ/ס markers (3,162 of them, ~100 words each), bundled several per request |
| DjVu/scandata ingest, OCR re-segmentation, bbox alignment | **Not needed.** Clean text, so ingest is deterministic and free |
| Evidence = exact quote + page + bbox | Evidence = exact quote + verse ref (`Gen.12.1`) — exact provenance by construction |
| Entity candidates from extraction only | **Free candidates from OSHB lemmas**: proper-noun lemmas give people/places before any model call |
| Pipeline stages | ingest → extraction (Luna) → adjudication Luna → Terra escalation → embeddings → merges → select → reading paths → shard |

Pipeline stages for the Bible:

1. **Ingest (deterministic)**: OSIS XML → `books / chapters / passages / verses / words.jsonl`, content-hashed IDs, plain + pointed text.
2. **Lemma seeding (deterministic)**: proper-noun lemmas → candidate Person/Place/Group nodes with every verse occurrence.
3. **Extraction (gpt-6-luna, flex, reasoning none)**: per passage bundle → mentions, relations (parent_of, spouse_of, ruled, located_in, traveled_to, fought, built, spoke_to, prophesied_about), events, objects (Ark, Tabernacle, Temple), with exact Hebrew quote + verse ref.
4. **Adjudication**: Luna for identity clusters (the Bible's hard problem — ~30 different Zechariahs, many Azariahs), Terra (gpt-6.1-terra flex, high) only on uncertain cases.
5. **Cross-references (deterministic + cheap)**: parallel passages (Samuel–Kings ↔ Chronicles, Ps 18 ↔ 2 Sam 22, Isa 36–39 ↔ 2 Kgs 18–20) by n-gram alignment.
6. **Embeddings** (text-embedding-3-small) for entities and verses → search and "related passages".
7. **Reading layer**: chapter summaries, book introductions, optional English translation (or the public-domain JPS 1917 at no model cost).
8. **Shard + publish** to a data repo, register, index, deploy — same as kehilot.

## 3. The website (the Yizkor reader, for the Bible)

- `/` sections and books; `/books/genesis` book page (intro, chapter list, main people, places, events).
- `/books/genesis/12` **chapter reader**: Hebrew with a niqqud on/off switch, verse numbers and anchors, פ/ס paragraphing, an English column, a side panel listing the people and places in the chapter. Click a name → its node.
- **Whole-book reading mode**: continuous scroll through a book, as in the Yizkor book reader.
- `/people/abraham`, `/places/beersheba`, `/events/…`: every mention verse by verse, relations, family tree, map for places, timeline.
- Graph explorer, search (Hebrew with/without niqqud, English, lemmas), and the research agent ("Ask") answering only from cited verses.
- Same stack as kehilot: Next.js on Cloudflare Workers (OpenNext), D1 for the registry and search, a data repo for the published graph.

## 4. OpenAI cost

Prices from kehilot's meter table (`scripts/lib/openai-meter.mjs`, read 2026-12-02), USD per
1M tokens, flex tier: gpt-6-luna $0.05 in / $0.005 cached / $0.25 out; gpt-6.1-terra
$0.50 / $0.025 / $2.50; text-embedding-3-small $0.02.

| Stage | Assumption | Estimate |
| --- | --- | ---: |
| Ingest, lemma seeding, cross-refs | deterministic | $0 |
| Extraction (Luna) | 0.63M source + ~0.6M cached instructions in; output 3–5× source (the Bible is far denser in names than a Yizkor book) ≈ 1.9–3.2M out | $0.50–0.85 |
| Adjudication (Luna) | ~3,000 identity cases × ~3k in / ~800 out | ~$1.00 |
| Escalation (Terra, high) | ~700–1,500 cases × ~4k in / ~2.5k out incl. reasoning | $3–8 |
| Embeddings | entities + all verses, ~3M tokens | ~$0.06 |
| **Core knowledge graph** | | **≈ $5–10** |
| Chapter summaries + 39 book intros (Terra, medium) | 929 × ~1.5k in / 400 out | ~$1.60 |
| English translation | JPS 1917 = $0; AI with Luna ≈ $0.35; with Terra ≈ $3.30 | $0–3.30 |
| **Reading layer** | | **≈ $2–5** |
| Editorial articles (optional) | ~100 × $0.05 (kehilot measured rate) | ~$5 |
| Book card images (optional) | 40 × $0.05–0.20 | $2–8 |
| **All-in** | | **≈ $15–30** |

Cross-check against what kehilot actually spent: about $6 per 1M OCR words → ~$1.85 for
307k words, before Bible-specific density and identity resolution. That supports the
$5–10 core range.

**Suggested run:** Genesis alone first (~50 chapters, ~20k words, about $0.50–1) to measure
real output tokens per verse and identity-case counts. Then run the rest under the
metered runner with a **$40 hard cap**. Wall time is about 30–60 minutes with books in parallel
(kehilot measures ~10 min per 100k words).

Running costs after launch: hosting on Cloudflare (free tier / ~$5 a month Workers
plan); the public "Ask" agent costs per question (cents), the same as kehilot.

## 5. Build scope

- Pipeline adaptation (ingest from OSIS, lemma seeding, Bible ontology and prompts, cross-refs): ~1–2 days.
- Reader site (reuse kehilot's book reader, entity pages, search, Ask): ~2–3 days.
- Genesis pilot → full run → publish: ~1 day.
