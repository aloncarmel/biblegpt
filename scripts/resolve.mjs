#!/usr/bin/env node
// Pass 3: identity resolution.
//  a) group bundle-level candidates by lexicon lemma + type (or by English name when there is no lemma);
//  b) gpt-6-luna partitions every multi-candidate group into individuals, with a confidence;
//  c) gpt-6.1-terra (high) re-decides groups Luna was unsure about;
//  d) gpt-6.1-terra (medium) finds one individual under different names (Abram/Abraham, Jacob/Israel);
//  e) relations and events are rewritten onto resolved identities, deduplicated with all their evidence.
// Usage: LEDGER=... BUDGET_USD=... node scripts/resolve.mjs --book Gen
import fs from "node:fs";
import path from "node:path";
import { callJson, mapConcurrent, spent } from "./lib/openai.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const BOOK = arg("book", "Gen");
const LUNA = "gpt-6-luna", TERRA = "gpt-6.1-terra";
const DIR = path.join(ROOT, "data/processed", BOOK);
const OUT = path.join(DIR, "resolution");
fs.mkdirSync(OUT, { recursive: true });
const readJsonl = (f) => fs.readFileSync(f, "utf8").trim().split("\n").map(JSON.parse);
const gapsPath = path.join(DIR, "extraction/bundles-gaps.jsonl");
const bundles = [...readJsonl(path.join(DIR, "extraction/bundles.jsonl")), ...(fs.existsSync(gapsPath) ? readJsonl(gapsPath) : [])].filter((b) => !b.error);
const refOrder = Object.fromEntries(readJsonl(path.join(ROOT, "data/processed/text/verses.jsonl")).map((v, i) => [v.ref, i]));
const usage = [];
const track = (stage, r) => usage.push({ stage, ...r.usage, cachedReply: r.cached });

// ---- a) candidates and groups
const verseNames = Object.fromEntries(readJsonl(path.join(ROOT, "data/processed/text/verses.jsonl")).filter((v) => v.book === BOOK).map((v) => [v.ref, v.names]));
const bare = (s) => s.replace(/[\u0591-\u05C7]/g, "").replace(/[־\s]/g, "");
const canonLemma = (l) => (String(l || "").match(/H\d+/) || [""])[0];
// Lemma from the model when given, else from a proper-noun token in the cited verses whose letters end with the name.
function lemmaFor(e) {
  if (canonLemma(e.lemma)) return canonLemma(e.lemma);
  const he = bare(e.name_he);
  if (!he) return "";
  for (const r of e.refs) for (const n of verseNames[r] || []) { const t = bare(n.text); if (t === he || (t.endsWith(he) && t.length - he.length <= 2)) return canonLemma(n.lemma); }
  return "";
}
const cands = {};
for (const b of bundles) for (const e of b.entities) cands[`b${b.bundle}:${e.key}`] = { id: `b${b.bundle}:${e.key}`, bundle: b.bundle, ...e, lemma: lemmaFor(e) };
const typeClass = (t) => (t === "people" || t === "place" ? "geo" : t);
const groups = {};
for (const c of Object.values(cands)) {
  const g = c.lemma ? `${c.lemma}|${typeClass(c.type)}` : `${c.name_en.toLowerCase().replace(/^the /, "").trim()}|${typeClass(c.type)}`;
  (groups[g] ??= []).push(c.id);
}
const multi = Object.entries(groups).filter(([, ids]) => ids.length > 1);
console.log(`${Object.keys(cands).length} candidates, ${Object.keys(groups).length} groups, ${multi.length} need a decision`);

const line = (c) => ({ id: c.id, type: c.type, name_en: c.name_en, name_he: c.name_he, descriptor: c.descriptor, refs: c.refs.slice(0, 6) });
const partitionSchema = {
  type: "object", additionalProperties: false, required: ["groups"],
  properties: { groups: { type: "array", items: { type: "object", additionalProperties: false, required: ["group", "individuals"], properties: {
    group: { type: "string" },
    individuals: { type: "array", items: { type: "object", additionalProperties: false, required: ["members", "name_en", "confidence", "reason"], properties: {
      members: { type: "array", items: { type: "string" } }, name_en: { type: "string" }, confidence: { type: "string", enum: ["high", "medium", "low"] }, reason: { type: "string" } } } } } } } }
};
const partitionPrompt = `You resolve identities in a knowledge graph of the Hebrew Bible (book: ${BOOK}).
Each group holds mentions extracted from different passages that share a Hebrew lexicon entry (or an English name).
Split each group into distinct individuals (people, places, peoples, objects). Same name does NOT mean same individual:
the Bible has two Lamechs, two Enochs, two Nahors, many Zechariahs. Use the descriptors and verse references.
Put every member id in exactly one individual. Use confidence "high" only when the text makes it clear.
Generic designations ("the woman", "the king", "the man") are the same individual only if the descriptors show it.
A place name within one book is normally ONE place even when the passages describe different visits to it
(Beer-sheba, Beth-el, Egypt); split places only when the text marks them as different. A land and its people are
separate types and are already in separate groups.`;

async function partition(model, effort, entries, label) {
  const input = JSON.stringify({ groups: entries.map(([g, ids]) => ({ group: g, members: ids.map((id) => line(cands[id])) })) });
  const r = await callJson({ model, tier: "flex", effort, instructions: partitionPrompt, input, schema: partitionSchema, name: "identity_partition_v1", cacheKey: `biblegpt:partition:${model}`, maxOutputTokens: 24000, label });
  track(label, r);
  return r.output.groups;
}
// a group's decision is valid only if every member is placed exactly once
const valid = (ids, inds) => { const seen = inds.flatMap((i) => i.members); return seen.length === ids.length && ids.every((id) => seen.includes(id)); };

// ---- b) Luna, several groups per call
const batches = [];
for (let i = 0, cur = [], size = 0; i < multi.length; i++) {
  cur.push(multi[i]); size += multi[i][1].length;
  if (size >= 60 || i === multi.length - 1) { batches.push(cur); cur = []; size = 0; }
}
const decisions = {};
await mapConcurrent(batches, 8, async (batch) => {
  const out = await partition(LUNA, "low", batch, `resolve-luna:${BOOK}`);
  for (const g of out) decisions[g.group] = { by: LUNA, individuals: g.individuals };
});
// ---- c) Terra on uncertain or invalid decisions
const escalate = multi.filter(([g, ids]) => !decisions[g] || !valid(ids, decisions[g].individuals) || decisions[g].individuals.some((i) => i.confidence !== "high"));
console.log(`luna decided ${multi.length - escalate.length} groups; escalating ${escalate.length} to terra (spent $${spent().toFixed(3)})`);
await mapConcurrent(escalate, 8, async (entry) => {
  const [out] = await partition(TERRA, "high", [entry], `resolve-terra:${BOOK}`);
  if (out && valid(entry[1], out.individuals)) decisions[entry[0]] = { by: TERRA, escalated: true, previous: decisions[entry[0]] || null, individuals: out.individuals };
});

// identities from groups
let identities = [];
for (const [g, ids] of Object.entries(groups)) {
  const d = decisions[g];
  const parts = ids.length === 1 ? [{ members: ids, name_en: cands[ids[0]].name_en, confidence: "high", reason: "single mention cluster" }]
    : d && valid(ids, d.individuals) ? d.individuals : ids.map((id) => ({ members: [id], name_en: cands[id].name_en, confidence: "low", reason: "unresolved; kept apart" }));
  for (const p of parts) identities.push({ members: p.members, name_en: p.name_en, confidence: p.confidence, decidedBy: ids.length === 1 ? "deterministic" : d?.by || "none", reason: p.reason });
}

// ---- d) aliases across names (Terra, one call)
const summary = (idn, i) => {
  const ms = idn.members.map((id) => cands[id]);
  return { n: i, type: ms[0].type, name_en: idn.name_en, names_he: [...new Set(ms.map((m) => m.name_he))].slice(0, 4), lemmas: [...new Set(ms.map((m) => m.lemma).filter(Boolean))], about: [...new Set(ms.map((m) => m.descriptor))].join("; ").slice(0, 220), first: ms.flatMap((m) => m.refs).sort((a, b) => refOrder[a] - refOrder[b])[0] };
};
const hints = bundles.flatMap((b) => b.relations.filter((r) => r.predicate === "same_as" || r.predicate === "renamed_to").map((r) => ({ a: `b${b.bundle}:${r.subject}`, b: `b${b.bundle}:${r.object}`, predicate: r.predicate, ref: r.ref })));
const memberOf = () => Object.fromEntries(identities.flatMap((idn, i) => idn.members.map((m) => [m, i])));
let mo = memberOf();
const aliasSchema = { type: "object", additionalProperties: false, required: ["merges"], properties: { merges: { type: "array", items: { type: "object", additionalProperties: false, required: ["ns", "name_en", "reason"], properties: { ns: { type: "array", items: { type: "integer" } }, name_en: { type: "string" }, reason: { type: "string" } } } } } };
const aliasInput = JSON.stringify({ identities: identities.map(summary), text_hints: hints.map((h) => ({ a: mo[h.a], b: mo[h.b], predicate: h.predicate, ref: h.ref })).filter((h) => h.a !== undefined && h.b !== undefined && h.a !== h.b) });
const aliasRes = await callJson({
  model: TERRA, tier: "flex", effort: "medium", label: `aliases-terra:${BOOK}`, name: "identity_aliases_v1", cacheKey: "biblegpt:aliases", maxOutputTokens: 20000, schema: aliasSchema, input: aliasInput,
  instructions: `You merge identities of the Hebrew Bible knowledge graph (book: ${BOOK}) that are ONE individual under different names or designations.
Examples: Abram = Abraham, Sarai = Sarah, Jacob = Israel (the person, not the nation), Esau = Edom only where Edom names the person,
"the woman" in Eden = Eve, Joseph = Zaphenath-paneah. The God of Israel under all names (God, the LORD, God Almighty, El Elyon, the God of Abraham)
is ONE identity named "God". Never merge a person with the people or land named after them; never merge distinct people who share a name.
text_hints are same_as / renamed_to statements found in the text. Return only merges you are confident of; "ns" are identity numbers; name_en is the best-known English name.`
});
track(`aliases-terra:${BOOK}`, aliasRes);
const merged = new Set();
const out = [];
for (const m of aliasRes.output.merges) {
  const ns = m.ns.filter((n) => identities[n] && !merged.has(n));
  if (ns.length < 2) continue;
  ns.forEach((n) => merged.add(n));
  out.push({ members: ns.flatMap((n) => identities[n].members), name_en: m.name_en, confidence: "high", decidedBy: TERRA, reason: `alias merge: ${m.reason}`, aliasOf: ns.map((n) => identities[n].name_en) });
}
identities = [...identities.filter((_, i) => !merged.has(i)), ...out];
mo = memberOf();

// ---- e) finalize identities, relations, events
const slug = (s) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[‘’'"]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unnamed";
const typeVote = (ms) => Object.entries(ms.reduce((a, m) => ({ ...a, [m.type]: (a[m.type] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1])[0][0];
const final = identities.map((idn) => {
  const ms = idn.members.map((id) => cands[id]);
  const refs = [...new Set(ms.flatMap((m) => m.refs))].sort((a, b) => refOrder[a] - refOrder[b]);
  return { ...idn, type: typeVote(ms), names_he: [...new Set(ms.map((m) => m.name_he))], names_en: [...new Set(ms.map((m) => m.name_en))], lemmas: [...new Set(ms.map((m) => m.lemma).filter(Boolean))], descriptors: [...new Set(ms.map((m) => m.descriptor))], refs };
}).sort((a, b) => refOrder[a.refs[0]] - refOrder[b.refs[0]]);
const taken = {};
for (const f of final) {
  const base = slug(f.name_en);
  taken[base] = (taken[base] || 0) + 1;
  f.id = taken[base] === 1 ? base : `${base}-${taken[base]}`;
}
// Name-recall check against the lexicon tokens of every verse. A token whose lemma belongs to exactly one
// identity gets the verse added (deterministic); the rest are written out as gap bundles for re-extraction.
const byLemma = {};
for (const f of final) for (const l of f.lemmas) (byLemma[l] ??= []).push(f);
let tokens = 0, covered = 0, linked = 0;
const gapRefs = new Set();
for (const [ref, ns] of Object.entries(verseNames)) for (const n of ns) {
  const l = canonLemma(n.lemma);
  if (l === "H3068" || l === "H3069") continue; // the divine name is handled by the God identity
  tokens++;
  const owners = byLemma[l] || [];
  if (owners.some((f) => f.refs.includes(ref))) { covered++; continue; }
  if (owners.length === 1) { owners[0].refs.push(ref); owners[0].refs.sort((a, b) => refOrder[a] - refOrder[b]); linked++; continue; }
  gapRefs.add(ref);
}
const gapList = [...gapRefs].sort((a, b) => refOrder[a] - refOrder[b]);
const gapBundles = [];
for (const r of gapList) { // widen each gap by two verses on each side and merge neighbours
  const i = refOrder[r];
  const span = Object.keys(verseNames).filter((x) => Math.abs(refOrder[x] - i) <= 2);
  const last = gapBundles.at(-1);
  if (last && refOrder[last.at(-1)] >= refOrder[span[0]] - 1) for (const x of span) { if (!last.includes(x)) last.push(x); }
  else gapBundles.push(span);
}
fs.writeFileSync(path.join(DIR, "extraction/gaps.json"), JSON.stringify({ refs: gapList, bundles: gapBundles }, null, 1));
const recall = { nameTokens: tokens, coveredByExtraction: covered, linkedByLemma: linked, stillMissing: gapList.length, gapBundles: gapBundles.length };
console.log("name recall", recall);

const idOf = Object.fromEntries(final.flatMap((f) => f.members.map((m) => [m, f.id])));

const rel = {};
for (const b of bundles) for (const r of b.relations) {
  const s = idOf[`b${b.bundle}:${r.subject}`], o = idOf[`b${b.bundle}:${r.object}`];
  if (!s || !o || (s === o && ["same_as", "renamed_to"].includes(r.predicate))) continue;
  const k = `${s}|${r.predicate}|${o}`;
  (rel[k] ??= { subject: s, predicate: r.predicate, object: o, evidence: [] }).evidence.push({ ref: r.ref, quote: r.quote, note_en: r.note_en || undefined });
}
const eventsRaw = bundles.flatMap((b) => b.events.map((e) => ({ id: `${BOOK}-ev-${b.bundle}-${e.key}`.replace(/_/g, "-"), type: e.type, title_en: e.title_en, ref_start: e.ref_start, ref_end: e.ref_end, quote: e.quote, participants: [...new Set(e.participants.map((k) => idOf[`b${b.bundle}:${k}`]).filter(Boolean))], places: [...new Set(e.places.map((k) => idOf[`b${b.bundle}:${k}`]).filter(Boolean))] }))).sort((a, b) => refOrder[a.ref_start] - refOrder[b.ref_start] || a.id.localeCompare(b.id));
// Gap bundles overlap main bundles: one event per type and starting verse, participants and places merged.
const eventMap = new Map();
for (const e of eventsRaw) {
  const k = `${e.type}|${e.ref_start}`;
  const prev = eventMap.get(k);
  if (!prev) eventMap.set(k, e);
  else { prev.participants = [...new Set([...prev.participants, ...e.participants])]; prev.places = [...new Set([...prev.places, ...e.places])]; }
}
const events = [...eventMap.values()];

const graph = { book: BOOK, generated: new Date().toISOString(), entities: final.map(({ members, ...f }) => ({ ...f, candidates: members.length })), relations: Object.values(rel), events };
fs.writeFileSync(path.join(OUT, "resolved-graph.json"), JSON.stringify(graph));
fs.writeFileSync(path.join(OUT, "decisions.json"), JSON.stringify({ decisions, aliasMerges: aliasRes.output.merges }, null, 1));
const sum = (f, st) => usage.filter((u) => u.stage.startsWith(st) && !u.cachedReply).reduce((a, u) => a + u[f], 0);
const run = {
  book: BOOK, candidates: Object.keys(cands).length, groups: Object.keys(groups).length, groupsDecidedByLuna: multi.length - escalate.length, escalatedToTerra: escalate.length,
  aliasMerges: out.length, recall, entities: final.length, relations: graph.relations.length, events: events.length,
  usd: { luna: sum("usd", "resolve-luna"), terra: sum("usd", "resolve-terra"), aliases: sum("usd", "aliases") },
  tokens: { input: sum("input", ""), cached: sum("cached", ""), output: sum("output", ""), reasoning: sum("reasoning", "") }
};
fs.writeFileSync(path.join(OUT, "processing-run.json"), JSON.stringify(run, null, 1));
console.log(run);
