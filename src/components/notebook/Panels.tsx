"use client";

import { useState, type ReactNode } from "react";
import { AppNav } from "@/components/AppNav";
import { stopDictation } from "@/lib/useDictation";

export type Panel = "notes" | "quotes";

/**
 * Notes on the left, quotes on the right, each scrolling by itself. A phone
 * hasn't room for both, so there it's a switch between them. Both stay loaded
 * either way, so switching loses nothing half-written.
 */
export function Panels({
  start,
  heading,
  above,
  notes,
  quotes,
}: {
  /** Which one a phone opens on. */
  start: Panel;
  heading: ReactNode;
  above: ReactNode;
  notes: ReactNode;
  quotes: ReactNode;
}) {
  const [panel, setPanel] = useState<Panel>(start);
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
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-surface p-1 md:hidden">
          {(["notes", "quotes"] as const).map(p => (
            <button
              key={p}
              type="button"
              aria-pressed={panel === p}
              onClick={() => { stopDictation(); setPanel(p); }}
              className={`rounded-md py-1.5 text-sm font-medium capitalize transition-colors ${panel === p ? "bg-emerald-600 text-white" : "text-muted hover:text-foreground"}`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>
      <main className="flex-1 md:grid md:min-h-0 md:grid-cols-2 md:divide-x md:divide-border-custom">
        <section aria-label="Notes" className={`${panel === "notes" ? "" : "hidden"} min-w-0 px-4 py-5 md:block md:overflow-y-auto lg:px-6`}>{notes}</section>
        <section aria-label="Quotes" className={`${panel === "quotes" ? "" : "hidden"} min-w-0 px-4 py-5 md:block md:overflow-y-auto lg:px-6`}>{quotes}</section>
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
