import { getDb } from "@/lib/db";
import { canonicalizeTopics, topicKey } from "@/lib/topics";
import { topicVocabulary } from "@/lib/topicVocabulary";
import type { Quote } from "@/types/book";

type Row = Omit<Quote, "tags"> & { tags: string };

function parseTags(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

const SELECT = `
  SELECT v.id, v.book_id, v.body, v.page, v.note, v.tags, v.author, v.title,
         q.author AS author_override, v.created_at, v.updated_at
  FROM quotes_with_books v JOIN quotes q ON q.id = v.id
  WHERE v.deleted_at IS NULL`;

const shape = (r: Row): Quote => ({ ...r, tags: parseTags(r.tags) });

export function listQuotes(bookId?: string | null): Quote[] {
  const db = getDb();
  const rows = bookId
    ? db.prepare(`${SELECT} AND v.book_id = ? ORDER BY v.created_at DESC`).all(bookId)
    : db.prepare(`${SELECT} ORDER BY v.created_at DESC`).all();
  return (rows as Row[]).map(shape);
}

export function getQuote(id: string): Quote | null {
  const row = getDb().prepare(`${SELECT} AND v.id = ?`).get(id) as Row | undefined;
  return row ? shape(row) : null;
}

/**
 * Tags share the shelf's vocabulary: "early church" on a quote becomes the
 * "Early Church" the books already use. A tag no book carries takes the
 * spelling it was first given on another quote.
 */
export function cleanTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const vocab = topicVocabulary();
  const rows = getDb()
    .prepare("SELECT tags FROM quotes WHERE deleted_at IS NULL AND tags <> '[]' ORDER BY created_at")
    .all() as Array<{ tags: string }>;
  for (const r of rows) {
    for (const t of parseTags(r.tags)) {
      const k = topicKey(t);
      if (k && !vocab.has(k)) vocab.set(k, t);
    }
  }
  const given = tags.filter((t): t is string => typeof t === "string").map(t => t.slice(0, 80));
  return canonicalizeTopics(given, vocab).slice(0, 40);
}

/** Trimmed text, or null when there is nothing in it. */
export function cleanText(v: unknown, max: number): string | null {
  if (v == null) return null;
  const s = String(v).trim().slice(0, max);
  return s || null;
}
