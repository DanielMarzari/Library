import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { findDuplicates, type DupItem } from '@/lib/duplicates';
import { sourceBookIds } from '@/lib/references';

type Row = DupItem & { source_book_ids?: string | null; source_book_id?: string | null };

/**
 * Asked before a reference is added: is it on the shelf already, or on the
 * recommendations? Answers null when it is neither.
 */
export async function POST(request: NextRequest) {
  try {
    const db = getDb();
    const b = await request.json();
    const asked: DupItem = {
      id: '', title: String(b.title ?? ''), author: b.author ?? null,
      isbn: b.isbn ?? null, doi: b.doi ?? null, item_type: b.item_type ?? 'book',
    };
    if (!asked.title.trim()) return NextResponse.json(null);

    const owned = db.prepare('SELECT id, title, author, isbn, doi, item_type FROM books').all() as Row[];
    const listed = db.prepare('SELECT id, title, author, isbn, doi, item_type, source_book_ids, source_book_id FROM recommendations').all() as Row[];
    const found = [
      { kind: 'owned' as const, hit: findDuplicates([asked], owned)[0] },
      { kind: 'listed' as const, hit: findDuplicates([asked], listed)[0] },
    ].filter(f => f.hit);
    // A sure match beats a likely one; being owned beats being listed.
    const best = found.find(f => f.hit.match.confidence === 'same') ?? found[0];
    if (!best) return NextResponse.json(null);

    const { lib, match } = best.hit;
    return NextResponse.json({
      kind: best.kind, sure: match.confidence === 'same',
      id: lib.id, title: lib.title, author: lib.author ?? null,
      source_book_ids: best.kind === 'listed' ? sourceBookIds(lib) : [],
    });
  } catch (error) {
    console.error('POST /api/references/match error:', error);
    return NextResponse.json({ error: 'Failed to check the reference' }, { status: 500 });
  }
}
