"use client";

import { useEffect, useState, useRef, useCallback, useMemo } from "react";
import Link from "next/link";
import { BookMarks, marksDone } from "@/components/BookMarks";
import { addTopic as addTopicTo } from "@/lib/topics";
import { api, ApiError } from "@/lib/api-client";
import { observedPace, hoursLeft, formatHours, type TierStat } from "@/lib/readingPace";
import { GoalChips } from "@/components/GoalChips";
import { Book, BookNote, ReadingUpdate, Density, ReadingMode } from "@/types/book";
import { coverageOf, readableRange, describeIslands } from "@/lib/coverage";
import { enrichBook, searchBooks } from "@/lib/bookLookup";
import { coverSrc, safeCoverUrl } from "@/lib/coverUrl";
import { harvardSearch } from "@/lib/harvard";

interface BookDetailProps {
  book: Book;
  onClose: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
  recentSources?: string[];
}

const statusLabels: Record<Book["status"], string> = {
  not_read: "Not Read",
  reading: "Reading",
  paused: "Paused",
  read: "Read",
};

const densityLabels: Record<Density, string> = {
  easy: "Easy",
  moderate: "Moderate",
  hard: "Hard",
  technical: "Technical",
  dense: "Extremely dense",
};

const densityHints: Record<Density, string> = {
  easy: "Breezy — light reading, casual pace",
  moderate: "Steady — some effort but approachable",
  hard: "Demands focus — dense arguments or vocabulary",
  technical: "Complex / technical — specialist knowledge helps",
  dense: "Extremely dense — slow, deliberate reading required",
};

// Tailwind bg utilities per tier — cool → warm as difficulty rises
const densityStyles: Record<Density, string> = {
  easy: "bg-emerald-600",
  moderate: "bg-teal-600",
  hard: "bg-amber-600",
  technical: "bg-orange-600",
  dense: "bg-rose-700",
};

const CONFETTI_COLORS = ["#10b981", "#f59e0b", "#3b82f6", "#ef4444", "#a855f7", "#ec4899", "#06b6d4"];

function ConfettiOverlay() {
  const pieces = useRef(
    Array.from({ length: 60 }).map((_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 0.8,
      duration: 2 + Math.random() * 2,
      size: 6 + Math.random() * 8,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      rotation: Math.random() * 360,
      drift: ((Math.random() - 0.5) * 120).toFixed(0),
    }))
  ).current;

  return (
    <div className="fixed inset-0 z-[60] pointer-events-none overflow-hidden">
      <style>{pieces.map((p, i) =>
        `@keyframes cf-${i}{0%{opacity:1;transform:translateY(0) translateX(0) rotate(0deg)}100%{opacity:0;transform:translateY(100vh) translateX(${p.drift}px) rotate(720deg)}}`
      ).join("")}</style>
      {pieces.map((p, i) => (
        <div key={i} style={{
          position: "absolute", left: `${p.left}%`, top: "-10px",
          width: `${p.size}px`, height: `${p.size * 0.6}px`,
          backgroundColor: p.color, borderRadius: "2px",
          transform: `rotate(${p.rotation}deg)`,
          animation: `cf-${i} ${p.duration}s ease-in ${p.delay}s forwards`,
          opacity: 0,
        }} />
      ))}
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="text-6xl animate-bounce">🎉</div>
      </div>
    </div>
  );
}

export function BookDetail({ book, onClose, onUpdated, onDeleted, recentSources = [] }: BookDetailProps) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author);
  // coverUrl holds the *raw* external URL the user edits — never the proxy path.
  // Display uses `displayCoverSrc` below, which prefers a typed-in preview URL
  // but otherwise routes through /api/covers/[id] so the blob cache works.
  const [coverUrl, setCoverUrl] = useState(book.cover_url || "");
  const [pages, setPages] = useState(book.pages?.toString() || "");
  const [introPages, setIntroPages] = useState(book.intro_pages?.toString() || "0");
  const [startPage, setStartPage] = useState(book.start_page?.toString() || "1");
  const [endPage, setEndPage] = useState(book.end_page?.toString() || "");
  const [status, setStatus] = useState(book.status);
  const [rating, setRating] = useState(book.rating || 0);
  const [density, setDensity] = useState<Book["density"] | undefined>(book.density);
  // Out-of-order books (cookbooks, devotionals, reference) log page spans.
  const [readingMode, setReadingMode] = useState<ReadingMode>(
    (book.reading_mode as ReadingMode) || "linear"
  );
  const isRange = readingMode === "range";
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const [startDate, setStartDate] = useState(book.start_date || "");
  const [completeDate, setCompleteDate] = useState(book.complete_date || "");
  const [source, setSource] = useState(book.source || "");
  const [volume, setVolume] = useState(book.volume || "");
  const [lcc, setLcc] = useState(book.lcc || "");
  const [ddc, setDdc] = useState(book.ddc || "");
  const [editTopics, setEditTopics] = useState<string[]>(book.topics || []);
  const [topicInput, setTopicInput] = useState("");
  const [autoTopics, setAutoTopics] = useState<string[]>(book.auto_topics || []);
  const [favorite, setFavorite] = useState(book.favorite || false);
  const [showSourceSuggestions, setShowSourceSuggestions] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [refreshing, setRefreshing] = useState(false);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [updates, setUpdates] = useState<ReadingUpdate[]>([]);
  const [quoteCount, setQuoteCount] = useState(0);
  const [note, setNote] = useState<BookNote | null>(null);
  useEffect(() => {
    let ignore = false;
    api.quotes.list(book.id).then(q => { if (!ignore) setQuoteCount(q.length); }).catch(() => {});
    api.notes.forBook(book.id).then(n => { if (!ignore) setNote(n); }).catch(() => {});
    return () => { ignore = true; };
  }, [book.id]);
  // Library-wide pace-per-density calibration, used only to estimate books that
  // have no timed reading of their own yet.
  const [paceTiers, setPaceTiers] = useState<Record<string, TierStat> | null>(null);
  const [showAddUpdate, setShowAddUpdate] = useState(false);
  const [currentPage, setCurrentPage] = useState("");
  const [updateNotes, setUpdateNotes] = useState("");

  const [showCoverSearch, setShowCoverSearch] = useState(false);
  const [coverOptions, setCoverOptions] = useState<string[]>([]);
  const [coverSearchLoading, setCoverSearchLoading] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);

  // What to actually render in the <img>. If the user has typed a new URL that
  // differs from what's saved on the book, show that URL directly so they get an
  // immediate preview. Otherwise route through the proxy (which lazy-caches and
  // serves the blob) using a fingerprinted URL for cache busting.
  const displayCoverSrc = (() => {
    const typed = coverUrl.trim();
    const saved = (book.cover_url || "").trim();
    if (typed && typed !== saved) return safeCoverUrl(typed);
    return coverSrc(book);
  })();

  useEffect(() => {
    loadUpdates();
  }, [book.id]);

  const loadUpdates = async () => {
    try {
      const data = await api.readingUpdates.list(book.id);
      setUpdates(data);
    } catch (error) {
      console.error("Error loading updates:", error);
    }
  };

  // Tier calibration is only consulted when this book has no measured rate, so
  // a failure here just means no estimate is offered — never a wrong one.
  useEffect(() => {
    let ignore = false;
    api.readingPace.get()
      .then(r => { if (!ignore) setPaceTiers(r.tiers); })
      .catch(() => {});
    return () => { ignore = true; };
  }, []);

  const computedReadingPages = (() => {
    const ep = parseInt(endPage) || 0;
    const sp = parseInt(startPage) || 1;
    const ip = parseInt(introPages) || 0;
    return ep > 0 ? ep - sp + 1 + ip : null;
  })();

  // Auto-update total pages when intro/start/end change
  const recalcPages = (ip: string, sp: string, ep: string) => {
    const epNum = parseInt(ep) || 0;
    const spNum = parseInt(sp) || 1;
    const ipNum = parseInt(ip) || 0;
    if (epNum > 0) {
      setPages((epNum - spNum + 1 + ipNum).toString());
    }
  };

  // Refresh data from Open Library
  const handleRefresh = async () => {
    setRefreshing(true);
    const query = book.isbn || book.title;
    const found = await searchBooks(query, 1);
    if (found.length > 0) {
      const enriched = await enrichBook(found[0]);
      if (enriched.cover_url && !coverUrl) setCoverUrl(enriched.cover_url);
      if (enriched.lcc && !lcc) setLcc(enriched.lcc);
      if (enriched.ddc && !ddc) setDdc(enriched.ddc);
      if (enriched.pages && !pages) setPages(enriched.pages.toString());
      if (enriched.pages && !endPage) setEndPage(enriched.pages.toString());
      if (enriched.topics?.length && autoTopics.length === 0) setAutoTopics(enriched.topics);
      scheduleAutoSave();
    }
    setRefreshing(false);
  };

  // Duplicate this book
  const handleDuplicate = async () => {
    try {
      const duplicate = {
        title: `${book.title} (copy)`,
        author: book.author,
        isbn: book.isbn || undefined,
        cover_url: book.cover_url || undefined,
        description: book.description || undefined,
        status: "not_read" as const,
        rating: undefined,
        volume: book.volume || undefined,
        pages: book.pages || undefined,
        intro_pages: book.intro_pages || undefined,
        start_page: book.start_page || undefined,
        end_page: book.end_page || undefined,
        start_date: undefined,
        complete_date: undefined,
        source: book.source || undefined,
        lcc: book.lcc || undefined,
        ddc: book.ddc || undefined,
        topics: book.topics || undefined,
        auto_topics: book.auto_topics || undefined,
        favorite: false,
      };
      await api.books.create(duplicate);
      onUpdated();
      onClose();
    } catch (err) {
      console.error("Duplicate error:", err);
    }
  };

  // Ref always holds the latest field values so doSave can read them without re-creating
  const valuesRef = useRef({ title, author, coverUrl, pages, introPages, startPage, endPage, status, rating, density, startDate, completeDate, source, volume, lcc, ddc, editTopics, autoTopics, favorite, readingMode });
  valuesRef.current = { title, author, coverUrl, pages, introPages, startPage, endPage, status, rating, density, startDate, completeDate, source, volume, lcc, ddc, editTopics, autoTopics, favorite, readingMode };

  // Stable doSave — reads from ref, only depends on book.id.
  // Resolves true on success, false on failure, so callers that need to know
  // (the backdrop close) can act on it rather than assuming it worked.
  const doSave = useCallback(async (): Promise<boolean> => {
    const v = valuesRef.current;
    setSaveStatus("saving");
    try {
      await api.books.update(book.id, {
        title: v.title.trim(), author: v.author.trim(),
        cover_url: v.coverUrl.trim() || undefined,
        pages: v.pages ? parseInt(v.pages) : undefined,
        intro_pages: parseInt(v.introPages) || 0,
        start_page: parseInt(v.startPage) || 1,
        end_page: v.endPage ? parseInt(v.endPage) : undefined,
        status: v.status, rating: v.rating || undefined,
        // `density: null` clears the column server-side; Partial<Book> doesn't
        // model null, so cast the payload where the null lives.
        ...({ density: v.density ?? null } as Partial<Book>),
        start_date: v.startDate || undefined, complete_date: v.completeDate || undefined,
        source: v.source.trim() || undefined, volume: v.volume.trim() || undefined,
        lcc: v.lcc.trim() || undefined, ddc: v.ddc.trim() || undefined,
        topics: v.editTopics.length > 0 ? v.editTopics : undefined,
        auto_topics: v.autoTopics.length > 0 ? v.autoTopics : undefined,
        favorite: v.favorite,
        reading_mode: v.readingMode,
      });
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus("idle"), 1500);
      // Tell the parent the list is stale so the main shelf re-fetches and
      // re-renders covers (in particular, picks up a swapped cover_url).
      onUpdated();
      return true;
    } catch (error) {
      // "idle" is what the UI shows when nothing has happened, so reporting a
      // failed save that way made a lost write indistinguishable from a
      // never-attempted one. The edits are still in local state here, so the
      // user can retry — but only if we tell them.
      console.error("Save error:", error);
      setSaveStatus("error");
      return false;
    }
  }, [book.id, onUpdated]);

  // Stable scheduleAutoSave — call from onChange handlers
  const scheduleAutoSave = useCallback(() => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(doSave, 1200);
  }, [doSave]);

  const handleStatusChange = (newStatus: Book["status"]) => {
    setStatus(newStatus);
    // Pausing and resuming both preserve start_date and current_page — the
    // whole point is that the book keeps its place. Only "reading" stamps a
    // start date (and only the first time), and only "read" stamps completion.
    if (newStatus === "reading" && !startDate) setStartDate(new Date().toISOString().split("T")[0]);
    if (newStatus === "read" && !completeDate) setCompleteDate(new Date().toISOString().split("T")[0]);
    scheduleAutoSave();
  };

  // Coverage for range books: the union of logged spans, not their sum. See
  // src/lib/coverage.ts for why that distinction matters.
  const coverage = useMemo(() => {
    if (!isRange) return null;
    const spans = updates
      .filter(u => u.range_start != null)
      .map(u => ({ start: u.range_start as number, end: u.current_page }));
    return coverageOf(spans, readableRange(book));
  }, [isRange, updates, book]);

  const handleRangeAdd = async () => {
    const s = parseInt(rangeStart, 10);
    const e = parseInt(rangeEnd, 10);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return;
    try {
      await api.readingUpdates.create({
        book_id: book.id,
        range_start: s,
        current_page: e,
        pages_read: e - s + 1,
        notes: updateNotes.trim() || undefined,
      });
      // A range book's status still moves to 'reading' on its first log, but
      // it is never auto-completed — "every page touched" is where a devotional
      // starts its second year, not where it gets filed away.
      if (status === "not_read" || status === "paused") {
        await api.books.update(book.id, { status: "reading" });
        setStatus("reading");
      }
      setRangeStart("");
      setRangeEnd("");
      setUpdateNotes("");
      setShowAddUpdate(false);
      await loadUpdates();
      onUpdated();
    } catch (error) {
      console.error("Error logging range:", error);
      alert(error instanceof Error ? error.message : "Could not log that range.");
    }
  };

  const handleAddUpdate = async () => {
    const cp = parseInt(currentPage);
    if (!cp || cp < 0) return;
    const lastPage = updates.length > 0 ? updates[0].current_page : (book.current_page || 0);
    const pagesRead = Math.max(cp - lastPage, 0);
    try {
      await api.readingUpdates.create({ book_id: book.id, current_page: cp, pages_read: pagesRead, notes: updateNotes.trim() || undefined });
      const bookUpdate: any = { current_page: cp };

      // Auto-set start date on first log if not already reading
      const isFirstLog = updates.length === 0 && (!book.current_page || book.current_page === 0);
      if (isFirstLog && status !== "reading") {
        const today = new Date().toISOString().split("T")[0];
        bookUpdate.status = "reading";
        bookUpdate.start_date = today;
        setStatus("reading");
        setStartDate(today);
      } else if (isFirstLog && !startDate) {
        const today = new Date().toISOString().split("T")[0];
        bookUpdate.start_date = today;
        setStartDate(today);
      } else if (status === "paused") {
        // Logging pages on a paused book means you picked it back up. Resume it
        // without touching start_date — this is the same read continuing, not a
        // new one. (The isFirstLog branches above can't cover this: a paused
        // book has prior logs by definition.)
        bookUpdate.status = "reading";
        setStatus("reading");
      }

      // Auto-complete when the reading percentage reaches 100 — mirrors the
      // pct formula used to render the progress bar so the trigger matches
      // exactly what the user sees. Skips if the book is already marked read.
      const totalPgs = displayPages || book.pages || 0;
      const ip = book.intro_pages || parseInt(introPages) || 0;
      const sp = book.start_page || parseInt(startPage) || 1;
      const mainPagesRead = cp > 0 ? Math.max(cp - sp + 1, 0) : 0;
      const actualPagesRead = mainPagesRead + (cp > 0 ? ip : 0);
      const pct = totalPgs > 0 ? (actualPagesRead / totalPgs) * 100 : 0;
      if (status !== "read" && totalPgs > 0 && pct >= 100) {
        const today = new Date().toISOString().split("T")[0];
        bookUpdate.status = "read";
        bookUpdate.complete_date = today;
        setStatus("read");
        setCompleteDate(today);
        setShowConfetti(true);
        setTimeout(() => setShowConfetti(false), 3000);
      }

      await api.books.update(book.id, bookUpdate);
      setCurrentPage(""); setUpdateNotes(""); setShowAddUpdate(false); loadUpdates();
    } catch (error) {
      console.error("Error adding update:", error);
    }
  };

  const handleDelete = async () => {
    if (!confirm("Remove this book from your library?")) return;
    try {
      await api.books.delete(book.id);
      onDeleted();
    } catch (error) {
      // 409 means the book has reading-log entries, goal memberships, etc.
      // Say what they are and let the user decide, rather than failing silently.
      if (error instanceof ApiError && error.status === 409) {
        const detail = error.body?.message || "This book has related records.";
        if (!confirm(`${detail}\n\nDelete anyway?`)) return;
        try {
          await api.books.delete(book.id, { cascade: true });
          onDeleted();
          return;
        } catch (retryError) {
          console.error("Error deleting book (cascade):", retryError);
          alert("Could not delete this book. Nothing was changed.");
          return;
        }
      }
      console.error("Error deleting book:", error);
      alert("Could not delete this book. Nothing was changed.");
    }
  };

  const searchCovers = async () => {
    setCoverSearchLoading(true);
    const options: string[] = [];

    try {
      // 1. Try ISBN first if available (with ?default=false to get 404 instead of placeholder)
      if (book.isbn) {
        const isbnUrl = `https://covers.openlibrary.org/b/isbn/${book.isbn}-L.jpg?default=false`;
        options.push(isbnUrl);
      }

      // 2. Open Library search by title
      const olSearchUrl = `https://openlibrary.org/search.json?title=${encodeURIComponent(title || book.title)}&limit=6`;
      const olRes = await fetch(olSearchUrl);
      if (olRes.ok) {
        const olData = await olRes.json();
        if (olData.docs) {
          for (const doc of olData.docs) {
            if (doc.cover_i && options.length < 12) {
              options.push(`https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`);
            }
          }
        }
      }

      // 3. Harvard LibraryCloud, for the ISBNs Open Library's title search
      //    missed. It holds no cover art itself, but a catalogue record for the
      //    right edition gives us ISBNs to ask Open Library's cover service
      //    about — which is often how an academic title's cover is found at all.
      //
      //    (Google Books used to sit here. Its keyless quota is zero, so every
      //    call 429'd and it contributed nothing but latency.)
      try {
        const hv = await harvardSearch(title || book.title, author || book.author);
        for (const rec of hv.slice(0, 3)) {
          for (const isbn of rec.isbns) {
            if (options.length >= 12) break;
            const url = `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`;
            if (!options.includes(url)) options.push(url);
          }
        }
      } catch {
        // covers are a nice-to-have; never fail the dialog over them
      }
    } catch (error) {
      console.error("Error searching for covers:", error);
    }

    // Deduplicate
    const allCandidates = Array.from(new Set(options));

    // All candidates are Open Library cover URLs now, so every one gets a HEAD
    // check — ?default=false makes a missing cover a 404 rather than a grey
    // placeholder, which is the whole point of asking.
    const validated: string[] = [];
    await Promise.all(
      allCandidates.map(async (url) => {
        if (url.includes("covers.openlibrary.org")) {
          try {
            const res = await fetch(url, { method: "HEAD" });
            if (res.ok) validated.push(url);
          } catch {
            // skip
          }
        } else {
          validated.push(url);
        }
      })
    );

    setCoverOptions(validated.slice(0, 10));
    setCoverSearchLoading(false);
  };

  const handleCoverSelect = (url: string) => {
    setCoverUrl(url);
    scheduleAutoSave();
    setShowCoverSearch(false);
  };

  const addTopic = () => {
    // See AddBookSheet: matching is case-insensitive so the same subject
    // can't be entered twice under two spellings.
    const next = addTopicTo(editTopics, topicInput);
    if (next.length !== editTopics.length) { setEditTopics(next); scheduleAutoSave(); }
    setTopicInput("");
  };

  // Reading rate = pages-per-session, where a "session" is a distinct calendar
  // date you logged reading on. Gaps between sessions don't dilute the rate:
  // 20 pages on Mon + 30 pages on Fri = 25 pg/session, not 10 pg/day.
  // Observed pages-per-hour for THIS book, measured from the gaps between
  // consecutive log entries. See src/lib/readingPace.ts — the elapsed time was
  // always in the log; the previous "pg/session" figure discarded it by
  // counting calendar days, which measured how spread out the reading was
  // rather than how fast it went.
  // Range logs are spans read out of order, so the gap between two of them isn't
  // a reading rate — same reason /api/reading-pace excludes these books.
  const pace = useMemo(
    () => (isRange ? null : observedPace(updates.filter(u => u.range_start == null))),
    [isRange, updates]
  );

  // Tier fallback for books with no timed reading yet: the range of rates
  // observed across other books sharing this density tag. A range, not a mean —
  // with a few books per tier an average would overstate the precision.
  const tierEstimate = useMemo(() => {
    if (pace || !density) return null;
    return paceTiers?.[density] ?? null;
  }, [pace, density, paceTiers]);

  // Aggregate updates by day: sum pages_read, take max current_page, join notes
  const dailyUpdates = useMemo(() => {
    const byDay: Record<string, { date: string; current_page: number; pages_read: number; notes: string[] }> = {};
    // updates are ordered newest-first
    updates.forEach((u) => {
      const dateKey = new Date(u.created_at).toLocaleDateString();
      if (!byDay[dateKey]) {
        byDay[dateKey] = { date: dateKey, current_page: u.current_page, pages_read: 0, notes: [] };
      }
      byDay[dateKey].pages_read += u.pages_read;
      // Keep the highest current_page for that day
      if (u.current_page > byDay[dateKey].current_page) byDay[dateKey].current_page = u.current_page;
      if (u.notes) byDay[dateKey].notes.push(u.notes);
    });
    // Return in newest-first order (same as updates)
    const days = Object.values(byDay);
    days.sort((a, b) => {
      const da = new Date(a.date).getTime();
      const db = new Date(b.date).getTime();
      return db - da;
    });
    return days;
  }, [updates]);

  // Pages still to read, shared by the hours-left calculations below.
  const pagesRemaining = (() => {
    const totalPgs = book.reading_pages || computedReadingPages || book.pages;
    if (!totalPgs) return null;
    const currentPg = updates.length > 0 ? updates[0].current_page : (book.current_page || 0);
    const ip = book.intro_pages || parseInt(introPages) || 0;
    const sp = book.start_page || parseInt(startPage) || 1;
    const mainPagesRead = currentPg > 0 ? Math.max(currentPg - sp + 1, 0) : 0;
    const actualPagesRead = mainPagesRead + (currentPg > 0 ? ip : 0);
    const remaining = totalPgs - actualPagesRead;
    return remaining > 0 ? remaining : null;
  })();

  // Hours left at this book's own measured rate. Only ever shown when the rate
  // is real — there is deliberately no library-wide fallback, because the old
  // one was derived from shelf time and so mostly measured abandonment.
  const paceHoursLeft =
    pace && pagesRemaining ? hoursLeft(pagesRemaining, pace.pagesPerHour) : null;

  const displayPages = book.reading_pages || computedReadingPages || book.pages;
  const inputCls = "w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600";
  const numCls = "w-full bg-surface-2 border border-border-custom rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600";

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={async () => {
          // If an autosave is queued, flush it and WAIT. This used to fire
          // doSave() unawaited and close immediately, so a pending edit raced
          // the unmount and a failure had nowhere to surface.
          if (saveTimeoutRef.current) {
            clearTimeout(saveTimeoutRef.current);
            saveTimeoutRef.current = null;
            // If the flush failed, stay open — doSave has already surfaced the
            // error and the user's edits are still in local state.
            const ok = await doSave();
            if (!ok) return;
          }
          // doSave already calls onUpdated() on success — we still need an
          // explicit close because onUpdated no longer dismisses the panel
          // (kept open during autosaves on purpose).
          onClose();
        }}
      />

      {/* Confetti */}
      {showConfetti && <ConfettiOverlay />}

      <div className="relative bg-surface border border-border-custom rounded-t-2xl sm:rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto">
        {/* Cover */}
        <div className="relative h-48 bg-gradient-to-b from-surface-2 to-surface flex items-center justify-center">
          <button onClick={() => { setShowCoverSearch(true); searchCovers(); }} className="focus:outline-none hover:opacity-75 transition-opacity" title="Search for cover image">
            {displayCoverSrc ? (
              <img src={displayCoverSrc} alt={book.title} className="h-40 rounded-lg shadow-xl shadow-black/50 object-cover cursor-pointer" />
            ) : (
              <div className="h-40 w-28 rounded-lg bg-border-custom flex items-center justify-center cursor-pointer hover:bg-surface-2"><span className="text-muted text-xs">No Cover</span></div>
            )}
          </button>
          <div className="absolute top-3 right-3 grid grid-cols-3 gap-1.5">
            <button onClick={() => { setFavorite(!favorite); scheduleAutoSave(); }} className={`bg-black/40 backdrop-blur-sm rounded-full w-8 h-8 flex items-center justify-center text-sm ${favorite ? "text-red-500" : "text-muted hover:text-foreground"}`} title={favorite ? "Remove from favorites" : "Add to favorites"}>
              {favorite ? "❤" : "♡"}
            </button>
            <button onClick={() => setEditing(!editing)} className="text-muted hover:text-foreground bg-black/40 backdrop-blur-sm rounded-full w-8 h-8 flex items-center justify-center" title="Edit">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3a2.85 2.83 0 1 0-4 4L16.5 20.5 22 22l-1.5-5.5Z"/><path d="m9 5-4 4"/></svg>
            </button>
            <a href={`https://annas-archive.gl/search?q=${encodeURIComponent(book.title)}`} target="_blank" rel="noopener noreferrer" className="text-muted hover:text-foreground bg-black/40 backdrop-blur-sm rounded-full w-8 h-8 flex items-center justify-center" title="Find PDF">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>
            </a>
            <button onClick={handleRefresh} disabled={refreshing} className="text-muted hover:text-foreground bg-black/40 backdrop-blur-sm rounded-full w-8 h-8 flex items-center justify-center disabled:opacity-50" title="Refresh from Open Library">
              {refreshing ? (
                <div className="animate-spin rounded-full h-3.5 w-3.5 border border-border-custom border-t-emerald-500" />
              ) : (
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
              )}
            </button>
            <button onClick={handleDuplicate} className="text-muted hover:text-foreground bg-black/40 backdrop-blur-sm rounded-full w-8 h-8 flex items-center justify-center" title="Duplicate book">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V4a2 2 0 0 1 2-2h12"/></svg>
            </button>
            <button onClick={handleDelete} className="text-muted hover:text-red-400 bg-black/40 backdrop-blur-sm rounded-full w-8 h-8 flex items-center justify-center" title="Delete book">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
            </button>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {editing ? (
            <>
              <div>
                <label className="block text-xs text-muted mb-1">Title</label>
                <input type="text" value={title} onChange={(e) => { setTitle(e.target.value); scheduleAutoSave(); }} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Author</label>
                <input type="text" value={author} onChange={(e) => { setAuthor(e.target.value); scheduleAutoSave(); }} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Cover Image URL</label>
                <input type="text" value={coverUrl} onChange={(e) => { setCoverUrl(e.target.value); scheduleAutoSave(); }} placeholder="https://..." className={inputCls} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-muted mb-1">Volume</label>
                  <input type="text" value={volume} onChange={(e) => { setVolume(e.target.value); scheduleAutoSave(); }} placeholder="Vol. 1" className={inputCls} />
                </div>
                <div className="relative">
                  <label className="block text-xs text-muted mb-1">Source</label>
                  <input type="text" value={source}
                    onChange={(e) => { setSource(e.target.value); setShowSourceSuggestions(true); scheduleAutoSave(); }}
                    onFocus={() => setShowSourceSuggestions(true)}
                    onBlur={() => setTimeout(() => setShowSourceSuggestions(false), 200)}
                    placeholder="Gift, Library..." className={inputCls} />
                  {showSourceSuggestions && recentSources.filter((s) => s.toLowerCase().includes(source.toLowerCase()) && s !== source).length > 0 && (
                    <div className="absolute z-10 top-full left-0 right-0 mt-1 bg-surface-2 border border-border-custom rounded-lg overflow-hidden shadow-lg">
                      {recentSources.filter((s) => s.toLowerCase().includes(source.toLowerCase()) && s !== source).slice(0, 5).map((s) => (
                        <button key={s} onMouseDown={() => { setSource(s); setShowSourceSuggestions(false); scheduleAutoSave(); }}
                          className="w-full text-left px-3 py-2 text-sm text-foreground hover:bg-border-custom transition-colors">
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Page details */}
              <div>
                <label className="block text-xs text-muted mb-1">Page Details</label>
                <div className="grid grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[10px] text-muted-2 mb-0.5">Total</label>
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={pages} onChange={(e) => { setPages(e.target.value); scheduleAutoSave(); }} onFocus={(e) => e.target.select()} placeholder="—" className={numCls} />
                  </div>
                  <div>
                    <label className="block text-[10px] text-muted-2 mb-0.5">Intro</label>
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={introPages} onChange={(e) => { setIntroPages(e.target.value); recalcPages(e.target.value, startPage, endPage); scheduleAutoSave(); }} onFocus={(e) => e.target.select()} placeholder="0" className={numCls} />
                  </div>
                  <div>
                    <label className="block text-[10px] text-muted-2 mb-0.5">Start</label>
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={startPage} onChange={(e) => { setStartPage(e.target.value); recalcPages(introPages, e.target.value, endPage); scheduleAutoSave(); }} onFocus={(e) => e.target.select()} placeholder="1" className={numCls} />
                  </div>
                  <div>
                    <label className="block text-[10px] text-muted-2 mb-0.5">End</label>
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={endPage} onChange={(e) => { setEndPage(e.target.value); recalcPages(introPages, startPage, e.target.value); scheduleAutoSave(); }} onFocus={(e) => e.target.select()} placeholder="—" className={numCls} />
                  </div>
                </div>
                {computedReadingPages && <p className="text-xs text-muted mt-1">Reading pages: <span className="text-foreground font-medium">{computedReadingPages}</span></p>}
              </div>

              {/* Classification */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-muted mb-1">LCC</label>
                  <input type="text" value={lcc} onChange={(e) => { setLcc(e.target.value); scheduleAutoSave(); }} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs text-muted mb-1">DDC</label>
                  <input type="text" value={ddc} onChange={(e) => { setDdc(e.target.value); scheduleAutoSave(); }} className={inputCls} />
                </div>
              </div>

              {/* Topics */}
              <div>
                <label className="block text-xs text-muted mb-1">Topics</label>
                {editTopics.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {editTopics.map((t) => (
                      <span key={t} className="inline-flex items-center gap-1 bg-surface-2 text-foreground text-xs px-2 py-0.5 rounded-full">
                        {t}<button onClick={() => { setEditTopics(editTopics.filter((x) => x !== t)); scheduleAutoSave(); }} className="text-muted hover:text-red-400">×</button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  <input type="text" value={topicInput} onChange={(e) => setTopicInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTopic(); } }}
                    placeholder="Add topic..." className="flex-1 bg-surface-2 border border-border-custom rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600" />
                  <button onClick={addTopic} className="bg-border-custom hover:bg-muted-2 px-3 py-1.5 rounded-lg text-xs font-medium">Add</button>
                </div>
              </div>

              {/* Dates */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-muted mb-1">Start Date</label>
                  <input type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); scheduleAutoSave(); }} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs text-muted mb-1">Complete Date</label>
                  <input type="date" value={completeDate} onChange={(e) => { setCompleteDate(e.target.value); scheduleAutoSave(); }} className={inputCls} />
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <h2 className="text-xl font-bold text-foreground">{book.title}</h2>
                <p className="text-sm text-muted mt-1">{book.author}</p>
                {book.volume && <p className="text-xs text-muted mt-0.5">{book.volume}</p>}
                <div className="flex flex-wrap gap-3 mt-1 text-xs text-muted-2">
                  {book.isbn && <span>ISBN: {book.isbn}</span>}
                  {displayPages && <span>{displayPages} reading pages</span>}
                  {book.pages && displayPages !== book.pages && <span>({book.pages} total)</span>}
                </div>
                {(book.lcc || book.ddc) && (
                  <div className="flex gap-3 mt-1 text-xs text-muted-2">
                    {book.lcc && <span>LCC: {book.lcc}</span>}
                    {book.ddc && <span>DDC: {book.ddc}</span>}
                  </div>
                )}
                {book.source && <p className="text-xs text-muted-2 mt-1">Source: {book.source}</p>}
                {(book.start_date || book.complete_date) && (
                  <div className="flex gap-3 mt-1 text-xs text-muted-2">
                    {book.start_date && <span>Started: {book.start_date}</span>}
                    {book.complete_date && <span>Finished: {book.complete_date}</span>}
                  </div>
                )}
              </div>
              {book.topics && book.topics.length > 0 && (
                <div>
                  <p className="text-[10px] text-muted-2 mb-1">Topics</p>
                  <div className="flex flex-wrap gap-1.5">
                    {book.topics.map((t) => <span key={t} className="bg-surface-2 text-muted text-xs px-2 py-0.5 rounded-full">{t}</span>)}
                  </div>
                </div>
              )}
              {book.auto_topics && book.auto_topics.length > 0 && (
                <div>
                  <p className="text-[10px] text-muted-2 mb-1">Subjects (Open Library)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {book.auto_topics.map((t) => <span key={t} className="bg-surface-2/50 text-muted text-xs px-2 py-0.5 rounded-full">{t}</span>)}
                  </div>
                </div>
              )}
              {book.description && <p className="text-sm text-muted leading-relaxed line-clamp-4">{book.description}</p>}
            </>
          )}

          {/* Status */}
          <div>
            <label className="block text-xs text-muted mb-2">Status</label>
            <div className="flex gap-2">
              {(Object.keys(statusLabels) as Book["status"][]).map((s) => (
                <button key={s} onClick={() => handleStatusChange(s)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${status === s ? "bg-emerald-600 text-white" : "bg-surface-2 text-muted hover:text-foreground"}`}>
                  {statusLabels[s]}
                </button>
              ))}
            </div>
          </div>

          {/* Rating */}
          <div>
            <label className="block text-xs text-muted mb-2">Rating</label>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((star) => (
                <button key={star} onClick={() => { setRating(star === rating ? 0 : star); scheduleAutoSave(); }}
                  className={`text-2xl transition-colors ${star <= rating ? "text-amber-400" : "text-muted-2 hover:text-muted"}`}>★</button>
              ))}
            </div>
          </div>

          {/* How this book is read. Set it here, in the book's own setup — the
              log form and the progress display both follow from it. */}
          <div>
            <label className="block text-xs text-muted mb-2">How you read it</label>
            <div className="flex flex-wrap gap-1.5">
              {([
                { v: "linear" as ReadingMode, label: "Front to back", hint: "Track a current page" },
                { v: "range" as ReadingMode, label: "Out of order", hint: "Cookbooks, devotionals, reference — log page ranges" },
              ]).map(m => (
                <button
                  key={m.v}
                  onClick={() => { setReadingMode(m.v); scheduleAutoSave(); }}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                    readingMode === m.v ? "bg-indigo-600 text-white" : "bg-surface-2 text-muted hover:text-foreground"
                  }`}
                  title={m.hint}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {isRange && (
              <p className="text-[11px] text-muted-2 mt-1.5">
                Progress counts distinct pages covered, so re-reading a page doesn&apos;t double-count.
              </p>
            )}
          </div>

          {/* Quotes and notes live on their own pages; this goes there. */}
          <div>
            <label className="block text-xs text-muted mb-2">After reading</label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {[
                { href: `/quotes/${book.id}`, label: quoteCount ? `${quoteCount} ${quoteCount === 1 ? "quote" : "quotes"}` : "+ Quote" },
                { href: `/notes/${book.id}`, label: note?.body.trim() ? "Your note" : "+ Note" },
                { href: `/references/${book.id}`, label: "+ Reference" },
                { href: `/words/${book.id}`, label: "+ Word" },
              ].map(({ href, label }) => (
                <Link
                  key={href}
                  href={href}
                  onClick={() => {
                    // Don't leave an edit waiting on the autosave timer.
                    if (!saveTimeoutRef.current) return;
                    clearTimeout(saveTimeoutRef.current);
                    saveTimeoutRef.current = null;
                    void doSave();
                  }}
                  className="inline-block px-2.5 py-1 rounded-full text-xs font-medium bg-surface-2 text-muted hover:text-foreground transition-colors"
                >
                  {label}
                </Link>
              ))}
            </div>
            {(status === "read" || marksDone(note) > 0) && <BookMarks bookId={book.id} marks={note} onChange={setNote} />}
          </div>

          {/* Learning goals — 76 goals and 747 memberships existed with no way to
              see or change a book's goals from the book itself. */}
          <GoalChips bookId={book.id} />

          {/* Density / technicality */}
          <div>
            <label className="block text-xs text-muted mb-2">Density</label>
            {/* A book with a measured rate but no tag is the only kind that can
                sharpen the tier estimates — its rate is real but unattributed.
                Say so here, where the fix is one tap away. */}
            {pace && !density && (
              <p className="text-[11px] text-amber-500/90 mb-2">
                You read this at ~{pace.pagesPerHour} pg/hr. Tagging its density
                teaches the estimate for books you haven&apos;t started.
              </p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {(Object.entries(densityLabels) as [Density, string][]).map(([key, label]) => {
                const active = density === key;
                return (
                  <button
                    key={key}
                    onClick={() => { setDensity(active ? undefined : key); scheduleAutoSave(); }}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${active ? `${densityStyles[key]} text-white` : "bg-surface-2 text-muted hover:text-foreground"}`}
                    title={densityHints[key]}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* An out-of-order book has no current page — what it has is a set of
              pages covered, so it gets its own progress display and log form.
              See src/lib/coverage.ts. */}
          {isRange ? (
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs text-muted">Pages covered</label>
                <button onClick={() => setShowAddUpdate(!showAddUpdate)} className="text-xs text-indigo-400 hover:text-indigo-300 font-medium">
                  {showAddUpdate ? "Cancel" : "+ Log Pages"}
                </button>
              </div>

              {coverage && (() => {
                const lo = readableRange(book).lo;
                const denom = coverage.denom;
                return (
                  <div className="mb-3">
                    {/* Islands are drawn where they actually fall. A devotional
                        you've worked straight through to March looks different
                        from one you've dipped into all year, and it should. */}
                    <div className="relative w-full bg-surface-2 rounded-full h-3 overflow-hidden">
                      {denom && coverage.islands.map((s, i) => (
                        <div
                          key={i}
                          className="absolute top-0 bottom-0 bg-indigo-500"
                          style={{
                            left: `${Math.max(((s.start - lo) / denom) * 100, 0)}%`,
                            width: `${Math.max(((s.end - s.start + 1) / denom) * 100, 0.5)}%`,
                          }}
                        />
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-3 mt-1.5">
                      {/* The percent lives here rather than inside the bar: with
                          scattered islands there's no filled block to sit it in,
                          and white-on-track was unreadable. */}
                      <span className="text-xs text-muted truncate" title={describeIslands(coverage.islands, 24)}>
                        {coverage.percent !== null && <span className="text-indigo-400 font-medium">{coverage.percent}% </span>}
                        {denom ? `${coverage.covered} of ${denom} · ` : `${coverage.covered} pages · `}
                        {describeIslands(coverage.islands)}
                      </span>
                      {coverage.revisited > 0 && (
                        <span className="text-xs text-muted-2 shrink-0" title="Pages logged more than once. They count once toward coverage.">
                          {coverage.revisited} revisited
                        </span>
                      )}
                    </div>
                    {!denom && (
                      <p className="text-[11px] text-amber-500/90 mt-1.5">
                        Fill in the start and end pages above to see how much of it you&apos;ve covered.
                      </p>
                    )}
                  </div>
                );
              })()}

              {showAddUpdate && (
                <div className="bg-surface-2 rounded-lg p-3 mb-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)}
                      placeholder="From page"
                      className="flex-1 min-w-0 bg-surface border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      autoFocus />
                    <span className="text-muted text-sm">–</span>
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)}
                      placeholder="To page"
                      className="flex-1 min-w-0 bg-surface border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600" />
                  </div>
                  <input type="text" value={updateNotes} onChange={(e) => setUpdateNotes(e.target.value)} placeholder="Which entry, recipe, day (optional)"
                    className="w-full bg-surface border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600" />
                  <button onClick={handleRangeAdd} disabled={!rangeStart || !rangeEnd}
                    className="w-full bg-indigo-600 hover:bg-indigo-500 text-white py-2 rounded-lg text-sm font-medium disabled:opacity-50">Log pages</button>
                </div>
              )}

              {/* Not aggregated by day: two spans logged the same afternoon are
                  two different parts of the book, and collapsing them would hide
                  exactly what this log exists to record. */}
              {updates.length > 0 && (
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {updates.slice(0, 10).map((u) => (
                    <div key={u.id} className="flex items-center gap-2 text-xs text-muted">
                      <span className="text-muted-2">{new Date(u.created_at).toLocaleDateString()}</span>
                      <span>
                        {u.range_start != null && u.range_start !== u.current_page
                          ? `p. ${u.range_start}–${u.current_page}`
                          : `p. ${u.current_page}`}
                      </span>
                      <span className="text-indigo-400">+{u.pages_read}</span>
                      {u.notes && <span className="text-muted-2 truncate">{u.notes}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : status !== "read" && (displayPages || book.pages) ? (
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs text-muted">Reading Progress</label>
                <button onClick={() => setShowAddUpdate(!showAddUpdate)} className="text-xs text-emerald-500 hover:text-emerald-400 font-medium">
                  {showAddUpdate ? "Cancel" : "+ Log Page"}
                </button>
              </div>

              {/* Progress bar */}
              {(() => {
                const currentPg = updates.length > 0 ? updates[0].current_page : (book.current_page || 0);
                const totalPgs = displayPages || book.pages || 1;
                const ip = book.intro_pages || parseInt(introPages) || 0;
                const sp = book.start_page || parseInt(startPage) || 1;
                // Pages actually read = intro pages + (current page - start page + 1)
                const mainPagesRead = currentPg > 0 ? Math.max(currentPg - sp + 1, 0) : 0;
                const actualPagesRead = mainPagesRead + (currentPg > 0 ? ip : 0);
                const pct = Math.min((actualPagesRead / totalPgs) * 100, 100);
                return (
                  <div className="mb-3">
                    <div className="w-full bg-surface-2 rounded-full h-3 overflow-hidden">
                      <div className="bg-emerald-600 h-full rounded-full transition-all relative" style={{ width: `${pct}%` }}>
                        {pct > 8 && <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold text-white">{Math.round(pct)}%</span>}
                      </div>
                    </div>
                    <div className="flex items-center justify-between mt-1.5">
                      <span className="text-xs text-muted">
                        {ip > 0 && currentPg > 0
                          ? `p. ${currentPg} (+${ip} intro) · ${actualPagesRead} of ${totalPgs}`
                          : `p. ${currentPg} of ${totalPgs}`}
                      </span>
                      <div className="flex items-center gap-3 text-xs text-muted">
                        {pace ? (
                          <>
                            <span title={`Measured across ${pace.pairs} timed stretches totalling ${pace.observedMinutes} min of reading`}>
                              ~{pace.pagesPerHour} pg/hr
                            </span>
                            {paceHoursLeft !== null && (
                              <span className="text-emerald-500">{formatHours(paceHoursLeft)} left</span>
                            )}
                          </>
                        ) : tierEstimate ? (
                          <span
                            className="text-amber-500/90"
                            title={`Estimated from ${tierEstimate.books} other ${tierEstimate.density} books you've read`}
                          >
                            est. {tierEstimate.minPagesPerHour}–{tierEstimate.maxPagesPerHour} pg/hr
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Log form */}
              {showAddUpdate && (
                <div className="bg-surface-2 rounded-lg p-3 mb-3 space-y-2">
                  <input type="text" inputMode="numeric" pattern="[0-9]*" value={currentPage} onChange={(e) => setCurrentPage(e.target.value)}
                    placeholder={`Current page # (of ${displayPages || book.pages || "?"})`}
                    className="w-full bg-surface border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    autoFocus />
                  <input type="text" value={updateNotes} onChange={(e) => setUpdateNotes(e.target.value)} placeholder="Quick note (optional)"
                    className="w-full bg-surface border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600" />
                  <button onClick={handleAddUpdate} disabled={!currentPage}
                    className="w-full bg-emerald-600 hover:bg-emerald-500 text-white py-2 rounded-lg text-sm font-medium disabled:opacity-50">Log</button>
                </div>
              )}

              {/* Update history — aggregated by day */}
              {dailyUpdates.length > 0 && (
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {dailyUpdates.slice(0, 7).map((d) => (
                    <div key={d.date} className="flex items-center gap-2 text-xs text-muted">
                      <span className="text-muted-2">{d.date}</span>
                      <span>p.{d.current_page}</span>
                      <span className="text-emerald-600">+{d.pages_read}</span>
                      {d.notes.length > 0 && <span className="text-muted-2 truncate">{d.notes.join("; ")}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : status === "read" && dailyUpdates.length > 0 ? (
            <div>
              <label className="block text-xs text-muted mb-2">Reading Log</label>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {dailyUpdates.slice(0, 7).map((d) => (
                  <div key={d.date} className="flex items-center gap-2 text-xs text-muted">
                    <span className="text-muted-2">{d.date}</span>
                    <span>p.{d.current_page}</span>
                    <span className="text-emerald-600">+{d.pages_read}</span>
                    {d.notes.length > 0 && <span className="text-muted-2 truncate">{d.notes.join("; ")}</span>}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Save status */}
          {saveStatus !== "idle" && (
            <div className="text-xs text-muted text-center">
              {saveStatus === "saving" && <span className="text-amber-400">Saving...</span>}
              {saveStatus === "saved" && <span className="text-emerald-400">Saved</span>}
              {saveStatus === "error" && (
                <span className="inline-flex items-center gap-2 text-red-400">
                  Not saved — your changes are still here.
                  <button
                    onClick={() => doSave()}
                    className="underline underline-offset-2 hover:text-red-300"
                  >
                    Retry
                  </button>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Cover Search Overlay */}
        {showCoverSearch && (
          <div className="fixed inset-0 z-60 flex items-center justify-center">
            <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setShowCoverSearch(false)} />
            <div className="relative bg-surface border border-border-custom rounded-2xl w-full max-w-lg max-h-[80vh] overflow-hidden flex flex-col">
              {/* Header */}
              <div className="flex items-center justify-between p-4 border-b border-border-custom">
                <h3 className="text-lg font-semibold text-foreground">Search Cover Images</h3>
                <button onClick={() => setShowCoverSearch(false)} className="text-muted hover:text-foreground text-xl">×</button>
              </div>

              {/* Content */}
              <div className="overflow-y-auto flex-1 p-4">
                {coverSearchLoading ? (
                  <div className="flex items-center justify-center h-32">
                    <div className="flex flex-col items-center gap-3">
                      <div className="animate-spin rounded-full h-8 w-8 border border-border-custom border-t-emerald-500" />
                      <p className="text-sm text-muted">Searching for covers...</p>
                    </div>
                  </div>
                ) : coverOptions.length > 0 ? (
                  <div className="grid grid-cols-2 gap-3">
                    {coverOptions.map((url, idx) => (
                      <button
                        key={idx}
                        onClick={() => handleCoverSelect(url)}
                        className="group relative overflow-hidden rounded-lg border border-border-custom hover:border-emerald-600 transition-all hover:shadow-lg hover:shadow-emerald-600/20"
                      >
                        <img src={url} alt={`Cover option ${idx + 1}`} className="w-full h-32 object-cover" onError={(e) => { e.currentTarget.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='150'%3E%3Crect fill='%23404040' width='100' height='150'/%3E%3Ctext x='50%25' y='50%25' text-anchor='middle' dy='.3em' font-size='12' fill='%23888'%3EImage Error%3C/text%3E%3C/svg%3E"; }} />
                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                          <span className="text-white font-semibold opacity-0 group-hover:opacity-100 transition-opacity">Select</span>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center justify-center h-32">
                    <p className="text-sm text-muted">No covers found. Try searching again or enter a URL manually.</p>
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="border-t border-border-custom p-4 flex gap-2">
                <button onClick={() => setShowCoverSearch(false)} className="flex-1 bg-surface-2 hover:bg-border-custom text-foreground py-2 rounded-lg text-sm font-medium transition-colors">Close</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
