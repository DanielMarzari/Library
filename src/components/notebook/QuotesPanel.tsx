"use client";

import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { byPage, withoutItalics } from "@/lib/quotes";
import { topicKey } from "@/lib/topics";
import type { Book, Quote } from "@/types/book";
import { BookLine } from "./BookLine";
import { QuoteItem, tagSuggestions } from "./QuoteItem";

const TAGS_SHOWN = 20;

/** Every quote, gathered under the book it came from. */
export function QuotesPanel({
  quotes,
  books,
  search,
  onQuotes,
}: {
  quotes: Quote[];
  books: Book[];
  search: string;
  onQuotes: Dispatch<SetStateAction<Quote[]>>;
}) {
  const [tag, setTag] = useState<string | null>(null);
  const bookById = useMemo(() => new Map(books.map(b => [b.id, b])), [books]);
  const suggestions = useMemo(() => tagSuggestions(quotes), [quotes]);
  const first = suggestions.slice(0, TAGS_SHOWN);
  const tags = tag && !first.includes(tag) ? [tag, ...first.slice(0, -1)] : first;

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const key = tag ? topicKey(tag) : null;
    const out = new Map<string, Quote[]>();
    // The list arrives newest first, so groups come out in order of the book
    // most recently quoted.
    for (const q of quotes) {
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <h2 className="mr-2 hidden text-sm font-semibold text-foreground md:block">
          Quotes <span className="font-normal text-muted-2">{quotes.length.toLocaleString()}</span>
        </h2>
        {tags.map(t => (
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

      {groups.length === 0 && (
        <p className="py-10 text-center text-sm text-muted">
          {quotes.length === 0 ? "No quotes yet. Choose a book above to add the first." : "No quotes match that."}
        </p>
      )}

      <div className="space-y-8">
        {groups.map(([key, list]) => {
          const id = list[0].book_id;
          return (
            <section key={key}>
              <div className="mb-4 border-b border-border-custom pb-3">
                <BookLine book={id ? bookById.get(id) : undefined} title={list[0].title} href={id ? `/quotes/${id}` : undefined} action="Add more" />
              </div>
              <div className="space-y-6">
                {list.map(q => (
                  <QuoteItem
                    key={q.id}
                    quote={q}
                    suggestions={suggestions}
                    onTag={setTag}
                    onChanged={next => onQuotes(cur => cur.map(x => (x.id === next.id ? next : x)))}
                    onRemoved={gone => onQuotes(cur => cur.filter(x => x.id !== gone))}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
