import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { emDashes } from '@/lib/quotes';
import { cleanTags, cleanText, getQuote, listQuotes } from '@/lib/quoteStore';

export async function GET(request: NextRequest) {
  try {
    return NextResponse.json(listQuotes(request.nextUrl.searchParams.get('book_id')));
  } catch (error) {
    console.error('GET /api/quotes error:', error);
    return NextResponse.json({ error: 'Failed to fetch quotes' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const db = getDb();
    const b = await request.json();

    const body = cleanText(emDashes(String(b.body ?? '')), 50_000);
    if (!body) return NextResponse.json({ error: 'The quote has no text' }, { status: 400 });

    const book = db.prepare('SELECT id, title, author FROM books WHERE id = ?').get(String(b.book_id ?? '')) as
      | { id: string; title: string; author: string }
      | undefined;
    if (!book) return NextResponse.json({ error: 'That book is not in the library' }, { status: 400 });

    const author = cleanText(b.author, 300);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO quotes (id, book_id, body, page, author, tags, source_title, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, book.id, body, cleanText(b.page, 100),
      author === book.author ? null : author,
      JSON.stringify(cleanTags(b.tags)), book.title, now, now
    );

    return NextResponse.json(getQuote(id));
  } catch (error) {
    console.error('POST /api/quotes error:', error);
    return NextResponse.json({ error: 'Failed to save the quote' }, { status: 500 });
  }
}
