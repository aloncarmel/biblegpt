#!/usr/bin/env node
// Pass 3b: claim adjudication. gpt-6.1-terra (medium) checks every resolved relation against the verse it cites
// and keeps it, corrects its predicate/direction, or rejects it. Rejected relations stay in the file, marked.
// Usage: LEDGER=... BUDGET_USD=... node scripts/adjudicate.mjs --book Gen
import fs from "node:fs";
import path from "node:path";
import { callJson, mapConcurrent, spent } from "./lib/openai.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const BOOK = arg("book", "Gen");
const MODEL = arg("model", "gpt-6.1-terra");
const DIR = path.join(ROOT, "data/processed", BOOK, "resolution");
const readJsonl = (f) => fs.readFileSync(f, "utf8").trim().split("\n").map(JSON.parse);
const graph = JSON.parse(fs.readFileSync(path.join(DIR, "resolved-graph.json"), "utf8"));
const byRef = Object.fromEntries(readJsonl(path.join(ROOT, "data/processed/text/verses.jsonl")).filter((v) => v.book === BOOK).map((v) => [v.ref, v]));
const english = JSON.parse(fs.readFileSync(path.join(ROOT, "data/sources/jps1917", `${BOOK}.json`), "utf8"));
const byId = Object.fromEntries(graph.entities.map((e) => [e.id, e]));
const PREDICATES = ["parent_of", "spouse_of", "concubine_of", "sibling_of", "ancestor_of_people", "servant_of", "ruler_of", "lived_in", "born_in", "died_in", "buried_in", "traveled_to", "built", "named", "renamed_to", "same_as", "covenant_with", "created", "commanded", "gave_to", "blessed", "cursed", "spoke_to", "appeared_to", "fought_against", "allied_with", "located_in", "part_of", "bought_from", "other"];

const schema = { type: "object", additionalProperties: false, required: ["verdicts"], properties: { verdicts: { type: "array", items: { type: "object", additionalProperties: false, required: ["n", "verdict", "predicate", "reversed", "reason"], properties: {
  n: { type: "integer" }, verdict: { type: "string", enum: ["keep", "correct", "reject"] }, predicate: { type: "string", enum: PREDICATES }, reversed: { type: "boolean" }, reason: { type: "string" } } } } } };
const instructions = `You check claims in a knowledge graph of the Hebrew Bible against the verses they cite.
Each claim is "subject PREDICATE object" with its verses (plain Hebrew + JPS 1917 English) and short descriptions of both entities.
parent_of means the subject is the parent of the object. Judge only from the cited verses read with the entity descriptions.
- keep: the verses state it (or state it in other words).
- correct: the verses state a different relation between the same two entities; give the right predicate, and reversed=true if the direction must flip.
- reject: the verses do not support any relation between them as stated (wrong person, wrong relation, or only implied by outside knowledge).
For keep and reject, repeat the original predicate and reversed=false. reason: a few words, only for correct or reject; otherwise "".`;

const items = graph.relations.map((r, n) => ({ n, r }));
const batches = [];
for (let i = 0; i < items.length; i += 30) batches.push(items.slice(i, i + 30));
const desc = (id) => `${byId[id]?.name_en} (${byId[id]?.type}; ${(byId[id]?.descriptors || []).slice(0, 2).join("; ").slice(0, 120)})`;
const verdicts = {};
let refusedBatches = 0;
await mapConcurrent(batches, 8, async (batch) => {
  const input = JSON.stringify({ claims: batch.map(({ n, r }) => ({ n, subject: desc(r.subject), predicate: r.predicate, object: desc(r.object),
    verses: [...new Set(r.evidence.map((e) => e.ref))].slice(0, 3).map((ref) => ({ ref, he: byRef[ref]?.plain, en: english[ref] })) })) });
  try {
    const res = await callJson({ model: MODEL, tier: "flex", effort: "medium", label: `adjudicate:${BOOK}`, name: "claim_check_v1", cacheKey: "biblegpt:adjudicate", schema, input, instructions, maxOutputTokens: 12000 });
    for (const v of res.output.verdicts) if (batch.some((b) => b.n === v.n)) verdicts[v.n] = v;
  } catch (error) {
    if (!/invalid_prompt|flagged|OpenAI 400/.test(error.message)) throw error;
    refusedBatches++; // unchecked claims stay as extracted, marked unchecked
  }
});

const counts = { keep: 0, correct: 0, reject: 0, unchecked: 0 };
const merged = {};
for (const [n, r] of graph.relations.entries()) {
  const v = verdicts[n];
  const status = v ? v.verdict : "unchecked";
  counts[status]++;
  let rel = { ...r, adjudication: { status, by: v ? MODEL : null, reason: v?.reason || undefined } };
  if (status === "correct") rel = { ...rel, predicate: v.predicate, subject: v.reversed ? r.object : r.subject, object: v.reversed ? r.subject : r.object, adjudication: { ...rel.adjudication, from: r.predicate } };
  const k = `${rel.subject}|${rel.predicate}|${rel.object}|${status === "reject" ? "x" : ""}`;
  if (merged[k]) merged[k].evidence.push(...rel.evidence);
  else merged[k] = rel;
}
graph.relations = Object.values(merged);
graph.adjudicated = { model: MODEL, at: new Date().toISOString(), counts, refusedBatches };
fs.writeFileSync(path.join(DIR, "resolved-graph.json"), JSON.stringify(graph));
fs.writeFileSync(path.join(DIR, "adjudication.json"), JSON.stringify({ counts, refusedBatches, verdicts }, null, 1));
console.log({ relations: items.length, ...counts, refusedBatches, spent: spent().toFixed(3) });
