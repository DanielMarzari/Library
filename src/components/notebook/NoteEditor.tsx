"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { WritingBox } from "@/components/WritingBox";

/**
 * Saves itself shortly after the typing stops. Until a save has gone through,
 * the text is also kept in this browser, and is picked up from there next time.
 */
export function NoteEditor({ bookId, initial }: { bookId: string; initial: string }) {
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
    <section className="lg:flex lg:h-full lg:flex-col">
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
        fill
        className="min-h-72 lg:min-h-24"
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
