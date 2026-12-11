"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api-client";
import { coverSrc } from "@/lib/coverUrl";
import { withoutItalics } from "@/lib/quotes";
import type { Book, BookNote } from "@/types/book";
import { AppNav } from "@/components/AppNav";
import { BookMarks, allDone, marksDone } from "@/components/BookMarks";
import { BookPicker } from "@/components/BookPicker";
import { Italics } from "@/components/Italics";

type View = "notes" | "todo" | "done";
const PAGE = 30;

/** Every note on a book, and which finished books still want something done. */
export default function NotesPage() {
  const [notes, setNotes] = useState<BookNote[] | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>("notes");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    let ignore = false;
    Promise.all([api.notes.list(), api.books.list()])
      .then(([n, b]) => { if (!ignore) { setBooks(b || []); setNotes(n || []); } })
      .catch(error => { console.error("Error loading notes:", error); if (!ignore) setFailed(true); });
    return () => { ignore = true; };
  }, []);

  const byBook = useMemo(() => new Map((notes ?? []).filter(n => n.book_id).map(n => [n.book_id!, n])), [notes]);
  const bookById = useMemo(() => new Map(books.map(b => [b.id, b])), [books]);
  const written = useMemo(() => (notes ?? []).filter(n => n.body.trim()), [notes]);
  // Finished books, plus any other that has been started on. Latest finished first.
  const finished = useMemo(
    () => books
      .filter(b => b.status === "read" || marksDone(byBook.get(b.id)) > 0)
      .sort((a, b) => (b.complete_date ?? "").localeCompare(a.complete_date ?? "") || a.title.localeCompare(b.title)),
    [books, byBook]
  );
  const todo = useMemo(() => finished.filter(b => !allDone(byBook.get(b.id))), [finished, byBook]);
  const done = useMemo(() => finished.filter(b => allDone(byBook.get(b.id))), [finished, byBook]);
  const suggested = useMemo(
    () => finished.filter(b => b.status === "read" && b.complete_date && !byBook.get(b.id)?.body.trim()).slice(0, 5),
    [finished, byBook]
  );

  const term = search.trim().toLowerCase();
  const has = (...parts: Array<string | null | undefined>) => !term || parts.join(" ").toLowerCase().includes(term);
  const noteList = written.filter(n => has(n.title, n.author, withoutItalics(n.body)));
  const bookList = (view === "todo" ? todo : done).filter(b => has(b.title, b.author));

  const changed = (next: BookNote) =>
    setNotes(cur => (cur ?? []).some(n => n.id === next.id) ? cur!.map(n => (n.id === next.id ? next : n)) : [next, ...(cur ?? [])]);
  const show = (v: View) => { setView(v); setShown(PAGE); };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-border-custom bg-background/80 backdrop-blur-md">
        <div className="flex w-full items-center gap-3 px-4 py-3">
          <AppNav />
          <h1 className="min-w-0 flex-1 truncate text-xl font-bold leading-tight tracking-tight">Notes</h1>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-6">
        {failed ? (
          <p className="py-24 text-center text-sm text-muted">Your notes couldn&apos;t be loaded. Try again in a moment.</p>
        ) : !notes ? (
          <div className="flex justify-center py-32">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-custom border-t-emerald-500" />
          </div>
        ) : (
          <>
            <BookPicker
              books={books}
              label="Write a note on a book"
              suggested={suggested}
              suggestedLabel="Lately finished"
              href={id => `/notes/${id}`}
              badge={id => (byBook.get(id)?.body.trim() ? "has a note" : "")}
            />

            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {([["notes", "Notes", written.length], ["todo", "To do", todo.length], ["done", "All done", done.length]] as const).map(([v, label, n]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={view === v}
                    onClick={() => show(v)}
                    className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${view === v ? "bg-emerald-600 text-white" : "bg-surface-2 text-muted hover:text-foreground"}`}
                  >
                    {label} <span className={view === v ? "text-white/75" : "text-muted-2"}>{n.toLocaleString()}</span>
                  </button>
                ))}
              </div>
              <input
                type="search"
                value={search}
                onChange={e => { setSearch(e.target.value); setShown(PAGE); }}
                placeholder={view === "notes" ? "Search your notes" : "Search these books"}
                aria-label={view === "notes" ? "Search your notes" : "Search these books"}
                className="w-full rounded-lg border border-border-custom bg-surface px-3 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              {view === "todo" && <p className="text-xs text-muted">Books you&apos;ve finished that aren&apos;t summarized, quoted and logged yet.</p>}
            </div>

            {view === "notes" ? (
              <>
                {noteList.length === 0 && (
                  <p className="py-10 text-center text-sm text-muted">{term ? "No notes match that." : "No notes yet. Choose a book above to write the first."}</p>
                )}
                <div className="space-y-8">
                  {noteList.map(n => {
                    const book = n.book_id ? bookById.get(n.book_id) : undefined;
                    return (
                      <article key={n.id}>
                        <BookLine
                          title={n.title}
                          author={n.author || (n.book_id ? "" : "No longer in your library")}
                          cover={book ? coverSrc(book) : ""}
                          href={n.book_id ? `/notes/${n.book_id}` : undefined}
                          action="Edit"
                        />
                        <p className="mt-3 whitespace-pre-line break-words text-[15px] leading-relaxed text-foreground"><Italics>{n.body}</Italics></p>
                        {n.book_id && <div className="mt-3"><BookMarks bookId={n.book_id} marks={n} onChange={changed} /></div>}
                      </article>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                {bookList.length === 0 && (
                  <p className="py-10 text-center text-sm text-muted">
                    {term ? "No books match that." : view === "todo" ? "Nothing left to do." : "No books are all done yet."}
                  </p>
                )}
                <ul className="divide-y divide-border-custom">
                  {bookList.slice(0, shown).map(b => (
                    <li key={b.id} className="space-y-2.5 py-4">
                      <BookLine title={b.title} author={b.author} cover={coverSrc(b)} href={`/notes/${b.id}`} action={byBook.get(b.id)?.body.trim() ? "Note" : "Add note"} />
                      <BookMarks bookId={b.id} marks={byBook.get(b.id)} onChange={changed} />
                    </li>
                  ))}
                </ul>
                {bookList.length > shown && (
                  <button type="button" onClick={() => setShown(n => n + PAGE)} className="w-full rounded-lg bg-surface-2 py-2 text-sm text-muted transition-colors hover:text-foreground">
                    Show more ({(bookList.length - shown).toLocaleString()} left)
                  </button>
                )}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function BookLine({ title, author, cover, href, action }: { title: string; author: string; cover: string; href?: string; action: string }) {
  return (
    <div className="flex items-center gap-3">
      {cover && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt="" loading="lazy" className="h-12 w-8 shrink-0 rounded object-cover" />
      )}
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold leading-snug text-foreground">{title || "Unknown book"}</h2>
        <p className="truncate text-xs text-muted">{author}</p>
      </div>
      {href && (
        <Link href={href} className="shrink-0 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-border-custom">{action}</Link>
      )}
    </div>
  );
}
