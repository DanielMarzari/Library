"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api-client";
import type { Book, BookNote, Quote, Word } from "@/types/book";
import { AppNav } from "@/components/AppNav";
import { BookPicker } from "@/components/BookPicker";
import { NotesPanel } from "./NotesPanel";
import { Panels, Spinner, type Panel } from "./Panels";
import { QuotesPanel } from "./QuotesPanel";
import { WordsPanel } from "./WordsPanel";

/** Everything written down out of every book: notes, quotes and words. */
export function Notebook({ start }: { start: Panel }) {
  const [books, setBooks] = useState<Book[]>([]);
  const [notes, setNotes] = useState<BookNote[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [words, setWords] = useState<Word[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [search, setSearch] = useState("");

  useEffect(() => {
    let ignore = false;
    Promise.all([api.books.list(), api.notes.list(), api.quotes.list(), api.words.list()])
      .then(([b, n, q, w]) => { if (!ignore) { setBooks(b || []); setNotes(n || []); setQuotes(q || []); setWords(w || []); setState("ready"); } })
      .catch(error => { console.error("Error loading notes and quotes:", error); if (!ignore) setState("failed"); });
    return () => { ignore = true; };
  }, []);

  const lately = useMemo(
    () => books.filter(b => b.last_read_at).sort((a, b) => b.last_read_at!.localeCompare(a.last_read_at!)).slice(0, 6),
    [books]
  );
  const badges = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of quotes) if (q.book_id) counts.set(q.book_id, (counts.get(q.book_id) ?? 0) + 1);
    const noted = new Set(notes.filter(n => n.body.trim()).map(n => n.book_id));
    return (id: string) => {
      const n = counts.get(id);
      return [noted.has(id) ? "note" : "", n ? `${n} ${n === 1 ? "quote" : "quotes"}` : ""].filter(Boolean).join(", ");
    };
  }, [notes, quotes]);

  const heading = <h1 className="min-w-0 flex-1 truncate text-xl font-bold leading-tight tracking-tight">Notes, quotes, words</h1>;
  if (state !== "ready") {
    return (
      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border-custom px-4 py-3"><AppNav />{heading}</header>
        {state === "failed" ? (
          <p className="py-24 text-center text-sm text-muted">Your notes, quotes and words couldn&apos;t be loaded. Try again in a moment.</p>
        ) : <Spinner />}
      </div>
    );
  }

  return (
    <Panels
      start={start}
      heading={heading}
      above={
        <div className="grid gap-2 md:grid-cols-2 md:gap-4">
          <BookPicker books={books} placeholder="Add to a book: title or author" suggested={lately} suggestedLabel="Lately read" href={id => `/${start}/${id}`} badge={badges} />
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search notes, quotes, words"
            aria-label="Search notes, quotes, words"
            className="w-full rounded-lg border border-border-custom bg-surface px-3 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
      }
      notes={
        <NotesPanel
          notes={notes}
          books={books}
          search={search}
          onChanged={next => setNotes(cur => (cur.some(n => n.id === next.id) ? cur.map(n => (n.id === next.id ? next : n)) : [next, ...cur]))}
        />
      }
      quotes={<QuotesPanel quotes={quotes} books={books} search={search} onQuotes={setQuotes} />}
      words={
        <div className="space-y-5">
          <h2 className="hidden text-sm font-semibold text-foreground lg:block">Words</h2>
          <WordsPanel words={words} search={search} onWords={setWords} />
        </div>
      }
    />
  );
}
