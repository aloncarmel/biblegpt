# Genesis pilot — results and measured cost

Date: 2026-12-04. Ledger: `data/processed/runs/genesis-pilot/ledger.jsonl` (every OpenAI call, priced from its own `usage`).
Budget cap for the run: $5 (hard stop in `scripts/lib/openai.mjs`).

## What was built

| Output | Count |
| --- | ---: |
| Verses read (Hebrew + JPS 1917 English) | 1,533 |
| Extraction bundles (passages packed by the codex's פ/ס breaks) | 37 + 7 gap bundles |
| Entity candidates extracted | 1,274 |
| Resolved entities | 726 (319 people, 145 places, 145 peoples, 68 objects, 31 animals, 14 heavenly beings, God) |
| Relations extracted → after adjudication | 1,036 → 873 published (747 kept, 126 corrected, 163 rejected) |
| Events | 323 |
| Name recall (every proper-noun lemma in Genesis linked to an entity in that verse) | 2,403 / 2,406 = 99.9% |
| Chapter guides (title EN/HE + summary) | 50 |
| Book introduction + story sections | 1 (Creation–Babel 1–11, Abraham and Sarah 12–24, Isaac Jacob and Esau 25–36, Joseph 37–50) |
| Entity cards | 726 |

Quality checks seen in the output:
- Same-name people kept apart: Lamech son of Methushael vs. Lamech father of Noah; Nahor son of Serug vs. Nahor brother of Abraham; Enoch son of Cain vs. Enoch son of Jared; the city of Enoch.
- Renamed individuals merged: Abram = Abraham, Sarai = Sarah, Jacob = Israel (person), Esau = Edom (person), Joseph = Zaphenath-paneah, Ben-oni = Benjamin; nine divine names → one "God".
- A person and the land/people named after them stay separate (Canaan son of Ham / the land of Canaan / the Canaanites).
- Every relation carries an exact Hebrew quote from its verse; quotes not found in the verse are quarantined (49 of ~1,300).
- Adjudication caught model errors such as "Abraham child of Lot" and "Zillah parent of Naamah".

## Measured cost

| Stage | Model (flex) | USD |
| --- | --- | ---: |
| Extraction (incl. gap re-extraction) | gpt-6-luna, no reasoning | $0.051 |
| Identity partition | gpt-6-luna, low | $0.020 |
| Identity escalation (uncertain groups) | gpt-6.1-terra, high | $0.068 |
| Aliases across names | gpt-6.1-terra, medium | $0.049 |
| Relation adjudication | gpt-6.1-terra, medium | $0.179 |
| Entity cards | gpt-6-luna | $0.036 |
| Chapter guides | gpt-6.1-terra, medium | $0.068 |
| Book introduction | gpt-6.1-terra, medium | $0.004 |
| **Total, including all development re-runs** | | **$0.475** |

The total includes four resolution runs and two card runs made while fixing the pipeline. A clean single
pass is about $0.36. Wall time for a clean pass is about 20 minutes, mostly waiting on flex-tier rate limits.

### Projection to the whole Tanakh

Genesis is 20,612 of 305,496 words (6.7%). Straight projection: **~$7** with this exact pipeline (~$5 clean).
Expect the real figure to be somewhat higher than linear, because:
- Chronicles, Ezra–Nehemiah and Numbers are genealogy- and name-dense (more output per word);
- cross-book identity resolution (the same Abraham in Genesis, Isaiah and Chronicles; dozens of Zechariahs) is a new stage;
- Psalms, Proverbs and the prophets are name-light, which pulls the other way.

Working estimate for the full run: **$6–12**, quoted cap **$20**. English (JPS 1917) costs nothing.
Adjudication is the largest single stage (38%); running Luna first and sending only its rejects to Terra would cut it by about half.

## What the pilot taught (changes already made)

1. The proxy injects the OpenAI key only when no Authorization header is sent; Node needs `NODE_USE_ENV_PROXY=1`.
2. The model often quotes with "…": elided quotes whose pieces occur in order are accepted (quarantine fell from 100 to 49).
3. Lexicon ids from the model come in variants (`H884+`); they are normalised, and missing ids are filled from the verse's own proper-noun tokens.
4. A deterministic name-recall check against the lexicon tokens drives a gap re-extraction (98.5% → 99.9%).
5. OpenAI's content filter refuses a few batches (Sodom, Dinah, Lot's daughters). Batches are split until the refusal is isolated; nothing stops the run.
6. Relation adjudication is needed: 16% of extracted relations were rejected and 12% corrected.

## How to run a book

```bash
export NODE_USE_ENV_PROXY=1 LEDGER=data/processed/runs/<run>/ledger.jsonl BUDGET_USD=<cap>
node scripts/ingest-osis.mjs                       # once, all books, free
node scripts/fetch-jps1917.mjs --book <Osis>       # English, free
node scripts/extract.mjs --book <Osis>
node scripts/resolve.mjs --book <Osis>             # writes extraction/gaps.json
node scripts/extract.mjs --book <Osis> --gaps && node scripts/resolve.mjs --book <Osis>
node scripts/adjudicate.mjs --book <Osis>
node scripts/enrich.mjs --book <Osis>
node scripts/build-site.mjs
node scripts/cost-report.mjs $LEDGER --books <Osis>
```

Model replies are cached in `data/cache/openai/` (not committed), so a re-run after a code change costs nothing.

## Not done yet (next steps)

- Cross-book identity resolution and the full 38-book run.
- Embeddings for semantic search and "related passages" (~$0.06 for the whole Tanakh).
- Parallel passages (Samuel–Kings ↔ Chronicles) by n-gram alignment.
- Family tree, map and timeline views; the "Ask" agent.
- Deploy on Cloudflare like kehilot (the site is static and can go to Workers/Pages as is).
