// The 39 books in the order of the Leningrad Codex (Torah, Nevi'im, Ketuvim).
export const BOOKS = [
  ["Gen", "genesis", "Genesis", "בראשית", "torah"],
  ["Exod", "exodus", "Exodus", "שמות", "torah"],
  ["Lev", "leviticus", "Leviticus", "ויקרא", "torah"],
  ["Num", "numbers", "Numbers", "במדבר", "torah"],
  ["Deut", "deuteronomy", "Deuteronomy", "דברים", "torah"],
  ["Josh", "joshua", "Joshua", "יהושע", "neviim"],
  ["Judg", "judges", "Judges", "שופטים", "neviim"],
  ["1Sam", "1-samuel", "I Samuel", "שמואל א", "neviim"],
  ["2Sam", "2-samuel", "II Samuel", "שמואל ב", "neviim"],
  ["1Kgs", "1-kings", "I Kings", "מלכים א", "neviim"],
  ["2Kgs", "2-kings", "II Kings", "מלכים ב", "neviim"],
  ["Isa", "isaiah", "Isaiah", "ישעיהו", "neviim"],
  ["Jer", "jeremiah", "Jeremiah", "ירמיהו", "neviim"],
  ["Ezek", "ezekiel", "Ezekiel", "יחזקאל", "neviim"],
  ["Hos", "hosea", "Hosea", "הושע", "neviim"],
  ["Joel", "joel", "Joel", "יואל", "neviim"],
  ["Amos", "amos", "Amos", "עמוס", "neviim"],
  ["Obad", "obadiah", "Obadiah", "עובדיה", "neviim"],
  ["Jonah", "jonah", "Jonah", "יונה", "neviim"],
  ["Mic", "micah", "Micah", "מיכה", "neviim"],
  ["Nah", "nahum", "Nahum", "נחום", "neviim"],
  ["Hab", "habakkuk", "Habakkuk", "חבקוק", "neviim"],
  ["Zeph", "zephaniah", "Zephaniah", "צפניה", "neviim"],
  ["Hag", "haggai", "Haggai", "חגי", "neviim"],
  ["Zech", "zechariah", "Zechariah", "זכריה", "neviim"],
  ["Mal", "malachi", "Malachi", "מלאכי", "neviim"],
  ["1Chr", "1-chronicles", "I Chronicles", "דברי הימים א", "ketuvim"],
  ["2Chr", "2-chronicles", "II Chronicles", "דברי הימים ב", "ketuvim"],
  ["Ps", "psalms", "Psalms", "תהלים", "ketuvim"],
  ["Job", "job", "Job", "איוב", "ketuvim"],
  ["Prov", "proverbs", "Proverbs", "משלי", "ketuvim"],
  ["Ruth", "ruth", "Ruth", "רות", "ketuvim"],
  ["Song", "song-of-songs", "Song of Songs", "שיר השירים", "ketuvim"],
  ["Eccl", "ecclesiastes", "Ecclesiastes", "קהלת", "ketuvim"],
  ["Lam", "lamentations", "Lamentations", "איכה", "ketuvim"],
  ["Esth", "esther", "Esther", "אסתר", "ketuvim"],
  ["Dan", "daniel", "Daniel", "דניאל", "ketuvim"],
  ["Ezra", "ezra", "Ezra", "עזרא", "ketuvim"],
  ["Neh", "nehemiah", "Nehemiah", "נחמיה", "ketuvim"]
].map(([osis, slug, en, he, section], i) => ({ order: i + 1, osis, slug, en, he, section }));

export const SECTIONS = {
  torah: { en: "Torah", he: "תורה" },
  neviim: { en: "Nevi'im (Prophets)", he: "נביאים" },
  ketuvim: { en: "Ketuvim (Writings)", he: "כתובים" }
};

export const bookByOsis = Object.fromEntries(BOOKS.map((b) => [b.osis, b]));
export const bookBySlug = Object.fromEntries(BOOKS.map((b) => [b.slug, b]));

// Plain Hebrew: drop vowel points and cantillation, keep letters and maqaf.
export const toPlain = (s) => s.replace(/[֑-ֽֿ-ׂׄ-ׇ]/g, "");
