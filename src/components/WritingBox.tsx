"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { fromDom, pastedHtml, toHtml } from "@/lib/richText";
import { useDictation } from "@/lib/useDictation";

function caretToEnd(el: HTMLElement) {
  const sel = window.getSelection();
  sel?.selectAllChildren(el);
  sel?.collapseToEnd();
}

/** "--" just before the cursor becomes an em dash, as typing so that Cmd+Z undoes it. True if it did. */
function dashBeforeCaret(): boolean {
  const sel = window.getSelection();
  const node = sel?.anchorNode;
  if (!sel?.isCollapsed || node?.nodeType !== Node.TEXT_NODE) return false;
  const at = sel.anchorOffset;
  const before = (node.nodeValue ?? "").slice(0, at);
  if (!/(--|—-)$/.test(before) || /---$/.test(before)) return false;
  sel.setBaseAndExtent(node, at - 2, node, at);
  return document.execCommand("insertText", false, "—");
}

/**
 * A box for writing prose: typed or dictated, with italics (the button, or
 * Cmd/Ctrl+I) and "--" turning into an em dash. Italics look like italics here;
 * `value` is the text as it's kept, where they are marked with asterisks.
 */
export function WritingBox({
  label,
  value,
  onChange,
  busy = false,
  autoFocus = false,
  boxRef,
  fill = false,
  className = "",
}: {
  label: string;
  value: string;
  /** `spoken` is true for text that came from the microphone. */
  onChange: (text: string, spoken: boolean) => void;
  /** Saving. The microphone goes off, so nothing more can land in the box. */
  busy?: boolean;
  autoFocus?: boolean;
  boxRef?: RefObject<HTMLDivElement | null>;
  /** On a wide screen, be as tall as there is room for and scroll inside, instead of growing. */
  fill?: boolean;
  className?: string;
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const ref = boxRef ?? ownRef;
  const id = useId();
  const [italic, setItalic] = useState(false);
  const mic = useDictation(text => onChange(text, true));
  const { cancel } = mic;
  /** The text the box is showing, so it's only redrawn for changes that came from outside it. */
  const shown = useRef<string | null>(null);

  useEffect(() => { if (busy) cancel(); }, [busy, cancel]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || shown.current === value) return;
    const first = shown.current === null;
    shown.current = value;
    el.innerHTML = toHtml(value);
    if (first) return;
    el.scrollTop = el.scrollHeight;
    if (document.activeElement === el) caretToEnd(el);
  }, [ref, value]);

  useEffect(() => {
    if (!autoFocus || !ref.current) return;
    ref.current.focus();
    caretToEnd(ref.current);
  }, [autoFocus, ref]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // React's own onBeforeInput is a different thing.
    const onBefore = (e: InputEvent) => {
      if (e.inputType === "insertParagraph") {
        e.preventDefault();
        document.execCommand("insertLineBreak");
      } else if (/^format(?!Italic)|List$|HorizontalRule$/.test(e.inputType)) {
        e.preventDefault(); // bold, underline and so on have nowhere to be kept
      }
    };
    const onSelection = () => {
      if (el.contains(window.getSelection()?.anchorNode ?? null)) setItalic(document.queryCommandState("italic"));
    };
    el.addEventListener("beforeinput", onBefore);
    document.addEventListener("selectionchange", onSelection);
    return () => {
      el.removeEventListener("beforeinput", onBefore);
      document.removeEventListener("selectionchange", onSelection);
    };
  }, [ref]);

  const toggleItalic = () => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) { el.focus(); caretToEnd(el); }
    document.execCommand("styleWithCSS", false, "false");
    document.execCommand("italic");
    setItalic(document.queryCommandState("italic"));
  };

  return (
    <div className={fill ? "lg:flex lg:min-h-0 lg:flex-1 lg:flex-col" : undefined}>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <span id={id} onClick={() => ref.current?.focus()} className="text-xs text-muted">{label}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            title="Italic (Cmd+I)"
            aria-label="Italic"
            aria-pressed={italic}
            // Pressing a button takes the selection away unless it's stopped from taking focus.
            onMouseDown={e => e.preventDefault()}
            onClick={toggleItalic}
            className={`h-8 w-9 rounded-full font-serif text-base italic transition-colors ${italic ? "bg-emerald-600 text-white hover:bg-emerald-500" : "bg-surface-2 text-foreground hover:bg-border-custom"}`}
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
      <div
        ref={ref}
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-labelledby={id}
        spellCheck
        onInput={e => {
          // Typing takes over, so the recogniser can't write over a correction.
          cancel();
          const how = (e.nativeEvent as InputEvent).inputType ?? "";
          // The dash is an edit of its own, so it comes back through here.
          if (/^insert(Text|Composition)/.test(how) && dashBeforeCaret()) return;
          const text = fromDom(e.currentTarget);
          shown.current = text;
          onChange(text, false);
        }}
        onPaste={e => {
          e.preventDefault();
          document.execCommand("insertHTML", false, pastedHtml(e.clipboardData));
        }}
        onDrop={e => e.preventDefault()}
        onKeyDown={e => {
          if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
          const key = e.key.toLowerCase();
          if (key === "i") toggleItalic();
          if (key === "i" || key === "b" || key === "u") e.preventDefault();
        }}
        className={`w-full cursor-text overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border-custom bg-background px-3 py-2 text-base sm:text-sm leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-600 ${fill ? "lg:flex-1" : ""} ${className}`}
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
