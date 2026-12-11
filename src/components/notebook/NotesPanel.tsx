"use client";

import { useMemo, useState } from "react";
import { withoutItalics } from "@/lib/quotes";
import type { Book, BookNote } from "@/types/book";
import { BookMarks, allDone, marksDone } from "@/components/BookMarks";
import { Italics } from "@/components/Italics";
import { BookLine } from "./BookLine";

type View = "notes" | "todo" | "done";
const PAGE = 30;

/** Every note, and which finished books still want something done. */
export function NotesPanel({
  notes,
  books,
  search,
  onChanged,
}: {
  notes: BookNote[];
  books: Book[];
  search: string;
  onChanged: (note: BookNote) => void;
}) {
  const [view, setView] = useState<View>("notes");
  const [shown, setShown] = useState(PAGE);

  const byBook = useMemo(() => new Map(notes.filter(n => n.book_id).map(n => [n.book_id!, n])), [notes]);
  const bookById = useMemo(() => new Map(books.map(b => [b.id, b])), [books]);
  const written = useMemo(() => notes.filter(n => n.body.trim()), [notes]);
  // Finished books, plus any other that has been started on. Latest finished first.
  const finished = useMemo(
    () => books
      .filter(b => b.status === "read" || marksDone(byBook.get(b.id)) > 0)
      .sort((a, b) => (b.complete_date ?? "").localeCompare(a.complete_date ?? "") || a.title.localeCompare(b.title)),
    [books, byBook]
  );
  const todo = useMemo(() => finished.filter(b => !allDone(byBook.get(b.id))), [finished, byBook]);
  const done = useMemo(() => finished.filter(b => allDone(byBook.get(b.id))), [finished, byBook]);

  const term = search.trim().toLowerCase();
  const has = (...parts: string[]) => !term || parts.join(" ").toLowerCase().includes(term);
  const noteList = written.filter(n => has(n.title, n.author, withoutItalics(n.body)));
  const bookList = (view === "todo" ? todo : done).filter(b => has(b.title, b.author));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <h2 className="mr-2 hidden text-sm font-semibold text-foreground md:block">Notes</h2>
        {([["notes", "Written", written.length], ["todo", "To do", todo.length], ["done", "All done", done.length]] as const).map(([v, label, n]) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => { setView(v); setShown(PAGE); }}
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${view === v ? "bg-emerald-600 text-white" : "bg-surface-2 text-muted hover:text-foreground"}`}
          >
            {label} <span className={view === v ? "text-white/75" : "text-muted-2"}>{n.toLocaleString()}</span>
          </button>
        ))}
      </div>

      {view === "notes" ? (
        <>
          {noteList.length === 0 && (
            <p className="py-10 text-center text-sm text-muted">{term ? "No notes match that." : "No notes yet. Choose a book above to write the first."}</p>
          )}
          <div className="space-y-8">
            {noteList.map(n => (
              <article key={n.id}>
                <BookLine
                  book={n.book_id ? bookById.get(n.book_id) : undefined}
                  title={n.title}
                  href={n.book_id ? `/notes/${n.book_id}` : undefined}
                  action="Edit"
                />
                <p className="mt-3 whitespace-pre-line break-words text-[15px] leading-relaxed text-foreground"><Italics>{n.body}</Italics></p>
                {n.book_id && <div className="mt-3"><BookMarks bookId={n.book_id} marks={n} onChange={onChanged} /></div>}
              </article>
            ))}
          </div>
        </>
      ) : (
        <>
          {view === "todo" && <p className="text-xs text-muted">Books you&apos;ve finished that aren&apos;t summarized, quoted and logged yet.</p>}
          {bookList.length === 0 && (
            <p className="py-10 text-center text-sm text-muted">
              {term ? "No books match that." : view === "todo" ? "Nothing left to do." : "No books are all done yet."}
            </p>
          )}
          <ul className="divide-y divide-border-custom">
            {bookList.slice(0, shown).map(b => (
              <li key={b.id} className="space-y-2.5 py-4 first:pt-0">
                <BookLine book={b} title={b.title} href={`/notes/${b.id}`} action={byBook.get(b.id)?.body.trim() ? "Note" : "Add note"} />
                <BookMarks bookId={b.id} marks={byBook.get(b.id)} onChange={onChanged} />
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
    </div>
  );
}
