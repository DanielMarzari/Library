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

// *Italics* are kept in the text as a pair of asterisks, hugging the words. A
// lone asterisk, or one with space inside it, is only an asterisk.
const ITALIC = /\*([^\s*](?:[^*\n]*[^\s*])?)\*/g;

/** The text cut where its italics start and stop. */
export function italicParts(body: string): Array<{ text: string; italic: boolean }> {
  const out: Array<{ text: string; italic: boolean }> = [];
  let at = 0;
  for (const m of body.matchAll(ITALIC)) {
    if (m.index > at) out.push({ text: body.slice(at, m.index), italic: false });
    out.push({ text: m[1], italic: true });
    at = m.index + m[0].length;
  }
  if (at < body.length) out.push({ text: body.slice(at), italic: false });
  return out;
}

/** The text with its italics marks taken out, for searching and plain copies. */
export function withoutItalics(body: string): string {
  return body.replace(ITALIC, "$1");
}

/** Two or three hyphens were meant as a dash. A longer run is left alone. */
export function emDashes(text: string): string {
  return text.replace(/-{2,}/g, run => (run.length <= 3 ? "\u2014" : run));
}

/** Italics put on text, or taken off it if it is already all in italics. Line by line, since a pair can't span lines. */
export function toggleItalics(text: string): string {
  const lines = text.split("\n");
  const inner = (l: string) => /^(\s*)\*([^\s*](?:[^*]*[^\s*])?)\*(\s*)$/.exec(l);
  if (lines.every(l => !l.trim() || inner(l))) {
    return lines.map(l => { const m = inner(l); return m ? m[1] + m[2] + m[3] : l; }).join("\n");
  }
  return lines.map(l => l.replace(/\*/g, "").replace(/\S(?:.*\S)?/, words => `*${words}*`)).join("\n");
}

/** The quote as you would paste it into something else: plain, and with its italics. */
export function quoteToCopy(q: Pick<Quote, "body" | "author" | "title" | "page">): { text: string; html: string } {
  const from = [q.author, q.title, pageLabel(q.page)].filter(Boolean).join(", ");
  const bare = q.body.replace(/^["\u201c]([\s\S]*)["\u201d]$/, "$1");
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
  const rich = italicParts(bare).map(p => (p.italic ? `<em>${esc(p.text)}</em>` : esc(p.text))).join("");
  return {
    text: `\u201c${withoutItalics(bare)}\u201d${from ? `\n\u2014 ${from}` : ""}`,
    html: `\u201c${rich}\u201d${from ? `<br>\u2014 ${esc(from)}` : ""}`,
  };
}
