import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { cleanTags, cleanText, getQuote } from '@/lib/quoteStore';

type Ctx = { params: Promise<{ id: string }> };

/** Only the fields sent are changed. */
export async function PUT(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const db = getDb();
    if (!getQuote(id)) return NextResponse.json({ error: 'Quote not found' }, { status: 404 });

    const b = await request.json();
    const set: Array<[string, string | null]> = [];
    if ('body' in b) {
      const body = cleanText(b.body, 50_000);
      if (!body) return NextResponse.json({ error: 'The quote has no text' }, { status: 400 });
      set.push(['body', body]);
    }
    if ('page' in b) set.push(['page', cleanText(b.page, 100)]);
    if ('author' in b) set.push(['author', cleanText(b.author, 300)]);
    if ('note' in b) set.push(['note', cleanText(b.note, 20_000)]);
    if ('tags' in b) set.push(['tags', JSON.stringify(cleanTags(b.tags))]);

    if (set.length > 0) {
      set.push(['updated_at', new Date().toISOString()]);
      db.prepare(`UPDATE quotes SET ${set.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`)
        .run(...set.map(([, v]) => v), id);
    }
    return NextResponse.json(getQuote(id));
  } catch (error) {
    console.error('PUT /api/quotes/[id] error:', error);
    return NextResponse.json({ error: 'Failed to save the quote' }, { status: 500 });
  }
}

/** Hidden, not erased. See the note on the table in lib/db.ts. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const now = new Date().toISOString();
    const r = getDb()
      .prepare('UPDATE quotes SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
      .run(now, now, id);
    if (r.changes === 0) return NextResponse.json({ error: 'Quote not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/quotes/[id] error:', error);
    return NextResponse.json({ error: 'Failed to remove the quote' }, { status: 500 });
  }
}
