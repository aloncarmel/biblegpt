#!/usr/bin/env node
// Pass 4: reading layer.
//  - entity cards: display name + 1–2 sentence summary per resolved entity (gpt-6-luna, from graph facts only)
//  - chapter summaries (gpt-6.1-terra, medium) from the Hebrew + JPS 1917
//  - book introduction and story sections (gpt-6.1-terra, medium) from the chapter summaries
// Usage: LEDGER=... BUDGET_USD=... node scripts/enrich.mjs --book Gen
import fs from "node:fs";
import path from "node:path";
import { callJson, mapConcurrent, spent } from "./lib/openai.mjs";
import { bookByOsis } from "./lib/books.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const BOOK = arg("book", "Gen");
const book = bookByOsis[BOOK];
const LUNA = "gpt-6-luna", TERRA = "gpt-6.1-terra";
const DIR = path.join(ROOT, "data/processed", BOOK);
const OUT = path.join(DIR, "enrichment");
fs.mkdirSync(OUT, { recursive: true });
const readJsonl = (f) => fs.readFileSync(f, "utf8").trim().split("\n").map(JSON.parse);
const graph = JSON.parse(fs.readFileSync(path.join(DIR, "resolution/resolved-graph.json"), "utf8"));
const verses = readJsonl(path.join(ROOT, "data/processed/text/verses.jsonl")).filter((v) => v.book === BOOK);
const english = JSON.parse(fs.readFileSync(path.join(ROOT, "data/sources/jps1917", `${BOOK}.json`), "utf8"));
const usage = [];
const track = (stage, r) => usage.push({ stage, ...r.usage, cachedReply: r.cached });
const str = { type: "string" };

// ---- entity cards
const byId = Object.fromEntries(graph.entities.map((e) => [e.id, e]));
const relsOf = {};
for (const r of graph.relations) {
  (relsOf[r.subject] ??= []).push(`${r.predicate} ${byId[r.object]?.name_en || r.object}`);
  (relsOf[r.object] ??= []).push(`(${r.predicate} of it) ${byId[r.subject]?.name_en || r.subject}`);
}
const cardSchema = { type: "object", additionalProperties: false, required: ["cards"], properties: { cards: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "name_en", "name_he", "summary_en"], properties: { id: str, name_en: str, name_he: str, summary_en: str } } } } };
const batches = [];
for (let i = 0; i < graph.entities.length; i += 20) batches.push(graph.entities.slice(i, i + 20));
const cards = {};
const refused = [];
// A batch the content filter refuses (Sodom, Dinah, Tamar…) is split in half until the refused entity is isolated;
// an isolated refusal keeps the pipeline's own descriptor as its summary.
async function cardBatch(batch) {
  const input = JSON.stringify({ book: book.en, entities: batch.map((e) => ({ id: e.id, type: e.type, names_en: e.names_en, names_he: e.names_he, descriptors: e.descriptors.slice(0, 8), relations: [...new Set(relsOf[e.id] || [])].slice(0, 12), first_ref: e.refs[0], last_ref: e.refs.at(-1), verses: e.refs.length })) });
  try {
    const r = await callJson({
      model: LUNA, tier: "flex", effort: "none", label: `cards:${BOOK}`, name: "entity_cards_v1", cacheKey: "biblegpt:cards", schema: cardSchema, input, maxOutputTokens: 8000,
      instructions: `Write a reference card for each entity of a Hebrew Bible knowledge graph (book: ${book.en}).
name_en: the familiar English name (JPS spelling; for God use "God"). name_he: the Hebrew name without vowel points or prefixes.
summary_en: one or two plain sentences (under 45 words) saying who or what this is and why it matters in ${book.en}, using ONLY the facts given
(descriptors, relations, verse span). No outside tradition, no verse numbers, no hedging. Return every id once.`
    });
    track("cards", r);
    for (const c of r.output.cards) if (byId[c.id]) cards[c.id] = c;
  } catch (error) {
    if (!/invalid_prompt|flagged|OpenAI 400/.test(error.message)) throw error;
    if (batch.length === 1) { refused.push({ stage: "cards", id: batch[0].id }); return; }
    const half = Math.ceil(batch.length / 2);
    await cardBatch(batch.slice(0, half));
    await cardBatch(batch.slice(half));
  }
}
await mapConcurrent(batches, 8, cardBatch);
console.log(`cards ${Object.keys(cards).length}/${graph.entities.length}  (spent $${spent().toFixed(3)})`);

// ---- chapter summaries
const chapters = [...new Set(verses.map((v) => v.chapter))];
const chapterSchema = { type: "object", additionalProperties: false, required: ["title_en", "title_he", "summary_en", "key_entities"], properties: { title_en: str, title_he: str, summary_en: str, key_entities: { type: "array", items: str } } };
const chapterOut = {};
await mapConcurrent(chapters, 8, async (c) => {
  const vs = verses.filter((v) => v.chapter === c);
  const refs = new Set(vs.map((v) => v.ref));
  const present = graph.entities
    .filter((e) => e.refs.some((r) => refs.has(r)))
    .map((e) => ({ id: e.id, name: cards[e.id]?.name_en || e.name_en, type: e.type, mentions: e.refs.filter((r) => refs.has(r)).length }))
    .sort((a, b) => b.mentions - a.mentions)
    .slice(0, 40);
  const input = JSON.stringify({ book: book.en, chapter: c, verses: vs.map((v) => ({ ref: v.ref, he: v.plain, en: english[v.ref] })), entities: present });
  const call = (model, effort) => callJson({
    model, tier: "flex", effort, label: `chapters:${BOOK}`, name: "chapter_summary_v1", cacheKey: "biblegpt:chapters", schema: chapterSchema, input, maxOutputTokens: 6000,
    instructions: `You write the reader's guide for one chapter of the Hebrew Bible.
title_en: a short heading for the chapter (under 8 words). title_he: the same heading in Hebrew.
summary_en: 3–5 sentences that retell what happens or is said in the chapter, in order, plainly, for a reader about to read it.
Stay with the text of this chapter; no outside commentary or tradition. key_entities: up to 8 ids from the given entities, most central first.`
  });
  let r;
  try { r = await call(TERRA, "medium"); } catch (error) {
    if (!/invalid_prompt|flagged|OpenAI 400/.test(error.message)) throw error;
    try { r = await call(LUNA, "low"); refused.push({ stage: "chapters", chapter: c, fallback: LUNA }); } catch (e2) {
      refused.push({ stage: "chapters", chapter: c, fallback: "none" });
      chapterOut[c] = { chapter: c, title_en: `Chapter ${c}`, title_he: "", summary_en: "", key_entities: present.slice(0, 8).map((e) => e.id) };
      return;
    }
  }
  track("chapters", r);
  chapterOut[c] = { chapter: c, ...r.output, key_entities: r.output.key_entities.filter((id) => byId[id]) };
});
console.log(`chapters ${Object.keys(chapterOut).length}/${chapters.length}  (spent $${spent().toFixed(3)})`);

// ---- book introduction + sections
const introSchema = { type: "object", additionalProperties: false, required: ["intro_en", "sections"], properties: { intro_en: str, sections: { type: "array", items: { type: "object", additionalProperties: false, required: ["title_en", "title_he", "start_chapter", "end_chapter"], properties: { title_en: str, title_he: str, start_chapter: { type: "integer" }, end_chapter: { type: "integer" } } } } } };
const intro = await callJson({
  model: TERRA, tier: "flex", effort: "medium", label: `intro:${BOOK}`, name: "book_intro_v1", cacheKey: "biblegpt:intro", schema: introSchema, maxOutputTokens: 6000,
  input: JSON.stringify({ book: book.en, chapters: chapters.map((c) => ({ chapter: c, title: chapterOut[c].title_en, summary: chapterOut[c].summary_en })) }),
  instructions: `Write the introduction page for the book of ${book.en} in a Hebrew Bible reader.
intro_en: two short paragraphs on what the book contains and how it unfolds, drawn from the chapter summaries only.
sections: divide the book into 4–8 consecutive story sections that cover every chapter exactly once, in order, each with an English and a Hebrew title.`
});
track("intro", intro);

fs.writeFileSync(path.join(OUT, "entity-cards.json"), JSON.stringify(cards));
fs.writeFileSync(path.join(OUT, "chapters.json"), JSON.stringify(chapters.map((c) => chapterOut[c]), null, 1));
fs.writeFileSync(path.join(OUT, "book.json"), JSON.stringify({ book: BOOK, ...intro.output }, null, 1));
const sum = (st) => usage.filter((u) => u.stage === st && !u.cachedReply).reduce((a, u) => a + u.usd, 0);
const run = { book: BOOK, refused, cards: Object.keys(cards).length, chapters: chapters.length, usd: { cards: sum("cards"), chapters: sum("chapters"), intro: sum("intro") } };
fs.writeFileSync(path.join(OUT, "processing-run.json"), JSON.stringify(run, null, 1));
console.log(run);
