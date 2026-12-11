import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { cleanText } from '@/lib/quoteStore';
import { getWord, listWords } from '@/lib/wordStore';

export async function GET() {
  try {
    return NextResponse.json(listWords());
  } catch (error) {
    console.error('GET /api/words error:', error);
    return NextResponse.json({ error: 'Failed to fetch words' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const db = getDb();
    const b = await request.json();
    const word = cleanText(String(b.word ?? '').replace(/\s+/g, ' '), 200);
    if (!word) return NextResponse.json({ error: 'There is no word' }, { status: 400 });

    let book: { id: string; title: string } | undefined;
    if (b.book_id) {
      book = db.prepare('SELECT id, title FROM books WHERE id = ?').get(String(b.book_id)) as typeof book;
      if (!book) return NextResponse.json({ error: 'That book is not in the library' }, { status: 400 });
    }

    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO words (id, word, meaning, book_id, page, source_title, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, word, cleanText(b.meaning, 5_000), book?.id ?? null, cleanText(b.page, 100), book?.title ?? null, now, now);
    return NextResponse.json(getWord(id));
  } catch (error) {
    console.error('POST /api/words error:', error);
    return NextResponse.json({ error: 'Failed to save the word' }, { status: 500 });
  }
}
