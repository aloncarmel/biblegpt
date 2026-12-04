// Tanakh reader + knowledge graph. Static single-page app; all data under ./data.
const app = document.getElementById("app");
const cache = { text: {}, graph: {}, search: {} };
let BOOKS = null;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Routing mode: the Worker serves index.html with <meta name="routing" content="path"> and real URLs
// (/book/genesis/12); a plain static server or the artifact viewer uses hash URLs (#/book/genesis/12).
const PATH_MODE = document.querySelector('meta[name="routing"]')?.content === "path";
const DATA = PATH_MODE ? "/data/" : "data/";
const getJson = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); };
const loadBooks = async () => (BOOKS ??= await getJson(`${DATA}books.json`));
const loadText = async (osis) => (cache.text[osis] ??= await getJson(`${DATA}text/${osis}.json`));
const loadGraph = async (osis) => (cache.graph[osis] ??= await getJson(`${DATA}graph/${osis}.json`));
const loadSearch = async (osis) => (cache.search[osis] ??= await getJson(`${DATA}search/${osis}.json`));
const bookBySlug = (slug) => BOOKS.books.find((b) => b.slug === slug);
const bookByOsis = (osis) => BOOKS.books.find((b) => b.osis === osis);

// ---------- display preferences
const prefs = { points: "full", lang: "both" };
try { Object.assign(prefs, JSON.parse(localStorage.getItem("tanakh-prefs") || "{}")); } catch { /* storage unavailable */ }
const savePrefs = () => { try { localStorage.setItem("tanakh-prefs", JSON.stringify(prefs)); } catch { /* storage unavailable */ } };
const POINTS = { full: "Vowels + accents", vowels: "Vowels", plain: "Letters only" };
function pointHe(s) {
  if (prefs.points === "vowels") return s.replace(/[֑-֯]/g, "");
  if (prefs.points === "plain") return s.replace(/[֑-ֽֿ-ׂׄ-ׇ]/g, "");
  return s;
}
const bare = (s) => s.replace(/[֑-ׇ]/g, "").replace(/[^א-ת]/g, "");
const finalForm = (s) => s.replace(/[ךםןףץ]/g, (c) => ({ "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" })[c]);

// ---------- graph helpers
const refParts = (ref) => { const [b, c, v] = ref.split("."); return { book: b, chapter: Number(c), verse: Number(v) }; };
const refOrderKey = (ref) => { const p = refParts(ref); return p.chapter * 1000 + p.verse; };
const refLabel = (ref) => { const p = refParts(ref); return `${bookByOsis(p.book)?.en || p.book} ${p.chapter}:${p.verse}`; };
const refHref = (ref) => { const p = refParts(ref); return `#/book/${bookByOsis(p.book).slug}/${p.chapter}?v=${p.verse}`; };
const TYPE_LABEL = { person: "Person", deity: "God", heavenly_being: "Heavenly being", animal: "Animal", place: "Place", people: "People", object: "Object" };
const PRED = {
  parent_of: ["parent of", "child of"], spouse_of: ["spouse of", "spouse of"], concubine_of: ["concubine of", "took as concubine"],
  sibling_of: ["sibling of", "sibling of"], ancestor_of_people: ["ancestor of", "descended from"], servant_of: ["servant of", "master of"],
  ruler_of: ["ruler of", "ruled by"], lived_in: ["lived in", "home of"], born_in: ["born in", "birthplace of"], died_in: ["died in", "place of death of"],
  buried_in: ["buried in", "burial place of"], traveled_to: ["went to", "visited by"], built: ["built", "built by"], named: ["named", "named by"],
  renamed_to: ["renamed", "earlier name"], same_as: ["same as", "same as"], covenant_with: ["covenant with", "covenant with"], created: ["created", "created by"],
  commanded: ["commanded", "commanded by"], gave_to: ["gave to", "received from"], blessed: ["blessed", "blessed by"], cursed: ["cursed", "cursed by"],
  spoke_to: ["spoke to", "spoken to by"], appeared_to: ["appeared to", "saw a vision of"], fought_against: ["fought", "fought by"],
  allied_with: ["allied with", "allied with"], located_in: ["located in", "contains"], part_of: ["part of", "includes"], bought_from: ["bought from", "sold to"], other: ["related to", "related to"]
};
const REL_GROUPS = [
  ["Family", ["parent_of", "spouse_of", "concubine_of", "sibling_of", "ancestor_of_people", "renamed_to", "same_as"]],
  ["Places", ["lived_in", "born_in", "died_in", "buried_in", "traveled_to", "located_in", "part_of", "built"]],
  ["With God and others", ["covenant_with", "created", "commanded", "blessed", "cursed", "spoke_to", "appeared_to", "named"]],
  ["Dealings", ["servant_of", "ruler_of", "gave_to", "bought_from", "fought_against", "allied_with", "other"]]
];
function graphIndex(g) {
  if (g._idx) return g._idx;
  const byId = Object.fromEntries(g.entities.map((e) => [e.id, e]));
  const byRef = {};
  for (const e of g.entities) for (const r of e.refs) (byRef[r] ??= []).push(e);
  // Hebrew lookup: bare name (with final letters normalised) -> entity, per verse
  for (const e of g.entities) e._he = [...new Set([e.he, ...e.names_he].map((n) => finalForm(bare(n))).filter((n) => n.length > 1))];
  for (const e of g.entities) e._en = [...new Set([e.name, ...e.names_en])].filter((n) => /^[A-Z]/.test(n) && n.length > 1).sort((a, b) => b.length - a.length);
  return (g._idx = { byId, byRef });
}

// ---------- verse rendering with linked names
const PREFIXES = ["", "ו", "ה", "ב", "ל", "מ", "כ", "ש", "וה", "וב", "ול", "ומ", "וכ", "וש", "מה", "שה", "בה", "לה", "כה", "וכש", "כש"];
function linkHebrew(he, ents) {
  if (!ents?.length) return esc(pointHe(he));
  return he.split(/(\s+|־)/).map((tok) => {
    const b = finalForm(bare(tok));
    if (b.length < 2) return esc(pointHe(tok));
    const hit = ents.find((e) => e._he.some((n) => PREFIXES.some((p) => p + n === b)));
    return hit ? `<a class="ent" href="#/e/${hit._book}/${hit.id}" title="${esc(hit.name)}">${esc(pointHe(tok))}</a>` : esc(pointHe(tok));
  }).join("");
}
function linkEnglish(en, ents) {
  if (!en) return "";
  if (!ents?.length) return esc(en);
  const names = ents.flatMap((e) => e._en.map((n) => [n, e])).sort((a, b) => b[0].length - a[0].length);
  if (!names.length) return esc(en);
  const re = new RegExp(`\\b(${names.map(([n]) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "g");
  let out = "", last = 0, m;
  while ((m = re.exec(en))) {
    const ent = names.find(([n]) => n === m[1])[1];
    out += esc(en.slice(last, m.index)) + `<a class="ent" href="#/e/${ent._book}/${ent.id}">${esc(m[1])}</a>`;
    last = m.index + m[1].length;
  }
  return out + esc(en.slice(last));
}
function verseHtml(book, chapter, i, [he, en, brk], idx, highlight) {
  const ref = `${book.osis}.${chapter}.${i + 1}`;
  const ents = idx?.byRef[ref];
  const mark = brk === "pe" ? '<span class="para-mark">פ</span>' : brk === "samekh" ? '<span class="para-mark">ס</span>' : "";
  return `<div class="verse${brk ? " para-end" : ""}${highlight === i + 1 ? " hit" : ""}" id="v${chapter}-${i + 1}">
    <div class="v-he"><span class="vnum">${i + 1}</span>${linkHebrew(he, ents)} ${mark}</div>
    ${en !== null ? `<div class="v-en"><span class="vnum">${i + 1}</span>${linkEnglish(en, ents)}</div>` : ""}
  </div>`;
}
function controlsHtml(hasEnglish) {
  const b = (group, value, label) => `<button class="btn" data-${group}="${value}" aria-pressed="${prefs[group] === value}">${label}</button>`;
  return `<div class="controls">
    <span class="group">${Object.entries(POINTS).map(([k, v]) => b("points", k, v)).join("")}</span>
    ${hasEnglish ? `<span class="group">${b("lang", "both", "Hebrew + English")}${b("lang", "he", "Hebrew")}${b("lang", "en", "English")}</span>` : ""}
  </div>`;
}
function bindControls(rerender) {
  app.querySelectorAll("[data-points],[data-lang]").forEach((el) => el.addEventListener("click", () => {
    if (el.dataset.points) prefs.points = el.dataset.points;
    if (el.dataset.lang) prefs.lang = el.dataset.lang;
    savePrefs();
    rerender();
  }));
}

// ---------- views
async function viewHome() {
  await loadBooks();
  const card = (b) => `<a class="card${b.graph ? " featured" : ""}" href="#/book/${b.slug}">
      <div class="card-he">${esc(b.he)}</div><div class="card-en">${esc(b.en)}</div>
      <div class="meta">${b.chapters} chapters · ${b.verses.toLocaleString()} verses ${b.graph ? '<br><span class="badge">Knowledge graph</span> <span class="badge green">English</span>' : b.english ? '<br><span class="badge green">English</span>' : ""}</div></a>`;
  app.innerHTML = `
    <div class="hero"><div>
      <div class="eyebrow">The Hebrew Bible</div>
      <h1>Read the Tanakh, and walk its people and places</h1>
      <p class="lede">The full Westminster Leningrad Codex: 39 books, 929 chapters, 23,213 verses.
      Genesis is the pilot of the knowledge graph: every person, place and people in it is linked to the verses that name them.</p>
      <p><a class="btn primary" href="#/book/genesis">Start with Genesis</a> <a class="btn" href="#/entities/genesis">People &amp; places of Genesis</a></p>
    </div><div class="he-big">בְּרֵאשִׁית</div></div>
    ${Object.entries(BOOKS.sections).map(([key, s]) => `
      <div class="section-head"><h2>${esc(s.en)}</h2><span class="he muted">${esc(s.he)}</span></div>
      <div class="grid">${BOOKS.books.filter((b) => b.section === key).map(card).join("")}</div>`).join("")}`;
}

async function viewBook(slug) {
  await loadBooks();
  const book = bookBySlug(slug);
  if (!book) return notFound();
  const g = book.graph ? await loadGraph(book.osis) : null;
  let main;
  if (g) {
    const guide = Object.fromEntries(g.chapters.map((c) => [c.chapter, c]));
    main = `<p class="lede">${esc(g.intro).replace(/\n+/g, "</p><p class='lede'>")}</p>
      <p><a class="btn primary" href="#/book/${slug}/1">Read chapter 1</a> <a class="btn" href="#/read/${slug}">Read the whole book</a></p>
      ${g.sections.map((s) => `<div class="story-section"><h3><span>${esc(s.title_en)} <span class="muted" style="font-size:.8rem">${s.start_chapter}–${s.end_chapter}</span></span><span class="he">${esc(s.title_he)}</span></h3>
        <ul class="chapter-list">${Array.from({ length: s.end_chapter - s.start_chapter + 1 }, (_, k) => s.start_chapter + k).map((c) => `<li><a href="#/book/${slug}/${c}"><span class="num">${c}</span><span>${esc(guide[c]?.title_en || "")}</span></a></li>`).join("")}</ul></div>`).join("")}`;
  } else {
    main = `<p class="lede">${book.chapters} chapters, ${book.verses.toLocaleString()} verses, ${book.words.toLocaleString()} words.
      The knowledge graph for this book has not been built yet; the Hebrew text is complete.</p>
      <p><a class="btn primary" href="#/book/${slug}/1">Read chapter 1</a> <a class="btn" href="#/read/${slug}">Read the whole book</a></p>
      <div class="chapter-grid">${Array.from({ length: book.chapters }, (_, i) => `<a href="#/book/${slug}/${i + 1}">${i + 1}</a>`).join("")}</div>`;
  }
  let side = "";
  if (g) {
    graphIndex(g);
    const top = (types, n) => g.entities.filter((e) => types.includes(e.type)).sort((a, b) => b.refs.length - a.refs.length).slice(0, n);
    const chips = (list) => `<div class="chips">${list.map((e) => `<a class="chip" href="#/e/${book.slug}/${e.id}">${esc(e.name)} <small>${e.refs.length}</small></a>`).join("")}</div>`;
    side = `<aside class="side">
      <div class="panel"><h3>Main people</h3>${chips(top(["person", "deity"], 24))}</div>
      <div class="panel"><h3>Main places</h3>${chips(top(["place"], 16))}</div>
      <div class="panel"><h3>Peoples</h3>${chips(top(["people"], 12))}</div>
      <div class="panel"><a href="#/entities/${slug}">All ${g.entities.length} people, places and things →</a><br><span class="muted" style="font-size:.85rem">${g.relations.length} relations · ${g.events.length} events</span></div>
    </aside>`;
  }
  app.innerHTML = `<div class="crumbs"><a href="#/">Tanakh</a> › ${esc(BOOKS.sections[book.section].en)}</div>
    <div class="book-layout"><div><div class="eyebrow">${esc(BOOKS.sections[book.section].en)}</div>
    <h1>${esc(book.en)} <span class="he muted" style="font-size:1.8rem">${esc(book.he)}</span></h1>${main}</div>${side}</div>`;
}

async function viewChapter(slug, chapter, verse) {
  await loadBooks();
  const book = bookBySlug(slug);
  if (!book || chapter < 1 || chapter > book.chapters) return notFound();
  const text = await loadText(book.osis);
  const g = book.graph ? await loadGraph(book.osis) : null;
  const idx = g ? graphIndex(g) : null;
  if (g) for (const e of g.entities) e._book = slug;
  const verses = text.chapters[chapter - 1];
  const guide = g?.chapters.find((c) => c.chapter === chapter);
  const render = () => {
    const refs = verses.map((_, i) => `${book.osis}.${chapter}.${i + 1}`);
    const inCh = idx ? [...new Set(refs.flatMap((r) => idx.byRef[r] || []))] : [];
    const count = (e) => e.refs.filter((r) => refs.includes(r)).length;
    const group = (types) => inCh.filter((e) => types.includes(e.type)).sort((a, b) => count(b) - count(a));
    const chips = (list) => list.length ? `<div class="chips">${list.map((e) => `<a class="chip" href="#/e/${slug}/${e.id}">${esc(e.name)} <small>${count(e)}</small></a>`).join("")}</div>` : '<span class="muted">—</span>';
    const evs = g ? g.events.filter((e) => refParts(e.start).chapter === chapter) : [];
    app.innerHTML = `<div class="crumbs"><a href="#/">Tanakh</a> › <a href="#/book/${slug}">${esc(book.en)}</a> › Chapter ${chapter}</div>
      <div class="book-layout"><div>
        <div class="reader-head"><h1>${esc(book.en)} ${chapter} <span class="he muted" style="font-size:1.6rem">${esc(book.he)} ${hebNum(chapter)}</span></h1>${controlsHtml(text.english)}</div>
        ${guide ? `<div class="guide"><div class="title"><span>${esc(guide.title_en)}</span><span class="he">${esc(guide.title_he)}</span></div>${esc(guide.summary_en)}</div>` : ""}
        <div class="verses mode-${text.english ? prefs.lang : "he"}">${verses.map((v, i) => verseHtml(book, chapter, i, v, idx, verse)).join("")}</div>
        <div class="pager">${chapter > 1 ? `<a class="btn" href="#/book/${slug}/${chapter - 1}">← Chapter ${chapter - 1}</a>` : "<span></span>"}
          ${chapter < book.chapters ? `<a class="btn" href="#/book/${slug}/${chapter + 1}">Chapter ${chapter + 1} →</a>` : ""}</div>
      </div>
      <aside class="side">${g ? `
        <div class="panel"><h3>People</h3>${chips(group(["person", "deity", "heavenly_being"]))}</div>
        <div class="panel"><h3>Places &amp; peoples</h3>${chips(group(["place", "people"]))}</div>
        <div class="panel"><h3>Things</h3>${chips(group(["object", "animal"]))}</div>
        <div class="panel"><h3>Events</h3><ul class="events">${evs.map((e) => `<li><a href="${refHref(e.start)}">${esc(e.title)}</a><div class="when">${e.type.replace(/_/g, " ")} · ${refParts(e.start).chapter}:${refParts(e.start).verse}${e.end !== e.start ? `–${refParts(e.end).verse}` : ""}</div></li>`).join("") || '<li class="muted">—</li>'}</ul></div>`
        : `<div class="panel"><h3>Chapters</h3><div class="chapter-grid">${Array.from({ length: book.chapters }, (_, i) => `<a href="#/book/${slug}/${i + 1}">${i + 1}</a>`).join("")}</div></div>`}
      </aside></div>`;
    bindControls(render);
    fixLinks(app);
  };
  render();
  if (verse) document.getElementById(`v${chapter}-${verse}`)?.scrollIntoView({ block: "center" });
  else window.scrollTo(0, 0);
}

async function viewReadBook(slug) {
  await loadBooks();
  const book = bookBySlug(slug);
  if (!book) return notFound();
  const text = await loadText(book.osis);
  const g = book.graph ? await loadGraph(book.osis) : null;
  const idx = g ? graphIndex(g) : null;
  if (g) for (const e of g.entities) e._book = slug;
  const render = () => {
    app.innerHTML = `<div class="crumbs"><a href="#/">Tanakh</a> › <a href="#/book/${slug}">${esc(book.en)}</a> › Whole book</div>
      <div class="reader-head"><h1>${esc(book.en)} <span class="he muted" style="font-size:1.6rem">${esc(book.he)}</span></h1>${controlsHtml(text.english)}</div>
      ${text.chapters.map((vs, ci) => {
        const guide = g?.chapters.find((c) => c.chapter === ci + 1);
        return `<div class="book-chapter-head" id="ch${ci + 1}"><h2 style="margin:0"><a href="#/book/${slug}/${ci + 1}">Chapter ${ci + 1}</a></h2>${guide ? `<span class="muted">${esc(guide.title_en)}</span>` : ""}<span class="he">${hebNum(ci + 1)}</span></div>
          <div class="verses mode-${text.english ? prefs.lang : "he"}">${vs.map((v, i) => verseHtml(book, ci + 1, i, v, idx)).join("")}</div>`;
      }).join("")}`;
    bindControls(render);
    fixLinks(app);
  };
  render();
  window.scrollTo(0, 0);
}

async function viewEntity(slug, id) {
  await loadBooks();
  const book = bookBySlug(slug);
  if (!book?.graph) return notFound();
  const [g, text] = await Promise.all([loadGraph(book.osis), loadText(book.osis)]);
  const { byId } = graphIndex(g);
  for (const e of g.entities) e._book = slug;
  const e = byId[id];
  if (!e) return notFound();
  // One row per (label, other entity): symmetric predicates and repeated claims are folded together.
  const SYM = new Set(["spouse_of", "sibling_of", "same_as", "covenant_with", "allied_with"]);
  const folded = {};
  for (const r of g.relations.filter((x) => x.s === id || x.o === id)) {
    const out = r.s === id || SYM.has(r.p);
    const other = r.s === id ? r.o : r.s;
    const k = `${r.p}|${out}|${other}`;
    if (folded[k]) folded[k].ev.push(...r.ev.filter((x) => !folded[k].ev.some((y) => y[0] === x[0])));
    else folded[k] = { ...r, s: out ? id : other, o: out ? other : id, ev: [...r.ev] };
  }
  const rels = Object.values(folded).map((r) => ({ ...r, ev: r.ev.sort((a, b) => refOrderKey(a[0]) - refOrderKey(b[0])) }));
  const relRow = (r) => {
    const out = r.s === id;
    const other = byId[out ? r.o : r.s];
    const label = (PRED[r.p] || [r.p, r.p])[out ? 0 : 1];
    const note = r.ev.map((x) => x[2]).filter(Boolean)[0];
    return `<li><span>${esc(label)} <a href="#/e/${slug}/${other.id}"><strong>${esc(other.name)}</strong></a>${note ? ` <span class="muted">— ${esc(note)}</span>` : ""}</span>
      <span class="refs">${r.ev.slice(0, 3).map((x) => `<a href="${refHref(x[0])}" title="${esc(x[1])}">${refParts(x[0]).chapter}:${refParts(x[0]).verse}</a>`).join(", ")}</span></li>`;
  };
  const groups = REL_GROUPS.map(([title, preds]) => [title, rels.filter((r) => preds.includes(r.p))]).filter(([, list]) => list.length);
  const evs = g.events.filter((ev) => ev.who.includes(id) || ev.where.includes(id));
  const verseText = (ref) => { const p = refParts(ref); return text.chapters[p.chapter - 1][p.verse - 1]; };
  const SHOW = 60;
  const occ = (list) => list.map((r) => { const [he, en] = verseText(r); const ents = [e];
    return `<li><a class="ref" href="${refHref(r)}">${esc(refLabel(r))}</a><span class="he">${linkHebrew(he, ents)}</span><span class="en">${linkEnglish(en, ents)}</span></li>`; }).join("");
  app.innerHTML = `<div class="crumbs"><a href="#/">Tanakh</a> › <a href="#/book/${slug}">${esc(book.en)}</a> › <a href="#/entities/${slug}">People &amp; places</a></div>
    <div class="book-layout"><div>
      <div class="entity-head"><div><span class="badge t-${e.type}">${TYPE_LABEL[e.type] || e.type}</span>
        <h1 style="margin-top:.4rem">${esc(e.name)}</h1>
        ${e.names_en.length > 1 ? `<div class="muted">Also: ${e.names_en.filter((n) => n !== e.name).map(esc).join(", ")}</div>` : ""}
        <p class="lede">${esc(e.summary)}</p>
        <div class="muted" style="font-size:.85rem">Named in ${e.refs.length} verse${e.refs.length === 1 ? "" : "s"} of ${esc(book.en)}, first at <a href="${refHref(e.refs[0])}">${esc(refLabel(e.refs[0]))}</a>${e.lemmas.length ? ` · Strong's ${e.lemmas.join(", ")}` : ""}</div>
      </div><div class="he-name">${esc(e.he)}</div></div>
      ${groups.map(([title, list]) => `<div class="rel-group"><h3>${title}</h3><ul class="rel-list">${list.map(relRow).join("")}</ul></div>`).join("")}
      <h2>Verses</h2>
      <ul class="occ" id="occ">${occ(e.refs.slice(0, SHOW))}</ul>
      ${e.refs.length > SHOW ? `<p><button class="btn" id="more">Show all ${e.refs.length} verses</button></p>` : ""}
    </div>
    <aside class="side">
      ${rels.length ? `<div class="panel"><h3>Connections</h3>${egoSvg(e, rels, byId, slug)}</div>` : ""}
      ${evs.length ? `<div class="panel"><h3>Events</h3><ul class="events">${evs.map((ev) => `<li><a href="${refHref(ev.start)}">${esc(ev.title)}</a><div class="when">${ev.type.replace(/_/g, " ")} · ${esc(refLabel(ev.start))}</div></li>`).join("")}</ul></div>` : ""}
    </aside></div>`;
  document.getElementById("more")?.addEventListener("click", (ev) => { document.getElementById("occ").innerHTML = occ(e.refs); ev.target.remove(); fixLinks(app); });
  window.scrollTo(0, 0);
}

function egoSvg(e, rels, byId, slug) {
  const others = [];
  const seen = new Set();
  for (const r of rels) {
    const o = r.s === e.id ? r.o : r.s;
    if (seen.has(o) || o === e.id) continue;
    seen.add(o);
    others.push({ ent: byId[o], label: (PRED[r.p] || [r.p, r.p])[r.s === e.id ? 0 : 1], weight: byId[o].refs.length });
  }
  others.sort((a, b) => b.weight - a.weight);
  const list = others.slice(0, 16);
  const W = 300, H = 300, cx = W / 2, cy = H / 2, R = 112;
  const nodes = list.map((n, i) => { const a = (i / list.length) * Math.PI * 2 - Math.PI / 2; return { ...n, x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) }; });
  return `<svg class="ego" viewBox="0 0 ${W} ${H}" role="img" aria-label="Connections of ${esc(e.name)}">
    ${nodes.map((n) => `<line x1="${cx}" y1="${cy}" x2="${n.x}" y2="${n.y}"/>`).join("")}
    <circle cx="${cx}" cy="${cy}" r="7" fill="var(--accent)"/>
    <text class="center" x="${cx}" y="${cy - 12}" text-anchor="middle">${esc(e.name)}</text>
    ${nodes.map((n) => `<a href="#/e/${slug}/${n.ent.id}"><title>${esc(n.label)} ${esc(n.ent.name)}</title><circle cx="${n.x}" cy="${n.y}" r="4.5" fill="var(--green)"/>
      <text x="${n.x}" y="${n.y + (n.y > cy ? 15 : -8)}" text-anchor="middle">${esc(n.ent.name.length > 16 ? n.ent.name.slice(0, 15) + "…" : n.ent.name)}</text></a>`).join("")}
    ${others.length > list.length ? `<text x="${W - 6}" y="${H - 6}" text-anchor="end" fill="var(--ink-faint)">+${others.length - list.length} more</text>` : ""}
  </svg>`;
}

async function viewEntities(slug, params) {
  await loadBooks();
  const book = bookBySlug(slug);
  if (!book?.graph) return notFound();
  const g = await loadGraph(book.osis);
  graphIndex(g);
  const types = ["all", ...Object.keys(TYPE_LABEL).filter((t) => g.entities.some((e) => e.type === t))];
  let type = params.get("type") || "all";
  let q = "";
  const render = () => {
    const list = g.entities.filter((e) => (type === "all" || e.type === type) && (!q || (e.name + " " + e.names_en.join(" ") + " " + e.he + " " + e.summary).toLowerCase().includes(q.toLowerCase())))
      .sort((a, b) => b.refs.length - a.refs.length);
    document.getElementById("ents").innerHTML = list.slice(0, 400).map((e) => `<a class="ent-card" href="#/e/${slug}/${e.id}"><div class="row"><span class="name">${esc(e.name)}</span><span class="he">${esc(e.he)}</span></div>
      <div class="row"><span class="badge t-${e.type}">${TYPE_LABEL[e.type]}</span><span class="muted" style="font-size:.78rem">${e.refs.length} verse${e.refs.length === 1 ? "" : "s"}</span></div><p>${esc(e.summary)}</p></a>`).join("") || '<p class="muted">Nothing matches.</p>';
    document.getElementById("count").textContent = `${list.length} shown`;
    app.querySelectorAll("[data-type]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.type === type)));
    fixLinks(app);
  };
  app.innerHTML = `<div class="crumbs"><a href="#/">Tanakh</a> › <a href="#/book/${slug}">${esc(book.en)}</a> › People &amp; places</div>
    <h1>People, places and things in ${esc(book.en)}</h1>
    <p class="lede">${g.entities.length} entities resolved from the text, with ${g.relations.length} relations and ${g.events.length} events. Each links to the verses that name it.</p>
    <div class="tabs">${types.map((t) => `<button class="btn" data-type="${t}">${t === "all" ? "All" : TYPE_LABEL[t]}</button>`).join("")}
      <input class="filter" id="filter" placeholder="Filter by name…"> <span class="muted" id="count"></span></div>
    <div class="ent-grid" id="ents"></div>`;
  app.querySelectorAll("[data-type]").forEach((b) => b.addEventListener("click", () => { type = b.dataset.type; render(); }));
  document.getElementById("filter").addEventListener("input", (ev) => { q = ev.target.value.trim(); render(); });
  render();
}

async function viewSearch(q) {
  await loadBooks();
  document.getElementById("search-input").value = q;
  if (!q) { app.innerHTML = "<h1>Search</h1><p class='muted'>Type a Hebrew word (with or without vowel points) or English.</p>"; return; }
  app.innerHTML = `<h1>Search: ${esc(q)}</h1><p class="loading">Searching…</p>`;
  const isHe = /[א-ת]/.test(q);
  const needle = isHe ? q.replace(/[֑-ׇ]/g, "").trim() : q.toLowerCase();
  const results = [];
  const entityHits = [];
  const exact = (e) => (isHe ? [e.he, ...e.names_he].some((n) => n.replace(/[\u0591-\u05C7]/g, "") === needle) : [e.name, ...e.names_en].some((n) => n.toLowerCase() === needle));
  for (const b of BOOKS.books.filter((x) => x.graph)) {
    const g = await loadGraph(b.osis);
    for (const e of g.entities) if ((isHe ? e.names_he.some((n) => n.replace(/[֑-ׇ]/g, "").includes(needle)) : (e.name + " " + e.names_en.join(" ")).toLowerCase().includes(needle))) entityHits.push([b, e]);
  }
  entityHits.sort((a, b) => exact(b[1]) - exact(a[1]) || b[1].refs.length - a[1].refs.length);
  // Load every book's search index in parallel; fetch full text only for books with a hit.
  let loaded = 0;
  const progress = () => { const el = app.querySelector(".loading"); if (el) el.textContent = `Searching… ${loaded}/${BOOKS.books.length} books`; };
  const perBook = await Promise.all(BOOKS.books.map(async (b) => {
    let hits = [];
    if (isHe) {
      const plain = await loadSearch(b.osis);
      plain.forEach((t, k) => { if (t.includes(needle)) hits.push(k); });
      if (hits.length) {
        const text = await loadText(b.osis);
        const flat = text.chapters.flatMap((vs, ci) => vs.map((v, vi) => [ci + 1, vi + 1, v]));
        hits = hits.map((k) => [b, ...flat[k]]);
      }
    } else if (b.english) {
      const text = await loadText(b.osis);
      text.chapters.forEach((vs, ci) => vs.forEach((v, vi) => { if (v[1]?.toLowerCase().includes(needle)) hits.push([b, ci + 1, vi + 1, v]); }));
    }
    loaded++; progress();
    return hits;
  }));
  results.push(...perBook.flat().slice(0, 300));
  const hl = (s) => isHe ? esc(s) : esc(s).replace(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => `<mark>${m}</mark>`);
  app.innerHTML = `<h1>Search: ${esc(q)}</h1>
    ${entityHits.length ? `<h2>People, places and things</h2><div class="ent-grid">${entityHits.slice(0, 24).map(([b, e]) => `<a class="ent-card" href="#/e/${b.slug}/${e.id}"><div class="row"><span class="name">${esc(e.name)}</span><span class="he">${esc(e.he)}</span></div><p>${esc(e.summary)}</p></a>`).join("")}</div>` : ""}
    <h2>Verses <span class="muted" style="font-size:1rem">${results.length >= 300 ? "first 300" : results.length}</span></h2>
    ${!isHe ? '<p class="muted">English search covers the books with English so far (Genesis).</p>' : ""}
    <ul class="results">${results.map(([b, c, v, [he, en]]) => `<li><a href="#/book/${b.slug}/${c}?v=${v}"><strong>${esc(b.en)} ${c}:${v}</strong></a>
      <span class="he">${esc(pointHe(he))}</span>${en ? `<span>${hl(en)}</span>` : ""}</li>`).join("")}</ul>`;
}

function viewAbout() {
  app.innerHTML = `<h1>About this reader</h1>
  <p class="lede">A pilot of a Tanakh reader built on a knowledge graph, using the same pipeline approach as the Yad Kehilot Yizkor-book project.</p>
  <h2>Text</h2><p>The Hebrew is the Westminster Leningrad Codex as published by the Open Scriptures Hebrew Bible project, with the codex's own open (פ) and closed (ס) paragraph breaks.
  English is the 1917 Jewish Publication Society translation (public domain), aligned verse by verse.</p>
  <h2>Graph</h2><p>Each passage was read by a language model that listed the people, places, peoples, objects, relations and events it names, with an exact Hebrew quote for each relation.
  Quotes that do not occur in the verse were rejected. Mentions were joined into individuals using the Hebrew lexicon entry of each name and a second model pass
  (two Lamechs stay two; Abram and Abraham become one). Summaries and chapter guides are generated from the text and are not reviewed scholarship.</p>`;
}

function notFound() { app.innerHTML = `<h1>Not found</h1><p><a href="#/">Back to the books</a></p>`; }
const hebNum = (n) => {
  const ones = ["", "א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"], tens = ["", "י", "כ", "ל", "מ", "נ", "ס", "ע", "פ", "צ"], hund = ["", "ק", "ר", "ש", "ת"];
  let s = hund[Math.floor(n / 100)] || ""; n %= 100;
  if (n === 15) return s + "טו"; if (n === 16) return s + "טז";
  return s + tens[Math.floor(n / 10)] + ones[n % 10];
};

// ---------- router
// In path mode every "#/x" link written by the views is turned into "/x" and handled with pushState.
function fixLinks(root = document) {
  if (!PATH_MODE) return;
  root.querySelectorAll('a[href^="#/"]').forEach((a) => a.setAttribute("href", a.getAttribute("href").slice(1)));
}
function navigate(to) {
  if (PATH_MODE) { history.pushState(null, "", to); route(); }
  else location.hash = `#${to}`;
}
async function route() {
  const here = PATH_MODE && !location.hash.startsWith("#/") ? location.pathname + location.search : location.hash.replace(/^#/, "") || "/";
  const [pathPart, query = ""] = here.split("?");
  const parts = pathPart.split("/").filter(Boolean);
  const params = new URLSearchParams(query);
  try {
    if (!parts.length) await viewHome();
    else if (parts[0] === "book" && parts.length === 2) await viewBook(parts[1]);
    else if (parts[0] === "book" && parts.length === 3) await viewChapter(parts[1], Number(parts[2]), Number(params.get("v")) || 0);
    else if (parts[0] === "read") await viewReadBook(parts[1]);
    else if (parts[0] === "e") await viewEntity(parts[1], parts[2]);
    else if (parts[0] === "entities") await viewEntities(parts[1] || "genesis", params);
    else if (parts[0] === "search") await viewSearch(params.get("q") || "");
    else if (parts[0] === "about") viewAbout();
    else notFound();
  } catch (error) {
    app.innerHTML = `<h1>Something went wrong</h1><p class="muted">${esc(error.message)}</p>`;
  }
  fixLinks();
  const titleBits = { book: "Tanakh reader", e: "Tanakh reader", entities: "People & places", search: "Search", about: "About" };
  document.title = `${app.querySelector("h1")?.textContent?.trim() || "Tanakh"} — ${titleBits[parts[0]] || "a reader and knowledge graph"}`;
  if (!params.get("v")) window.scrollTo(0, 0);
}
document.getElementById("search-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  navigate(`/search?q=${encodeURIComponent(document.getElementById("search-input").value.trim())}`);
});
if (PATH_MODE) {
  // Old hash links (#/book/genesis/1) land on their path equivalent.
  if (location.hash.startsWith("#/")) history.replaceState(null, "", location.hash.slice(1));
  document.addEventListener("click", (ev) => {
    const a = ev.target.closest("a[href]");
    if (!a || ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || a.target) return;
    const href = a.getAttribute("href");
    if (!href.startsWith("/") || href.startsWith("//") || href.startsWith("/data/")) return;
    ev.preventDefault();
    navigate(href);
  });
  window.addEventListener("popstate", route);
  fixLinks();
} else window.addEventListener("hashchange", route);
route();
