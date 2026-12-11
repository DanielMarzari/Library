"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api-client";
import { coverSrc } from "@/lib/coverUrl";
import { byPage } from "@/lib/quotes";
import { dedupeTopics } from "@/lib/topics";
import type { Book, BookNote, Quote, Word } from "@/types/book";
import { AppNav } from "@/components/AppNav";
import { BookMarks } from "@/components/BookMarks";
import { NoteEditor } from "./NoteEditor";
import { Panels, Spinner, type Panel } from "./Panels";
import { QuoteForm } from "./QuoteForm";
import { ReferencesPanel } from "./ReferencesPanel";
import { QuoteItem, tagSuggestions } from "./QuoteItem";
import { WordsPanel } from "./WordsPanel";

/** Everything to do with a book once it's read: its note, references, quotes and words, and what's been ticked off. */
export function BookNotebook({ start }: { start: Panel }) {
  const { bookId } = useParams<{ bookId: string }>();
  const [book, setBook] = useState<Book | null>(null);
  const [note, setNote] = useState<BookNote | null>(null);
  const [all, setAll] = useState<Quote[]>([]);
  const [words, setWords] = useState<Word[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let ignore = false;
    Promise.all([api.books.get(bookId), api.notes.forBook(bookId), api.quotes.list(), api.words.list()])
      .then(([b, n, q, w]) => { if (!ignore) { setBook(b); setNote(n); setAll(q || []); setWords(w || []); setState("ready"); } })
      .catch(error => { console.error("Error loading notes and quotes:", error); if (!ignore) setState("failed"); });
    return () => { ignore = true; };
  }, [bookId]);

  const mine = useMemo(() => all.filter(q => q.book_id === bookId).sort(byPage), [all, bookId]);
  // Tags used on this book's quotes, then its own topics, then everything else.
  const suggestions = useMemo(
    () => dedupeTopics([...tagSuggestions(mine), ...(book?.topics ?? []), ...tagSuggestions(all)]),
    [all, mine, book]
  );

  const back = <Link href="/quotes" className="text-sm font-medium text-muted transition-colors hover:text-foreground">← All notes, quotes, words</Link>;
  if (state !== "ready" || !book) {
    return (
      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border-custom px-4 py-3"><AppNav />{back}</header>
        {state === "failed" ? <p className="py-24 text-center text-sm text-muted">That book couldn&apos;t be loaded.</p> : <Spinner />}
      </div>
    );
  }

  const cover = coverSrc(book);
  const marks = <BookMarks bookId={book.id} marks={note} onChange={setNote} />;
  return (
    <Panels
      start={start}
      heading={
        <>
          <Link href="/quotes" aria-label="All notes, quotes, words" title="All notes, quotes, words" className="shrink-0 px-1 text-lg leading-none text-muted transition-colors hover:text-foreground">←</Link>
          {cover && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cover} alt="" className="h-11 shrink-0 rounded object-cover" />
          )}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-bold leading-tight tracking-tight text-foreground">{book.title}</h1>
            <p className="truncate text-xs text-muted">
              {[book.author, book.journal, book.volume].filter(Boolean).join(", ")}
              <Link href={`/?open=${book.id}`} className="ml-3 hidden text-emerald-500 hover:text-emerald-400 sm:inline">Open in your library</Link>
            </p>
          </div>
          <div className="hidden shrink-0 lg:block">{marks}</div>
        </>
      }
      aboveSmall={marks}
      references={<ReferencesPanel key={book.id} bookId={book.id} />}
      notes={<NoteEditor key={book.id} bookId={book.id} initial={note?.body ?? ""} />}
      words={<WordsPanel words={words} bookId={book.id} onWords={setWords} />}
      quotes={
        <div className="space-y-6">
          <div className="rounded-xl border border-border-custom bg-surface p-4">
            <QuoteForm
              key={book.id}
              bookAuthor={book.author}
              suggestions={suggestions}
              draftKey={`library-quote-draft:${book.id}`}
              submitLabel="Save quote"
              onSubmit={async q => {
                const made = await api.quotes.create({ ...q, book_id: book.id });
                setAll(cur => [made, ...cur]);
              }}
            />
          </div>
          {mine.length > 0 && (
            <div>
              <h2 className="mb-4 text-sm font-semibold text-foreground">{mine.length} {mine.length === 1 ? "quote" : "quotes"}, in page order</h2>
              <div className="space-y-6">
                {mine.map(q => (
                  <QuoteItem
                    key={q.id}
                    quote={q}
                    suggestions={suggestions}
                    onChanged={next => setAll(cur => cur.map(x => (x.id === next.id ? next : x)))}
                    onRemoved={id => setAll(cur => cur.filter(x => x.id !== id))}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      }
    />
  );
}
