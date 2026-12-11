"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { QuoteInput } from "@/lib/api-client";
import { toggleItalics } from "@/lib/quotes";
import { addTopic, topicKey } from "@/lib/topics";
import { useDictation } from "@/lib/useDictation";

const inputCls =
  "w-full rounded-lg border border-border-custom bg-background px-3 py-2 text-base sm:text-sm text-foreground placeholder:text-muted-2 focus:outline-none focus:ring-2 focus:ring-emerald-600";

const EMPTY: QuoteInput = { body: "", page: "", author: "", tags: [] };

/** Replaces part of a text box the way typing would, so Cmd+Z can undo it. */
function replaceRange(el: HTMLTextAreaElement, from: number, to: number, text: string) {
  el.focus();
  el.setSelectionRange(from, to);
  if (document.execCommand("insertText", false, text)) return;
  el.setRangeText(text, from, to, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function italicise(el: HTMLTextAreaElement) {
  let { selectionStart: from, selectionEnd: to } = el;
  const v = el.value;
  if (from === to) {
    replaceRange(el, from, to, "**");
    el.setSelectionRange(from + 1, from + 1);
    return;
  }
  // Selecting just the words of something in italics should take them off.
  if (v[from - 1] === "*" && v[to] === "*") { from--; to++; }
  const next = toggleItalics(v.slice(from, to));
  replaceRange(el, from, to, next);
  el.setSelectionRange(from, from + next.length);
}

function readDraft(key?: string): QuoteInput {
  if (!key) return EMPTY;
  try {
    const d = JSON.parse(localStorage.getItem(key) || "null");
    return d && typeof d.body === "string" ? { ...EMPTY, ...d } : EMPTY;
  } catch {
    return EMPTY;
  }
}

/**
 * Where a quote is typed or dictated, new or existing.
 *
 * Built for copying several out of one book in a sitting, so it asks for the
 * quote, its page and any tags, and folds the rest away. Saving clears the form for
 * the next one, and so does Enter from the page box or Cmd/Ctrl+Enter anywhere. With `draftKey`, whatever is half-typed is kept in this browser
 * until it's saved, because a long passage typed on a phone is the thing here
 * most worth not losing.
 */
export function QuoteForm({
  initial,
  bookAuthor,
  suggestions,
  draftKey,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: QuoteInput;
  bookAuthor?: string;
  /** Tags to offer, likeliest first. */
  suggestions: string[];
  draftKey?: string;
  submitLabel: string;
  onSubmit: (q: QuoteInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [q, setQ] = useState<QuoteInput>(() => initial ?? readDraft(draftKey));
  const [tagText, setTagText] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [speaker, setSpeaker] = useState(() => q.author !== "");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const dictated = useRef(false);
  const id = useId();

  const set = (patch: Partial<QuoteInput>) => {
    setQ(cur => ({ ...cur, ...patch }));
    if (state !== "saving") setState("idle");
  };

  const mic = useDictation(body => { dictated.current = true; set({ body }); });

  useEffect(() => {
    if (!draftKey) return;
    try {
      const blank = !q.body && !q.page && !q.author && q.tags.length === 0;
      if (blank) localStorage.removeItem(draftKey);
      else localStorage.setItem(draftKey, JSON.stringify(q));
    } catch { /* private window, or storage blocked */ }
  }, [draftKey, q]);

  /** Commas and Enter both end a tag; a pasted "a, b, c" makes three. */
  const withTyped = (tags: string[], text: string) =>
    text.split(",").reduce((acc, t) => addTopic(acc, t), tags);

  const submit = async () => {
    const tags = withTyped(q.tags, tagText);
    const next = { ...q, tags };
    if (!next.body.trim() || state === "saving") return;
    mic.cancel();
    setState("saving");
    try {
      await onSubmit(next);
      if (onCancel) return; // editing: the form is about to go away
      setQ(EMPTY);
      setTagText("");
      setState("saved");
      // After dictating, leave focus alone: it would raise a phone's keyboard
      // over the button needed next.
      if (!dictated.current) bodyRef.current?.focus();
      dictated.current = false;
    } catch (error) {
      console.error("Error saving quote:", error);
      setState("error");
    }
  };

  const chosen = new Set(q.tags.map(topicKey));
  const offered = suggestions.filter(t => !chosen.has(topicKey(t))).slice(0, 8);

  return (
    <form
      onSubmit={e => { e.preventDefault(); submit(); }}
      onKeyDown={e => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
        if (e.key === "Escape" && onCancel) onCancel();
      }}
      className="space-y-3"
    >
      <div>
        <div className="mb-1.5 flex items-center justify-between gap-3">
          <label htmlFor={`${id}-body`} className="text-xs text-muted">Quote</label>
          <div className="flex items-center gap-2">
          <button
            type="button"
            title="Italic (Cmd+I)"
            aria-label="Italic"
            // Pressing a button takes the selection away unless it's stopped from taking focus.
            onMouseDown={e => e.preventDefault()}
            onClick={() => bodyRef.current && italicise(bodyRef.current)}
            className="h-8 w-9 rounded-full bg-surface-2 font-serif text-base italic text-foreground transition-colors hover:bg-border-custom"
          >
            I
          </button>
          {mic.supported && (
            <button
              type="button"
              aria-pressed={mic.listening}
              onClick={() => (mic.listening ? mic.stop() : mic.start(q.body))}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${mic.listening ? "bg-red-600 text-white hover:bg-red-500" : "bg-surface-2 text-foreground hover:bg-border-custom"}`}
            >
              <svg viewBox="0 0 24 24" className={`h-4 w-4 ${mic.listening ? "animate-pulse" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v4" />
              </svg>
              {mic.listening ? "Stop" : "Dictate"}
            </button>
          )}
          </div>
        </div>
        <textarea
          id={`${id}-body`}
          ref={bodyRef}
          value={q.body}
          onChange={e => {
            // Typing takes over, so the recogniser can't write over a correction.
            mic.cancel();
            dictated.current = false;
            const el = e.target, at = el.selectionStart;
            const typing = !/^(delete|history)/.test((e.nativeEvent as InputEvent).inputType ?? "");
            if (typing && /(--|\u2014-)$/.test(el.value.slice(0, at)) && !/---$/.test(el.value.slice(0, at))) {
              // This is an edit of its own, so it comes back through here.
              replaceRange(el, at - 2, at, "\u2014");
              return;
            }
            set({ body: el.value });
          }}
          onKeyDown={e => {
            if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "i") {
              e.preventDefault();
              italicise(e.currentTarget);
            }
          }}
          rows={4}
          autoFocus={!!onCancel}
          className={`${inputCls} field-sizing-content min-h-28 max-h-[60vh] leading-relaxed`}
        />
        <p aria-live="polite" className="text-xs empty:hidden">
          {mic.problem ? (
            <span className="mt-1.5 block text-red-400">{mic.problem}</span>
          ) : mic.listening ? (
            <span className="mt-1.5 block text-muted">Listening. Say punctuation out loud: comma, period, open quote, close quote, new paragraph.</span>
          ) : null}
        </p>
      </div>

      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3">
        <div>
          <label htmlFor={`${id}-page`} className="mb-1 block text-xs text-muted">Page</label>
          <input id={`${id}-page`} value={q.page} onChange={e => set({ page: e.target.value })} autoComplete="off" className={inputCls} />
        </div>
        <div>
          <label htmlFor={`${id}-tags`} className="mb-1 block text-xs text-muted">Tags</label>
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border-custom bg-background px-2 py-1.5 focus-within:ring-2 focus-within:ring-emerald-600">
            {q.tags.map(t => (
              <span key={t} className="inline-flex items-center gap-1 rounded-full bg-surface-2 py-0.5 pl-2 pr-1 text-xs text-foreground">
                {t}
                <button type="button" aria-label={`Remove tag ${t}`} onClick={() => set({ tags: q.tags.filter(x => x !== t) })} className="px-1 text-muted hover:text-red-400">×</button>
              </span>
            ))}
            <input
              id={`${id}-tags`}
              value={tagText}
              onChange={e => {
                const v = e.target.value;
                if (!v.includes(",")) { setTagText(v); return; }
                const cut = v.lastIndexOf(",");
                set({ tags: withTyped(q.tags, v.slice(0, cut)) });
                setTagText(v.slice(cut + 1).trimStart());
              }}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  set({ tags: withTyped(q.tags, tagText) });
                  setTagText("");
                } else if (e.key === "Backspace" && !tagText && q.tags.length) {
                  set({ tags: q.tags.slice(0, -1) });
                }
              }}
              list={`${id}-tag-list`}
              placeholder={q.tags.length ? "" : "Add a tag, then Enter"}
              autoComplete="off"
              className="min-w-24 flex-1 bg-transparent px-1 py-0.5 text-base sm:text-sm text-foreground placeholder:text-muted-2 focus:outline-none"
            />
            <datalist id={`${id}-tag-list`}>
              {suggestions.map(t => <option key={t} value={t} />)}
            </datalist>
          </div>
          {offered.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {offered.map(t => (
                <button key={t} type="button" onClick={() => set({ tags: addTopic(q.tags, t) })} className="rounded-full border border-border-custom px-2 py-0.5 text-xs text-muted hover:text-foreground">
                  + {t}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {speaker && (
        <div>
          <label htmlFor={`${id}-author`} className="mb-1 block text-xs text-muted">Who said it, if not {bookAuthor || "the author"}</label>
          <input id={`${id}-author`} value={q.author} onChange={e => set({ author: e.target.value })} autoComplete="off" className={inputCls} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!q.body.trim() || state === "saving"} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50">
          {state === "saving" ? "Saving…" : submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-sm text-muted hover:text-foreground">Cancel</button>
        )}
        <button type="button" aria-expanded={speaker} onClick={() => setSpeaker(x => !x)} className="ml-auto py-2 text-xs text-muted hover:text-foreground">
          Someone else said it
        </button>
      </div>
      <p aria-live="polite" className="text-xs empty:hidden">
        {state === "saved" && <span className="text-emerald-500">Saved. Ready for the next one.</span>}
        {state === "error" && <span className="text-red-400">That didn&apos;t save. Your text is still here; try again.</span>}
      </p>
    </form>
  );
}
