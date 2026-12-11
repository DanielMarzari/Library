import { getDb } from '@/lib/db';
import type { Word } from '@/types/book';

const SELECT = `
  SELECT w.id, w.word, w.meaning, w.book_id, w.page, COALESCE(b.title, w.source_title, '') AS title,
         w.created_at, w.updated_at
  FROM words w LEFT JOIN books b ON b.id = w.book_id
  WHERE w.deleted_at IS NULL`;

export function listWords(): Word[] {
  return getDb().prepare(`${SELECT} ORDER BY w.created_at DESC`).all() as Word[];
}

export function getWord(id: string): Word | null {
  return (getDb().prepare(`${SELECT} AND w.id = ?`).get(id) as Word | undefined) ?? null;
}
