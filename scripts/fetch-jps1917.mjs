#!/usr/bin/env node
// Fetch the public-domain JPS 1917 English translation from Sefaria, one book at a time.
// Usage: node scripts/fetch-jps1917.mjs --book Gen [--book Exod ...] | --all
// Writes data/sources/jps1917/<osis>.json  { "Gen.1.1": "In the beginning ...", ... }
import fs from "node:fs";
import path from "node:path";
import { BOOKS } from "./lib/books.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "data/sources/jps1917");
fs.mkdirSync(OUT, { recursive: true });
const VERSION = "The Holy Scriptures: A New Translation (JPS 1917)";
// Sefaria titles for the books whose names differ from ours.
const SEFARIA = { "I Samuel": "I_Samuel", "II Samuel": "II_Samuel", "I Kings": "I_Kings", "II Kings": "II_Kings", "I Chronicles": "I_Chronicles", "II Chronicles": "II_Chronicles", "Song of Songs": "Song_of_Songs" };

const args = process.argv.slice(2);
const wanted = args.includes("--all") ? BOOKS : BOOKS.filter((b) => args.some((a, i) => args[i - 1] === "--book" && a === b.osis));
const clean = (s) => s.replace(/<sup[^>]*>[\s\S]*?<\/sup>\s*<i class="footnote">[\s\S]*?<\/i>/g, "").replace(/<i class="footnote">[\s\S]*?<\/i>/g, "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&[a-z]+;/g, (e) => ({ "&amp;": "&", "&quot;": '"', "&lt;": "<", "&gt;": ">" })[e] || e).replace(/\s+/g, " ").trim();

for (const book of wanted) {
  const verses = JSON.parse(fs.readFileSync(path.join(ROOT, "data/processed/text/books.json"), "utf8")).find((b) => b.osis === book.osis);
  const result = {};
  const title = SEFARIA[book.en] || book.en.replace(/ /g, "_");
  for (let c = 1; c <= verses.chapters; c++) {
    const url = `https://www.sefaria.org/api/v3/texts/${title}.${c}?version=${encodeURIComponent("english|" + VERSION)}`;
    let json;
    for (let attempt = 0; attempt < 4; attempt++) {
      const r = await fetch(url);
      if (r.ok) { json = await r.json(); break; }
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** attempt));
    }
    const text = json?.versions?.[0]?.text;
    if (!Array.isArray(text)) throw new Error(`no JPS text for ${title} ${c}`);
    text.forEach((t, i) => { result[`${book.osis}.${c}.${i + 1}`] = clean(Array.isArray(t) ? t.join(" ") : t); });
    await new Promise((ok) => setTimeout(ok, 250)); // be polite to Sefaria
  }
  fs.writeFileSync(path.join(OUT, `${book.osis}.json`), JSON.stringify(result, null, 0));
  console.log(book.osis, Object.keys(result).length, "verses");
}
