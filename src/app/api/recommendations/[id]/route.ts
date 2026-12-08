import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM recommendations WHERE id = ?');
    const row = stmt.get(id) as any;

    if (!row) {
      return NextResponse.json({ error: 'Recommendation not found' }, { status: 404 });
    }

    return NextResponse.json(row);
  } catch (error) {
    console.error('GET /api/recommendations/[id] error:', error);
    return NextResponse.json({ error: 'Failed to fetch recommendation' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = getDb();
    const body = await request.json();

    const updates: string[] = [];
    const values: any[] = [];

    // All valid recommendation columns
    const fields = [
      'title', 'author', 'isbn', 'cover_url',
      'recommended_by', 'notes', 'topic', 'interest', 'year',
      'lowest_price', 'thriftbooks_price', 'amazon_price', 'starred', 'source_book_id', 'source_book_ids',
      'abe_checked_at', 'thrift_checked_at', 'amazon_checked_at',
      'item_type', 'doi', 'journal', 'url',
    ];
    for (const field of fields) {
      if (body[field] !== undefined) {
        updates.push(`${field} = ?`);
        values.push(body[field]);
      }
    }

    if (updates.length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
    }

    values.push(id);

    const query = `UPDATE recommendations SET ${updates.join(', ')} WHERE id = ?`;
    const stmt = db.prepare(query);
    const result = stmt.run(...values);

    if (result.changes === 0) {
      return NextResponse.json({ error: 'Recommendation not found' }, { status: 404 });
    }

    const getStmt = db.prepare('SELECT * FROM recommendations WHERE id = ?');
    const row = getStmt.get(id) as any;
    return NextResponse.json(row);
  } catch (error) {
    console.error('PUT /api/recommendations/[id] error:', error);
    return NextResponse.json({ error: 'Failed to update recommendation' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = getDb();

    // `owned_as` says WHY it is going: the book is already in the library.
    // A learning goal that listed the recommendation should then list the
    // book — otherwise confirming "I own this" quietly drops it from the goal
    // and leaves a row pointing at a recommendation that no longer exists.
    const ownedAs = new URL(request.url).searchParams.get('owned_as');
    const book = ownedAs
      ? (db.prepare('SELECT id FROM books WHERE id = ?').get(ownedAs) as { id: string } | undefined)
      : undefined;
    if (ownedAs && !book) {
      return NextResponse.json({ error: 'owned_as does not name a library book' }, { status: 400 });
    }

    const result = db.transaction(() => {
      if (book) {
        const links = db.prepare('SELECT id, goal_id FROM learning_goal_books WHERE rec_id = ?').all(id) as Array<{ id: string; goal_id: string }>;
        for (const link of links) {
          const already = db.prepare('SELECT 1 FROM learning_goal_books WHERE goal_id = ? AND book_id = ?').get(link.goal_id, book.id);
          if (already) db.prepare('DELETE FROM learning_goal_books WHERE id = ?').run(link.id);
          else db.prepare('UPDATE learning_goal_books SET book_id = ?, rec_id = NULL WHERE id = ?').run(book.id, link.id);
        }
      }
      db.prepare('DELETE FROM duplicate_decisions WHERE rec_id = ?').run(id);
      return db.prepare('DELETE FROM recommendations WHERE id = ?').run(id);
    })();

    if (result.changes === 0) {
      return NextResponse.json({ error: 'Recommendation not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/recommendations/[id] error:', error);
    return NextResponse.json({ error: 'Failed to delete recommendation' }, { status: 500 });
  }
}
