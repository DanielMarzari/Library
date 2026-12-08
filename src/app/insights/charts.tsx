"use client";

import { Fragment, useState, type ReactNode } from "react";

/**
 * The few chart shapes the Insights page needs, drawn with plain elements.
 *
 * One rule runs through all of them: a single accent colour for the thing a
 * chart is about, and a grey for whatever it is being compared against. There
 * is never a third colour, so nothing has to be decoded — and both come from
 * theme variables (globals.css), so they hold on a light page and a dark one.
 *
 * Every chart also hands its figures to <Numbers>, a plain table behind a
 * disclosure. Hovering is a convenience; no value is reachable only by hover.
 */

export type Tone = "accent" | "dim";
const fill: Record<Tone, string> = { accent: "bg-viz", dim: "bg-viz-dim" };

/** Round axis steps: 0 / 50 / 100, never 0 / 47 / 94. */
function axis(max: number, target = 4): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const raw = max / target;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map(m => m * pow).find(s => s >= raw) ?? 10 * pow;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return { top, ticks };
}

function TipBox({ children, side }: { children: ReactNode; side: "left" | "center" | "right" }) {
  const pos = side === "left" ? "left-0" : side === "right" ? "right-0" : "left-1/2 -translate-x-1/2";
  return (
    <div
      className={`pointer-events-none absolute bottom-full mb-1 ${pos} z-20 whitespace-nowrap rounded-lg border border-border-custom bg-background px-2.5 py-1.5 text-xs text-muted shadow-lg`}
    >
      {children}
    </div>
  );
}
const sideFor = (i: number, n: number) => (i < n / 4 ? "left" : i >= (n * 3) / 4 ? "right" : "center");

export function Legend({ items }: { items: Array<{ name: string; tone: Tone }> }) {
  return (
    <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map(it => (
        <span key={it.name} className="inline-flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-sm ${fill[it.tone]}`} />
          {it.name}
        </span>
      ))}
    </div>
  );
}

export interface Column {
  label: string;
  /** One value per series. */
  values: number[];
  /** Printed under the column; omit to leave the slot unlabelled. */
  tick?: string | null;
  /** Printed on top of the column. Use sparingly. */
  cap?: string | null;
  tip: ReactNode;
  /** Draw this column in grey: a partial week, an incomplete year. */
  muted?: boolean;
}

/**
 * Vertical bars. With two series they sit side by side, or stack when
 * `stacked` — the first series at the bottom, on the baseline, where its
 * height can be compared across columns.
 */
export function Columns({
  data,
  series,
  stacked = false,
  height = 168,
  rule,
  unit = "",
}: {
  data: Column[];
  series: Array<{ name: string; tone: Tone }>;
  stacked?: boolean;
  height?: number;
  /** A horizontal reference line, e.g. the median week. */
  rule?: { value: number; label: string };
  unit?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const peak = Math.max(
    rule?.value ?? 0,
    ...data.map(d => (stacked ? d.values.reduce((a, b) => a + b, 0) : Math.max(...d.values)))
  );
  const { top, ticks } = axis(peak);
  const h = (v: number) => `${(v / top) * 100}%`;

  return (
    <div>
      {series.length > 1 && <Legend items={series} />}
      {rule && (
        // Named above the plot, not on it: a label on the line lands on the bars.
        <div className="mb-3 flex items-center gap-1.5 text-xs text-muted">
          <span className="w-4 border-t border-foreground/50" />
          {rule.label}
        </div>
      )}
      <div className="flex">
        <div className="relative w-8 shrink-0 text-[10px] tabular-nums text-muted-2" style={{ height }}>
          {ticks.map(t => (
            <span key={t} className="absolute right-1.5 translate-y-1/2 leading-none" style={{ bottom: h(t) }}>
              {t}{unit}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height }}>
            {ticks.map(t => (
              <div key={t} className="absolute inset-x-0 border-t border-viz-grid" style={{ bottom: h(t) }} />
            ))}
            {rule && (
              <div className="absolute inset-x-0 z-10 border-t border-foreground/50" style={{ bottom: h(rule.value) }} />
            )}
            <div className="absolute inset-0 flex" onPointerLeave={() => setHover(null)}>
              {data.map((d, i) => {
                const total = stacked ? d.values.reduce((a, b) => a + b, 0) : Math.max(...d.values);
                return (
                  <div
                    key={i}
                    className={`relative flex h-full min-w-0 flex-1 items-end justify-center ${hover === i ? "bg-foreground/5" : ""}`}
                    onPointerEnter={() => setHover(i)}
                    onPointerDown={() => setHover(i)}
                  >
                    {stacked ? (
                      <div className="relative flex w-3/5 max-w-6 flex-col-reverse gap-0.5" style={{ height: h(total) }}>
                        {d.values.map((v, s) =>
                          v > 0 ? (
                            <div
                              key={s}
                              className={`${fill[d.muted ? "dim" : series[s].tone]} ${s === d.values.length - 1 || d.values.slice(s + 1).every(x => x === 0) ? "rounded-t" : ""}`}
                              style={{ flexGrow: v, flexBasis: 0, opacity: d.muted ? 0.5 : 1 }}
                            />
                          ) : null
                        )}
                        {d.cap && <Cap>{d.cap}</Cap>}
                      </div>
                    ) : (
                      <div className="flex h-full w-4/5 items-end justify-center gap-0.5">
                        {d.values.map((v, s) => (
                          <div key={s} className="relative min-w-0 max-w-6 flex-1" style={{ height: h(v) }}>
                            <div
                              className={`h-full w-full rounded-t ${fill[d.muted ? "dim" : series[s].tone]}`}
                              style={{ opacity: d.muted ? 0.5 : 1, minHeight: v > 0 ? 2 : 0 }}
                            />
                            {d.cap && s === d.values.length - 1 && <Cap>{d.cap}</Cap>}
                          </div>
                        ))}
                      </div>
                    )}
                    {hover === i && (
                      <div className="absolute inset-x-0 top-0">
                        <TipBox side={sideFor(i, data.length)}>{d.tip}</TipBox>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-1.5 flex text-[10px] text-muted">
            {data.map((d, i) => (
              <div key={i} className="relative h-3.5 min-w-0 flex-1">
                {d.tick && (
                  <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap leading-none">{d.tick}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Cap({ children }: { children: ReactNode }) {
  return (
    <span className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 whitespace-nowrap text-[10px] font-medium tabular-nums text-foreground">
      {children}
    </span>
  );
}

export interface CurveDot {
  tick: string;
  value: number;
  /** Printed beside the dot. Leave most of them out. */
  mark?: string | null;
  tip: ReactNode;
}

/** A single line over evenly spaced, named positions. */
export function Curve({ data, height = 190, unit = "%" }: { data: CurveDot[]; height?: number; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const { top, ticks } = axis(Math.max(...data.map(d => d.value)));
  const n = data.length;
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const y = (v: number) => 100 - (v / top) * 100;
  const line = data.map((d, i) => `${x(i)},${y(d.value)}`).join(" ");

  return (
    <div className="flex">
      <div className="relative w-8 shrink-0 text-[10px] tabular-nums text-muted-2" style={{ height }}>
        {ticks.map(t => (
          <span key={t} className="absolute right-1.5 translate-y-1/2 leading-none" style={{ bottom: `${(t / top) * 100}%` }}>
            {t}{unit}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div className="relative" style={{ height }}>
          {ticks.map(t => (
            <div key={t} className="absolute inset-x-0 border-t border-viz-grid" style={{ bottom: `${(t / top) * 100}%` }} />
          ))}
          <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <polygon points={`${x(0)},100 ${line} ${x(n - 1)},100`} fill="var(--viz)" opacity={0.1} />
            <polyline
              points={line}
              fill="none"
              stroke="var(--viz)"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {hover != null && (
            <div className="absolute inset-y-0 border-l border-foreground/40" style={{ left: `${x(hover)}%` }} />
          )}
          {data.map((d, i) => (
            <div
              key={i}
              className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-viz ring-2 ring-surface"
              style={{ left: `${x(i)}%`, top: `${y(d.value)}%` }}
            >
              {d.mark && (
                <span className="absolute bottom-full left-1/2 mb-1.5 -translate-x-1/3 whitespace-nowrap text-[11px] font-medium tabular-nums text-foreground">
                  {d.mark}
                </span>
              )}
            </div>
          ))}
          <div className="absolute inset-0 flex" onPointerLeave={() => setHover(null)}>
            {data.map((d, i) => (
              <div
                key={i}
                className="relative h-full flex-1"
                onPointerEnter={() => setHover(i)}
                onPointerDown={() => setHover(i)}
              >
                {hover === i && (
                  <div className="absolute inset-x-0 top-0">
                    <TipBox side={sideFor(i, n)}>{d.tip}</TipBox>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
        <div className="mt-1.5 flex text-[10px] text-muted">
          {data.map((d, i) => (
            <div key={i} className="min-w-0 flex-1 text-center leading-none">{d.tick}</div>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface Row {
  label: string;
  value: number;
  /** The figure printed at the end of the bar. */
  figure: string;
  /** Small print after the figure: what it rests on. */
  note?: string;
}

/**
 * Horizontal bars, one per named thing, all on one baseline. With `track`
 * each bar sits in a faint full-width track, which is the right picture for a
 * share of a whole (a finish rate) and the wrong one for a plain amount.
 */
export function Rows({
  rows,
  max,
  tone = "accent",
  track = false,
}: {
  rows: Row[];
  max: number;
  tone?: Tone;
  track?: boolean;
}) {
  return (
    // One grid for the whole list, not one per row: the figures on the right
    // differ in width, and a per-row grid would start every bar somewhere else.
    <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,4fr)_auto] items-center gap-x-3 gap-y-2 text-sm sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
      {rows.map(r => (
        <Fragment key={r.label}>
          <span className="truncate text-foreground" title={r.label}>{r.label}</span>
          <span className={`block h-2.5 rounded-r ${track ? "bg-viz-grid" : ""}`}>
            <span
              className={`block h-full rounded-r ${fill[tone]}`}
              style={{ width: `${Math.max(0, Math.min(100, (r.value / max) * 100))}%`, minWidth: r.value > 0 ? 2 : 0 }}
            />
          </span>
          <span className="whitespace-nowrap tabular-nums text-foreground">
            <span className="inline-block min-w-[2.25rem] text-right">{r.figure}</span>
            {r.note && <span className="ml-1.5 text-xs text-muted-2">{r.note}</span>}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

export function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-border-custom bg-background px-3 py-2.5">
      <p className="text-xs text-muted">{label}</p>
      <p className="text-xl font-semibold text-foreground">{value}</p>
      {sub && <p className="text-xs text-muted-2">{sub}</p>}
    </div>
  );
}

/** The same figures as the chart above it, as a table. */
export function Numbers({ head, rows }: { head: string[]; rows: Array<Array<string | number>> }) {
  return (
    <details className="mt-3 text-xs">
      <summary className="cursor-pointer select-none text-muted-2 hover:text-muted">The numbers</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="tabular-nums text-muted">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} className={`pb-1 pr-5 font-medium text-foreground ${i === 0 ? "text-left" : "text-right"}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={`py-0.5 pr-5 ${j === 0 ? "text-left" : "text-right"}`}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
