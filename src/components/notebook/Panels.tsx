"use client";

import { useState, type ReactNode } from "react";
import { AppNav } from "@/components/AppNav";
import { stopDictation } from "@/lib/useDictation";

export type Panel = "notes" | "quotes" | "references" | "words";
const ORDER: Panel[] = ["notes", "quotes", "references", "words"];

/** Where each panel sits. On a tablet everything but quotes takes turns on the left. */
const PLACE: Record<Panel, string> = {
  notes: "md:col-start-1 md:row-start-1",
  references: "md:col-start-1 md:row-start-1 lg:row-start-2 lg:border-t",
  quotes: "md:col-start-2 md:row-start-1 md:border-l",
  words: "md:col-start-1 md:row-start-1 lg:col-start-3 lg:border-l",
};

/**
 * Notes on the left, with references below them where there are any; quotes in
 * the middle; words on the right. Each scrolls by itself. A phone has room for
 * one at a time and a tablet for two, so those switch between them. All of
 * them stay loaded, so switching loses nothing half-written.
 */
export function Panels({
  start,
  heading,
  above,
  aboveSmall,
  ...panels
}: {
  /** Which one a phone opens on. */
  start: Panel;
  heading: ReactNode;
  /** A strip above the panels. */
  above?: ReactNode;
  /** The same, where there isn't room in the heading for it. */
  aboveSmall?: ReactNode;
  notes: ReactNode;
  quotes: ReactNode;
  references?: ReactNode;
  words: ReactNode;
}) {
  const shown = ORDER.filter(p => panels[p]);
  const split = shown.includes("references");
  const [panel, setPanel] = useState<Panel>(shown.includes(start) ? start : "notes");
  const left = panel === "quotes" ? "notes" : panel;

  return (
    <div className="flex min-h-screen flex-col md:h-dvh md:min-h-0">
      <header className="sticky top-0 z-30 border-b border-border-custom bg-background/80 backdrop-blur-md">
        <div className="flex w-full items-center gap-3 px-4 py-3">
          <AppNav />
          {heading}
        </div>
      </header>
      {/* Over the panels, so a list dropping out of it isn't covered by them. */}
      <div className={`relative z-20 space-y-4 border-b border-border-custom px-4 py-4 ${above ? "" : "lg:hidden"}`}>
        {above}
        {aboveSmall && <div className="lg:hidden">{aboveSmall}</div>}
        <div className={`grid gap-1 rounded-lg bg-surface p-1 lg:hidden ${split ? "grid-cols-4 md:grid-cols-3" : "grid-cols-3 md:grid-cols-2"}`}>
          {shown.map(p => {
            const on = "bg-emerald-600 text-white", off = "text-muted hover:text-foreground";
            return (
              <button
                key={p}
                type="button"
                aria-pressed={panel === p}
                onClick={() => { stopDictation(); setPanel(p); }}
                className={`rounded-md py-1.5 font-medium capitalize transition-colors ${split ? "text-xs sm:text-sm" : "text-sm"} ${panel === p ? on : off} ${p === left && panel !== p ? "md:bg-emerald-600 md:text-white" : ""} ${p === "quotes" ? "md:hidden" : ""}`}
              >
                {p}
              </button>
            );
          })}
        </div>
      </div>
      <main className={`flex-1 md:grid md:min-h-0 md:grid-cols-2 md:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_18rem] ${split ? "lg:grid-rows-2" : ""}`}>
        {shown.map(p => (
          <section
            key={p}
            aria-label={p}
            className={[
              "min-w-0 border-border-custom px-4 py-5 md:overflow-y-auto lg:block lg:py-4",
              PLACE[p],
              split && (p === "quotes" || p === "words") ? "lg:row-start-1 lg:row-span-2" : "",
              panel === p ? "" : "hidden",
              p === "quotes" || p === left ? "md:block" : "md:hidden",
            ].join(" ")}
          >
            {panels[p]}
          </section>
        ))}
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
