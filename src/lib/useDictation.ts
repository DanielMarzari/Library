"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { appendSpoken, joinPhrases } from "@/lib/spokenText";

// The browser's own speech recogniser. TypeScript's DOM types leave it out.
interface Recogniser {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recogniser(): (new () => Recogniser) | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as Record<string, (new () => Recogniser) | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

const PROBLEMS: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it for this site in your browser's settings.",
  "service-not-allowed": "Dictation is turned off on this device, or blocked for this site.",
  "audio-capture": "No microphone was found.",
  network: "This browser couldn't reach its dictation service.",
};

/** Turns off whichever box is listening. There is one microphone. */
let release: (() => void) | null = null;
export function stopDictation() {
  release?.();
  release = null;
}

/** Browsers end a session after a pause; this many silent ones in a row means nobody is talking. */
const SILENT_SESSIONS = 3;

/**
 * Speech into a text field. `onText` gets the whole new text, words still being
 * recognised included, every time it changes.
 *
 * `stop` lets the last words arrive; `cancel` drops the microphone at once, and
 * nothing said after that can land in the field.
 */
export function useDictation(onText: (text: string) => void) {
  const [supported] = useState(() => !!recogniser());
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const session = useRef<{ rec: Recogniser | null; wanted: boolean; text: string } | null>(null);
  const latest = useRef(onText);
  useEffect(() => { latest.current = onText; });

  const cancel = useCallback(() => {
    const s = session.current;
    session.current = null;
    s?.rec?.abort();
    setListening(false);
  }, []);

  const stop = useCallback(() => {
    const s = session.current;
    if (!s) return;
    s.wanted = false;
    s.rec?.stop();
  }, []);

  const start = useCallback((written: string) => {
    const Rec = recogniser();
    if (!Rec) return;
    stopDictation();
    release = cancel;
    setProblem(null);
    const s: NonNullable<typeof session.current> = { rec: null, wanted: true, text: written };
    session.current = s;
    let silent = 0;

    const listen = () => {
      const rec = new Rec();
      const from = s.text;
      let heard = false;
      s.rec = rec;
      rec.lang = navigator.language || "en-US";
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = e => {
        if (session.current !== s) return;
        heard = true;
        s.text = appendSpoken(from, joinPhrases(Array.from(e.results, r => r[0]?.transcript ?? "")));
        latest.current(s.text);
      };
      rec.onerror = e => {
        if (session.current !== s || e.error === "no-speech" || e.error === "aborted") return;
        s.wanted = false;
        setProblem(PROBLEMS[e.error] ?? "Dictation stopped. Try again.");
      };
      rec.onend = () => {
        if (session.current !== s) return;
        silent = heard ? 0 : silent + 1;
        if (s.wanted && silent < SILENT_SESSIONS) {
          try { listen(); return; } catch { /* falls through to stopped */ }
        }
        session.current = null;
        setListening(false);
      };
      rec.start();
    };

    try {
      listen();
      setListening(true);
    } catch {
      session.current = null;
      setProblem("Dictation couldn't start. Try again.");
    }
  }, [cancel]);

  // Never leave the microphone on behind someone's back.
  useEffect(() => {
    const onHide = () => { if (document.hidden) cancel(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      const s = session.current;
      session.current = null;
      s?.rec?.abort();
    };
  }, [cancel]);

  return { supported, listening, problem, start, stop, cancel };
}
