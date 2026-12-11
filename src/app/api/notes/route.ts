import { NextRequest, NextResponse } from 'next/server';
import { listNotes } from '@/lib/noteStore';

/** Every note, or with ?book_id= a list of the one (or none) on that book. */
export async function GET(request: NextRequest) {
  try {
    return NextResponse.json(listNotes(request.nextUrl.searchParams.get('book_id')));
  } catch (error) {
    console.error('GET /api/notes error:', error);
    return NextResponse.json({ error: 'Failed to fetch notes' }, { status: 500 });
  }
}
