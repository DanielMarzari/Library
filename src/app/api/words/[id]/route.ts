import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { cleanText } from '@/lib/quoteStore';
import { getWord } from '@/lib/wordStore';

type Ctx = { params: Promise<{ id: string }> };

/** Only the fields sent are changed. */
export async function PUT(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    if (!getWord(id)) return NextResponse.json({ error: 'Word not found' }, { status: 404 });

    const b = await request.json();
    const set: Array<[string, string | null]> = [];
    if ('word' in b) {
      const word = cleanText(String(b.word ?? '').replace(/\s+/g, ' '), 200);
      if (!word) return NextResponse.json({ error: 'There is no word' }, { status: 400 });
      set.push(['word', word]);
    }
    if ('meaning' in b) set.push(['meaning', cleanText(b.meaning, 5_000)]);
    if ('page' in b) set.push(['page', cleanText(b.page, 100)]);

    if (set.length > 0) {
      set.push(['updated_at', new Date().toISOString()]);
      getDb().prepare(`UPDATE words SET ${set.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`)
        .run(...set.map(([, v]) => v), id);
    }
    return NextResponse.json(getWord(id));
  } catch (error) {
    console.error('PUT /api/words/[id] error:', error);
    return NextResponse.json({ error: 'Failed to save the word' }, { status: 500 });
  }
}

/** Hidden, not erased, as quotes are. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const now = new Date().toISOString();
    const r = getDb()
      .prepare('UPDATE words SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
      .run(now, now, id);
    if (r.changes === 0) return NextResponse.json({ error: 'Word not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/words/[id] error:', error);
    return NextResponse.json({ error: 'Failed to remove the word' }, { status: 500 });
  }
}
