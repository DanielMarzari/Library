import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { listNotes } from '@/lib/noteStore';
import { emDashes } from '@/lib/quotes';

/** What a caller may tick, and where it's kept. */
const MARKS = { summarized_at: true, quotes_done_at: true, references_done_at: true } as const;

/**
 * Writes a book's note, or ticks things off it, or both. Only what is sent is
 * changed, so a tick can't disturb a note being written somewhere else.
 * A tick is sent as true or false, and kept as the date it was made.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ bookId: string }> }) {
  try {
    const { bookId } = await params;
    const db = getDb();
    if (!db.prepare('SELECT 1 FROM books WHERE id = ?').get(bookId)) {
      return NextResponse.json({ error: 'That book is not in the library' }, { status: 404 });
    }

    const b = await request.json();
    const now = new Date().toISOString();
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    db.transaction(() => {
      db.prepare(`
        INSERT INTO book_notes (id, book_id, created_at, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(book_id) DO NOTHING
      `).run(id, bookId, now, now);

      if (typeof b.body === 'string') {
        // updated_at follows the writing, so ticking an old note doesn't make it look new.
        db.prepare('UPDATE book_notes SET body = ?, updated_at = ? WHERE book_id = ?')
          .run(emDashes(b.body).trimEnd().slice(0, 200_000), now, bookId);
      }
      for (const mark of Object.keys(MARKS)) {
        if (typeof b[mark] !== 'boolean') continue;
        db.prepare(`UPDATE book_notes SET ${mark} = ${b[mark] ? `COALESCE(${mark}, @now)` : 'NULL'} WHERE book_id = @bookId`)
          .run(b[mark] ? { now, bookId } : { bookId });
      }
    })();

    return NextResponse.json(listNotes(bookId)[0]);
  } catch (error) {
    console.error('PUT /api/notes/[bookId] error:', error);
    return NextResponse.json({ error: 'Failed to save the note' }, { status: 500 });
  }
}
