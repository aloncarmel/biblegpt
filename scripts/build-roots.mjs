#!/usr/bin/env node
// Hebrew word index for the Ask guide: the Strong's lemma of every word of a book, verse by verse, from the OSHB XML.
// The guide uses it to find "echoes": rare words in the passage asked about, and every other verse of the book that uses them.
// Output: web/data/roots/<osis>.json  { lex: { "7200": [he, xlit, gloss], … }, verses: [[lemma, …], …] }  (verses in book order)
// Usage: node scripts/build-roots.mjs [--book Gen]
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const BOOK = arg("book", "Gen");
const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const strip = (x) => decode((x || "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

const lexicon = {};
for (const m of fs.readFileSync(path.join(ROOT, "data/sources/hebrew-lexicon/HebrewStrong.xml"), "utf8").matchAll(/<entry id="H(\d+)">([\s\S]*?)<\/entry>/g)) {
  const w = m[2].match(/<w pos="([^"]*)"[^>]*xlit="([^"]*)"[^>]*>([^<]*)<\/w>/);
  // gloss: the <def> words of the meaning ("to <def>see</def>" -> "see"), else the start of the meaning
  const meaning = (m[2].match(/<meaning>([\s\S]*?)<\/meaning>/) || [])[1] || "";
  const defs = [...meaning.matchAll(/<def>([^<]+)<\/def>/g)].map((d) => d[1].trim());
  if (w) lexicon[m[1]] = { pos: w[1], xlit: decode(w[2]), he: w[3], gloss: (defs.join("; ") || strip(meaning)).slice(0, 60) };
}

// Function words carry no echo: particles, prepositions, pronouns, conjunctions, the article, the object marker.
const SKIP_POS = /^(prt|prep|conj|pron|adv|inj|d|n-pr)/; // proper names are covered by the graph
const xml = fs.readFileSync(path.join(ROOT, "data/sources/oshb-wlc/wlc", `${BOOK}.xml`), "utf8");
const verses = [];
const used = {};
for (const v of xml.matchAll(/<verse osisID="([^"]+)">([\s\S]*?)<\/verse>/g)) {
  const lemmas = [];
  for (const w of v[2].matchAll(/<w lemma="([^"]+)"[^>]*morph="([^"]+)"/g)) {
    const num = (w[1].split("/").pop().match(/^\d+/) || [])[0];
    const morph = w[2].split("/").pop();
    if (!num || /^H?(T|R|C|S|Pp|Pd|Pr|Pi)/.test(morph)) continue;
    const lex = lexicon[num];
    if (!lex || SKIP_POS.test(lex.pos)) continue;
    if (!lemmas.includes(num)) lemmas.push(num);
    used[num] = lex;
  }
  verses.push(lemmas);
}
const lex = Object.fromEntries(Object.entries(used).map(([n, l]) => [n, [l.he, l.xlit, l.gloss]]));
fs.mkdirSync(path.join(ROOT, "web/data/roots"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "web/data/roots", `${BOOK}.json`), JSON.stringify({ book: BOOK, lex, verses }));
console.log(`${BOOK}: ${verses.length} verses, ${Object.keys(lex).length} lemmas`);
