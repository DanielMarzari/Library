"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";
import { italicParts, pageLabel, quoteToCopy } from "@/lib/quotes";
import type { Quote } from "@/types/book";
import { QuoteForm } from "./QuoteForm";

/** One saved quote, editable in place. The book it's from is named by whatever lists it. */
export function QuoteItem({
  quote,
  suggestions,
  onChanged,
  onRemoved,
  onTag,
}: {
  quote: Quote;
  suggestions: string[];
  onChanged: (q: Quote) => void;
  onRemoved: (id: string) => void;
  /** Makes the tags clickable. */
  onTag?: (tag: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      const { text, html } = quoteToCopy(quote);
      if (typeof ClipboardItem === "undefined") await navigator.clipboard.writeText(text);
      else await navigator.clipboard.write([new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      alert("This browser wouldn't allow copying.");
    }
  };

  const remove = async () => {
    if (!confirm("Remove this quote?")) return;
    try {
      await api.quotes.delete(quote.id);
      onRemoved(quote.id);
    } catch (error) {
      console.error("Error removing quote:", error);
      alert("Could not remove this quote. Nothing was changed.");
    }
  };

  if (editing) {
    return (
      <div className="rounded-xl border border-border-custom bg-surface p-4">
        <QuoteForm
          initial={{ body: quote.body, page: quote.page ?? "", author: quote.author_override ?? "", tags: quote.tags }}
          bookAuthor={quote.author_override ? undefined : quote.author}
          suggestions={suggestions}
          submitLabel="Save"
          onSubmit={async q => { onChanged(await api.quotes.update(quote.id, q)); setEditing(false); }}
          onCancel={() => setEditing(false)}
        />
      </div>
    );
  }

  const where = [quote.author_override, pageLabel(quote.page)].filter(Boolean).join(", ");
  const action = "px-1 py-0.5 text-muted-2 hover:text-foreground transition-colors";
  return (
    <figure className="border-l-2 border-emerald-600 py-0.5 pl-4">
      <blockquote className="whitespace-pre-line break-words text-[15px] leading-relaxed text-foreground">
        {italicParts(quote.body).map((p, i) => (p.italic ? <em key={i}>{p.text}</em> : p.text))}
      </blockquote>
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        {where && <span>{where}</span>}
        {quote.tags.map(t =>
          onTag ? (
            <button key={t} type="button" onClick={() => onTag(t)} className="rounded-full bg-surface-2 px-2 py-0.5 hover:text-foreground">{t}</button>
          ) : (
            <span key={t} className="rounded-full bg-surface-2 px-2 py-0.5">{t}</span>
          )
        )}
        <span className="ml-auto flex gap-2">
          <button type="button" onClick={copy} className={action}>{copied ? "Copied" : "Copy"}</button>
          <button type="button" onClick={() => setEditing(true)} className={action}>Edit</button>
          <button type="button" onClick={remove} className={`${action} hover:text-red-400`}>Remove</button>
        </span>
      </figcaption>
    </figure>
  );
}

/** Tags already on quotes, most used first: `first`'s own ahead of the rest. */
export function tagSuggestions(quotes: Quote[], firstBookId?: string): string[] {
  const uses = new Map<string, number>();
  for (const q of quotes) {
    for (const t of q.tags) uses.set(t, (uses.get(t) ?? 0) + (q.book_id === firstBookId ? 1000 : 1));
  }
  return [...uses.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}
