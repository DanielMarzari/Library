"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Book } from "@/types/book";

/** Find a book and go somewhere with it. Suggests a few before anything is typed. */
export function BookPicker({
  books,
  label,
  suggested,
  suggestedLabel,
  href,
  badge,
}: {
  books: Book[];
  label: string;
  suggested: Book[];
  suggestedLabel: string;
  href: (bookId: string) => string;
  /** A few words shown beside a book, if there are any to say. */
  badge?: (bookId: string) => string;
}) {
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState("");
  const searching = text.trim() !== "";

  const hits = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return suggested;
    const starts = (b: Book) => (b.title.toLowerCase().startsWith(words.join(" ")) ? 0 : 1);
    return books
      .filter(b => {
        const hay = `${b.title} ${b.author}`.toLowerCase();
        return words.every(w => hay.includes(w));
      })
      .sort((a, b) => starts(a) - starts(b) || (b.last_read_at ?? "").localeCompare(a.last_read_at ?? "") || a.title.localeCompare(b.title))
      .slice(0, 8);
  }, [books, suggested, text]);

  return (
    <section className="rounded-xl border border-border-custom bg-surface p-4">
      <form onSubmit={e => { e.preventDefault(); if (searching && hits[0]) router.push(href(hits[0].id)); }}>
        <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-foreground">{label}</label>
        <input
          id={id}
          type="search"
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="Title or author"
          autoComplete="off"
          className="w-full rounded-lg border border-border-custom bg-background px-3 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
      </form>
      {!searching && hits.length > 0 && <p className="mt-3 text-xs text-muted">{suggestedLabel}</p>}
      {searching && hits.length === 0 && <p className="mt-3 text-sm text-muted">Nothing in your library matches that.</p>}
      {hits.length > 0 && (
        <ul className="-mx-2 mt-1">
          {hits.map(b => {
            const note = badge?.(b.id);
            return (
              <li key={b.id}>
                <Link href={href(b.id)} className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-foreground">{b.title}{b.volume ? `, ${b.volume}` : ""}</span>
                    <span className="block truncate text-xs text-muted">{b.author}</span>
                  </span>
                  {note && <span className="shrink-0 text-xs text-muted-2">{note}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
