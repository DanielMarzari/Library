import { getDb } from '@/lib/db';
import type { BookNote } from '@/types/book';

const SELECT = `
  SELECT n.id, n.book_id, n.body, n.summarized_at, n.quotes_done_at, n.references_done_at, n.updated_at,
         COALESCE(b.title, n.source_title, '') AS title,
         COALESCE(b.author, n.source_author, '') AS author
  FROM book_notes n LEFT JOIN books b ON b.id = n.book_id`;

export function listNotes(bookId?: string | null): BookNote[] {
  const db = getDb();
  return (
    bookId
      ? db.prepare(`${SELECT} WHERE n.book_id = ?`).all(bookId)
      : db.prepare(`${SELECT} ORDER BY n.updated_at DESC`).all()
  ) as BookNote[];
}
