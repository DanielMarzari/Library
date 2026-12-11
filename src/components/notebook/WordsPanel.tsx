"use client";

import { useId, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import Link from "next/link";
import { api, type WordInput } from "@/lib/api-client";
import { pageLabel } from "@/lib/quotes";
import type { Word } from "@/types/book";

const inputCls =
  "w-full rounded-lg border border-border-custom bg-background px-3 py-2 text-base sm:text-sm text-foreground placeholder:text-muted-2 focus:outline-none focus:ring-2 focus:ring-emerald-600";
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Words to look up and learn: all of them, or with `bookId` the ones out of that book. */
export function WordsPanel({
  words,
  bookId,
  search = "",
  onWords,
}: {
  /** Every word, whichever book it's from. */
  words: Word[];
  bookId?: string;
  search?: string;
  onWords: Dispatch<SetStateAction<Word[]>>;
}) {
  const [byLetter, setByLetter] = useState(false);

  const list = useMemo(() => {
    const term = search.trim().toLowerCase();
    const out = words.filter(w =>
      (!bookId || w.book_id === bookId) &&
      (!term || [w.word, w.meaning, w.title].join(" ").toLowerCase().includes(term))
    );
    // They arrive newest first.
    return byLetter ? out.sort((a, b) => a.word.localeCompare(b.word, undefined, { sensitivity: "base" })) : out;
  }, [words, bookId, search, byLetter]);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border-custom bg-surface p-4">
        <WordForm
          others={words}
          submitLabel="Add word"
          withPage={!!bookId}
          onSubmit={async w => {
            const made = await api.words.create({ ...w, book_id: bookId });
            onWords(cur => [made, ...cur]);
          }}
        />
      </div>

      {list.length > 1 && (
        <div className="flex items-center justify-between gap-2 text-xs text-muted">
          <span>{list.length.toLocaleString()} words</span>
          <button type="button" onClick={() => setByLetter(x => !x)} className="py-1 hover:text-foreground">
            {byLetter ? "Sorted A to Z" : "Newest first"}
          </button>
        </div>
      )}
      {list.length === 0 && (
        <p className="py-6 text-center text-sm text-muted">{search.trim() ? "No words match that." : "No words yet."}</p>
      )}
      <ul className="divide-y divide-border-custom">
        {list.map(w => (
          <WordItem
            key={w.id}
            word={w}
            showBook={!bookId}
            others={words.filter(x => x.id !== w.id)}
            onChanged={next => onWords(cur => cur.map(x => (x.id === next.id ? next : x)))}
            onRemoved={() => onWords(cur => cur.filter(x => x.id !== w.id))}
          />
        ))}
      </ul>
    </div>
  );
}

function WordItem({
  word,
  showBook,
  others,
  onChanged,
  onRemoved,
}: {
  word: Word;
  showBook: boolean;
  others: Word[];
  onChanged: (w: Word) => void;
  onRemoved: () => void;
}) {
  const [editing, setEditing] = useState(false);

  const remove = async () => {
    if (!confirm(`Remove "${word.word}"?`)) return;
    try {
      await api.words.delete(word.id);
      onRemoved();
    } catch (error) {
      console.error("Error removing word:", error);
      alert("Could not remove this word. Nothing was changed.");
    }
  };

  if (editing) {
    return (
      <li className="py-3">
        <WordForm
          initial={{ word: word.word, meaning: word.meaning ?? "", page: word.page ?? "" }}
          others={others}
          submitLabel="Save"
          withPage
          onSubmit={async w => { onChanged(await api.words.update(word.id, w)); setEditing(false); }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  const action = "px-1 py-0.5 text-xs text-muted-2 transition-colors hover:text-foreground";
  return (
    <li className="py-3">
      <div className="flex items-baseline gap-2">
        <p className="min-w-0 flex-1 break-words text-[15px] font-semibold text-foreground">{word.word}</p>
        <button type="button" onClick={() => setEditing(true)} className={action}>{word.meaning ? "Edit" : "Add meaning"}</button>
        <button type="button" onClick={remove} className={`${action} hover:text-red-400`}>Remove</button>
      </div>
      {word.meaning && <p className="mt-0.5 whitespace-pre-line break-words text-sm leading-relaxed text-foreground">{word.meaning}</p>}
      {(word.page || (showBook && word.title)) && (
        <p className="mt-1 text-xs text-muted">
          {showBook && word.title && (word.book_id
            ? <Link href={`/words/${word.book_id}`} className="hover:text-foreground">{word.title}</Link>
            : word.title)}
          {showBook && word.title && word.page && ", "}
          {pageLabel(word.page)}
        </p>
      )}
    </li>
  );
}

/** Made for adding several in a row: Enter saves from any field and goes back to the word. */
function WordForm({
  initial,
  others,
  submitLabel,
  withPage,
  onSubmit,
  onCancel,
}: {
  initial?: WordInput;
  /** Words already kept, to say so if one is typed again. */
  others: Word[];
  submitLabel: string;
  withPage: boolean;
  onSubmit: (w: WordInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [w, setW] = useState<WordInput>(initial ?? { word: "", meaning: "", page: "" });
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  const wordRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const already = w.word.trim() ? others.find(o => same(o.word, w.word)) : undefined;

  const set = (patch: Partial<WordInput>) => {
    setW(cur => ({ ...cur, ...patch }));
    if (state === "error") setState("idle");
  };

  const submit = async () => {
    if (!w.word.trim() || state === "saving") return;
    setState("saving");
    try {
      await onSubmit(w);
      if (onCancel) return; // editing: the form is about to go away
      setW({ word: "", meaning: "", page: "" });
      setState("idle");
      wordRef.current?.focus();
    } catch (error) {
      console.error("Error saving word:", error);
      setState("error");
    }
  };

  return (
    <form
      onSubmit={e => { e.preventDefault(); submit(); }}
      onKeyDown={e => { if (e.key === "Escape" && onCancel) onCancel(); }}
      className="space-y-3"
    >
      <div className={`grid gap-3 ${withPage ? "grid-cols-[minmax(0,1fr)_4.5rem]" : ""}`}>
        <div>
          <label htmlFor={`${id}-word`} className="mb-1 block text-xs text-muted">Word</label>
          <input id={`${id}-word`} ref={wordRef} value={w.word} onChange={e => set({ word: e.target.value })} autoFocus={!!onCancel} autoComplete="off" autoCapitalize="none" className={inputCls} />
        </div>
        {withPage && (
          <div>
            <label htmlFor={`${id}-page`} className="mb-1 block text-xs text-muted">Page</label>
            <input id={`${id}-page`} value={w.page} onChange={e => set({ page: e.target.value })} autoComplete="off" className={inputCls} />
          </div>
        )}
      </div>
      <div>
        <label htmlFor={`${id}-meaning`} className="mb-1 block text-xs text-muted">Meaning (optional)</label>
        <input id={`${id}-meaning`} value={w.meaning} onChange={e => set({ meaning: e.target.value })} autoComplete="off" className={inputCls} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!w.word.trim() || state === "saving"} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50">
          {state === "saving" ? "Saving…" : submitLabel}
        </button>
        {onCancel && <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-sm text-muted hover:text-foreground">Cancel</button>}
      </div>
      <p aria-live="polite" className="text-xs empty:hidden">
        {state === "error" ? (
          <span className="text-red-400">That didn&apos;t save. Try again.</span>
        ) : already ? (
          <span className="text-muted">Already on your list{already.title ? `, from ${already.title}` : ""}.</span>
        ) : null}
      </p>
    </form>
  );
}
