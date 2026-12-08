/**
 * Is this recommendation a book already in the library?
 *
 * The detector this replaces answered "do these share an author and a couple
 * of title words", which on a theological library is true of almost any two
 * books by the same person: it paired "The Reason for God" with "The Prodigal
 * God" because both are Keller, and every N. T. Wright title with "The New
 * Testament and the People of God". Run against the live shelf it raised 51
 * pairs, of which about six were real.
 *
 * So this one starts from the other end and only speaks when the evidence
 * would convince a person reading the two records side by side:
 *
 *   - the identifiers agree (ISBN, DOI), or
 *   - the authors agree AND the titles are the same title — identical, the
 *     same but for a subtitle, or the same but for a typo.
 *
 * Sharing words is never enough, and neither is sharing an author. Numbers
 * are treated as part of a title's identity, because here they usually are:
 * "1 Corinthians" and "2 Corinthians", "Genesis 1–15" and "Genesis 16–50",
 * volume I and volume II.
 *
 * Every match carries its reason in words, so the review list can say why a
 * pair was raised instead of leaving it to be guessed.
 */

export interface DupItem {
  id: string;
  title: string;
  author?: string | null;
  isbn?: string | null;
  doi?: string | null;
  item_type?: string | null;
}

/** "same" is as sure as records get; "probable" is worth a look, no more. */
export type DupConfidence = "same" | "probable";

export interface DupMatch {
  confidence: DupConfidence;
  /** Why the pair was raised, in words fit to show. */
  reason: string;
}

// ---------------------------------------------------------------- text ----

const fold = (s: string) =>
  String(s ?? "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")   // combining marks, i.e. the accents NFKD split off
    .toLowerCase();

/** Levenshtein distance, bailing out once it exceeds `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Two words that are plausibly one word mistyped. Short words must match
 * exactly: "Old" and "New", "John" and "Joel", "Jonah" and "Judah" are each a
 * keystroke or two apart and are entirely different books.
 */
function typoOf(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  const short = Math.min(a.length, b.length);
  if (short < 6) return false;
  return editDistance(a, b, short >= 9 ? 2 : 1) <= (short >= 9 ? 2 : 1);
}

// --------------------------------------------------------------- titles ----

const STOP = new Set(["the", "a", "an", "of", "and", "in", "on", "for", "to", "with", "from", "by", "its", "or", "at", "as"]);
const ROMAN: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };

interface ParsedTitle {
  /** Tokens before the subtitle. */
  main: string[];
  /** Tokens after it; empty when there is no subtitle. */
  sub: string[];
  /** Volume / part marker, normalised to a digit string, when one is stated. */
  volume: string | null;
}

function tokenize(s: string): string[] {
  return fold(s)
    .replace(/&/g, " and ")
    // Apostrophes and quote marks vanish rather than split the word:
    // "Interpreter's" is one token, and "`be'" is just "be".
    .replace(/['’‘`´"“”]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function parseTitle(raw: string): ParsedTitle {
  let t = String(raw ?? "");

  // A trailing parenthesis is the series, not the title: "(New International
  // Commentary on the Old Testament)", "(The Lost World Series, Volume 6)".
  // Its volume number is the book's place in the series, which says nothing
  // about whether two records are the same book, so it goes with it.
  t = t.replace(/\s*[([][^()[\]]*[)\]]\s*$/g, "").replace(/\s*[([][^()[\]]*[)\]]\s*$/g, "");

  // Edition statements describe a printing, not a work.
  t = t.replace(
    /[:,\-–—]?\s*\b(\d+(st|nd|rd|th)|first|second|third|fourth|fifth|revised|expanded|updated|new|anniversary|abridged|unabridged|study|large print)(\s+(and|&)\s+\w+)?\s+(edition|ed\.?)\b\.?/gi,
    " "
  );

  // A stated volume is part of the identity and is compared on its own.
  let volume: string | null = null;
  t = t.replace(/[:,\-–—]?\s*\b(vol(ume)?|part|book|bd|band)\.?\s*([0-9]+|[ivx]+)\b/gi, (_m, _a, _b, n: string) => {
    const k = n.toLowerCase();
    volume = ROMAN[k] ?? k;
    return " ";
  });

  const cut = t.search(/:|\s[–—-]\s|\?\s|—/);
  const mainRaw = cut >= 0 ? t.slice(0, cut) : t;
  const subRaw = cut >= 0 ? t.slice(cut + 1) : "";

  const dropArticle = (tokens: string[]) =>
    tokens.length > 1 && (tokens[0] === "the" || tokens[0] === "a" || tokens[0] === "an") ? tokens.slice(1) : tokens;

  return { main: dropArticle(tokenize(mainRaw)), sub: dropArticle(tokenize(subRaw)), volume };
}

const numbersIn = (tokens: string[]) => tokens.filter(t => /^\d/.test(t)).join(",");
const contentWords = (tokens: string[]) => tokens.filter(t => !STOP.has(t)).length;
const sameTokens = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

/** Same words in the same order, allowing up to two to be mistyped. */
function nearTokens(a: string[], b: string[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let typos = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (!typoOf(a[i], b[i])) return false;
    typos++;
  }
  return typos > 0 && typos <= 2;
}

const isPrefix = (short: string[], long: string[]) =>
  short.length < long.length && short.every((t, i) => t === long[i]);

/**
 * How two titles relate, or null when they are not the same title.
 *
 * Deliberately has no notion of "similar". Either the words line up or they
 * do not; overlap scores are what let "How to Read Exodus" pass for "How to
 * Read Genesis".
 */
function compareTitles(aRaw: string, bRaw: string): { strength: "exact" | "strong" | "weak"; why: string } | null {
  const a = parseTitle(aRaw);
  const b = parseTitle(bRaw);
  if (a.main.length === 0 || b.main.length === 0) return null;

  // Volume I is not volume II. One side stating a volume and the other not
  // is not a contradiction, but it is not agreement either — see below.
  if (a.volume && b.volume && a.volume !== b.volume) return null;
  const volumeUnclear = (a.volume == null) !== (b.volume == null);

  const fullA = [...a.main, ...a.sub];
  const fullB = [...b.main, ...b.sub];

  // Numbers carry identity: "1 Samuel" / "2 Samuel", "Romans 1–8" / "9–16".
  if (numbersIn(a.main) !== numbersIn(b.main)) return null;

  const downgrade = (r: { strength: "exact" | "strong" | "weak"; why: string }) =>
    volumeUnclear ? { strength: "weak" as const, why: `${r.why}, but only one names a volume` } : r;

  if (sameTokens(fullA, fullB)) return downgrade({ strength: "exact", why: "same title" });

  if (sameTokens(a.main, b.main)) {
    if (a.sub.length === 0 || b.sub.length === 0) {
      return downgrade({ strength: "strong", why: "same title, one without the subtitle" });
    }
    if (nearTokens(a.sub, b.sub) || isPrefix(a.sub, b.sub) || isPrefix(b.sub, a.sub)) {
      return downgrade({ strength: "strong", why: "same title, subtitle worded slightly differently" });
    }
    // Same main title, two different subtitles. Often a US and a UK edition;
    // sometimes two different books in one series. Only worth raising when
    // the main title is distinctive enough to be unlikely twice.
    if (contentWords(a.main) >= 3) return { strength: "weak", why: "same main title, different subtitles" };
    return null;
  }

  if (nearTokens(fullA, fullB)) return downgrade({ strength: "strong", why: "titles differ by a likely typo" });
  if (nearTokens(a.main, b.main) && (a.sub.length === 0 || b.sub.length === 0)) {
    return downgrade({ strength: "strong", why: "titles differ by a likely typo" });
  }

  // One title simply runs on past the other, with no colon to mark where the
  // subtitle starts ("The Spiritual Exercises of St Ignatius" / "...Or
  // Manresa Explained Step by Step"). The shared part has to be substantial.
  const [short, long] = fullA.length <= fullB.length ? [fullA, fullB] : [fullB, fullA];
  if (isPrefix(short, long) && contentWords(short) >= 3) {
    return { strength: "weak", why: "one title is the opening of the other" };
  }
  if (a.sub.length === 0 && b.sub.length === 0) return null;
  const [shortMain, longMain] = a.main.length <= b.main.length ? [a.main, b.main] : [b.main, a.main];
  if (isPrefix(shortMain, longMain) && contentWords(shortMain) >= 3) {
    return { strength: "weak", why: "one title is the opening of the other" };
  }

  return null;
}

/**
 * A looser relation, used only to corroborate a shared ISBN: one title opens
 * the other, or is the other's subtitle. Catalogues disagree about where a
 * series name goes — "The JPS Bible Commentary: Esther" and "Esther" are one
 * book — and with an ISBN already agreeing that is corroboration enough. It
 * is far too loose to stand as evidence on its own.
 */
function titlesNest(aRaw: string, bRaw: string): boolean {
  const a = parseTitle(aRaw);
  const b = parseTitle(bRaw);
  const fa = [...a.main, ...a.sub];
  const fb = [...b.main, ...b.sub];
  if (fa.length === 0 || fb.length === 0) return false;
  return (
    isPrefix(fa, fb) || isPrefix(fb, fa) ||
    (a.sub.length > 0 && sameTokens(a.sub, fb)) ||
    (b.sub.length > 0 && sameTokens(b.sub, fa))
  );
}

// -------------------------------------------------------------- authors ----

interface Person {
  surname: string;
  given: string[];
}

const ROLE = /\b(editors?|eds?|edited by|translators?|translated by|trans|tr|compilers?|comp|introduction by|foreword by|et al|self-ref|with)\b\.?/gi;
const HONORIFIC = new Set(["st", "saint", "dr", "rev", "fr", "sr", "jr", "ii", "iii", "iv", "bishop", "archbishop", "pope", "cardinal", "prof", "professor", "sir", "rabbi"]);

function person(part: string, surnameFirst = false): Person | null {
  const tokens = fold(part)
    .replace(/[^a-z\s.'-]/g, " ")
    .replace(/[.']/g, " ")
    .split(/\s+/)
    .map(t => t.replace(/^-+|-+$/g, ""))
    .filter(t => t && !HONORIFIC.has(t));
  if (tokens.length === 0) return null;
  if (surnameFirst) return { surname: tokens[0], given: tokens.slice(1) };
  return { surname: tokens[tokens.length - 1], given: tokens.slice(0, -1) };
}

/**
 * The people named in an author field.
 *
 * The field is free text from four catalogues and a keyboard, so it arrives
 * as "N. T. Wright", "Wright, N. T. (Nicholas Thomas)", "Greg Lukianoff,
 * Jonathan Haidt", "Blass, Debrunner, and Funk" and "Ernst Jenni and Claus
 * Westermann (editors)". This reads all of those; anything it can't read
 * yields no people, which makes the pair unmatched rather than wrongly matched.
 */
export function parseAuthors(raw: string | null | undefined): Person[] {
  let s = String(raw ?? "").trim();
  if (!s || /^unknown( author)?$/i.test(s)) return [];
  s = s.replace(/\([^)]*\)/g, " ").replace(ROLE, " ").replace(/\s+/g, " ").trim();
  if (!s) return [];

  const out: Person[] = [];
  const add = (p: Person | null) => { if (p && p.surname.length > 1) out.push(p); };

  if (s.includes(";")) {
    // "Lewis, C. S.; Merton, Thomas" — each entry is surname-first.
    for (const part of s.split(";")) {
      const bits = part.split(",").map(x => x.trim()).filter(Boolean);
      if (bits.length >= 2) add(person(`${bits[0]} ${bits.slice(1).join(" ")}`, true));
      else if (bits.length === 1) add(person(bits[0]));
    }
    return out;
  }

  const hasAnd = /\s(and|&)\s/i.test(s);
  const commaParts = s.split(",").map(x => x.trim()).filter(Boolean);

  // "Buechner, Frederick" — one comma, a lone surname in front of it.
  if (!hasAnd && commaParts.length === 2 && !/\s/.test(commaParts[0])) {
    add(person(`${commaParts[0]} ${commaParts[1]}`, true));
    return out;
  }

  for (const part of s.split(/,|\s+and\s+|\s*&\s*/i)) {
    const p = part.trim();
    if (p) add(person(p));
  }
  return out;
}

/** Could these two names be one person? */
function samePerson(a: Person, b: Person): boolean {
  if (a.surname !== b.surname) {
    // A long surname one letter out is a misspelling ("Bavink" / "Bavinck"),
    // but only if the given names back it up.
    const long = Math.min(a.surname.length, b.surname.length) >= 6;
    if (!long || editDistance(a.surname, b.surname, 1) > 1) return false;
    if (a.given.length === 0 || b.given.length === 0) return false;
  }
  // A bare surname ("Calvin") contradicts nothing.
  if (a.given.length === 0 || b.given.length === 0) return true;

  const fa = a.given[0];
  const fb = b.given[0];
  if (fa.length > 1 && fb.length > 1) {
    // Two written-out first names: equal, or one short for the other
    // ("Greg" / "Gregory").
    if (fa === fb || (fa.length >= 3 && fb.startsWith(fa)) || (fb.length >= 3 && fa.startsWith(fb))) return true;
    // Otherwise allow a known-by-middle-name match only via shared initials
    // across the whole name ("Tom Wright" / "N. T. Wright" is handled below).
  }
  const ia = new Set(a.given.map(g => g[0]));
  const ib = new Set(b.given.map(g => g[0]));
  const allInitials = (p: Person) => p.given.every(g => g.length === 1);
  if (fa[0] === fb[0] && (fa.length === 1 || fb.length === 1)) return true;
  // "N. T. Wright" against "Tom Wright": the initials-only side has to
  // contain the other's first initial.
  if (allInitials(a) && ia.has(fb[0])) return true;
  if (allInitials(b) && ib.has(fa[0])) return true;
  return false;
}

type AuthorVerdict = "agree" | "conflict" | "unknown";

function compareAuthors(aRaw: string | null | undefined, bRaw: string | null | undefined): AuthorVerdict {
  const a = parseAuthors(aRaw);
  const b = parseAuthors(bRaw);
  if (a.length === 0 || b.length === 0) return "unknown";
  for (const pa of a) for (const pb of b) if (samePerson(pa, pb)) return "agree";
  return "conflict";
}

// ---------------------------------------------------------- identifiers ----

/** Any ISBN as a bare ISBN-13, so a 10 and its 13 compare equal. */
export function isbn13(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").replace(/[^0-9Xx]/g, "").toUpperCase();
  if (s.length === 13) return s;
  if (s.length !== 10) return null;
  const core = "978" + s.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 === 0 ? 1 : 3);
  return core + String((10 - (sum % 10)) % 10);
}

const doiKey = (raw: string | null | undefined) =>
  String(raw ?? "").toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "").trim() || null;

// ---------------------------------------------------------------- match ----

/**
 * Compare a recommendation with a library item.
 *
 * Returns null far more often than not, by design. A conflict between the
 * two author fields ends it outright unless an identifier says otherwise:
 * "The Acts of the Apostles" has been written by a dozen people, and "Prayer"
 * and "Job" by more.
 */
export function matchDuplicate(rec: DupItem, lib: DupItem): DupMatch | null {
  const rd = doiKey(rec.doi);
  const ld = doiKey(lib.doi);
  if (rd && ld && rd === ld) return { confidence: "same", reason: "Same DOI" };

  const title = compareTitles(rec.title, lib.title);
  const authors = compareAuthors(rec.author, lib.author);

  // A shared ISBN ought to settle it, and usually does. But ISBNs here were
  // attached by catalogue lookups, and some landed on the wrong record: the
  // live data has "Proverbs" (Baker Commentary) and "How to Read Proverbs"
  // under one number. So the ISBN is believed outright only when the rest of
  // the record goes along with it, and otherwise raised as a question —
  // which also happens to be how a wrong ISBN gets noticed at all.
  const ra = isbn13(rec.isbn);
  const la = isbn13(lib.isbn);
  if (ra && la && ra === la) {
    if (authors !== "conflict" && (title || titlesNest(rec.title, lib.title))) {
      return { confidence: "same", reason: "Same ISBN" };
    }
    if (title && title.strength !== "weak") {
      return { confidence: "same", reason: "Same ISBN and title — the author fields disagree, so one is probably wrong" };
    }
    return { confidence: "probable", reason: "Same ISBN, but the records don't otherwise match — one of the two may carry the wrong ISBN" };
  }

  if (!title) return null;
  if (authors === "conflict") return null;

  const crossType = (rec.item_type || "book") !== (lib.item_type || "book");

  if (authors === "unknown") {
    // No author on one side leaves only the title to go on, and a title
    // alone is weak evidence. It has to be word-for-word and long enough to
    // be unlikely twice — "Jeremiah" with no author matches nothing.
    const main = parseTitle(rec.title);
    if (title.strength !== "exact" || contentWords([...main.main, ...main.sub]) < 4) return null;
    return { confidence: "probable", reason: "Same title — but one record has no author to confirm it" };
  }

  // An article and a book sharing a title and an author are usually an essay
  // and the volume it grew into. Only an exact title is worth raising.
  if (crossType) {
    if (title.strength !== "exact") return null;
    return { confidence: "probable", reason: "Same title and author — but one is an article and the other a book" };
  }

  if (title.strength === "weak") return { confidence: "probable", reason: `Same author; ${title.why}` };
  return { confidence: "same", reason: `Same author, ${title.why}` };
}

export interface DupFinding<R extends DupItem, L extends DupItem> {
  rec: R;
  lib: L;
  match: DupMatch;
}

/**
 * The best library match for each recommendation, most certain first.
 *
 * One finding per recommendation: a recommendation is either already owned
 * or it isn't, and listing three candidate books for one answers a question
 * nobody asked.
 */
export function findDuplicates<R extends DupItem, L extends DupItem>(recs: readonly R[], library: readonly L[]): DupFinding<R, L>[] {
  // Cheap index so each recommendation meets only plausible candidates
  // instead of the whole shelf: by identifier, and by first title word.
  const byIsbn = new Map<string, L[]>();
  const byDoi = new Map<string, L[]>();
  const byWord = new Map<string, L[]>();
  const push = <K,>(m: Map<K, L[]>, k: K | null, v: L) => {
    if (k == null) return;
    const arr = m.get(k);
    if (arr) arr.push(v);
    else m.set(k, [v]);
  };
  for (const b of library) {
    push(byIsbn, isbn13(b.isbn), b);
    push(byDoi, doiKey(b.doi), b);
    const first = parseTitle(b.title).main[0];
    push(byWord, first ?? null, b);
    // A typo in the first word must not hide the pair, so index its opening.
    if (first && first.length >= 6) push(byWord, `~${first.slice(0, 3)}`, b);
  }

  const out: DupFinding<R, L>[] = [];
  for (const r of recs) {
    const cands = new Set<L>();
    for (const b of byIsbn.get(isbn13(r.isbn) ?? "") ?? []) cands.add(b);
    for (const b of byDoi.get(doiKey(r.doi) ?? "") ?? []) cands.add(b);
    const first = parseTitle(r.title).main[0];
    if (first) {
      for (const b of byWord.get(first) ?? []) cands.add(b);
      if (first.length >= 6) for (const b of byWord.get(`~${first.slice(0, 3)}`) ?? []) cands.add(b);
    }

    let best: DupFinding<R, L> | null = null;
    for (const b of cands) {
      const match = matchDuplicate(r, b);
      if (!match) continue;
      if (!best || (best.match.confidence === "probable" && match.confidence === "same")) best = { rec: r, lib: b, match };
      if (best.match.confidence === "same") break;
    }
    if (best) out.push(best);
  }

  return out.sort((a, b) =>
    a.match.confidence === b.match.confidence
      ? a.rec.title.localeCompare(b.rec.title)
      : a.match.confidence === "same" ? -1 : 1
  );
}
