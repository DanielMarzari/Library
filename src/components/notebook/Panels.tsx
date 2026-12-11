"use client";

import { useState, type ReactNode } from "react";
import { AppNav } from "@/components/AppNav";
import { stopDictation } from "@/lib/useDictation";

export type Panel = "notes" | "quotes" | "words";
const PANELS: Panel[] = ["notes", "quotes", "words"];

/**
 * Notes on the left, quotes on the right, words beside them, each scrolling by
 * itself. A phone has room for one, so there it's a switch between the three; a
 * tablet has room for two, so there words take turns with notes on the left.
 * All of them stay loaded, so switching loses nothing half-written.
 */
export function Panels({
  start,
  heading,
  above,
  notes,
  quotes,
  words,
}: {
  /** Which one a phone opens on. */
  start: Panel;
  heading: ReactNode;
  above: ReactNode;
  notes: ReactNode;
  quotes: ReactNode;
  words: ReactNode;
}) {
  const [panel, setPanel] = useState<Panel>(start);
  const pane = "min-w-0 border-border-custom px-4 py-5 md:overflow-y-auto";
  return (
    <div className="flex min-h-screen flex-col md:h-dvh md:min-h-0">
      <header className="sticky top-0 z-30 border-b border-border-custom bg-background/80 backdrop-blur-md">
        <div className="flex w-full items-center gap-3 px-4 py-3">
          <AppNav />
          {heading}
        </div>
      </header>
      {/* Above the panels, so a list dropping out of it isn't covered by them. */}
      <div className="relative z-20 border-b border-border-custom px-4 py-4">
        {above}
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-lg bg-surface p-1 md:grid-cols-2 lg:hidden">
          {PANELS.map(p => {
            const on = "bg-emerald-600 text-white", off = "text-muted hover:text-foreground";
            // On a tablet, quotes are always showing, and with them notes unless words are.
            const look = panel === p ? on : p === "notes" && panel === "quotes" ? `${off} md:bg-emerald-600 md:text-white` : off;
            return (
              <button
                key={p}
                type="button"
                aria-pressed={panel === p}
                onClick={() => { stopDictation(); setPanel(p); }}
                className={`rounded-md py-1.5 text-sm font-medium capitalize transition-colors ${look} ${p === "quotes" ? "md:hidden" : ""}`}
              >
                {p}
              </button>
            );
          })}
        </div>
      </div>
      <main className="flex-1 md:grid md:min-h-0 md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_20rem]">
        <section aria-label="Notes" className={`${pane} ${panel === "notes" ? "" : "hidden"} ${panel === "words" ? "md:hidden" : "md:block"} md:order-1 lg:block`}>{notes}</section>
        <section aria-label="Quotes" className={`${pane} md:border-l ${panel === "quotes" ? "" : "hidden"} md:order-2 md:block`}>{quotes}</section>
        <section aria-label="Words" className={`${pane} lg:border-l ${panel === "words" ? "" : "hidden"} md:order-1 lg:order-3 lg:block`}>{words}</section>
      </main>
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex justify-center py-32">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-custom border-t-emerald-500" />
    </div>
  );
}
