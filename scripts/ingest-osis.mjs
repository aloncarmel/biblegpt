#!/usr/bin/env node
// Deterministic ingest: OSHB OSIS XML -> books.json, verses.jsonl, passages.jsonl, names.json.
// No model calls. Usage: node scripts/ingest-osis.mjs [--out data/processed/text]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { BOOKS, toPlain } from "./lib/books.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SRC = path.join(ROOT, "data/sources/oshb-wlc/wlc");
const LEX = path.join(ROOT, "data/sources/hebrew-lexicon/HebrewStrong.xml");
const outArg = process.argv.indexOf("--out");
const OUT = path.resolve(ROOT, outArg > 0 ? process.argv[outArg + 1] : "data/processed/text");
fs.mkdirSync(OUT, { recursive: true });

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

// Lexicon: Strong's number -> {pos, he, xlit, def}
const lexicon = {};
for (const m of fs.readFileSync(LEX, "utf8").matchAll(/<entry id="H(\d+)">([\s\S]*?)<\/entry>/g)) {
  const body = m[2];
  const w = body.match(/<w pos="([^"]*)"[^>]*xlit="([^"]*)"[^>]*>([^<]*)<\/w>/);
  const strip = (x) => decode((x || "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
  const meaning = strip((body.match(/<meaning>([\s\S]*?)<\/meaning>/) || [])[1]);
  const usage = strip((body.match(/<usage>([\s\S]*?)<\/usage>/) || [])[1]);
  const en = usage.split(/[,.;(]/)[0].trim() || strip((body.match(/<def>([^<]*)<\/def>/) || [])[1]);
  if (w) lexicon[m[1]] = { pos: w[1], xlit: decode(w[2]), he: w[3], en, def: meaning };
}
const nameKind = (pos) =>
  /n-pr-loc/.test(pos) ? (/n-pr-[mf]/.test(pos) ? "person_or_place" : "place")
  : /n-pr-[mf]/.test(pos) ? "person"
  : /n-pr/.test(pos) ? "name" : null;

const DIVINE = new Set(["3068", "3069", "3050"]); // the Tetragrammaton and Yah
const books = [];
const verseRows = [];
const passageRows = [];
const names = {};

for (const book of BOOKS) {
  let xml = fs.readFileSync(path.join(SRC, `${book.osis}.xml`), "utf8");
  xml = xml.replace(/<note[\s\S]*?<\/note>/g, ""); // editorial notes and qere readings out; ketiv text stays
  let chapters = 0, verses = 0, words = 0;
  let open = null; // current passage being built
  const closePassage = (type) => {
    if (!open) return;
    open.break = type;
    open.id = `${book.osis}.p${String(passageRows.filter((p) => p.book === book.osis).length + 1).padStart(3, "0")}`;
    open.start = open.refs[0];
    open.end = open.refs[open.refs.length - 1];
    passageRows.push(open);
    open = null;
  };
  for (const ch of xml.matchAll(/<chapter osisID="([^"]+)">([\s\S]*?)<\/chapter>/g)) {
    chapters++;
    const chapter = Number(ch[1].split(".")[1]);
    for (const v of ch[2].matchAll(/<verse osisID="([^"]+)">([\s\S]*?)<\/verse>/g)) {
      verses++;
      const ref = v[1];
      const verse = Number(ref.split(".")[2]);
      let he = "";
      const tokens = [];
      let brk = null;
      for (const t of v[2].matchAll(/<w ([^>]*)>([^<]*)<\/w>|<seg type="([^"]+)">([^<]*)<\/seg>/g)) {
        if (t[1] !== undefined) {
          const attrs = Object.fromEntries([...t[1].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
          const text = t[2].replace(/\//g, "");
          he += (he && !he.endsWith("־") ? " " : "") + text;
          words++;
          const lemma = (attrs.lemma || "").split("/").pop();
          const morph = (attrs.morph || "").slice(1).split("/").pop();
          if (morph.startsWith("Np")) {
            const num = (lemma.match(/^\d+/) || [])[0];
            const lex = lexicon[num] || {};
            tokens.push({ lemma: `H${lemma.replace(/\s+/g, "")}`, text });
            const key = `H${lemma.replace(/\s+/g, "")}`;
            names[key] ??= { lemma: key, strong: num ? `H${num}` : null, he: lex.he || toPlain(text), xlit: lex.xlit || "", en: DIVINE.has(num) ? "the LORD" : lex.en || lex.xlit || "", gloss: lex.def || "", pos: lex.pos || "", kind: DIVINE.has(num) ? "deity" : nameKind(lex.pos || "") || "name", count: 0, refs: [] };
            names[key].count++;
            if (names[key].refs[names[key].refs.length - 1] !== ref) names[key].refs.push(ref);
          }
        } else {
          const type = t[3];
          if (type === "x-maqqef") he += "־";
          else if (type === "x-sof-pasuq") he += "׃";
          else if (type === "x-paseq") he += " ׀";
          else if (type === "x-pe" || type === "x-samekh") brk = type === "x-pe" ? "pe" : "samekh";
          else he += t[4];
        }
      }
      he = he.replace(/\s+/g, " ").trim();
      const plain = toPlain(he).replace(/[׃׀]/g, "").replace(/\s+/g, " ").trim();
      const row = { ref, book: book.osis, chapter, verse, he, plain, names: tokens, hash: sha(he) };
      if (brk) row.break = brk;
      verseRows.push(row);
      open ??= { book: book.osis, refs: [] };
      open.refs.push(ref);
      if (brk) closePassage(brk);
    }
  }
  closePassage("end");
  books.push({ ...book, chapters, verses, words });
}

const write = (name, rows) => fs.writeFileSync(path.join(OUT, name), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
fs.writeFileSync(path.join(OUT, "books.json"), JSON.stringify(books, null, 1));
write("verses.jsonl", verseRows);
write("passages.jsonl", passageRows);
fs.writeFileSync(path.join(OUT, "names.json"), JSON.stringify(Object.values(names).sort((a, b) => b.count - a.count)));
console.log(`books ${books.length}  chapters ${books.reduce((a, b) => a + b.chapters, 0)}  verses ${verseRows.length}  words ${books.reduce((a, b) => a + b.words, 0)}  passages ${passageRows.length}  name lemmas ${Object.keys(names).length}`);
