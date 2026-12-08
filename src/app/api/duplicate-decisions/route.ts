import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';

/**
 * Pairs the duplicate check raised and was told are different books.
 *
 * Keyed on the PAIR (recommendation, library item), never the recommendation
 * alone: ruling out one wrong match must not silence a later, correct match
 * for the same recommendation.
 */
export async function GET() {
  try {
    const rows = getDb().prepare('SELECT rec_id, lib_id FROM duplicate_decisions').all();
    return NextResponse.json(rows);
  } catch (error) {
    console.error('GET /api/duplicate-decisions error:', error);
    return NextResponse.json({ error: 'Failed to load duplicate decisions' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const pairs: unknown = body?.pairs;
    if (!Array.isArray(pairs)) {
      return NextResponse.json({ error: 'pairs must be an array' }, { status: 400 });
    }
    const clean = pairs.filter(
      (p): p is { rec_id: string; lib_id: string } =>
        !!p && typeof p.rec_id === 'string' && typeof p.lib_id === 'string' && !!p.rec_id && !!p.lib_id
    );
    const db = getDb();
    const now = new Date().toISOString();
    const insert = db.prepare('INSERT OR IGNORE INTO duplicate_decisions (rec_id, lib_id, created_at) VALUES (?, ?, ?)');
    let saved = 0;
    db.transaction(() => { for (const p of clean) saved += insert.run(p.rec_id, p.lib_id, now).changes; })();
    return NextResponse.json({ saved });
  } catch (error) {
    console.error('POST /api/duplicate-decisions error:', error);
    return NextResponse.json({ error: 'Failed to save duplicate decision' }, { status: 500 });
  }
}
