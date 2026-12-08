import { itemPages } from "./coverage";
import { MIN_PAIR_MINUTES, MAX_PAIR_MINUTES } from "./readingPace";

/**
 * What the library's own records say about how it gets read.
 *
 * Two sources, very different in depth:
 *
 *   - start and finish dates, which go back years and exist for every book
 *     that was ever opened. These answer the slow questions: what gets
 *     finished, how long it takes, what was worth it.
 *   - the reading log, which stamps a time on every entry but only since
 *     logging began. These answer the fast ones: when, how much, how quickly.
 *
 * Everything here is a count or a median of things that were entered by hand.
 * Nothing is modelled, and every figure carries the number of books or entries
 * it rests on, so the page can decline to say anything about a group too small
 * to support a sentence. A finding that would embarrass itself at n = 3 is
 * returned as null rather than rounded into confidence.
 */

export interface InsightBook {
  id: string;
  title: string;
  status: string;
  item_type?: string | null;
  rating?: number | null;
  pages?: number | null;
  start_page?: number | null;
  end_page?: number | null;
  reading_pages?: number | null;
  current_page?: number | null;
  start_date?: string | null;
  complete_date?: string | null;
  source?: string | null;
  topics?: string[] | null;
  density?: string | null;
  reading_mode?: string | null;
}

export interface InsightLog {
  book_id: string;
  pages_read: number;
  current_page: number;
  created_at: string;
}

/**
 * Reading after midnight belongs to the evening it continues. A fifth of the
 * log is stamped between midnight and 2am; filed under the calendar date, a
 * Monday night's reading becomes a Tuesday morning's and the weekday pattern
 * smears. So a reading day runs 4am to 4am.
 */
export const DAY_STARTS_AT_HOUR = 4;

/** A point on the finishing curve needs this many books behind it. */
const MIN_COHORT = 20;
/** Books must have had this long to be finished before they count as evidence. */
const FOLLOW_UP_DAYS = 365;
const CURVE_DAYS = [0, 7, 14, 30, 60, 90, 180, 365, 730];

const MIN_TOPIC_RATED = 6;
const MIN_TOPIC_STARTED = 8;
const MIN_SOURCE_RATED = 5;
const MIN_YEAR_RATED = 10;
const MIN_PAIRS_FOR_BAND = 10;
const MIN_BOOKS_FOR_PACE_GROUP = 3;
const SITTING_GAP_MINUTES = 90;

const DAY_MS = 86400000;

/** Whole-day number for a YYYY-MM-DD prefix. Never goes through a timezone. */
function dayOfDateString(s?: string | null): number | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS);
}
function dayOfLocal(d: Date): number {
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}
function dateOfDay(day: number): Date {
  const u = new Date(day * DAY_MS);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate());
}
const yearOf = (s: string) => Number(s.slice(0, 4));

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (num: number, den: number) => (den > 0 ? Math.round((100 * num) / den) : 0);

// ---------------------------------------------------------------------------

export interface CurvePoint {
  /** Days since the book was started. */
  day: number;
  /** Books that were still unfinished at that point. */
  cohort: number;
  finished: number;
  /** Share of the cohort that went on to be finished, 0-100. */
  chance: number;
}

export interface PileBand {
  label: string;
  books: number;
  /** How many of them the finishing curve expects to be finished. */
  expected: number;
}

export interface Insights {
  finishing: {
    started: number;
    finished: number;
    /** Year of the earliest start date on record. */
    since: number | null;
    medianDays: number | null;
    p75Days: number | null;
    curve: CurvePoint[];
    pile: {
      open: number;
      reading: number;
      paused: number;
      undated: number;
      expected: number;
      bands: PileBand[];
    } | null;
    years: Array<{ year: number; started: number; finished: number }>;
    yearsStartedMore: number;
    byLength: Array<{ label: string; started: number; finished: number; rate: number }>;
    stall: {
      books: number;
      /** Ten buckets: share of the book read when it was put down. */
      deciles: number[];
      underFifth: number;
      medianPercent: number;
    } | null;
  };
  liking: {
    rated: number;
    /** Mean rating across every rated, finished book. */
    average: number;
    years: Array<{ year: number; rated: number; high: number; low: number }>;
    shift: {
      recentFrom: number;
      recentBooks: number;
      recentHigh: number;
      earlierBooks: number;
      earlierHigh: number;
    } | null;
    topics: Array<{ topic: string; rated: number; avg: number; high: number }>;
    topicFinish: Array<{ topic: string; started: number; finished: number; rate: number }>;
    sources: Array<{ source: string; rated: number; avg: number }>;
    daysByRating: Array<{ rating: number; books: number; medianDays: number }>;
  };
  when: {
    logs: number;
    pages: number;
    firstDay: Date;
    totalDays: number;
    readingDays: number;
    hours: Array<{ hour: number; pages: number; logs: number }>;
    windows: Array<{ label: string; share: number }>;
    weekdays: Array<{ name: string; days: number; active: number; share: number; typicalPages: number }>;
    weeks: Array<{ start: Date; pages: number; partial: boolean }>;
    medianWeek: number | null;
    longestStreak: number;
    currentStreak: number;
    longestGap: number;
  } | null;
  speed: {
    pagesPerHour: number;
    pairs: number;
    hours: number;
    bands: Array<{ label: string; pagesPerHour: number; pairs: number }>;
    byRating: Array<{ label: string; pagesPerHour: number; books: number }>;
    byDensity: Array<{ label: string; pagesPerHour: number; books: number }>;
    sitting: { count: number; medianPages: number; medianMinutes: number | null; perDay: number };
    kick: Array<{ label: string; medianPages: number; logs: number }> | null;
    focus: { oneBookDays: number; onePages: number; severalDays: number; severalPages: number } | null;
  } | null;
}

const isBook = (b: InsightBook) => b.item_type !== "article";

function progressOf(b: InsightBook): number | null {
  const total = itemPages(b);
  if (!total || b.current_page == null) return null;
  const lo = b.start_page ?? 1;
  return Math.max(0, Math.min(1, (b.current_page - lo + 1) / total));
}

export function computeInsights(allBooks: InsightBook[], allLogs: InsightLog[], now: Date = new Date()): Insights {
  const today = dayOfLocal(now);
  const books = allBooks.filter(isBook);

  // --- Finishing -----------------------------------------------------------

  interface Started { book: InsightBook; start: number; done: number | null; days: number | null }
  const started: Started[] = [];
  for (const b of books) {
    if (b.status !== "read" && b.status !== "reading" && b.status !== "paused") continue;
    const start = dayOfDateString(b.start_date);
    if (start == null) continue;
    const done = b.status === "read" ? dayOfDateString(b.complete_date) : null;
    if (done != null && done < start) continue; // a typo, not a reading
    started.push({ book: b, start, done, days: done != null ? done - start : null });
  }
  const finishedOnes = started.filter(s => s.days != null);
  const spans = finishedOnes.map(s => (s.days as number) + 1).sort((a, b) => a - b);

  // "Still open on day N" is only evidence once the book has had a fair
  // chance to be finished afterwards, hence the follow-up year.
  const curve: CurvePoint[] = [];
  for (const day of CURVE_DAYS) {
    const cohort = started.filter(
      s => today - s.start >= day + FOLLOW_UP_DAYS && (s.days == null || s.days > day)
    );
    if (cohort.length < MIN_COHORT) continue;
    const fin = cohort.filter(s => s.days != null).length;
    curve.push({ day, cohort: cohort.length, finished: fin, chance: pct(fin, cohort.length) });
  }
  const chanceAt = (age: number): number | null => {
    if (curve.length === 0) return null;
    if (age <= curve[0].day) return curve[0].chance;
    for (let i = 1; i < curve.length; i++) {
      if (age <= curve[i].day) {
        const a = curve[i - 1], b = curve[i];
        return a.chance + ((b.chance - a.chance) * (age - a.day)) / (b.day - a.day);
      }
    }
    return curve[curve.length - 1].chance;
  };

  const openBooks = books.filter(b => b.status === "reading" || b.status === "paused");
  let pile: Insights["finishing"]["pile"] = null;
  if (curve.length >= 4 && openBooks.length > 0) {
    const bandDefs: Array<[string, number, number]> = [
      ["Under a month", 0, 30],
      ["1–3 months", 30, 90],
      ["3–12 months", 90, 365],
      ["1–2 years", 365, 730],
      ["Over 2 years", 730, Infinity],
    ];
    const bands = bandDefs.map(([label]) => ({ label, books: 0, expected: 0 }));
    let undated = 0, expected = 0;
    for (const b of openBooks) {
      const start = dayOfDateString(b.start_date);
      if (start == null) { undated++; continue; }
      const age = Math.max(0, today - start);
      const p = (chanceAt(age) ?? 0) / 100;
      const i = bandDefs.findIndex(([, lo, hi]) => age >= lo && age < hi);
      bands[i].books++;
      bands[i].expected += p;
      expected += p;
    }
    pile = {
      open: openBooks.length,
      reading: openBooks.filter(b => b.status === "reading").length,
      paused: openBooks.filter(b => b.status === "paused").length,
      undated,
      expected: Math.round(expected),
      bands: bands.map(b => ({ ...b, expected: Math.round(b.expected * 10) / 10 })),
    };
  }

  const yearCounts = new Map<number, { started: number; finished: number }>();
  const bump = (y: number, k: "started" | "finished") => {
    if (!yearCounts.has(y)) yearCounts.set(y, { started: 0, finished: 0 });
    yearCounts.get(y)![k]++;
  };
  for (const s of started) {
    bump(yearOf(s.book.start_date as string), "started");
    if (s.done != null) bump(yearOf(s.book.complete_date as string), "finished");
  }
  const years = [...yearCounts.entries()]
    .map(([year, c]) => ({ year, ...c }))
    .filter(y => y.started + y.finished >= 5)
    .sort((a, b) => a.year - b.year)
    .slice(-8);

  const mature = started.filter(s => today - s.start >= FOLLOW_UP_DAYS);
  const lengthDefs: Array<[string, number, number]> = [
    ["Up to 100 pages", 1, 100],
    ["101–200", 101, 200],
    ["201–300", 201, 300],
    ["301–500", 301, 500],
    ["Over 500", 501, Infinity],
  ];
  const byLength = lengthDefs
    .map(([label, lo, hi]) => {
      const group = mature.filter(s => { const p = itemPages(s.book); return p >= lo && p <= hi; });
      const fin = group.filter(s => s.days != null).length;
      return { label, started: group.length, finished: fin, rate: pct(fin, group.length) };
    })
    .filter(g => g.started >= 5);

  const stalled = openBooks
    .filter(b => (b.reading_mode ?? "linear") === "linear")
    .map(progressOf)
    .filter((p): p is number => p != null);
  let stall: Insights["finishing"]["stall"] = null;
  if (stalled.length >= 10) {
    const deciles = Array(10).fill(0);
    for (const p of stalled) deciles[Math.min(9, Math.floor(p * 10))]++;
    stall = {
      books: stalled.length,
      deciles,
      underFifth: pct(deciles[0] + deciles[1], stalled.length),
      medianPercent: Math.round((median(stalled) ?? 0) * 100),
    };
  }

  // --- What was worth it ---------------------------------------------------

  const rated = finishedOnes.filter(s => s.book.rating != null && s.book.rating > 0);
  const ratingYears = new Map<number, { rated: number; high: number; low: number }>();
  for (const s of rated) {
    const y = yearOf(s.book.complete_date as string);
    if (!ratingYears.has(y)) ratingYears.set(y, { rated: 0, high: 0, low: 0 });
    const r = ratingYears.get(y)!;
    r.rated++;
    if ((s.book.rating as number) >= 4) r.high++;
    if ((s.book.rating as number) <= 2) r.low++;
  }
  const likingYears = [...ratingYears.entries()]
    .map(([year, c]) => ({ year, ...c }))
    .filter(y => y.rated >= MIN_YEAR_RATED)
    .sort((a, b) => a.year - b.year)
    .slice(-8);

  let shift: Insights["liking"]["shift"] = null;
  {
    const recentFrom = now.getFullYear() - 2;
    const recent = rated.filter(s => yearOf(s.book.complete_date as string) >= recentFrom);
    const earlier = rated.filter(s => yearOf(s.book.complete_date as string) < recentFrom);
    if (recent.length >= 20 && earlier.length >= 20) {
      shift = {
        recentFrom,
        recentBooks: recent.length,
        recentHigh: recent.filter(s => (s.book.rating as number) >= 4).length,
        earlierBooks: earlier.length,
        earlierHigh: earlier.filter(s => (s.book.rating as number) >= 4).length,
      };
    }
  }

  const topicRatings = new Map<string, number[]>();
  for (const s of rated) {
    for (const t of new Set(s.book.topics ?? [])) {
      if (!topicRatings.has(t)) topicRatings.set(t, []);
      topicRatings.get(t)!.push(s.book.rating as number);
    }
  }
  const topics = [...topicRatings.entries()]
    .filter(([, v]) => v.length >= MIN_TOPIC_RATED)
    .map(([topic, v]) => ({
      topic,
      rated: v.length,
      avg: Math.round(mean(v) * 100) / 100,
      high: v.filter(r => r >= 4).length,
    }))
    .sort((a, b) => b.avg - a.avg || b.rated - a.rated);

  const topicStarts = new Map<string, { started: number; finished: number }>();
  for (const s of mature) {
    for (const t of new Set(s.book.topics ?? [])) {
      if (!topicStarts.has(t)) topicStarts.set(t, { started: 0, finished: 0 });
      const c = topicStarts.get(t)!;
      c.started++;
      if (s.days != null) c.finished++;
    }
  }
  const topicFinish = [...topicStarts.entries()]
    .filter(([, c]) => c.started >= MIN_TOPIC_STARTED)
    .map(([topic, c]) => ({ topic, ...c, rate: pct(c.finished, c.started) }))
    .sort((a, b) => a.rate - b.rate || b.started - a.started);

  const sourceRatings = new Map<string, number[]>();
  for (const s of rated) {
    const src = (s.book.source ?? "").trim();
    if (!src) continue;
    if (!sourceRatings.has(src)) sourceRatings.set(src, []);
    sourceRatings.get(src)!.push(s.book.rating as number);
  }
  const sources = [...sourceRatings.entries()]
    .filter(([, v]) => v.length >= MIN_SOURCE_RATED)
    .map(([source, v]) => ({ source, rated: v.length, avg: Math.round(mean(v) * 100) / 100 }))
    .sort((a, b) => b.avg - a.avg);

  const daysByRating = [1, 2, 3, 4, 5]
    .map(rating => {
      const group = rated.filter(s => s.book.rating === rating);
      return { rating, books: group.length, medianDays: median(group.map(s => (s.days as number) + 1)) ?? 0 };
    })
    .filter(g => g.books >= 5);

  // --- The log -------------------------------------------------------------

  const byId = new Map(allBooks.map(b => [b.id, b]));
  const logs = allLogs
    .map(l => {
      const t = new Date(l.created_at);
      const shifted = new Date(t.getTime() - DAY_STARTS_AT_HOUR * 3600000);
      return { ...l, pages: Math.max(0, l.pages_read || 0), t, ms: t.getTime(), hour: t.getHours(), day: dayOfLocal(shifted) };
    })
    .filter(l => !Number.isNaN(l.ms))
    .sort((a, b) => a.ms - b.ms);

  let when: Insights["when"] = null;
  let speed: Insights["speed"] = null;

  if (logs.length >= 30) {
    const totalPages = logs.reduce((n, l) => n + l.pages, 0);
    const dayPages = new Map<number, number>();
    const dayBooks = new Map<number, Set<string>>();
    for (const l of logs) {
      dayPages.set(l.day, (dayPages.get(l.day) ?? 0) + l.pages);
      if (!dayBooks.has(l.day)) dayBooks.set(l.day, new Set());
      dayBooks.get(l.day)!.add(l.book_id);
    }
    const firstDay = logs[0].day;
    // "Today" on the same 4am clock, so an entry at 1am isn't dated tomorrow.
    const lastDay = Math.max(dayOfLocal(new Date(now.getTime() - DAY_STARTS_AT_HOUR * 3600000)), logs[logs.length - 1].day);
    const totalDays = lastDay - firstDay + 1;

    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, pages: 0, logs: 0 }));
    for (const l of logs) { hours[l.hour].pages += l.pages; hours[l.hour].logs++; }
    const share = (from: number, to: number) => {
      let p = 0;
      for (let h = from; h !== to; h = (h + 1) % 24) p += hours[h].pages;
      return pct(p, totalPages);
    };
    const windows = [
      { label: "Morning, 4am to noon", share: share(4, 12) },
      { label: "Afternoon, noon to 6pm", share: share(12, 18) },
      { label: "Evening, 6pm to 10pm", share: share(18, 22) },
      { label: "Late night, 10pm to 4am", share: share(22, 4) },
    ];

    const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const wd = names.map(name => ({ name, days: 0, active: 0, pages: [] as number[] }));
    for (let d = firstDay; d <= lastDay; d++) {
      const w = wd[dateOfDay(d).getDay()];
      w.days++;
      const p = dayPages.get(d);
      if (p != null) { w.active++; w.pages.push(p); }
    }
    // Monday first: the working week is the unit the pattern follows.
    const weekdays = [1, 2, 3, 4, 5, 6, 0].map(i => ({
      name: wd[i].name,
      days: wd[i].days,
      active: wd[i].active,
      share: pct(wd[i].active, wd[i].days),
      typicalPages: Math.round(median(wd[i].pages) ?? 0),
    }));

    const weekStart = (d: number) => d - dateOfDay(d).getDay();
    const weeks: Array<{ start: Date; pages: number; partial: boolean }> = [];
    for (let w = weekStart(firstDay); w <= lastDay; w += 7) {
      let p = 0;
      for (let d = w; d < w + 7; d++) p += dayPages.get(d) ?? 0;
      weeks.push({ start: dateOfDay(w), pages: p, partial: w < firstDay || w + 6 > lastDay });
    }
    const fullWeeks = weeks.filter(w => !w.partial).map(w => w.pages);

    const active = [...dayPages.keys()].sort((a, b) => a - b);
    let longestStreak = 1, run = 1, longestGap = 0;
    for (let i = 1; i < active.length; i++) {
      const gap = active[i] - active[i - 1];
      run = gap === 1 ? run + 1 : 1;
      if (run > longestStreak) longestStreak = run;
      if (gap - 1 > longestGap) longestGap = gap - 1;
    }
    // A streak is still alive if the last entry was today or yesterday.
    const currentStreak = lastDay - active[active.length - 1] <= 1 ? run : 0;

    when = {
      logs: logs.length,
      pages: totalPages,
      firstDay: dateOfDay(firstDay),
      totalDays,
      readingDays: active.length,
      hours,
      windows,
      weekdays,
      weeks,
      medianWeek: fullWeeks.length >= 4 ? Math.round(median(fullWeeks) as number) : null,
      longestStreak,
      currentStreak,
      longestGap,
    };

    // --- Speed -------------------------------------------------------------
    // Same rule as readingPace.ts: two consecutive entries on one book, 1 to 90
    // minutes apart, give pages and the minutes they took.

    const perBook = new Map<string, typeof logs>();
    for (const l of logs) {
      if (!perBook.has(l.book_id)) perBook.set(l.book_id, []);
      perBook.get(l.book_id)!.push(l);
    }
    interface Pair { bookId: string; hour: number; minutes: number; pages: number }
    const pairs: Pair[] = [];
    for (const [bookId, list] of perBook) {
      for (let i = 1; i < list.length; i++) {
        const minutes = (list[i].ms - list[i - 1].ms) / 60000;
        if (minutes < MIN_PAIR_MINUTES || minutes > MAX_PAIR_MINUTES || list[i].pages <= 0) continue;
        pairs.push({ bookId, hour: list[i].hour, minutes, pages: list[i].pages });
      }
    }
    const rate = (ps: Pair[]) => {
      const m = ps.reduce((n, p) => n + p.minutes, 0);
      return m > 0 ? Math.round((60 * ps.reduce((n, p) => n + p.pages, 0)) / m) : 0;
    };

    if (pairs.length >= 20) {
      const bandOf = (h: number) => (h >= 4 && h < 12 ? 0 : h >= 12 && h < 18 ? 1 : h >= 18 && h < 22 ? 2 : 3);
      const bandNames = ["Morning", "Afternoon", "Evening", "Late night"];
      const bands = bandNames
        .map((label, i) => {
          const ps = pairs.filter(p => bandOf(p.hour) === i);
          return { label, pagesPerHour: rate(ps), pairs: ps.length };
        })
        .filter(b => b.pairs >= MIN_PAIRS_FOR_BAND);

      // A book joins a group only with three timed stretches behind it, so one
      // odd evening can't speak for the whole book.
      const timedBooks = [...perBook.keys()]
        .map(id => ({ book: byId.get(id), pairs: pairs.filter(p => p.bookId === id) }))
        .filter(x => x.book && x.pairs.length >= 3) as Array<{ book: InsightBook; pairs: Pair[] }>;
      const grouped = (defs: Array<[string, (b: InsightBook) => boolean]>) =>
        defs
          .map(([label, test]) => {
            const g = timedBooks.filter(x => test(x.book));
            return { label, pagesPerHour: rate(g.flatMap(x => x.pairs)), books: g.length };
          })
          .filter(g => g.books >= MIN_BOOKS_FOR_PACE_GROUP);
      const byRating = grouped([
        ["Rated 4 or 5", b => (b.rating ?? 0) >= 4],
        ["Rated 3", b => b.rating === 3],
        ["Rated 1 or 2", b => b.rating === 1 || b.rating === 2],
      ]);
      const byDensity = grouped([
        ["Easy", b => b.density === "easy"],
        ["Moderate", b => b.density === "moderate"],
        ["Hard", b => b.density === "hard"],
        ["Technical", b => b.density === "technical"],
        ["Dense", b => b.density === "dense"],
      ]);

      // A sitting: entries with no more than 90 minutes between them, whatever
      // the book.
      const sittings: Array<typeof logs> = [];
      for (const l of logs) {
        const cur = sittings[sittings.length - 1];
        if (cur && (l.ms - cur[cur.length - 1].ms) / 60000 <= SITTING_GAP_MINUTES) cur.push(l);
        else sittings.push([l]);
      }
      const timed = sittings.filter(s => s.length > 1).map(s => (s[s.length - 1].ms - s[0].ms) / 60000);

      // Where in the book each entry fell, by fifths.
      const fifths: number[][] = [[], [], [], [], []];
      for (const l of logs) {
        const b = byId.get(l.book_id);
        if (!b || (b.reading_mode ?? "linear") !== "linear" || l.pages <= 0) continue;
        const total = itemPages(b);
        if (!total) continue;
        const frac = (l.current_page - (b.start_page ?? 1) + 1) / total;
        if (frac < 0 || frac > 1.05) continue;
        fifths[Math.min(4, Math.floor(frac * 5))].push(l.pages);
      }
      const kick = fifths.every(f => f.length >= 15)
        ? ["First fifth", "Second", "Third", "Fourth", "Last fifth"].map((label, i) => ({
            label,
            medianPages: Math.round(median(fifths[i]) as number),
            logs: fifths[i].length,
          }))
        : null;

      const one: number[] = [], several: number[] = [];
      for (const [d, set] of dayBooks) (set.size === 1 ? one : several).push(dayPages.get(d) ?? 0);

      speed = {
        pagesPerHour: rate(pairs),
        pairs: pairs.length,
        hours: Math.round(pairs.reduce((n, p) => n + p.minutes, 0) / 60),
        bands,
        byRating,
        byDensity,
        sitting: {
          count: sittings.length,
          medianPages: Math.round(median(sittings.map(s => s.reduce((n, l) => n + l.pages, 0))) ?? 0),
          medianMinutes: timed.length >= 10 ? Math.round(median(timed) as number) : null,
          perDay: Math.round((sittings.length / active.length) * 10) / 10,
        },
        kick,
        focus: one.length >= 10 && several.length >= 10
          ? {
              oneBookDays: one.length,
              onePages: Math.round(median(one) as number),
              severalDays: several.length,
              severalPages: Math.round(median(several) as number),
            }
          : null,
      };
    }
  }

  return {
    finishing: {
      started: started.length,
      finished: finishedOnes.length,
      since: started.length ? Math.min(...started.map(s => yearOf(s.book.start_date as string))) : null,
      medianDays: spans.length ? Math.round(median(spans) as number) : null,
      p75Days: spans.length ? spans[Math.floor(spans.length * 0.75)] : null,
      curve,
      pile,
      years,
      yearsStartedMore: years.filter(y => y.started > y.finished).length,
      byLength,
      stall,
    },
    liking: {
      rated: rated.length,
      average: Math.round(mean(rated.map(s => s.book.rating as number)) * 100) / 100,
      years: likingYears, shift, topics, topicFinish,
      sources,
      daysByRating,
    },
    when,
    speed,
  };
}
