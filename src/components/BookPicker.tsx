"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Book } from "@/types/book";

/** Find a book and go somewhere with it. Suggests a few before anything is typed. */
export function BookPicker({
  books,
  placeholder,
  suggested,
  suggestedLabel,
  href,
  badge,
}: {
  books: Book[];
  placeholder: string;
  suggested: Book[];
  suggestedLabel: string;
  href: (bookId: string) => string;
  /** A few words shown beside a book, if there are any to say. */
  badge?: (bookId: string) => string;
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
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

  const open = focused && (searching || hits.length > 0);
  return (
    <div
      className="relative"
      onFocus={() => setFocused(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}
      onKeyDown={e => { if (e.key === "Escape") setFocused(false); }}
    >
      <form onSubmit={e => { e.preventDefault(); if (searching && hits[0]) router.push(href(hits[0].id)); }}>
        <input
          type="search"
          value={text}
          onChange={e => { setText(e.target.value); setFocused(true); }}
          placeholder={placeholder}
          aria-label={placeholder}
          autoComplete="off"
          className="w-full rounded-lg border border-border-custom bg-surface px-3 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
      </form>
      {open && (
        <div
          // A press here would blur the field and close the list before the click landed.
          onMouseDown={e => e.preventDefault()}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-border-custom bg-surface p-2 shadow-xl"
        >
          {!searching && <p className="px-2 pb-1 pt-1 text-xs text-muted">{suggestedLabel}</p>}
          {hits.length === 0 && <p className="p-2 text-sm text-muted">Nothing in your library matches that.</p>}
          <ul>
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
        </div>
      )}
    </div>
  );
}
