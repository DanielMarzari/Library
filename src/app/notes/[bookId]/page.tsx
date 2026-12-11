"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api-client";
import { coverSrc } from "@/lib/coverUrl";
import type { Book, BookNote } from "@/types/book";
import { AppNav } from "@/components/AppNav";
import { BookMarks } from "@/components/BookMarks";
import { WritingBox } from "@/components/WritingBox";

/** One book's note, and what's been ticked off it. */
export default function BookNotePage() {
  const { bookId } = useParams<{ bookId: string }>();
  const [book, setBook] = useState<Book | null>(null);
  const [note, setNote] = useState<BookNote | null>(null);
  const [quotes, setQuotes] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let ignore = false;
    Promise.all([api.books.get(bookId), api.notes.forBook(bookId), api.quotes.list(bookId)])
      .then(([b, n, q]) => { if (!ignore) { setBook(b); setNote(n); setQuotes(q.length); setState("ready"); } })
      .catch(error => { console.error("Error loading note:", error); if (!ignore) setState("failed"); });
    return () => { ignore = true; };
  }, [bookId]);

  const cover = book ? coverSrc(book) : "";
  const link = "text-xs text-emerald-500 hover:text-emerald-400";
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-border-custom bg-background/80 backdrop-blur-md">
        <div className="flex w-full items-center gap-3 px-4 py-3">
          <AppNav />
          <Link href="/notes" className="text-sm font-medium text-muted transition-colors hover:text-foreground">← All notes</Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-6">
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
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                  <Link href={`/quotes/${book.id}`} className={link}>{quotes ? `${quotes} ${quotes === 1 ? "quote" : "quotes"}` : "Add quotes"}</Link>
                  <Link href={`/?open=${book.id}`} className={link}>Open in your library</Link>
                </p>
              </div>
            </div>

            <BookMarks bookId={book.id} marks={note} onChange={setNote} />
            <NoteEditor key={book.id} bookId={book.id} initial={note?.body ?? ""} />
          </>
        )}
      </main>
    </div>
  );
}

/**
 * Saves itself shortly after the typing stops. Until a save has gone through,
 * the text is also kept in this browser, and is picked up from there next time.
 */
function NoteEditor({ bookId, initial }: { bookId: string; initial: string }) {
  const draft = `library-note-draft:${bookId}`;
  const [body, setBody] = useState(() => {
    try { return localStorage.getItem(draft) ?? initial; } catch { return initial; }
  });
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const latest = useRef(body);
  const saved = useRef(initial);
  const busy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    // One save at a time, so an older one can't arrive last. The loop picks up
    // whatever was typed meanwhile.
    if (busy.current || latest.current === saved.current) return;
    busy.current = true;
    setState("saving");
    try {
      while (latest.current !== saved.current) {
        const sending = latest.current;
        await api.notes.save(bookId, { body: sending });
        saved.current = sending;
      }
      try { localStorage.removeItem(draft); } catch { /* storage blocked */ }
      setState("saved");
    } catch (error) {
      console.error("Error saving note:", error);
      setState("error");
    } finally {
      busy.current = false;
    }
  }, [bookId, draft]);

  useEffect(() => {
    void flush(); // a draft left over from a save that never went through
    const onHide = () => { if (document.hidden) void flush(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  return (
    <section>
      <WritingBox
        label="Your note"
        value={body}
        onChange={text => {
          setBody(text);
          latest.current = text;
          try { localStorage.setItem(draft, text); } catch { /* storage blocked */ }
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => void flush(), 900);
        }}
        rows={14}
        className="min-h-72"
      />
      <p aria-live="polite" className="mt-2 min-h-4 text-xs text-muted">
        {state === "saving" && "Saving…"}
        {state === "saved" && "Saved"}
        {state === "error" && (
          <span className="text-red-400">
            That didn&apos;t save. Your text is kept on this device.{" "}
            <button type="button" onClick={() => void flush()} className="underline">Try again</button>
          </span>
        )}
      </p>
    </section>
  );
}
