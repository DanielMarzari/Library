"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api-client";
import { coverSrc } from "@/lib/coverUrl";
import { byPage } from "@/lib/quotes";
import { dedupeTopics } from "@/lib/topics";
import type { Book, BookNote, Quote } from "@/types/book";
import { AppNav } from "@/components/AppNav";
import { BookMarks } from "@/components/BookMarks";
import { QuoteForm } from "../QuoteForm";
import { QuoteItem, tagSuggestions } from "../QuoteItem";

/** One book: type quotes in at the top, read them back in page order below. */
export default function BookQuotesPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const [book, setBook] = useState<Book | null>(null);
  const [all, setAll] = useState<Quote[]>([]);
  const [note, setNote] = useState<BookNote | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let ignore = false;
    Promise.all([api.books.get(bookId), api.quotes.list(), api.notes.forBook(bookId)])
      .then(([b, q, n]) => { if (!ignore) { setBook(b); setAll(q || []); setNote(n); setState("ready"); } })
      .catch(error => { console.error("Error loading book quotes:", error); if (!ignore) setState("failed"); });
    return () => { ignore = true; };
  }, [bookId]);

  const mine = useMemo(() => all.filter(q => q.book_id === bookId).sort(byPage), [all, bookId]);
  // Tags used on this book's quotes, then its own topics, then everything else.
  const suggestions = useMemo(() => {
    const here = tagSuggestions(mine);
    return dedupeTopics([...here, ...(book?.topics ?? []), ...tagSuggestions(all)]);
  }, [all, mine, book]);

  const cover = book ? coverSrc(book) : "";
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-border-custom bg-background/80 backdrop-blur-md">
        <div className="flex w-full items-center gap-3 px-4 py-3">
          <AppNav />
          <Link href="/quotes" className="text-sm font-medium text-muted transition-colors hover:text-foreground">← All quotes</Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-8 px-4 py-6">
        {state === "loading" && (
          <div className="flex justify-center py-32">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-custom border-t-emerald-500" />
          </div>
        )}
        {state === "failed" && <p className="py-24 text-center text-sm text-muted">That book couldn&apos;t be loaded.</p>}
        {state === "ready" && book && (
          <>
            <div className="flex items-start gap-4">
              {cover && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={cover} alt="" className="h-28 shrink-0 rounded-lg object-cover shadow-md" />
              )}
              <div className="min-w-0">
                <h1 className="text-xl font-bold leading-tight tracking-tight text-foreground">{book.title}</h1>
                <p className="mt-1 text-sm text-muted">{book.author}</p>
                {(book.volume || book.journal) && <p className="mt-0.5 text-xs text-muted-2">{[book.journal, book.volume].filter(Boolean).join(", ")}</p>}
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                  <Link href={`/notes/${book.id}`} className="text-xs text-emerald-500 hover:text-emerald-400">{note?.body.trim() ? "Your note" : "Add a note"}</Link>
                  <Link href={`/?open=${book.id}`} className="text-xs text-emerald-500 hover:text-emerald-400">Open in your library</Link>
                </p>
              </div>
            </div>

            <BookMarks bookId={book.id} marks={note} onChange={setNote} />

            <section className="rounded-xl border border-border-custom bg-surface p-4 sm:p-5">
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
            </section>

            {mine.length > 0 && (
              <section>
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
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
