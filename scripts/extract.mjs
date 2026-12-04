#!/usr/bin/env node
// Pass 2: per-bundle extraction of entities, relations and events (gpt-6-luna, flex, no reasoning).
// Usage: LEDGER=... BUDGET_USD=... node scripts/extract.mjs --book Gen [--limit 2] [--concurrency 8]
import fs from "node:fs";
import path from "node:path";
import { callJson, mapConcurrent, spent } from "./lib/openai.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const BOOK = arg("book", "Gen");
const LIMIT = Number(arg("limit", 0));
const CONC = Number(arg("concurrency", 8));
const MODEL = arg("model", "gpt-6-luna");
const TARGET_CHARS = Number(arg("bundle-chars", 3000)); // plain Hebrew characters per bundle (~1.3k tokens)
const PROMPT_VERSION = "extract-v2";
const OUT = path.join(ROOT, "data/processed", BOOK, "extraction");
fs.mkdirSync(OUT, { recursive: true });

const readJsonl = (f) => fs.readFileSync(f, "utf8").trim().split("\n").map(JSON.parse);
const verses = readJsonl(path.join(ROOT, "data/processed/text/verses.jsonl")).filter((v) => v.book === BOOK);
const byRef = Object.fromEntries(verses.map((v) => [v.ref, v]));
const passages = readJsonl(path.join(ROOT, "data/processed/text/passages.jsonl")).filter((p) => p.book === BOOK);
const names = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(ROOT, "data/processed/text/names.json"), "utf8")).map((n) => [n.lemma, n]));
const jpsFile = path.join(ROOT, "data/sources/jps1917", `${BOOK}.json`);
const english = fs.existsSync(jpsFile) ? JSON.parse(fs.readFileSync(jpsFile, "utf8")) : {};

// Bundles: whole passages (פ/ס units) packed up to TARGET_CHARS; a long passage is split by verses.
const bundles = [];
let cur = [];
let chars = 0;
const flush = () => { if (cur.length) bundles.push(cur); cur = []; chars = 0; };
for (const p of passages) {
  const size = p.refs.reduce((a, r) => a + byRef[r].plain.length, 0);
  if (chars && chars + size > TARGET_CHARS) flush();
  for (const r of p.refs) {
    if (chars >= TARGET_CHARS * 1.4) flush();
    cur.push(r);
    chars += byRef[r].plain.length;
  }
}
flush();

const str = { type: "string" };
const schema = {
  type: "object", additionalProperties: false, required: ["entities", "relations", "events"],
  properties: {
    entities: { type: "array", items: { type: "object", additionalProperties: false, required: ["key", "type", "name_en", "name_he", "lemma", "descriptor", "refs"], properties: {
      key: str, type: { type: "string", enum: ["person", "deity", "heavenly_being", "animal", "place", "people", "object"] }, name_en: str, name_he: str, lemma: str, descriptor: str, refs: { type: "array", items: str } } } },
    relations: { type: "array", items: { type: "object", additionalProperties: false, required: ["subject", "predicate", "object", "ref", "quote", "note_en"], properties: {
      subject: str, predicate: { type: "string", enum: ["parent_of", "spouse_of", "concubine_of", "sibling_of", "ancestor_of_people", "servant_of", "ruler_of", "lived_in", "born_in", "died_in", "buried_in", "traveled_to", "built", "named", "renamed_to", "same_as", "covenant_with", "created", "commanded", "gave_to", "blessed", "cursed", "spoke_to", "appeared_to", "fought_against", "allied_with", "located_in", "part_of", "bought_from", "other"] }, object: str, ref: str, quote: str, note_en: str } } },
    events: { type: "array", items: { type: "object", additionalProperties: false, required: ["key", "type", "title_en", "ref_start", "ref_end", "quote", "participants", "places"], properties: {
      key: str, type: { type: "string", enum: ["birth", "death", "burial", "marriage", "migration", "covenant", "battle", "blessing", "divine_encounter", "dream", "naming", "construction", "sacrifice", "disaster", "deception", "agreement", "other"] }, title_en: str, ref_start: str, ref_end: str, quote: str, participants: { type: "array", items: str }, places: { type: "array", items: str } } } }
  }
};
const instructions = fs.readFileSync(path.join(ROOT, "prompts/extract.md"), "utf8");

const norm = (s) => s.replace(/[־־]/g, " ").replace(/[^א-ת ]/g, "").replace(/\s+/g, " ").trim();
// Exact quote, or an elided quote ("A ... B") whose pieces all occur in the verse in order.
const quoteOk = (ref, q) => {
  if (!byRef[ref] || !q) return false;
  const verse = norm(byRef[ref].plain);
  let at = 0;
  for (const piece of q.split(/\.\.\.|…/).map(norm).filter(Boolean)) {
    const i = verse.indexOf(piece, at);
    if (i < 0) return false;
    at = i + piece.length;
  }
  return at > 0;
};

function validate(out, refs) {
  const inBundle = new Set(refs);
  const keys = new Set(out.entities.map((e) => e.key));
  const quarantine = [];
  const entities = out.entities.map((e) => ({ ...e, refs: e.refs.filter((r) => inBundle.has(r)) })).filter((e) => e.refs.length || (quarantine.push({ kind: "entity", reason: "no_refs_in_bundle", item: e }), false));
  const relations = out.relations.filter((r) => {
    const reason = !keys.has(r.subject) || !keys.has(r.object) ? "unknown_key" : !inBundle.has(r.ref) ? "ref_outside_bundle" : !quoteOk(r.ref, r.quote) ? "quote_not_in_verse" : null;
    if (reason) quarantine.push({ kind: "relation", reason, item: r });
    return !reason;
  });
  const events = out.events.map((e) => ({ ...e, participants: e.participants.filter((k) => keys.has(k)), places: e.places.filter((k) => keys.has(k)) })).filter((e) => {
    const reason = !inBundle.has(e.ref_start) || !inBundle.has(e.ref_end) ? "ref_outside_bundle" : !quoteOk(e.ref_start, e.quote) ? "quote_not_in_verse" : null;
    if (reason) quarantine.push({ kind: "event", reason, item: e });
    return !reason;
  });
  return { entities, relations, events, quarantine };
}

const GAPS = process.argv.includes("--gaps");
const gapFile = path.join(OUT, "gaps.json");
const todo = GAPS ? (fs.existsSync(gapFile) ? JSON.parse(fs.readFileSync(gapFile, "utf8")).bundles : []) : LIMIT ? bundles.slice(0, LIMIT) : bundles;
const FIRST = GAPS ? 1001 : 1;
console.log(`${BOOK}: ${verses.length} verses, ${passages.length} passages -> ${bundles.length} bundles; running ${todo.length} with ${MODEL}`);
const t0 = Date.now();
let done = 0;
const results = await mapConcurrent(todo, CONC, async (refs, idx) => {
  const i = idx + FIRST - 1;
  const input = JSON.stringify({ book: BOOK, verses: refs.map((r) => ({ ref: r, he: byRef[r].plain, en: english[r] || "", names: [...new Map(byRef[r].names.map((n) => [n.lemma, { lemma: n.lemma, he: n.text.replace(/[֑-ׇ]/g, ""), en: names[n.lemma]?.en || "" }])).values()] })) });
  try {
    const res = await callJson({ model: MODEL, tier: "flex", effort: "none", instructions, input, schema, name: "bible_extraction_v1", cacheKey: `biblegpt:${PROMPT_VERSION}:${MODEL}`, maxOutputTokens: 32000, label: `extract:${BOOK}` });
    const v = validate(res.output, refs);
    done++;
    process.stdout.write(`  bundle ${i + 1} ${refs[0]}–${refs.at(-1)}: ${v.entities.length} ent, ${v.relations.length} rel, ${v.events.length} ev, ${v.quarantine.length} quarantined, $${res.usage.usd.toFixed(4)}${res.cached ? " (cache)" : ""}  [${done}/${todo.length}, spent $${spent().toFixed(3)}]\n`);
    return { bundle: i + 1, refs, usage: res.usage, cached: res.cached, ...v };
  } catch (error) {
    console.error(`  bundle ${i + 1} ${refs[0]} FAILED: ${error.message}`);
    return { bundle: i + 1, refs, error: error.message };
  }
});

fs.writeFileSync(path.join(OUT, GAPS ? "bundles-gaps.jsonl" : "bundles.jsonl"), results.map((r) => JSON.stringify(r)).join("\n") + "\n");
const ok = results.filter((r) => !r.error);
const sum = (f) => ok.reduce((a, r) => a + f(r), 0);
const run = {
  book: BOOK, model: MODEL, tier: "flex", prompt: PROMPT_VERSION, bundles: results.length, failed: results.length - ok.length,
  entities: sum((r) => r.entities.length), relations: sum((r) => r.relations.length), events: sum((r) => r.events.length), quarantined: sum((r) => r.quarantine.length),
  input_tokens: sum((r) => r.usage.input), cached_tokens: sum((r) => r.usage.cached), output_tokens: sum((r) => r.usage.output), usd: sum((r) => (r.cached ? 0 : r.usage.usd)),
  seconds: Math.round((Date.now() - t0) / 1000)
};
fs.writeFileSync(path.join(OUT, GAPS ? "processing-run-gaps.json" : "processing-run.json"), JSON.stringify(run, null, 1));
console.log(run);
