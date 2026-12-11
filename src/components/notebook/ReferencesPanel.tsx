"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, type Recommendation, type ReferenceMatch } from "@/lib/api-client";
import { searchArticles, searchBooksLoosely } from "@/lib/bookLookup";
import { sourceBookIds } from "@/lib/references";

type Kind = "book" | "article";

/** Something that could be added. */
interface Candidate {
  item_type: Kind;
  title: string;
  author: string | null;
  isbn?: string | null;
  cover_url?: string | null;
  doi?: string | null;
  journal?: string | null;
  url?: string | null;
  year?: number | null;
}

const inputCls =
  "w-full rounded-lg border border-border-custom bg-background px-3 py-2 text-base sm:text-sm text-foreground placeholder:text-muted-2 focus:outline-none focus:ring-2 focus:ring-emerald-600";
const details = (r: { author?: string | null; journal?: string | null; year?: number | null }) =>
  [r.author, r.journal, r.year].filter(Boolean).join(", ");

async function find(kind: Kind, text: string): Promise<Candidate[]> {
  if (kind === "article") {
    return (await searchArticles(text)).map(a => ({
      item_type: "article", title: a.title, author: a.author === "Unknown Author" ? null : a.author,
      doi: a.doi, journal: a.journal, url: a.url, year: a.publication_year,
    }));
  }
  return (await searchBooksLoosely(text)).map(b => ({
    item_type: "book", title: b.title, author: b.author === "Unknown Author" ? null : b.author || null, isbn: b.isbn || null, cover_url: b.cover_url, year: b.publish_year ?? null,
  }));
}

/**
 * The books and articles a book sends you on to. Each one goes on the
 * recommendations, marked as having come from here.
 */
export function ReferencesPanel({ bookId }: { bookId: string }) {
  const [refs, setRefs] = useState<Recommendation[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<Kind>("book");
  const [text, setText] = useState("");
  const [results, setResults] = useState<Candidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [byHand, setByHand] = useState<Candidate | null>(null);
  const [ask, setAsk] = useState<{ item: Candidate; match: ReferenceMatch } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  useEffect(() => {
    let ignore = false;
    api.references.forBook(bookId)
      .then(r => { if (!ignore) setRefs(r); })
      .catch(error => { console.error("Error loading references:", error); if (!ignore) setFailed(true); });
    return () => { ignore = true; };
  }, [bookId]);

  // Search once the typing pauses. `latest` drops answers to older questions.
  useEffect(() => {
    const q = text.trim();
    const mine = ++latest.current;
    if (q.length < 3) return;
    const t = setTimeout(async () => {
      setSearching(true);
      let found: Candidate[] = [];
      try { found = await find(kind, q); } catch (error) { console.error("Reference search failed:", error); }
      if (latest.current !== mine) return;
      setResults(found);
      setSearching(false);
    }, 450);
    return () => clearTimeout(t);
  }, [text, kind]);

  const clear = () => {
    latest.current++;
    setText("");
    setResults(null);
    setSearching(false);
    setByHand(null);
    setAsk(null);
  };

  const finish = (msg: string, row?: Recommendation) => {
    if (row) setRefs(cur => [row, ...(cur ?? []).filter(r => r.id !== row.id)]);
    clear();
    setMessage({ text: msg });
    inputRef.current?.focus();
  };

  const guarded = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (error) {
      console.error("Error saving reference:", error);
      setMessage({ text: "That didn't save. Try again.", bad: true });
    } finally {
      setBusy(false);
    }
  };

  const create = async (item: Candidate) => {
    // The server takes an array here and stores it as JSON.
    const row = await api.recommendations.create({ ...item, source_book_ids: [bookId] } as unknown as Partial<Recommendation>);
    finish(`Added ${item.title}.`, row);
  };

  /** It's on the recommendations already, so say it came from this book too. */
  const link = async (match: ReferenceMatch) => {
    if (match.source_book_ids.includes(bookId)) return finish(`${match.title} is already on this list.`);
    const ids = [...match.source_book_ids, bookId];
    const row = await api.recommendations.update(match.id, { source_book_ids: JSON.stringify(ids), source_book_id: ids[0] });
    finish(`${match.title} was already on your recommendations. Added it here too.`, row);
  };

  const add = (item: Candidate) => guarded(async () => {
    const match = await api.references.match(item);
    if (!match) await create(item);
    else if (match.kind === "listed" && match.sure) await link(match);
    else setAsk({ item, match });
  });

  const remove = (r: Recommendation) => guarded(async () => {
    const rest = sourceBookIds(r).filter(id => id !== bookId);
    const elsewhere = rest.length > 0 || !!r.recommended_by || !!r.starred;
    if (!confirm(elsewhere
      ? `Take "${r.title}" off this list? It stays on your recommendations.`
      : `Remove "${r.title}"? This deletes it from your recommendations too.`)) return;
    if (elsewhere) {
      await api.recommendations.update(r.id, {
        source_book_ids: rest.length ? JSON.stringify(rest) : null,
        source_book_id: rest[0] ?? null,
      });
    } else {
      await api.recommendations.delete(r.id);
    }
    setRefs(cur => (cur ?? []).filter(x => x.id !== r.id));
  });

  const q = text.trim();
  const small = "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50";
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">
          References {!!refs?.length && <span className="font-normal text-muted-2">{refs.length}</span>}
        </h2>
        <div className="flex rounded-lg bg-surface-2 p-0.5">
          {(["book", "article"] as const).map(k => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => { setKind(k); setResults(null); setByHand(null); setAsk(null); inputRef.current?.focus(); }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${kind === k ? "bg-emerald-600 text-white" : "text-muted hover:text-foreground"}`}
            >
              {k}
            </button>
          ))}
        </div>
      </div>

      <input
        ref={inputRef}
        type="search"
        value={text}
        onChange={e => { setText(e.target.value); setResults(null); setByHand(null); setAsk(null); setMessage(null); }}
        placeholder={kind === "book" ? "Add a book: title, author or ISBN" : "Add an article: title, author or DOI"}
        aria-label={kind === "book" ? "Add a book" : "Add an article"}
        autoComplete="off"
        className={inputCls}
      />

      {ask ? (
        <div className="space-y-2.5 rounded-lg border border-border-custom bg-surface p-3">
          <p className="text-sm text-foreground">
            {ask.match.kind === "owned"
              ? ask.match.sure ? "You already own this:" : "You may already own this:"
              : "This may already be on your recommendations:"}{" "}
            <span className="font-semibold">{ask.match.title}</span>{ask.match.author ? `, ${ask.match.author}` : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            {ask.match.kind === "listed" && (
              <button type="button" disabled={busy} onClick={() => guarded(() => link(ask.match))} className={`${small} bg-emerald-600 text-white hover:bg-emerald-500`}>That&apos;s it</button>
            )}
            <button type="button" disabled={busy} onClick={() => guarded(() => create(ask.item))} className={`${small} bg-surface-2 text-foreground hover:bg-border-custom`}>
              {ask.match.sure ? "Add anyway" : "Different one, add it"}
            </button>
            <button type="button" onClick={clear} className={`${small} text-muted hover:text-foreground`}>{ask.match.kind === "owned" ? "Don't add" : "Cancel"}</button>
          </div>
        </div>
      ) : byHand ? (
        <form
          onSubmit={e => { e.preventDefault(); if (byHand.title.trim()) add({ ...byHand, title: byHand.title.trim(), author: byHand.author?.trim() || null, journal: byHand.journal?.trim() || null }); }}
          className="space-y-2 rounded-lg border border-border-custom bg-surface p-3"
        >
          <input value={byHand.title} onChange={e => setByHand({ ...byHand, title: e.target.value })} placeholder="Title" aria-label="Title" className={inputCls} />
          <input value={byHand.author ?? ""} onChange={e => setByHand({ ...byHand, author: e.target.value })} placeholder="Author" aria-label="Author" autoFocus className={inputCls} />
          {byHand.item_type === "article" && (
            <input value={byHand.journal ?? ""} onChange={e => setByHand({ ...byHand, journal: e.target.value })} placeholder="Journal" aria-label="Journal" className={inputCls} />
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !byHand.title.trim()} className={`${small} bg-emerald-600 text-white hover:bg-emerald-500`}>{busy ? "Adding…" : "Add"}</button>
            <button type="button" onClick={() => setByHand(null)} className={`${small} text-muted hover:text-foreground`}>Cancel</button>
          </div>
        </form>
      ) : q.length >= 3 && (searching || results) ? (
        <ul className="divide-y divide-border-custom rounded-lg border border-border-custom bg-surface">
          {searching && !results && <li className="px-3 py-2 text-xs text-muted">Searching…</li>}
          {results?.map((r, i) => (
            <li key={`${r.doi ?? r.isbn ?? r.title}-${i}`}>
              <button type="button" disabled={busy} onClick={() => add(r)} className="block w-full px-3 py-2 text-left transition-colors hover:bg-surface-2 disabled:opacity-50">
                <span className="block text-sm leading-snug text-foreground">{r.title}</span>
                <span className="block truncate text-xs text-muted">{details(r)}</span>
              </button>
            </li>
          ))}
          {results && (
            <li>
              <button type="button" onClick={() => setByHand({ item_type: kind, title: q, author: null })} className="block w-full px-3 py-2 text-left text-xs text-muted transition-colors hover:bg-surface-2 hover:text-foreground">
                {results.length ? "None of these? Add it by hand" : "Nothing found. Add it by hand"}
              </button>
            </li>
          )}
        </ul>
      ) : null}

      <p aria-live="polite" className="text-xs empty:hidden">
        {message && <span className={message.bad ? "text-red-400" : "text-emerald-500"}>{message.text}</span>}
      </p>

      {failed && <p className="text-sm text-muted">The references couldn&apos;t be loaded.</p>}
      {!!refs?.length && (
        <ul className="divide-y divide-border-custom">
          {refs.map(r => (
            <li key={r.id} className="flex items-baseline gap-2 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm leading-snug text-foreground">{r.title}</p>
                <p className="truncate text-xs text-muted">{[r.item_type === "article" ? "Article" : "", details(r)].filter(Boolean).join(": ")}</p>
              </div>
              <Link href={`/recommendations/manage?edit=${r.id}`} className="shrink-0 px-1 text-xs text-muted-2 transition-colors hover:text-foreground">Edit</Link>
              <button type="button" onClick={() => remove(r)} className="shrink-0 px-1 text-xs text-muted-2 transition-colors hover:text-red-400">Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
