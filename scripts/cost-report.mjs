#!/usr/bin/env node
// Summarise a run's ledger by stage and model, and project it to the whole Tanakh by word count.
// Usage: node scripts/cost-report.mjs data/processed/runs/<run>/ledger.jsonl [--books Gen]
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const file = process.argv[2];
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const books = arg("books", "Gen").split(",");
const rows = fs.readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, "data/processed/text/books.json"), "utf8"));
const words = meta.filter((b) => books.includes(b.osis)).reduce((a, b) => a + b.words, 0);
const total = meta.reduce((a, b) => a + b.words, 0);

const by = {};
for (const r of rows) {
  const k = `${r.label.split(":")[0]}|${r.model}`;
  const s = (by[k] ??= { calls: 0, refused: 0, retried: 0, input: 0, cached: 0, output: 0, reasoning: 0, usd: 0 });
  if (r.status === 200) s.calls++;
  else if (r.status === 400) s.refused++;
  else s.retried++;
  for (const f of ["input", "cached", "output", "reasoning", "usd"]) s[f] += r[f] || 0;
}
const sum = Object.values(by).reduce((a, s) => a + s.usd, 0);
const fmt = (n) => n.toLocaleString("en-US");
console.log(`| Stage | Model | Calls | Input tok | Cached | Output tok | Reasoning | USD |`);
console.log(`| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |`);
for (const [k, s] of Object.entries(by)) {
  const [stage, model] = k.split("|");
  console.log(`| ${stage} | ${model} | ${s.calls}${s.refused ? ` (+${s.refused} refused)` : ""}${s.retried ? ` (+${s.retried} retried)` : ""} | ${fmt(s.input)} | ${fmt(s.cached)} | ${fmt(s.output)} | ${fmt(s.reasoning)} | $${s.usd.toFixed(4)} |`);
}
console.log(`| **Total** | | | | | | | **$${sum.toFixed(4)}** |`);
console.log(`\n${books.join(", ")}: ${fmt(words)} words of ${fmt(total)} (${((100 * words) / total).toFixed(1)}%).`);
console.log(`Per 1M words: $${((sum / words) * 1e6).toFixed(2)}. Straight projection to the whole Tanakh: $${((sum * total) / words).toFixed(2)}.`);
