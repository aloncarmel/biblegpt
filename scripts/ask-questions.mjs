#!/usr/bin/env node
// Suggested questions for the Ask guide: for the book, every chapter, and the main entities.
// gpt-6.1-sol (flex, medium). Output: data/processed/<Osis>/enrichment/questions.json
// Usage: LEDGER=... BUDGET_USD=... node scripts/ask-questions.mjs --book Gen [--entities 140]
import fs from "node:fs";
import path from "node:path";
import { callJson, mapConcurrent, spent } from "./lib/openai.mjs";
import { bookByOsis } from "./lib/books.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const BOOK = arg("book", "Gen");
const TOP = Number(arg("entities", 140));
const MODEL = "gpt-6.1-sol";
const book = bookByOsis[BOOK];
const DIR = path.join(ROOT, "data/processed", BOOK);
const graph = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/graph", `${BOOK}.json`), "utf8"));
const byId = Object.fromEntries(graph.entities.map((e) => [e.id, e]));

const instructions = `You write the suggested questions for a guide that explains the Hebrew Bible to a curious, intelligent reader.
The guide answers only from the text of ${book.en}, citing verses, so every question must be answerable from ${book.en} itself.
Write questions that open the text up: patterns and echoes, names and renamings, what the text leaves unsaid, choices and motives,
first appearances, Hebrew words that carry weight, structure, the space between the human and the divine, ideas worth thinking about.
Avoid trivia ("how old was…"), yes/no questions, moralizing ("what can we learn…"), and anything that needs outside tradition, history or science.
Each question is 6–16 words, plain and vivid, in the reader's voice. No numbering, no quotation marks.`;

const qSchema = (key) => ({ type: "object", additionalProperties: false, required: [key], properties: { [key]: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "questions"], properties: { id: { type: "string" }, questions: { type: "array", items: { type: "string" } } } } } } });
const out = { book: BOOK, model: MODEL, generated: new Date().toISOString(), book_questions: [], chapters: {}, entities: {} };

// book
const bookRes = await callJson({
  model: MODEL, tier: "flex", effort: "medium", label: `questions:${BOOK}`, name: "book_questions_v1", cacheKey: "biblegpt:questions", instructions, maxOutputTokens: 6000,
  schema: { type: "object", additionalProperties: false, required: ["questions"], properties: { questions: { type: "array", items: { type: "string" } } } },
  input: JSON.stringify({ task: `12 questions about ${book.en} as a whole, spanning the whole book and its big ideas.`, intro: graph.intro, sections: graph.sections, chapters: graph.chapters.map((c) => `${c.chapter}. ${c.title_en}: ${c.summary_en}`) })
});
out.book_questions = bookRes.output.questions;

// chapters, five per call
const chunks = [];
for (let i = 0; i < graph.chapters.length; i += 5) chunks.push(graph.chapters.slice(i, i + 5));
await mapConcurrent(chunks, 6, async (chunk) => {
  const r = await callJson({
    model: MODEL, tier: "flex", effort: "medium", label: `questions:${BOOK}`, name: "chapter_questions_v1", cacheKey: "biblegpt:questions", instructions, maxOutputTokens: 6000, schema: qSchema("items"),
    input: JSON.stringify({ task: "For each chapter, 4 questions about that chapter. id = the chapter number as a string.", chapters: chunk.map((c) => ({ id: String(c.chapter), title: c.title_en, summary: c.summary_en, people: c.key_entities.map((id) => byId[id]?.name).filter(Boolean) })) })
  });
  for (const it of r.output.items) out.chapters[it.id] = it.questions.slice(0, 4);
});

// entities, by prominence
const relCount = {};
for (const r of graph.relations) { relCount[r.s] = (relCount[r.s] || 0) + 1; relCount[r.o] = (relCount[r.o] || 0) + 1; }
const top = graph.entities.filter((e) => e.refs.length >= 2).sort((a, b) => b.refs.length + (relCount[b.id] || 0) - (a.refs.length + (relCount[a.id] || 0))).slice(0, TOP);
const groups = [];
for (let i = 0; i < top.length; i += 14) groups.push(top.slice(i, i + 14));
await mapConcurrent(groups, 6, async (group) => {
  const r = await callJson({
    model: MODEL, tier: "flex", effort: "medium", label: `questions:${BOOK}`, name: "entity_questions_v1", cacheKey: "biblegpt:questions", instructions, maxOutputTokens: 8000, schema: qSchema("items"),
    input: JSON.stringify({ task: "For each entity, 3 questions about it. id = the entity id given.", entities: group.map((e) => ({ id: e.id, name: e.name, type: e.type, summary: e.summary, also_called: e.names_en, verses: e.refs.length,
      relations: graph.relations.filter((x) => x.s === e.id || x.o === e.id).slice(0, 12).map((x) => `${byId[x.s]?.name} ${x.p} ${byId[x.o]?.name}`) })) })
  });
  for (const it of r.output.items) if (byId[it.id]) out.entities[it.id] = it.questions.slice(0, 3);
});

fs.writeFileSync(path.join(DIR, "enrichment/questions.json"), JSON.stringify(out, null, 1));
console.log({ book: out.book_questions.length, chapters: Object.keys(out.chapters).length, entities: Object.keys(out.entities).length, spent: spent().toFixed(3) });
