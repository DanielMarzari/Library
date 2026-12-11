"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";
import type { BookMarks as Marks, BookNote } from "@/types/book";

const MARKS: Array<{ key: keyof Marks; label: string }> = [
  { key: "summarized_at", label: "Summarized" },
  { key: "quotes_done_at", label: "Quotes out" },
  { key: "references_done_at", label: "References" },
];

export const marksDone = (m?: Marks | null) => MARKS.filter(({ key }) => !!m?.[key]).length;
export const allDone = (m?: Marks | null) => marksDone(m) === MARKS.length;

/** The three things to tick off once a book is finished with. */
export function BookMarks({
  bookId,
  marks,
  onChange,
}: {
  bookId: string;
  marks?: Marks | null;
  onChange: (note: BookNote) => void;
}) {
  const [saving, setSaving] = useState<keyof Marks | null>(null);

  const toggle = async (key: keyof Marks) => {
    if (saving) return;
    setSaving(key);
    try {
      onChange(await api.notes.save(bookId, { [key]: !marks?.[key] }));
    } catch (error) {
      console.error("Error saving mark:", error);
      alert("That didn't save. Try again.");
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="flex flex-wrap gap-1.5">
      {MARKS.map(({ key, label }) => {
        const on = !!marks?.[key];
        return (
          <button
            key={key}
            type="button"
            role="checkbox"
            aria-checked={on}
            onClick={() => toggle(key)}
            title={on ? new Date(marks![key]!).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : undefined}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${on ? "bg-emerald-600 text-white" : "bg-surface-2 text-muted hover:text-foreground"} ${saving === key ? "opacity-60" : ""}`}
          >
            <span aria-hidden="true">{on ? "✓" : "○"}</span>
            {label}
          </button>
        );
      })}
    </div>
  );
}
