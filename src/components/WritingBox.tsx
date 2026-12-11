"use client";

import { useEffect, useId, useRef, type RefObject } from "react";
import { toggleItalics } from "@/lib/quotes";
import { useDictation } from "@/lib/useDictation";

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

/**
 * A box for writing prose: typed or dictated, with italics (the button, or
 * Cmd/Ctrl+I) and "--" turning into an em dash.
 */
export function WritingBox({
  label,
  value,
  onChange,
  busy = false,
  autoFocus = false,
  boxRef,
  rows = 4,
  fill = false,
  placeholder,
  className = "",
}: {
  label: string;
  value: string;
  /** `spoken` is true for text that came from the microphone. */
  onChange: (text: string, spoken: boolean) => void;
  /** Saving. The microphone goes off, so nothing more can land in the box. */
  busy?: boolean;
  autoFocus?: boolean;
  boxRef?: RefObject<HTMLTextAreaElement | null>;
  rows?: number;
  /** On a wide screen, be as tall as there is room for and scroll inside, instead of growing. */
  fill?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const ref = boxRef ?? ownRef;
  const id = useId();
  const mic = useDictation(text => onChange(text, true));
  const { cancel } = mic;

  useEffect(() => { if (busy) cancel(); }, [busy, cancel]);

  return (
    <div className={fill ? "lg:flex lg:min-h-0 lg:flex-1 lg:flex-col" : undefined}>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-xs text-muted">{label}</label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            title="Italic (Cmd+I)"
            aria-label="Italic"
            // Pressing a button takes the selection away unless it's stopped from taking focus.
            onMouseDown={e => e.preventDefault()}
            onClick={() => ref.current && italicise(ref.current)}
            className="h-8 w-9 rounded-full bg-surface-2 font-serif text-base italic text-foreground transition-colors hover:bg-border-custom"
          >
            I
          </button>
          {mic.supported && (
            <button
              type="button"
              aria-pressed={mic.listening}
              onClick={() => (mic.listening ? mic.stop() : mic.start(value))}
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
        id={id}
        ref={ref}
        value={value}
        onChange={e => {
          // Typing takes over, so the recogniser can't write over a correction.
          cancel();
          const el = e.target, before = el.value.slice(0, el.selectionStart);
          const typing = !/^(delete|history)/.test((e.nativeEvent as InputEvent).inputType ?? "");
          if (typing && /(--|\u2014-)$/.test(before) && !/---$/.test(before)) {
            // This is an edit of its own, so it comes back through here.
            replaceRange(el, before.length - 2, before.length, "\u2014");
            return;
          }
          onChange(el.value, false);
        }}
        onKeyDown={e => {
          if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "i") {
            e.preventDefault();
            italicise(e.currentTarget);
          }
        }}
        rows={rows}
        autoFocus={autoFocus}
        placeholder={placeholder}
        className={`w-full rounded-lg border border-border-custom bg-background px-3 py-2 text-base sm:text-sm leading-relaxed text-foreground placeholder:text-muted-2 focus:outline-none focus:ring-2 focus:ring-emerald-600 field-sizing-content ${fill ? "lg:field-sizing-fixed lg:flex-1 lg:resize-none" : ""} ${className}`}
      />
      <p aria-live="polite" className="text-xs empty:hidden">
        {mic.problem ? (
          <span className="mt-1.5 block text-red-400">{mic.problem}</span>
        ) : mic.listening ? (
          <span className="mt-1.5 block text-muted">Listening. Say the punctuation: comma, period, semicolon, em dash, question mark, exclamation point, open or close quote, open or close parenthesis, new paragraph.</span>
        ) : null}
      </p>
    </div>
  );
}
