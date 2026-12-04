// Tanakh reader + knowledge graph. Static single-page app; all data under ./data.
const app = document.getElementById("app");
const cache = { text: {}, graph: {}, search: {}, q: {} };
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
  const [g, q] = await Promise.all([loadGraph("Gen"), loadQuestions("Gen")]);
  setScope({ kind: "book", book: "Gen" }, "Genesis", false);
  graphIndex(g);
  for (const e of g.entities) e._book = "genesis";
  const card = (b) => `<a class="card${b.graph ? " featured" : ""}" href="#/book/${b.slug}">
      <div class="card-he">${esc(b.he)}</div><div class="card-en">${esc(b.en)}</div>
      <div class="meta">${b.chapters} chapters · ${b.verses.toLocaleString()} verses ${b.graph ? '<br><span class="badge">Ask · graph</span> <span class="badge green">English</span>' : b.english ? '<br><span class="badge green">English</span>' : ""}</div></a>`;
  const people = g.entities.filter((e) => e.type === "person").sort((a, b) => b.refs.length - a.refs.length).slice(0, 14);
  const places = g.entities.filter((e) => e.type === "place").sort((a, b) => b.refs.length - a.refs.length).slice(0, 8);
  const qs = q?.book_questions || [];
  const pick = qs.length ? [...qs].sort(() => Math.random() - 0.5).slice(0, 4) : [];
  const [he1] = (await loadText("Gen")).chapters[0][0];
  app.innerHTML = `
    <section class="home-hero">
      <div class="hh-text">
        <div class="eyebrow">Genesis · בְּרֵאשִׁית · the first book of the Tanakh</div>
        <h1>Don’t just read the Bible.<br><em>Understand it.</em></h1>
        <p class="lede">Ask anything, in Hebrew or English. The Messenger — <span class="he">מַלְאָךְ</span>, the one sent between heaven and earth — sees every word of Genesis
          in every place it appears, and opens what lies beneath it. Every answer shows you the verses it stands on.</p>
        <form class="askbar hero-ask" id="hero-ask" autocomplete="off"><input id="hero-q" dir="auto" maxlength="600" enterkeyhint="send" placeholder="Why does Jacob wrestle until dawn?" aria-label="Ask about Genesis"><button class="askbar-send" type="submit" aria-label="Ask"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></form>
        <div class="hero-qs">${pick.map((x) => `<button class="qbtn" data-ask-q="${esc(x)}">${esc(x)}</button>`).join("")}</div>
        <button class="btn teach big" data-ask-teach>✦ Teach me something new</button>
      </div>
      <div class="hh-verse" aria-hidden="true"><div class="he">${esc(he1)}</div><div class="hh-ref">Genesis 1:1</div></div>
    </section>
    <section class="paths">
      <a class="path" href="#/book/genesis/1"><div class="eyebrow">Read</div><h3>Verse by verse</h3><p>The Leningrad Codex with vowels and cantillation beside the JPS 1917 English. Every name is a doorway.</p><span class="go">Open chapter 1 →</span></a>
      <a class="path" href="#/entities/genesis"><div class="eyebrow">Walk the graph</div><h3>${g.entities.length} people, places and things</h3><p>${g.relations.length} relations and ${g.events.length} events, each tied to the verse that says so.</p><span class="go">Explore →</span></a>
      <button class="path" type="button" data-ask-open><div class="eyebrow">Understand</div><h3>Ask the Messenger</h3><p>A mind that holds every word of the book at once. It cites everything, and stays inside the text.</p><span class="go">Ask a question →</span></button>
    </section>
    <section>
      <div class="section-head"><h2>The arc of Genesis</h2><span class="he muted">${esc(BOOKS.books[0].he)}</span></div>
      <div class="arc">${g.sections.map((x, i) => `<a class="arc-step" href="#/book/genesis/${x.start_chapter}"><span class="num">${i + 1}</span><strong>${esc(x.title_en)}</strong><span class="he">${esc(x.title_he)}</span><span class="muted small">Chapters ${x.start_chapter}–${x.end_chapter}</span></a>`).join("")}</div>
    </section>
    <section class="home-two">
      <div><div class="section-head"><h2>Who is who</h2></div><div class="chips big">${people.map((e) => `<a class="chip" href="#/e/genesis/${e.id}">${esc(e.name)} <span class="he">${esc(e.he)}</span></a>`).join("")}</div></div>
      <div><div class="section-head"><h2>Where it happens</h2></div><div class="chips big">${places.map((e) => `<a class="chip" href="#/e/genesis/${e.id}">${esc(e.name)} <span class="he">${esc(e.he)}</span></a>`).join("")}</div></div>
    </section>
    <div class="section-head library-head"><h2>The whole Tanakh</h2><span class="muted">Hebrew text of all 39 books; Genesis has the graph, the English and the guide</span></div>
    ${Object.entries(BOOKS.sections).map(([key, x]) => `
      <div class="section-head sub"><h3>${esc(x.en)}</h3><span class="he muted">${esc(x.he)}</span></div>
      <div class="grid">${BOOKS.books.filter((b) => b.section === key).map(card).join("")}</div>`).join("")}`;
  document.getElementById("hero-ask").addEventListener("submit", (ev) => { ev.preventDefault(); const v = document.getElementById("hero-q").value.trim(); if (v) openAsk({ question: v }); });
  bindAskButtons();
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
    setScope({ kind: "book", book: book.osis }, book.en);
    const q = await loadQuestions(book.osis);
    const top = (types, n) => g.entities.filter((e) => types.includes(e.type)).sort((a, b) => b.refs.length - a.refs.length).slice(0, n);
    const chips = (list) => `<div class="chips">${list.map((e) => `<a class="chip" href="#/e/${book.slug}/${e.id}">${esc(e.name)} <small>${e.refs.length}</small></a>`).join("")}</div>`;
    side = `<aside class="side">
      ${askPanelHtml(`Understand ${book.en}`, q?.book_questions || [], 5)}
      <div class="panel"><h3>Main people</h3>${chips(top(["person", "deity"], 24))}</div>
      <div class="panel"><h3>Main places</h3>${chips(top(["place"], 16))}</div>
      <div class="panel"><h3>Peoples</h3>${chips(top(["people"], 12))}</div>
      <div class="panel"><a href="#/entities/${slug}">All ${g.entities.length} people, places and things →</a><br><span class="muted" style="font-size:.85rem">${g.relations.length} relations · ${g.events.length} events</span></div>
    </aside>`;
  }
  app.innerHTML = `<div class="crumbs"><a href="#/">Tanakh</a> › ${esc(BOOKS.sections[book.section].en)}</div>
    <div class="book-layout"><div><div class="eyebrow">${esc(BOOKS.sections[book.section].en)}</div>
    <h1>${esc(book.en)} <span class="he muted" style="font-size:1.8rem">${esc(book.he)}</span></h1>${main}</div>${side}</div>`;
  bindAskButtons();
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
  const qs = g ? (await loadQuestions(book.osis))?.chapters?.[String(chapter)] || [] : [];
  if (g) setScope({ kind: "chapter", book: book.osis, chapter }, `${book.en} ${chapter}`);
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
        ${askPanelHtml(`Understand chapter ${chapter}`, qs, 4)}
        <div class="panel tip">Tap any verse to select it, then <strong>Explain</strong> at the bottom opens it for you.</div>
        <div class="panel"><h3>People</h3>${chips(group(["person", "deity", "heavenly_being"]))}</div>
        <div class="panel"><h3>Places &amp; peoples</h3>${chips(group(["place", "people"]))}</div>
        <div class="panel"><h3>Things</h3>${chips(group(["object", "animal"]))}</div>
        <div class="panel"><h3>Events</h3><ul class="events">${evs.map((e) => `<li><a href="${refHref(e.start)}">${esc(e.title)}</a><div class="when">${e.type.replace(/_/g, " ")} · ${refParts(e.start).chapter}:${refParts(e.start).verse}${e.end !== e.start ? `–${refParts(e.end).verse}` : ""}</div></li>`).join("") || '<li class="muted">—</li>'}</ul></div>`
        : `<div class="panel"><h3>Chapters</h3><div class="chapter-grid">${Array.from({ length: book.chapters }, (_, i) => `<a href="#/book/${slug}/${i + 1}">${i + 1}</a>`).join("")}</div></div>`}
      </aside></div>`;
    bindControls(render);
    bindAskButtons();
    if (g) {
      const chapterScope = () => setScope({ kind: "chapter", book: book.osis, chapter }, `${book.en} ${chapter}`);
      clearVerse = () => { app.querySelectorAll(".verse.selected").forEach((x) => x.classList.remove("selected")); chapterScope(); };
      app.querySelectorAll(".verses .verse").forEach((el) => el.addEventListener("click", (ev) => {
        if (ev.target.closest("a") || getSelection().toString()) return;
        const v = Number(el.id.split("-")[1]);
        const was = el.classList.contains("selected");
        app.querySelectorAll(".verse.selected").forEach((x) => x.classList.remove("selected"));
        if (was) return chapterScope();
        el.classList.add("selected");
        setScope({ kind: "verse", book: book.osis, ref: `${book.osis}.${chapter}.${v}` }, `${book.en} ${chapter}:${v}`);
      }));
    }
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
  setScope({ kind: "entity", book: book.osis, id }, e.name);
  const eqs = (await loadQuestions(book.osis))?.entities?.[id] || [`Who is ${e.name} in ${book.en}?`, `What does ${book.en} leave unsaid about ${e.name}?`];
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
      ${askPanelHtml(`Understand ${e.name}`, eqs, 3)}
      ${rels.length ? `<div class="panel"><h3>Connections</h3>${egoSvg(e, rels, byId, slug)}</div>` : ""}
      ${evs.length ? `<div class="panel"><h3>Events</h3><ul class="events">${evs.map((ev) => `<li><a href="${refHref(ev.start)}">${esc(ev.title)}</a><div class="when">${ev.type.replace(/_/g, " ")} · ${esc(refLabel(ev.start))}</div></li>`).join("")}</ul></div>` : ""}
    </aside></div>`;
  bindAskButtons();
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
  if (!q) {
    app.innerHTML = `<h1>Search</h1><form class="askbar" id="page-search"><input id="page-q" dir="auto" type="search" placeholder="A Hebrew word (with or without vowels) or English…" aria-label="Search"><button class="askbar-send" type="submit" aria-label="Search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></form>`;
    document.getElementById("page-search").addEventListener("submit", (ev) => { ev.preventDefault(); const v = document.getElementById("page-q").value.trim(); if (v) navigate(`/search?q=${encodeURIComponent(v)}`); });
    return;
  }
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
  (two Lamechs stay two; Abram and Abraham become one). Summaries and chapter guides are generated from the text and are not reviewed scholarship.</p>
  <h2>The Messenger</h2><p>The guide answers questions about Genesis in the voice of a <span class="he">מַלְאָךְ</span> — a messenger, the Bible's own word for one sent between heaven and earth. Besides the passages, it sees every rare Hebrew word of the passage and every other place the book uses it. It is given the passages
  relevant to your question, the chapter guides and the graph, and is told that the text is the only ground: it cites every claim as a verse,
  marks people and places as links into the graph, and declines anything that is not about the text. It is a language model, not a teacher or a tradition:
  read the verses it shows you and judge for yourself. Each answer costs the site a few cents; questions are rate-limited.</p>`;
}

function notFound() { app.innerHTML = `<h1>Not found</h1><p><a href="#/">Back to the books</a></p>`; }
const hebNum = (n) => {
  const ones = ["", "א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"], tens = ["", "י", "כ", "ל", "מ", "נ", "ס", "ע", "פ", "צ"], hund = ["", "ק", "ר", "ש", "ת"];
  let s = hund[Math.floor(n / 100)] || ""; n %= 100;
  if (n === 15) return s + "טו"; if (n === 16) return s + "טז";
  return s + tens[Math.floor(n / 10)] + ones[n % 10];
};

// ---------- the guide: "the Messenger" (המלאך — the Bible's own word for one sent between heaven and earth)
// A drawer that streams grounded answers from /api/ask (Worker only), renders {{refs}} as passage chips and
// [[id|Name]] as graph links, then shows the cited passages, the graph threads between the people it named, and follow-ups.
const GUIDE_EN = "The Messenger", GUIDE_HE = "הַמַּלְאָךְ";
// Questions asked in Hebrew make the Explain button ask in Hebrew too.
let askHe = /^he\b/.test(navigator.language || "");
try { const v = localStorage.getItem("tanakh-ask-he"); if (v !== null) askHe = v === "1"; } catch { /* storage unavailable */ }
const noteLang = (q) => { if (!q) return; askHe = /[א-ת]/.test(q); try { localStorage.setItem("tanakh-ask-he", askHe ? "1" : "0"); } catch { /* storage unavailable */ } };
const explainQ = () => askHe ? "הסבר לי את זה: מה כתוב כאן, ומה זה באמת אומר." : "Explain this to me: what it says, and what it truly means.";
const ASK = { status: null, scope: null, key: "", label: "", turns: [], busy: false, ctrl: null, suggestions: [] };
let CURRENT = { scope: { kind: "book", book: "Gen" }, label: "Genesis" };
let seenLenses = [];
try { seenLenses = JSON.parse(localStorage.getItem("tanakh-lenses") || "[]"); } catch { /* storage unavailable */ }
const loadQuestions = async (osis) => { if (!(osis in cache.q)) cache.q[osis] = await getJson(`${DATA}ask/${osis}.json`).catch(() => null); return cache.q[osis]; };
const VERSE_QS = ["What would a careful reader notice in this verse?", "Which Hebrew word here carries the most weight?", "Where else in the book does this verse echo?"];
async function askStatus() {
  if (ASK.status) return ASK.status;
  if (!PATH_MODE) return (ASK.status = { ask: false, offline: true });
  try { ASK.status = await getJson("/api/status"); } catch { ASK.status = { ask: false }; }
  return ASK.status;
}
const scopeKey = (s) => [s.kind, s.book, s.chapter, s.id, s.ref].filter(Boolean).join(":");
async function suggestionsFor(scope) {
  const q = await loadQuestions(scope.book);
  if (scope.kind === "chapter") return q?.chapters?.[String(scope.chapter)] || [];
  if (scope.kind === "entity") return q?.entities?.[scope.id] || [];
  if (scope.kind === "verse") return VERSE_QS;
  return (q?.book_questions || []).slice(0, 8);
}
let EXPLAIN = false; // the floating "Explain" button shows on book, chapter and entity pages
function setScope(scope, label, explain = true) { CURRENT = { scope, label }; EXPLAIN = explain; updateExplain(); }
function updateExplain() {
  let el = document.getElementById("explain");
  if (!el) {
    document.body.insertAdjacentHTML("beforeend", `<div class="explain-wrap" id="explain-wrap"><button class="explain" id="explain" type="button"></button><button class="explain-clear" id="explain-clear" type="button" aria-label="Clear selection" hidden>✕</button></div>`);
    el = document.getElementById("explain");
    el.addEventListener("click", () => openAsk({ question: explainQ(), display: `${askHe ? "הסבר לי" : "Explain"} ${CURRENT.label}` }));
    document.getElementById("explain-clear").addEventListener("click", () => clearVerse());
  }
  const open = !document.getElementById("guide")?.hidden && document.getElementById("guide");
  document.getElementById("explain-wrap").hidden = !EXPLAIN || Boolean(open);
  el.innerHTML = `<span class="gd-mark">✦</span> ${askHe ? "הסבר לי" : "Explain"} <strong dir="auto">${esc(CURRENT.label)}</strong>`;
  document.getElementById("explain-clear").hidden = CURRENT.scope.kind !== "verse";
}
let clearVerse = () => {};

function ensureDrawer() {
  if (document.getElementById("guide")) return;
  document.body.insertAdjacentHTML("beforeend", `
    <div class="gd-scrim" id="gd-scrim" hidden></div>
    <aside class="guide-drawer" id="guide" aria-label="${GUIDE_EN}" hidden>
      <button class="gd-x" id="gd-close" type="button" aria-label="Close">✕</button>
      <div class="gd-body" id="gd-body"></div>
      <form class="askbar gd-form" id="gd-form" autocomplete="off">
        <input id="gd-input" dir="auto" maxlength="600" enterkeyhint="send" placeholder="Ask anything…" aria-label="Your question">
        <button class="askbar-send" type="submit" id="gd-send" aria-label="Ask"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>
      </form>
    </aside>`);
  document.getElementById("gd-close").addEventListener("click", endAsk);
  document.getElementById("gd-scrim").addEventListener("click", endAsk);
  const input = document.getElementById("gd-input");
  document.getElementById("gd-form").addEventListener("submit", (ev) => { ev.preventDefault(); const q = input.value.trim(); if (q) { input.value = ""; input.blur(); runAsk(q, "ask"); } });
  document.getElementById("gd-body").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-q]");
    if (b) { ev.preventDefault(); runAsk(b.dataset.q, "ask"); }
    if (ev.target.closest("[data-teach]")) { ev.preventDefault(); runAsk(null, "teach"); }
    if (ev.target.closest("a[href]") && matchMedia("(max-width: 1299px)").matches) closeAsk();
  });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !document.getElementById("guide").hidden) endAsk(); });
}
// Closing with ✕, the backdrop or Esc ends the conversation; following a link only hides the drawer.
function endAsk() { ASK.ctrl?.abort(); ASK.busy = false; ASK.turns = []; ASK.key = ""; closeAsk(); }
function closeAsk() { document.getElementById("guide").hidden = true; document.getElementById("gd-scrim").hidden = true; document.body.classList.remove("gd-open"); updateExplain(); }

// openAsk({ scope, label, question?, mode? }) — opens the drawer on a scope; a new scope starts a new conversation.
async function openAsk({ scope = CURRENT.scope, label = CURRENT.label, question = null, mode = null, display = null } = {}) {
  ensureDrawer();
  const key = scopeKey(scope);
  const reopen = !question && mode !== "teach" && ASK.turns.length;
  if (key !== ASK.key && !reopen) { ASK.ctrl?.abort(); ASK.turns = []; ASK.key = key; ASK.scope = scope; ASK.label = label; ASK.suggestions = await suggestionsFor(scope); }
  document.getElementById("guide").hidden = false;
  document.getElementById("gd-scrim").hidden = false;
  document.body.classList.add("gd-open");
  document.getElementById("gd-input").placeholder = `Ask about ${ASK.label}…`;
  loadText(scope.book).catch(() => {});
  loadGraph(scope.book).catch(() => {});
  renderDrawer();
  if (question || mode === "teach") runAsk(question, mode || "ask", display);
  else if (!matchMedia("(max-width: 900px)").matches) document.getElementById("gd-input").focus();
  updateExplain();
}

async function runAsk(question, mode, display = null) {
  if (ASK.busy) return;
  const status = await askStatus();
  if (!display) noteLang(question);
  const turn = { q: question, display, mode, a: "", meta: null, state: "streaming", error: null };
  if (!status.ask) {
    turn.state = "error";
    turn.error = status.offline ? "The guide answers on the live site (biblegpt.alontest.workers.dev); this copy is read-only." : "The guide is not switched on yet: the site needs its OpenAI key.";
    ASK.turns.push(turn); renderDrawer(); return;
  }
  ASK.turns.push(turn);
  ASK.busy = true;
  renderDrawer(true);
  const history = ASK.turns.filter((t) => t !== turn && t.state === "done").slice(-4).map((t) => ({ q: t.q || t.meta?.question || "", a: t.a }));
  ASK.ctrl = new AbortController();
  let pending = false;
  const paint = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; renderDrawer(); }); } };
  try {
    const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, signal: ASK.ctrl.signal,
      body: JSON.stringify({ question, mode, scope: ASK.scope, history, seenLenses: seenLenses.slice(-10) }) });
    if (!r.ok || !r.body) throw new Error(r.status === 429 ? "Too many questions at once. Give it a minute." : "The guide could not answer just now.");
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let cut;
      while ((cut = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, cut); buf = buf.slice(cut + 2);
        const ev = /^event: (\w+)/m.exec(block)?.[1];
        const data = block.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("");
        let d = {}; try { d = JSON.parse(data || "{}"); } catch { continue; }
        if (ev === "meta") {
          turn.meta = d;
          if (d.lens) { seenLenses = [...seenLenses.filter((l) => l !== d.lens), d.lens].slice(-20); try { localStorage.setItem("tanakh-lenses", JSON.stringify(seenLenses)); } catch { /* storage unavailable */ } }
        } else if (ev === "delta") { turn.a += d.t; paint(); }
        else if (ev === "done") turn.state = "done";
        else if (ev === "error") { turn.state = "error"; turn.error = d.message; }
      }
    }
    if (turn.state === "streaming") turn.state = turn.a ? "done" : "error";
    if (turn.state === "error" && !turn.error) turn.error = "The answer was cut off. Ask again.";
  } catch (error) {
    if (error.name === "AbortError") { ASK.busy = false; return; }
    turn.state = "error"; turn.error = error.message;
  }
  ASK.busy = false;
  renderDrawer();
}

// ---- answer rendering
const REF_RE = /\{\{([^{}]{3,80})\}\}/g;
const ONE_REF = /^([1-3]?[A-Z][A-Za-z]{1,4})\.(\d+)\.(\d+)(?:\s*[-–]\s*(?:[1-3]?[A-Z][A-Za-z]{1,4}\.)?(?:\d+\.)?(\d+))?$/;
const ENT_RE = /\[\[([a-z0-9-]+)\|([^\]]+)\]\]/g;
let CITE_HE = false; // set per answer: Hebrew answers get Hebrew book names on their citation chips
const verseAt = (osis, c, v) => cache.text[osis]?.chapters?.[c - 1]?.[v - 1] || null;
function refInfo(osis, c, v, v2) {
  const b = bookByOsis(osis);
  return { osis, c, v, v2: v2 && v2 > v ? v2 : v, ok: Boolean(b && verseAt(osis, c, v)), label: `${(CITE_HE ? b?.he : b?.en) || osis} ${c}:${v}${v2 && v2 > v ? `–${v2}` : ""}`, href: b ? `#/book/${b.slug}/${c}?v=${v}` : "#/" };
}
function splitAnswer(raw, streaming) {
  let body = raw;
  let follow = [];
  const m = /(?:^|\n)\s*>>\s*(.*)$/s.exec(raw);
  if (m) { body = raw.slice(0, m.index); follow = streaming ? [] : m[1].split("|").map((s) => s.trim().replace(/^["“]|["”]$/g, "")).filter((s) => s.length > 3).slice(0, 3); }
  if (streaming) body = body.replace(/\{\{[^}]*$|\[\[[^\]]*$|\n\s*>?\s*$/, "");
  return { body: body.trim(), follow };
}
function inlineAnswer(s, osis, cited, named) {
  const g = cache.graph[osis];
  const byId = g ? graphIndex(g).byId : {};
  return esc(s)
    .replace(REF_RE, (_, inner) => inner.split(/[,;]\s*/).map((part) => {
      const m = ONE_REF.exec(part.trim());
      if (!m) return `<span class="cite bad" title="Not a verse reference">${part}?</span>`;
      const r = refInfo(m[1], Number(m[2]), Number(m[3]), Number(m[4]) || 0);
      if (!r.ok) return `<span class="cite bad" title="Not a verse in this text">${esc(r.label)}?</span>`;
      if (!cited.some((x) => x.label === r.label)) cited.push(r);
      const en = verseAt(r.osis, r.c, r.v)?.[1] || "";
      return `<a class="cite" href="${r.href}" title="${esc(en.slice(0, 220))}">${esc(r.label)}</a>`;
    }).join(""))
    .replace(ENT_RE, (_, id, name) => {
      const e = byId[id];
      if (!e) return name;
      if (!named.includes(id)) named.push(id);
      return `<a class="ent-link t-${e.type}" href="#/e/${bookByOsis(osis).slug}/${id}">${name}</a>`;
    })
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
}
function answerHtml(body, osis, cited, named) {
  return body.split(/\n{2,}/).map((p) => {
    p = p.trim();
    if (!p) return "";
    const h = /^#{1,4}\s+(.*)$/.exec(p);
    if (h) return `<h4 dir="auto">${inlineAnswer(h[1], osis, cited, named)}</h4>`;
    if (/^[-•] /m.test(p) && p.split("\n").every((l) => /^[-•] /.test(l))) return `<ul>${p.split("\n").map((l) => `<li dir="auto">${inlineAnswer(l.slice(2), osis, cited, named)}</li>`).join("")}</ul>`;
    return `<p dir="auto">${inlineAnswer(p, osis, cited, named).replace(/\n/g, "<br>")}</p>`;
  }).join("");
}
function passagesHtml(all) {
  // drop a passage wholly inside another cited passage (Gen 32:18–19 inside 32:17–20)
  const cited = all.filter((r, i) => !all.some((o, j) => j !== i && o.osis === r.osis && o.c === r.c && o.v <= r.v && o.v2 >= r.v2 && (o.v2 - o.v > r.v2 - r.v || j < i)));
  if (!cited.length) return "";
  const card = (r) => {
    const last = Math.min(r.v2, r.v + 7);
    const vs = [];
    for (let v = r.v; v <= last; v++) { const x = verseAt(r.osis, r.c, v); if (x) vs.push([v, x]); }
    return `<div class="pcard"><a class="pref" href="${r.href}">${esc(r.label)} →</a>
      ${vs.map(([v, [he, en]]) => `<div class="pv"><span class="vnum">${v}</span><div class="he">${esc(pointHe(he))}</div>${en ? `<div class="en">${esc(en)}</div>` : ""}</div>`).join("")}
      ${r.v2 > last ? `<div class="muted small">…and ${r.v2 - last} more verse${r.v2 - last === 1 ? "" : "s"}</div>` : ""}</div>`;
  };
  return `<details class="gd-section" open><summary>Passages cited <span class="muted">${cited.length}</span></summary>${cited.map(card).join("")}</details>`;
}
function threadsHtml(named, osis, cited) {
  const g = cache.graph[osis];
  if (!g || named.length < 1) return "";
  const { byId } = graphIndex(g);
  const set = new Set(named);
  const citedRefs = new Set(cited.flatMap((r) => Array.from({ length: r.v2 - r.v + 1 }, (_, k) => `${r.osis}.${r.c}.${r.v + k}`)));
  const seen = new Set();
  const rows = [];
  // relations between two named entities first, then named entity ↔ other where the evidence is a cited verse
  for (const pass of [0, 1]) for (const r of g.relations) {
    const inner = set.has(r.s) && set.has(r.o);
    const viaCited = (set.has(r.s) || set.has(r.o)) && r.ev.some((x) => citedRefs.has(x[0]));
    if (pass === 0 ? !inner : inner || !viaCited) continue;
    const k = [r.s, r.p, r.o].join("|");
    if (seen.has(k) || !byId[r.s] || !byId[r.o]) continue;
    seen.add(k);
    rows.push(r);
  }
  if (!rows.length) return "";
  const shown = rows.slice(0, 14);
  const nodes = [...new Set(shown.flatMap((r) => [r.s, r.o]))].slice(0, 14);
  const W = 340, H = 230, cx = W / 2, cy = H / 2;
  const pos = Object.fromEntries(nodes.map((id, i) => { const a = (i / nodes.length) * Math.PI * 2 - Math.PI / 2; return [id, [cx + 135 * Math.cos(a), cy + 85 * Math.sin(a)]]; }));
  const slug = bookByOsis(osis).slug;
  const svg = `<svg class="threads" viewBox="0 0 ${W} ${H}" role="img" aria-label="Graph threads">
    ${shown.filter((r) => pos[r.s] && pos[r.o]).map((r) => `<line x1="${pos[r.s][0]}" y1="${pos[r.s][1]}" x2="${pos[r.o][0]}" y2="${pos[r.o][1]}"><title>${esc(byId[r.s].name)} ${esc(PRED[r.p]?.[0] || r.p)} ${esc(byId[r.o].name)}</title></line>`).join("")}
    ${nodes.map((id) => `<a href="#/e/${slug}/${id}"><circle cx="${pos[id][0]}" cy="${pos[id][1]}" r="${set.has(id) ? 6 : 4}" class="${set.has(id) ? "named" : ""}"/><text x="${pos[id][0]}" y="${pos[id][1] + (pos[id][1] > cy ? 16 : -9)}" text-anchor="middle">${esc(byId[id].name.length > 15 ? byId[id].name.slice(0, 14) + "…" : byId[id].name)}</text></a>`).join("")}
  </svg>`;
  const row = (r) => `<li><a href="#/e/${slug}/${r.s}">${esc(byId[r.s].name)}</a> <span class="pred">${esc(PRED[r.p]?.[0] || r.p)}</span> <a href="#/e/${slug}/${r.o}">${esc(byId[r.o].name)}</a>
    <span class="refs">${r.ev.slice(0, 2).map((x) => `<a href="${refHref(x[0])}" title="${esc(x[1])}">${refParts(x[0]).chapter}:${refParts(x[0]).verse}</a>`).join(", ")}</span></li>`;
  return `<details class="gd-section" open><summary>Threads in the graph <span class="muted">${rows.length}</span></summary>${svg}<ul class="thread-list">${shown.map(row).join("")}</ul></details>`;
}
function turnHtml(t, osis) {
  const lens = t.meta?.lens ? `<div class="lens">Lens: ${esc(t.meta.lens.split(":")[0])}</div>` : "";
  const q = t.mode === "teach" ? `<div class="q teach">✦ Teach me something new${lens}</div>` : t.display ? `<div class="q teach" dir="auto">✦ ${esc(t.display)}</div>` : `<div class="q" dir="auto">${esc(t.q)}</div>`;
  if (t.state === "error" && !t.a) return `${q}<div class="a error">${esc(t.error)}</div>`;
  const streaming = t.state === "streaming";
  const { body, follow } = splitAnswer(t.a, streaming);
  const cited = [], named = [];
  CITE_HE = (body.match(/[א-ת]/g) || []).length > body.length / 4;
  const html = body ? answerHtml(body, osis, cited, named) : `<p class="thinking"><span></span><span></span><span></span> ${t.mode === "teach" ? "Looking for something you have not seen…" : "Reading the whole book for you…"}</p>`;
  return `${q}<div class="a${streaming ? " streaming" : ""}">${html}</div>
    ${t.state === "error" ? `<div class="a error">${esc(t.error)}</div>` : ""}
    ${!streaming ? passagesHtml(cited) + threadsHtml(named, osis, cited) : ""}
    ${follow.length ? `<div class="follow"><div class="eyebrow">Go further</div>${follow.map((f) => `<button class="qbtn" dir="auto" data-q="${esc(f)}">${esc(f)}</button>`).join("")}</div>` : ""}`;
}
function renderDrawer(scrollEnd = false) {
  const body = document.getElementById("gd-body");
  if (!body) return;
  const osis = ASK.scope?.book || "Gen";
  const intro = `<div class="gd-intro">
      <div class="gd-name"><span class="gd-mark">✦</span> ${GUIDE_EN} <span class="he">${GUIDE_HE}</span></div>
      <div class="gd-about">${esc(ASK.label)}</div>
      <p>I was sent to open this text for you — every word of it, in every place it appears. Ask me anything about <strong>${esc(ASK.label)}</strong>. I speak only from the text, and I will show you where it says so.</p>
      ${ASK.suggestions.length ? `<div class="eyebrow">Begin with a question</div>${ASK.suggestions.map((s) => `<button class="qbtn" data-q="${esc(s)}">${esc(s)}</button>`).join("")}` : ""}
      <button class="qbtn teach" data-teach>✦ Teach me something new about ${esc(ASK.label)}</button>
    </div>`;
  body.innerHTML = ASK.turns.length ? ASK.turns.map((t) => `<div class="turn">${turnHtml(t, osis)}</div>`).join("") : intro;
  fixLinks(body);
  document.getElementById("gd-send").disabled = ASK.busy;
  // Only when a question is asked: bring it to the top. While the answer streams, the reader keeps control of the scroll.
  if (scrollEnd) { const last = body.querySelector(".turn:last-child"); if (last) body.scrollTop = last.offsetTop - 8; }
}

// Inline panel used on book, chapter and entity pages.
function askPanelHtml(title, questions, n = 4) {
  return `<div class="panel ask-panel"><h3><span class="gd-mark">✦</span> ${esc(title)}</h3>
    ${questions.slice(0, n).map((q) => `<button class="qbtn" data-ask-q="${esc(q)}">${esc(q)}</button>`).join("")}
    <div class="ask-panel-actions"><button class="btn teach" data-ask-teach>✦ Teach me something new</button><button class="btn" data-ask-open>Ask your own</button></div></div>`;
}
function bindAskButtons(root = app) {
  root.querySelectorAll("[data-ask-q]").forEach((b) => b.addEventListener("click", () => openAsk({ question: b.dataset.askQ })));
  root.querySelectorAll("[data-ask-teach]").forEach((b) => b.addEventListener("click", () => openAsk({ mode: "teach" })));
  root.querySelectorAll("[data-ask-open]").forEach((b) => b.addEventListener("click", () => openAsk()));
}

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
  clearVerse = () => {};
  setScope({ kind: "book", book: "Gen" }, "Genesis", false);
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
document.getElementById("ask-open")?.addEventListener("click", () => openAsk());
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && EXPLAIN && CURRENT.scope.kind === "verse") clearVerse(); });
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
