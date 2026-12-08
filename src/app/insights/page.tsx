"use client";

export const dynamic = "force-dynamic";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { api } from "@/lib/api-client";
import type { Book, ReadingUpdate } from "@/types/book";
import { AppNav } from "@/components/AppNav";
import { computeInsights, DAY_STARTS_AT_HOUR } from "@/lib/insights";
import { Columns, Curve, Rows, Figure, Numbers, type Column } from "./charts";

/**
 * Insights: what the library's own records say about how it gets read.
 *
 * Stats counts things. This page is for the sentences those counts add up to,
 * so every card leads with a finding in words and puts the chart underneath as
 * the evidence. The sentences are assembled from the live figures — none of
 * them is written in — and a card whose group is too small to support one
 * doesn't appear. All the arithmetic is in lib/insights.ts.
 */

const list = (xs: string[]) =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
const round = (n: number) => Math.round(n);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const withPages = (label: string) => (/pages/.test(label) ? label.toLowerCase() : `${label.toLowerCase()} pages`);
const hourName = (h: number) => (h === 0 ? "12am" : h === 12 ? "noon" : h < 12 ? `${h}am` : `${h - 12}pm`);

const CURVE_TICK: Record<number, string> = {
  0: "Start", 7: "1 wk", 14: "2 wks", 30: "1 mo", 60: "2 mo", 90: "3 mo", 180: "6 mo", 365: "1 yr", 730: "2 yrs",
};
const CURVE_WHEN: Record<number, string> = {
  0: "on the day it's started", 7: "after a week", 14: "after two weeks", 30: "after a month", 60: "after two months",
  90: "after three months", 180: "after six months", 365: "after a year", 730: "after two years",
};
const WINDOW_PHRASE = ["between 4am and noon", "between noon and 6pm", "between 6pm and 10pm", "between 10pm and 4am"];

function Card({ finding, detail, basis, children }: { finding: string; detail?: ReactNode; basis?: ReactNode; children?: ReactNode }) {
  return (
    <section className="rounded-xl border border-border-custom bg-surface p-4 sm:p-5">
      <h3 className="text-base font-semibold leading-snug text-foreground">{finding}</h3>
      {detail && <p className="mt-1.5 text-sm leading-relaxed text-muted">{detail}</p>}
      {children && <div className="mt-5">{children}</div>}
      {basis && <p className="mt-3 text-xs leading-relaxed text-muted-2">{basis}</p>}
    </section>
  );
}

function Group({ id, title, sub, children }: { id: string; title: string; sub: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      <p className="mb-3 text-sm text-muted">{sub}</p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{children}</div>
    </section>
  );
}

const Wide = ({ children }: { children: ReactNode }) => <div className="lg:col-span-2">{children}</div>;
const B = ({ children }: { children: ReactNode }) => <span className="font-medium text-foreground">{children}</span>;

export default function InsightsPage() {
  const [books, setBooks] = useState<Book[] | null>(null);
  const [logs, setLogs] = useState<ReadingUpdate[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let ignore = false;
    Promise.all([api.books.list(), api.readingUpdates.list()])
      .then(([b, u]) => {
        if (ignore) return;
        setBooks(b || []);
        setLogs(u || []);
      })
      .catch(err => {
        console.error("Error loading insights:", err);
        if (!ignore) setFailed(true);
      });
    return () => { ignore = true; };
  }, []);

  const ins = useMemo(() => (books && logs ? computeInsights(books, logs) : null), [books, logs]);

  const shell = (body: ReactNode) => (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-border-custom bg-background/80 backdrop-blur-md">
        <div className="flex w-full items-center gap-3 px-4 py-3">
          <AppNav />
          <h1 className="min-w-0 flex-1 truncate text-xl font-bold tracking-tight">Insights</h1>
        </div>
      </header>
      <main className="mx-auto w-full max-w-screen-lg flex-1 space-y-10 px-4 py-6">{body}</main>
    </div>
  );

  if (failed) return shell(<p className="py-24 text-center text-sm text-muted">The library couldn&apos;t be loaded. Try again in a moment.</p>);
  if (!ins) {
    return shell(
      <div className="flex items-center justify-center py-32">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-custom border-t-emerald-500" />
      </div>
    );
  }

  const f = ins.finishing, l = ins.liking, w = ins.when, s = ins.speed;
  const thisYear = new Date().getFullYear();
  const at = (day: number) => f.curve.find(c => c.day === day);

  // --- Finishing: the sentences --------------------------------------------

  const c0 = at(0), c90 = at(90);
  const curveFinding = c90 ? `A book still unfinished after three months has a ${c90.chance}% chance of ever being finished.` : null;
  const laterOdds = [30, 180, 365]
    .map(at)
    .filter((c): c is NonNullable<typeof c> => !!c)
    .map(c => `${c.chance}% ${CURVE_WHEN[c.day]}`);

  const pileFinding = f.pile
    ? `You have ${f.pile.open} books open. Going by that record, about ${f.pile.expected} of them will be finished.`
    : null;

  const yearsFinding =
    f.years.length >= 3
      ? f.yearsStartedMore === f.years.length
        ? `You have started more books than you finished in each of the last ${f.years.length} years.`
        : `You started more books than you finished in ${f.yearsStartedMore} of the last ${f.years.length} years.`
      : null;
  const lastFull = f.years.find(y => y.year === thisYear - 1);

  const shortest = f.byLength[0], longest = f.byLength[f.byLength.length - 1];
  const lengthFinding =
    f.byLength.length >= 3
      ? `You finish ${shortest.rate}% of books ${withPages(shortest.label)}, and ${longest.rate}% of books ${withPages(longest.label)}.`
      : null;

  const stallFinding = f.stall ? `${f.stall.underFifth}% of your open books were put down in the first fifth.` : null;
  const pastHalf = f.stall ? f.stall.deciles.slice(5).reduce((a, b) => a + b, 0) : 0;

  // --- Ratings ---------------------------------------------------------------

  const sh = l.shift;
  const earlierPct = sh ? round((100 * sh.earlierHigh) / sh.earlierBooks) : 0;
  const recentPct = sh ? round((100 * sh.recentHigh) / sh.recentBooks) : 0;
  const hitFinding = sh
    ? Math.abs(earlierPct - recentPct) < 5
      ? `Your hit rate has held steady: about ${recentPct}% of the books you finish get a 4 or 5.`
      : `Before ${sh.recentFrom} you rated ${earlierPct}% of your books 4 or 5. Since then, ${recentPct}%.`
    : null;
  const bestYear = l.years.length ? [...l.years].sort((a, b) => b.high - a.high)[0] : null;

  const half = Math.min(6, Math.floor(l.topics.length / 2));
  const topTopics = l.topics.slice(0, half);
  const bottomTopics = l.topics.slice(-half).reverse();
  const topicFinding =
    half >= 3
      ? `${list(topTopics.slice(0, 3).map(t => t.topic))} are your best-rated subjects. ${bottomTopics[0].topic} is the lowest.`
      : null;

  const fhalf = Math.min(6, Math.floor(l.topicFinish.length / 2));
  const leastFinished = l.topicFinish.slice(0, fhalf);
  const mostFinished = l.topicFinish.slice(-fhalf).reverse();
  const topicFinishFinding =
    fhalf >= 3
      ? `Books on ${list(mostFinished.slice(0, 3).map(t => t.topic))} nearly always get finished. Books on ${list(leastFinished.slice(0, 2).map(t => t.topic))}, about ${round((leastFinished[0].rate + leastFinished[1].rate) / 2)}% of the time.`
      : null;

  const sourceFinding =
    l.sources.length >= 3
      ? `Books from ${l.sources[0].source} have rated best (${l.sources[0].avg.toFixed(1)} on average), and from ${l.sources[l.sources.length - 1].source} worst (${l.sources[l.sources.length - 1].avg.toFixed(1)}).`
      : null;

  const d5 = l.daysByRating.find(d => d.rating === 5), d1 = l.daysByRating.find(d => d.rating === 1);
  const daysFinding =
    l.daysByRating.length >= 3
      ? d5 && d1
        ? `Your five-star books took a median ${round(d5.medianDays)} days to read. One-star books took ${round(d1.medianDays)}.`
        : "How long a book takes you, by the rating you gave it."
      : null;

  // --- When ------------------------------------------------------------------

  const ranked = w ? w.windows.map((x, i) => ({ ...x, phrase: WINDOW_PHRASE[i] })).sort((a, b) => b.share - a.share) : [];
  const hoursFinding = w ? `${ranked[0].share}% of your pages are read ${ranked[0].phrase}, and ${ranked[1].share}% ${ranked[1].phrase}.` : null;

  let weekdayFinding: string | null = null, bigDay: { name: string; typicalPages: number } | null = null;
  if (w) {
    const byShare = [...w.weekdays].sort((a, b) => b.share - a.share);
    const group = w.weekdays.filter(d => d.share >= byShare[0].share - 8);
    const low = byShare[byShare.length - 1];
    const pooled = round((100 * group.reduce((n, d) => n + d.active, 0)) / group.reduce((n, d) => n + d.days, 0));
    weekdayFinding =
      group.length === 7
        ? `You read about as often on every day of the week: ${pooled}% of days.`
        : `You read on ${pooled}% of ${list(group.map(d => `${d.name}s`))}, and ${low.share}% of ${low.name}s.`;
    bigDay = [...w.weekdays].filter(d => d.active >= 5).sort((a, b) => b.typicalPages - a.typicalPages)[0] ?? null;
  }

  const fullWeeks = w ? w.weeks.filter(x => !x.partial).map(x => x.pages) : [];
  const weeksFinding =
    w && w.medianWeek != null
      ? `A typical week is ${w.medianWeek} pages, but weeks have run from ${Math.min(...fullWeeks)} to ${Math.max(...fullWeeks)}.`
      : null;

  // --- Speed -----------------------------------------------------------------

  const liked = s?.byRating.find(g => g.label === "Rated 4 or 5");
  const disliked = s?.byRating.find(g => g.label === "Rated 1 or 2");
  const paceByRatingFinding =
    liked && disliked
      ? liked.pagesPerHour < disliked.pagesPerHour * 0.8
        ? `You read the books you rate 4 or 5 at ${liked.pagesPerHour} pages an hour, and the ones you rate 1 or 2 at ${disliked.pagesPerHour}.`
        : `You read books at much the same speed whatever you end up rating them.`
      : null;
  const kickFirst = s?.kick?.[0], kickLast = s?.kick?.[4];
  const kickFinding =
    kickFirst && kickLast
      ? kickLast.medianPages >= kickFirst.medianPages * 1.25
        ? `You speed up as a book ends: a typical ${kickLast.medianPages} pages an entry in the last fifth, ${kickFirst.medianPages} in the first.`
        : "Your pace through a book is steady from the first page to the last."
      : null;
  const focusFinding = s?.focus
    ? `Days with more than one book are your biggest: a typical ${s.focus.severalPages} pages, against ${s.focus.onePages} on one-book days.`
    : null;

  const shortVersion = [curveFinding, pileFinding, hitFinding, weekdayFinding, paceByRatingFinding].filter(
    (x): x is string => !!x
  );

  // --- Chart data ------------------------------------------------------------

  const hourOrder = Array.from({ length: 24 }, (_, i) => (i + DAY_STARTS_AT_HOUR) % 24);
  const hourColumns: Column[] = w
    ? hourOrder.map(h => ({
        label: hourName(h),
        values: [w.hours[h].pages],
        tick: h % 3 === 0 ? hourName(h) : null,
        tip: (
          <>
            <B>{w.hours[h].pages.toLocaleString()} pages</B> · {hourName(h)} to {hourName((h + 1) % 24)} · {w.hours[h].logs} entries
          </>
        ),
      }))
    : [];

  const weekColumns: Column[] = w
    ? w.weeks.map((wk, i) => {
        // Name a month under the week its first day falls in, and the opening
        // week unless the very next one is about to name a new month.
        const end = new Date(wk.start.getFullYear(), wk.start.getMonth(), wk.start.getDate() + 6);
        const next = w.weeks[i + 1];
        const turnsOver = end.getMonth() !== wk.start.getMonth() || wk.start.getDate() === 1;
        const newMonth = i === 0 ? turnsOver || !next || next.start.getMonth() === wk.start.getMonth() : turnsOver;
        const monthShown = wk.start.getDate() === 1 ? wk.start.getMonth() : end.getMonth();
        return {
          label: wk.start.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
          values: [wk.pages],
          tick: newMonth ? MONTHS[turnsOver ? monthShown : wk.start.getMonth()] : null,
          muted: wk.partial,
          tip: (
            <>
              <B>{wk.pages} pages</B> · week of {wk.start.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              {wk.partial ? " (part week)" : ""}
            </>
          ),
        };
      })
    : [];

  return shell(
    <>
      <div>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          What your own records say about how you read
          {f.since ? `: ${f.started} books with a start date going back to ${f.since}` : ""}
          {w ? `, and ${w.logs.toLocaleString()} log entries since ${w.firstDay.toLocaleDateString("en-US", { month: "long", year: "numeric" })}` : ""}.
          Everything here is recalculated each time you open the page.
        </p>
        {shortVersion.length >= 2 && (
          <div className="mt-4 rounded-xl border border-border-custom bg-surface p-4 sm:p-5">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-2">The short version</p>
            <ul className="space-y-1.5 text-sm leading-relaxed text-foreground">
              {shortVersion.map(x => (
                <li key={x} className="flex gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-viz" />
                  <span>{x}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------------ */}
      <Group id="finishing" title="What gets finished" sub={`From the start and finish dates on ${f.started} books.`}>
        {curveFinding && c0 && (
          <Wide>
            <Card
              finding={curveFinding}
              detail={
                <>
                  You finish {c0.chance}% of the books you start, and half of those within {f.medianDays} days. A book that
                  outlasts that is on a falling curve{laterOdds.length ? `: ${list(laterOdds)}` : ""}.
                </>
              }
              basis={`Each point counts the books still unfinished at that age, and how many of them were finished at any time since. Only books that have had at least a further year are counted.`}
            >
              <Curve
                data={f.curve.map(c => ({
                  tick: CURVE_TICK[c.day],
                  value: c.chance,
                  mark: [0, 30, 90, 365].includes(c.day) || c === f.curve[f.curve.length - 1] ? `${c.chance}%` : null,
                  tip: (
                    <>
                      <B>{c.chance}%</B> · {c.finished} of {c.cohort} books still open {CURVE_WHEN[c.day]}
                    </>
                  ),
                }))}
              />
              <Numbers
                head={["Still open", "Books", "Later finished", "Chance"]}
                rows={f.curve.map(c => [CURVE_WHEN[c.day], c.cohort, c.finished, `${c.chance}%`])}
              />
            </Card>
          </Wide>
        )}

        {pileFinding && f.pile && (
          <Card
            finding={pileFinding}
            detail={
              <>
                {f.pile.reading} are marked reading and {f.pile.paused} are set aside. Each one is given the odds that books
                of its age have had before. It is a record, not a verdict:{" "}
                <Link href="/finish" className="text-emerald-500 hover:text-emerald-400">Finish</Link> lists them by what is left.
              </>
            }
            basis={f.pile.undated > 0 ? `${f.pile.undated} open books have no start date and are left out.` : undefined}
          >
            <p className="mb-2 text-xs text-muted">Open books, by how long ago they were started</p>
            <Rows
              tone="dim"
              max={Math.max(...f.pile.bands.map(b => b.books))}
              rows={f.pile.bands.map(b => ({
                label: b.label,
                value: b.books,
                figure: String(b.books),
                note: `about ${b.expected < 1 ? b.expected.toFixed(1) : round(b.expected)} finished`,
              }))}
            />
          </Card>
        )}

        {yearsFinding && (
          <Card
            finding={yearsFinding}
            detail={
              lastFull ? (
                <>In {lastFull.year} you started {lastFull.started} and finished {lastFull.finished}. The difference is what the open pile is made of.</>
              ) : undefined
            }
          >
            <Columns
              series={[{ name: "Started", tone: "dim" }, { name: "Finished", tone: "accent" }]}
              data={f.years.map(y => ({
                label: String(y.year),
                values: [y.started, y.finished],
                tick: String(y.year),
                tip: (
                  <>
                    <B>{y.year}{y.year === thisYear ? " so far" : ""}</B> · {y.started} started · {y.finished} finished
                  </>
                ),
              }))}
            />
            <Numbers head={["Year", "Started", "Finished"]} rows={f.years.map(y => [y.year, y.started, y.finished])} />
          </Card>
        )}

        {lengthFinding && (
          <Card
            finding={lengthFinding}
            basis="Share of books finished, among those started at least a year ago."
          >
            <Rows
              track
              max={100}
              rows={f.byLength.map(g => ({ label: g.label, value: g.rate, figure: `${g.rate}%`, note: `${g.finished} of ${g.started}` }))}
            />
          </Card>
        )}

        {stallFinding && f.stall && (
          <Card
            finding={stallFinding}
            detail={
              <>
                The typical open book is {f.stall.medianPercent}% read. Only {pastHalf} of {f.stall.books} stalled past the
                halfway mark.
              </>
            }
          >
            <Columns
              series={[{ name: "Open books", tone: "accent" }]}
              data={f.stall.deciles.map((n, i) => ({
                label: `${i * 10}–${i * 10 + 10}%`,
                values: [n],
                tick: i % 2 === 0 ? `${i * 10}%` : null,
                cap: i < 2 ? String(n) : null,
                tip: (
                  <>
                    <B>{n} books</B> · stopped {i * 10}–{i * 10 + 10}% of the way through
                  </>
                ),
              }))}
            />
            <Numbers head={["How far in", "Open books"]} rows={f.stall.deciles.map((n, i) => [`${i * 10}–${i * 10 + 10}%`, n])} />
          </Card>
        )}
      </Group>

      {/* ------------------------------------------------------------------ */}
      {l.rated >= 20 && (
        <Group id="ratings" title="What was worth it" sub={`From your ratings on ${l.rated} finished books. The average is ${l.average.toFixed(1)} out of 5.`}>
          {hitFinding && (
            <Wide>
              <Card
                finding={hitFinding}
                detail={
                  bestYear ? (
                    <>
                      {bestYear.year} had the most books you rated 4 or 5: {bestYear.high} of the {bestYear.rated} you finished,
                      alongside {bestYear.low} rated 1 or 2.
                      {recentPct < earlierPct - 5 && " Reading more has found you more good books, and a larger share of ones that weren't."}
                    </>
                  ) : undefined
                }
              >
                <Columns
                  stacked
                  series={[{ name: "Rated 4 or 5", tone: "accent" }, { name: "Rated 3 or lower", tone: "dim" }]}
                  data={l.years.map(y => ({
                    label: String(y.year),
                    values: [y.high, y.rated - y.high],
                    tick: String(y.year),
                    cap: `${round((100 * y.high) / y.rated)}%`,
                    tip: (
                      <>
                        <B>{y.year}{y.year === thisYear ? " so far" : ""}</B> · {y.high} of {y.rated} rated 4 or 5 · {y.low} rated 1 or 2
                      </>
                    ),
                  }))}
                />
                <Numbers
                  head={["Year", "Rated", "4 or 5", "Share", "1 or 2"]}
                  rows={l.years.map(y => [y.year, y.rated, y.high, `${round((100 * y.high) / y.rated)}%`, y.low])}
                />
              </Card>
            </Wide>
          )}

          {topicFinding && (
            <Card finding={topicFinding} basis="Average rating by your own topic tags, for subjects with at least 6 rated books.">
              <p className="mb-2 text-xs text-muted">Highest rated</p>
              <Rows max={5} rows={topTopics.map(t => ({ label: t.topic, value: t.avg, figure: t.avg.toFixed(1), note: `${t.rated} books` }))} />
              <p className="mb-2 mt-5 text-xs text-muted">Lowest rated</p>
              <Rows tone="dim" max={5} rows={bottomTopics.map(t => ({ label: t.topic, value: t.avg, figure: t.avg.toFixed(1), note: `${t.rated} books` }))} />
            </Card>
          )}

          {topicFinishFinding && (
            <Card finding={topicFinishFinding} basis="Share finished, among books started at least a year ago, for subjects with at least 8 of them.">
              <p className="mb-2 text-xs text-muted">Most often finished</p>
              <Rows track max={100} rows={mostFinished.map(t => ({ label: t.topic, value: t.rate, figure: `${t.rate}%`, note: `${t.finished} of ${t.started}` }))} />
              <p className="mb-2 mt-5 text-xs text-muted">Least often finished</p>
              <Rows track tone="dim" max={100} rows={leastFinished.map(t => ({ label: t.topic, value: t.rate, figure: `${t.rate}%`, note: `${t.finished} of ${t.started}` }))} />
            </Card>
          )}

          {sourceFinding && (
            <Card finding={sourceFinding} basis="Average rating by where the book came from, for sources with at least 5 rated books.">
              <Rows max={5} rows={l.sources.map(x => ({ label: x.source, value: x.avg, figure: x.avg.toFixed(1), note: `${x.rated} books` }))} />
            </Card>
          )}

          {daysFinding && (
            <Card finding={daysFinding} detail="Median days from the start date to the finish date. Quick is not the same as good.">
              <Columns
                series={[{ name: "Median days", tone: "accent" }]}
                data={l.daysByRating.map(d => ({
                  label: `${d.rating} stars`,
                  values: [d.medianDays],
                  tick: `${d.rating}★`,
                  cap: String(round(d.medianDays)),
                  tip: (
                    <>
                      <B>{d.medianDays} days</B> · median of {d.books} books rated {d.rating}
                    </>
                  ),
                }))}
              />
              <Numbers head={["Rating", "Books", "Median days"]} rows={l.daysByRating.map(d => [d.rating, d.books, d.medianDays])} />
            </Card>
          )}
        </Group>
      )}

      {/* ------------------------------------------------------------------ */}
      {w && (
        <Group
          id="when"
          title="When you read"
          sub={`From ${w.logs.toLocaleString()} log entries since ${w.firstDay.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}, in this device's time zone. A day runs 4am to 4am, so reading after midnight counts with the evening before.`}
        >
          {hoursFinding && (
            <Wide>
              <Card
                finding={hoursFinding}
                detail={<>The quietest stretch is {ranked[3].phrase}: {ranked[3].share}% of pages.</>}
              >
                <Columns series={[{ name: "Pages", tone: "accent" }]} data={hourColumns} />
                <Numbers head={["Hour", "Pages", "Entries"]} rows={hourOrder.map(h => [hourName(h), w.hours[h].pages, w.hours[h].logs])} />
              </Card>
            </Wide>
          )}

          {weekdayFinding && (
            <Card
              finding={weekdayFinding}
              detail={bigDay ? <>When you do read, {bigDay.name} is the biggest day: a typical {bigDay.typicalPages} pages.</> : undefined}
              basis="Share of each weekday with at least one entry."
            >
              <Columns
                unit="%"
                series={[{ name: "Days with reading", tone: "accent" }]}
                data={w.weekdays.map(d => ({
                  label: d.name,
                  values: [d.share],
                  tick: d.name.slice(0, 3),
                  cap: `${d.share}%`,
                  tip: (
                    <>
                      <B>{d.active} of {d.days} {d.name}s</B> · typically {d.typicalPages} pages
                    </>
                  ),
                }))}
              />
              <Numbers
                head={["Day", "Days", "With reading", "Share", "Typical pages"]}
                rows={w.weekdays.map(d => [d.name, d.days, d.active, `${d.share}%`, d.typicalPages])}
              />
            </Card>
          )}

          {weeksFinding && (
            <Card finding={weeksFinding}>
              <Columns
                series={[{ name: "Pages", tone: "accent" }]}
                data={weekColumns}
                rule={w.medianWeek != null ? { value: w.medianWeek, label: `typical week ${w.medianWeek}` } : undefined}
              />
              <div className="mt-4 grid grid-cols-2 gap-2">
                <Figure label="Days with reading" value={`${round((100 * w.readingDays) / w.totalDays)}%`} sub={`${w.readingDays} of ${w.totalDays}`} />
                <Figure label="Longest run" value={`${w.longestStreak} days`} sub={w.currentStreak > 0 ? `current run ${w.currentStreak}` : "no run going"} />
                <Figure label="Longest break" value={`${w.longestGap} days`} />
                <Figure label="Pages logged" value={w.pages.toLocaleString()} />
              </div>
            </Card>
          )}
        </Group>
      )}

      {/* ------------------------------------------------------------------ */}
      {s && (
        <Group
          id="speed"
          title="How fast you read"
          sub={`Timed from ${s.pairs} stretches where two entries on the same book were logged within 90 minutes of each other: ${s.hours} hours in all.`}
        >
          <Card
            finding={`You read about ${s.pagesPerHour} pages an hour.`}
            detail={
              s.bands.length >= 2 ? (
                <>Which book you pick up at which hour accounts for some of the difference between times of day.</>
              ) : undefined
            }
          >
            <div className="mb-5 grid grid-cols-2 gap-2">
              <Figure
                label="A typical sitting"
                value={`${s.sitting.medianPages} pages`}
                sub={s.sitting.medianMinutes != null ? `about ${s.sitting.medianMinutes} minutes` : undefined}
              />
              <Figure label="Sittings on a reading day" value={String(s.sitting.perDay)} sub={`${s.sitting.count} in all`} />
            </div>
            {s.bands.length >= 2 && (
              <>
                <p className="mb-2 text-xs text-muted">Pages an hour, by time of day</p>
                <Rows
                  max={Math.max(...s.bands.map(b => b.pagesPerHour))}
                  rows={s.bands.map(b => ({ label: b.label, value: b.pagesPerHour, figure: String(b.pagesPerHour), note: `${b.pairs} stretches` }))}
                />
              </>
            )}
          </Card>

          {paceByRatingFinding && (
            <Card
              finding={paceByRatingFinding}
              detail={liked && disliked && liked.pagesPerHour < disliked.pagesPerHour * 0.8 ? "Slow is not a sign that a book isn't working. For you it is closer to the opposite." : undefined}
              basis="Books with at least three timed stretches."
            >
              <p className="mb-2 text-xs text-muted">Pages an hour, by your rating</p>
              <Rows
                max={Math.max(...s.byRating.map(g => g.pagesPerHour))}
                rows={s.byRating.map(g => ({ label: g.label, value: g.pagesPerHour, figure: String(g.pagesPerHour), note: `${g.books} books` }))}
              />
              {s.byDensity.length >= 2 && (
                <>
                  <p className="mb-2 mt-5 text-xs text-muted">Pages an hour, by difficulty</p>
                  <Rows
                    tone="dim"
                    max={Math.max(...s.byDensity.map(g => g.pagesPerHour))}
                    rows={s.byDensity.map(g => ({ label: g.label, value: g.pagesPerHour, figure: String(g.pagesPerHour), note: `${g.books} books` }))}
                  />
                </>
              )}
            </Card>
          )}

          {kickFinding && s.kick && (
            <Card finding={kickFinding} basis="Typical pages in one log entry, by how far through the book it was made.">
              <Columns
                series={[{ name: "Pages an entry", tone: "accent" }]}
                height={140}
                data={s.kick.map(k => ({
                  label: k.label,
                  values: [k.medianPages],
                  tick: k.label.replace(" fifth", ""),
                  cap: String(k.medianPages),
                  tip: (
                    <>
                      <B>{k.medianPages} pages</B> · median of {k.logs} entries
                    </>
                  ),
                }))}
              />
            </Card>
          )}

          {focusFinding && s.focus && (
            <Card
              finding={focusFinding}
              detail="That doesn't show that switching helps. A long reading day simply leaves room for a second book."
            >
              <div className="grid grid-cols-2 gap-2">
                <Figure label="One book" value={`${s.focus.onePages} pages`} sub={`${s.focus.oneBookDays} days`} />
                <Figure label="Two or more" value={`${s.focus.severalPages} pages`} sub={`${s.focus.severalDays} days`} />
              </div>
            </Card>
          )}
        </Group>
      )}
    </>
  );
}
