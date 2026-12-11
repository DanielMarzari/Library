"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api-client";
import { coverSrc } from "@/lib/coverUrl";
import { byPage, withoutItalics } from "@/lib/quotes";
import { topicKey } from "@/lib/topics";
import type { Book, Quote } from "@/types/book";
import { AppNav } from "@/components/AppNav";
import { BookPicker } from "@/components/BookPicker";
import { QuoteItem, tagSuggestions } from "./QuoteItem";

/** Every quote, gathered under the book it came from. */
export default function QuotesPage() {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    Promise.all([api.quotes.list(), api.books.list()])
      .then(([q, b]) => { if (!ignore) { setBooks(b || []); setQuotes(q || []); } })
      .catch(error => { console.error("Error loading quotes:", error); if (!ignore) setFailed(true); });
    return () => { ignore = true; };
  }, []);

  const byId = useMemo(() => new Map(books.map(b => [b.id, b])), [books]);
  const suggestions = useMemo(() => tagSuggestions(quotes ?? []), [quotes]);
  const lately = useMemo(
    () => books.filter(b => b.last_read_at).sort((a, b) => b.last_read_at!.localeCompare(a.last_read_at!)).slice(0, 5),
    [books]
  );

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const key = tag ? topicKey(tag) : null;
    const out = new Map<string, Quote[]>();
    // The list arrives newest first, so groups come out in order of the book
    // most recently quoted.
    for (const q of quotes ?? []) {
      if (key && !q.tags.some(t => topicKey(t) === key)) continue;
      if (term && ![withoutItalics(q.body), q.title, q.author, q.tags.join(" ")].join(" ").toLowerCase().includes(term)) continue;
      const g = q.book_id ?? `gone:${q.title}`;
      if (!out.has(g)) out.set(g, []);
      out.get(g)!.push(q);
    }
    for (const list of out.values()) list.sort(byPage);
    return [...out.entries()];
  }, [quotes, search, tag]);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-border-custom bg-background/80 backdrop-blur-md">
        <div className="flex w-full items-center gap-3 px-4 py-3">
          <AppNav />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold leading-tight tracking-tight">Quotes</h1>
            {quotes && quotes.length > 0 && (
              <p className="text-[11px] text-muted-2">{quotes.length.toLocaleString()} saved</p>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-8 px-4 py-6">
        {failed ? (
          <p className="py-24 text-center text-sm text-muted">Your quotes couldn&apos;t be loaded. Try again in a moment.</p>
        ) : !quotes ? (
          <div className="flex justify-center py-32">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-custom border-t-emerald-500" />
          </div>
        ) : (
          <>
            <BookPicker
              books={books}
              label="Add quotes from a book"
              suggestedLabel="Lately read"
              suggested={lately}
              href={id => `/quotes/${id}`}
              badge={id => {
                const n = quotes.filter(q => q.book_id === id).length;
                return n ? `${n} ${n === 1 ? "quote" : "quotes"}` : "";
              }}
            />

            {quotes.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted">No quotes yet. Choose a book above to add the first.</p>
            ) : (
              <>
                <div className="space-y-2">
                  <input
                    type="search"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Search your quotes"
                    aria-label="Search your quotes"
                    className="w-full rounded-lg border border-border-custom bg-surface px-3 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  {suggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {(tag && !suggestions.slice(0, 20).includes(tag) ? [tag, ...suggestions.slice(0, 19)] : suggestions.slice(0, 20)).map(t => (
                        <button
                          key={t}
                          type="button"
                          aria-pressed={tag === t}
                          onClick={() => setTag(tag === t ? null : t)}
                          className={`rounded-full px-2.5 py-0.5 text-xs transition-colors ${tag === t ? "bg-emerald-600 text-white" : "bg-surface-2 text-muted hover:text-foreground"}`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {groups.length === 0 && <p className="py-10 text-center text-sm text-muted">No quotes match that.</p>}

                {groups.map(([key, list]) => {
                  const book = list[0].book_id ? byId.get(list[0].book_id) : undefined;
                  const cover = book ? coverSrc(book) : "";
                  return (
                    <section key={key}>
                      <div className="mb-4 flex items-center gap-3 border-b border-border-custom pb-3">
                        {cover && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={cover} alt="" loading="lazy" className="h-12 w-8 shrink-0 rounded object-cover" />
                        )}
                        <div className="min-w-0 flex-1">
                          <h2 className="text-sm font-semibold leading-snug text-foreground">{list[0].title || "Unknown book"}</h2>
                          <p className="truncate text-xs text-muted">{book?.author ?? (list[0].book_id ? "" : "No longer in your library")}</p>
                        </div>
                        {list[0].book_id && (
                          <Link href={`/quotes/${list[0].book_id}`} className="shrink-0 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-border-custom">
                            Add more
                          </Link>
                        )}
                      </div>
                      <div className="space-y-6">
                        {list.map(q => (
                          <QuoteItem
                            key={q.id}
                            quote={q}
                            suggestions={suggestions}
                            onTag={setTag}
                            onChanged={next => setQuotes(cur => (cur ?? []).map(x => (x.id === next.id ? next : x)))}
                            onRemoved={id => setQuotes(cur => (cur ?? []).filter(x => x.id !== id))}
                          />
                        ))}
                      </div>
                    </section>
                  );
                })}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
