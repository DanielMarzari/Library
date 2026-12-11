import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { sourceBookIds } from '@/lib/references';

/** The recommendations that came out of a book, latest first. */
export async function GET(request: NextRequest) {
  try {
    const bookId = request.nextUrl.searchParams.get('book_id');
    if (!bookId) return NextResponse.json({ error: 'book_id is required' }, { status: 400 });
    const rows = getDb()
      .prepare('SELECT * FROM recommendations WHERE source_book_id = @bookId OR instr(source_book_ids, @bookId) > 0 ORDER BY created_at DESC')
      .all({ bookId }) as Array<{ source_book_ids: string | null; source_book_id: string | null }>;
    return NextResponse.json(rows.filter(r => sourceBookIds(r).includes(bookId)));
  } catch (error) {
    console.error('GET /api/references error:', error);
    return NextResponse.json({ error: 'Failed to fetch references' }, { status: 500 });
  }
}
