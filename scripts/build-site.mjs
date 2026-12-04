#!/usr/bin/env node
// Builds the data files the reader site loads (web/data/…). Deterministic, no model calls.
//   web/data/books.json            every book with section, chapters, verses, and whether a graph exists
//   web/data/text/<osis>.json      { chapters: [[ [he, en|null, break], … ], …] }   pointed Hebrew + JPS 1917 where fetched
//   web/data/graph/<osis>.json     entities (with cards), relations, events, chapter guides, book intro
//   web/data/search/<osis>.json    plain Hebrew per verse, for search without vowel points
//   web/data/ask/<osis>.json       suggested questions for the Ask guide (book, chapters, entities)
// Usage: node scripts/build-site.mjs
import fs from "node:fs";
import path from "node:path";
import { BOOKS, SECTIONS } from "./lib/books.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const WEB = path.join(ROOT, "web/data");
for (const d of ["text", "graph", "search", "ask"]) fs.mkdirSync(path.join(WEB, d), { recursive: true });
const readJsonl = (f) => fs.readFileSync(f, "utf8").trim().split("\n").map(JSON.parse);
const verses = readJsonl(path.join(ROOT, "data/processed/text/verses.jsonl"));
const meta = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(ROOT, "data/processed/text/books.json"), "utf8")).map((b) => [b.osis, b]));

const books = [];
for (const b of BOOKS) {
  const vs = verses.filter((v) => v.book === b.osis);
  const jpsFile = path.join(ROOT, "data/sources/jps1917", `${b.osis}.json`);
  const en = fs.existsSync(jpsFile) ? JSON.parse(fs.readFileSync(jpsFile, "utf8")) : null;
  const chapters = [];
  for (const v of vs) (chapters[v.chapter - 1] ??= []).push([v.he, en ? en[v.ref] || "" : null, v.break || 0]);
  fs.writeFileSync(path.join(WEB, "text", `${b.osis}.json`), JSON.stringify({ book: b.osis, english: Boolean(en), chapters }));
  fs.writeFileSync(path.join(WEB, "search", `${b.osis}.json`), JSON.stringify(vs.map((v) => v.plain)));

  const dir = path.join(ROOT, "data/processed", b.osis);
  const graphFile = path.join(dir, "resolution/resolved-graph.json");
  let hasGraph = false;
  if (fs.existsSync(graphFile) && fs.existsSync(path.join(dir, "enrichment/chapters.json"))) {
    const g = JSON.parse(fs.readFileSync(graphFile, "utf8"));
    const cards = JSON.parse(fs.readFileSync(path.join(dir, "enrichment/entity-cards.json"), "utf8"));
    const chaptersGuide = JSON.parse(fs.readFileSync(path.join(dir, "enrichment/chapters.json"), "utf8"));
    const intro = JSON.parse(fs.readFileSync(path.join(dir, "enrichment/book.json"), "utf8"));
    const entities = g.entities.map((e) => ({
      id: e.id, type: e.type, name: cards[e.id]?.name_en || e.name_en, he: cards[e.id]?.name_he || e.names_he[0] || "",
      names_en: e.names_en, names_he: e.names_he, lemmas: e.lemmas, summary: cards[e.id]?.summary_en || e.descriptors[0] || "", refs: e.refs
    }));
    fs.writeFileSync(path.join(WEB, "graph", `${b.osis}.json`), JSON.stringify({
      book: b.osis, intro: intro.intro_en, sections: intro.sections, chapters: chaptersGuide, entities,
      // Rejected claims stay in the graph file for review but are not published.
      relations: g.relations.filter((r) => r.adjudication?.status !== "reject").map((r) => ({ s: r.subject, p: r.predicate, o: r.object, ev: r.evidence.map((x) => [x.ref, x.quote, r.predicate !== "other" ? "" : r.adjudication?.status === "correct" ? r.adjudication.reason || "" : x.note_en || ""]) })),
      events: g.events.map((e) => ({ id: e.id, type: e.type, title: e.title_en, start: e.ref_start, end: e.ref_end, quote: e.quote, who: e.participants, where: e.places }))
    }));
    // Suggested questions for the Ask guide (scripts/ask-questions.mjs), if generated.
    const qFile = path.join(dir, "enrichment/questions.json");
    if (fs.existsSync(qFile)) {
      const q = JSON.parse(fs.readFileSync(qFile, "utf8"));
      fs.writeFileSync(path.join(WEB, "ask", `${b.osis}.json`), JSON.stringify({ book: b.osis, book_questions: q.book_questions, chapters: q.chapters, entities: q.entities }));
    }
    hasGraph = true;
  }
  books.push({ ...b, chapters: meta[b.osis].chapters, verses: meta[b.osis].verses, words: meta[b.osis].words, english: Boolean(en), graph: hasGraph });
}
fs.writeFileSync(path.join(WEB, "books.json"), JSON.stringify({ sections: SECTIONS, books }));
const size = (d) => fs.readdirSync(d).reduce((a, f) => a + fs.statSync(path.join(d, f)).size, 0);
console.log(`books ${books.length}, graphs ${books.filter((b) => b.graph).length}, text ${(size(path.join(WEB, "text")) / 1e6).toFixed(1)} MB, graph ${(size(path.join(WEB, "graph")) / 1e6).toFixed(2)} MB, search ${(size(path.join(WEB, "search")) / 1e6).toFixed(1)} MB`);
