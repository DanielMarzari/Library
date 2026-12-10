import type { Quote } from "@/types/book";

/** Small rules about quotes that both the server and the pages need. */

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };

function roman(s: string): number {
  let n = 0;
  const v = [...s.toLowerCase()].map(ch => ROMAN[ch]);
  for (let i = 0; i < v.length; i++) n += v[i] < (v[i + 1] ?? 0) ? -v[i] : v[i];
  return n;
}

/**
 * Where a quote falls in its book. Roman-numeral front matter comes before
 * page 1, and anything with no number in it goes last.
 */
export function pageOrder(page?: string | null): number {
  const s = (page ?? "").trim();
  if (!s) return Infinity;
  const front = /^([ivxlcdm]+)\b/i.exec(s);
  if (front) return roman(front[1]) - 100000;
  const n = /\d+/.exec(s);
  return n ? Number(n[0]) : Infinity;
}

export function byPage(a: Pick<Quote, "page" | "created_at">, b: Pick<Quote, "page" | "created_at">): number {
  const x = pageOrder(a.page), y = pageOrder(b.page);
  return x === y ? a.created_at.localeCompare(b.created_at) : x - y;
}

/** "p. 176", "pp. 176-78", or the text as typed when it isn't a page number. */
export function pageLabel(page?: string | null): string {
  const s = (page ?? "").trim();
  if (!s) return "";
  if (!/^(\d|[ivxlcdm]+(\b|$))/i.test(s)) return s;
  return /[-–—,]/.test(s) ? `pp. ${s}` : `p. ${s}`;
}

/** The quote as you would paste it into something else. */
export function quoteAsText(q: Pick<Quote, "body" | "author" | "title" | "page">): string {
  const from = [q.author, q.title, pageLabel(q.page)].filter(Boolean).join(", ");
  const bare = q.body.replace(/^["\u201c]([\s\S]*)["\u201d]$/, "$1");
  return `\u201c${bare}\u201d${from ? `\n\u2014 ${from}` : ""}`;
}
