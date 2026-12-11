'use client';

import { Book, BookMarks, BookNote, Quote, ReadingUpdate, Density, Word } from '@/types/book';
import type { TierStat } from '@/lib/readingPace';

export interface NextBook {
  id: string; title: string; author: string; status?: Book['status'];
  currentPage: number; totalPages: number; pagesLeft: number;
  percentDone: number; daysSince: number; lastReadAt: string | null;
  pagesPerHour?: number | null; hoursLeft?: number | null;
}
export interface NextPayload {
  hero: NextBook | null;
  heroAlt: NextBook | null;
  nearlyDone: NextBook[];
  nearlyDoneTotal: number;
  /** Only present when fetched with full=true (the /finish page). */
  allInProgress?: NextBook[];
  pagesToClose: number;
  poolFloor: number;
  misShelved: { count: number; books: Array<{ id: string; title: string; author: string; currentPage: number; totalPages: number; daysSince: number }> };
  goalProgress: Array<{ id: string; name: string; owned: number; read: number; reading: number; remaining: number; percent: number }>;
  goalsComplete: number;
  goalCount: number;
  readNext: Array<{ id: string; title: string; author: string; pages: number | null; score: number; goalName: string; goalDone: number; goalOwned: number }>;
  buyNext: {
    starred: Array<{ id: string; title: string; author: string; price: number }>;
    opensGoal: Array<{ id: string; title: string; author: string; price: number; opens: string[] }>;
    emptyGoalCount: number;
  };
  unrankable: number;
  /** Only present with full=true. Books missing hand-entered page numbers. */
  needsPageData?: Array<{
    id: string; title: string; author: string; status: Book['status'];
    pages: number | null; introPages: number | null;
    startPage: number | null; endPage: number | null;
    currentPage: number | null; logs: number;
    missing: string[];
  }>;
}

export interface Author {
  id: string;
  name: string;
  ethnicity?: string | null;
  nationality?: string | null;
  country?: string | null;
  birth_year?: number | null;
  death_year?: number | null;
  religious_tradition?: string | null;
  gender?: string | null;
  image_url?: string | null;
  profile_url?: string | null;
  discipline?: string | null;
  era?: string | null;
  denomination?: string | null;
  school?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Recommendation {
  id: string;
  title: string;
  description?: string;
  source?: string;
  created_at: string;
  updated_at: string;
  // These are the real column names in the recommendations table — kept
  // optional so the type stays compatible with older call sites.
  author?: string;
  isbn?: string;
  cover_url?: string;
  recommended_by?: string;
  notes?: string;
  topic?: string;
  interest?: string;
  year?: number;
  lowest_price?: number | null;
  thriftbooks_price?: number | null;
  amazon_price?: number | null;
  /** How much you'd want it, recomputed from the library — see src/lib/recScore.ts. */
  score?: number | null;
  /** JSON array of {label, points}: why it scored what it scored. */
  score_reasons?: string | null;
  scored_at?: string | null;
  /** When each store was last searched. NULL price + a stamp means "nobody has it". */
  abe_checked_at?: string | null;
  thrift_checked_at?: string | null;
  amazon_checked_at?: string | null;
  starred?: number;
  item_type?: "book" | "article";
  doi?: string;
  journal?: string;
  url?: string;
  /** JSON array of the library books it came out of; read it with sourceBookIds(). */
  source_book_ids?: string | null;
  source_book_id?: string | null;
}

/** Something already on the shelf or the recommendations that a new reference looks like. */
export interface ReferenceMatch {
  kind: "owned" | "listed";
  sure: boolean;
  id: string;
  title: string;
  author: string | null;
  source_book_ids: string[];
}

export interface LearningGoal {
  id: string;
  name: string;
  // Nullable columns arrive as null from better-sqlite3, and the goal editor
  // deliberately writes null to clear a description.
  description?: string | null;
  color?: string | null;
  created_at: string;
}

export interface LearningGoalBook {
  id: string;
  goal_id: string;
  book_id: string;
  priority?: number;
  added_at: string;
}

export interface ReadingList {
  id: string;
  book_id: string;
  year: number;
  priority?: number;
  added_at: string;
}

export interface ReadingGoal {
  id: string;
  year: number;
  target: number;
  created_at: string;
}

export interface LendingRecord {
  id: string;
  book_id: string;
  borrower_name: string;
  lent_date: string;
  due_date?: string | null;
  returned_date?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface WordInput {
  word: string;
  meaning: string;
  page: string;
}

export interface QuoteInput {
  body: string;
  page: string;
  /** Blank when it is simply the book's author. */
  author: string;
  tags: string[];
}

async function fetchJson<T>(
  url: string,
  options?: { method?: string; body?: any }
): Promise<T> {
  const res = await fetch(url, {
    method: options?.method || 'GET',
    headers: options?.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });
  if (!res.ok) {
    const error = await res.text();
    throw new Error(`API error: ${res.status} - ${error}`);
  }
  return res.json();
}

/** Carries the HTTP status and parsed body so callers can branch on them —
 *  specifically the 409 that book deletion returns when the book has related
 *  rows the user should be warned about. */
export class ApiError extends Error {
  status: number;
  body: any;
  constructor(status: number, body: any, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

// DELETE endpoints go through this rather than a bare fetch(). fetch() resolves
// normally on 4xx/5xx, so `api.books.delete(id).catch(...)` never fired and a
// rejected delete looked exactly like a successful one: the UI dropped the row
// optimistically and it reappeared on the next refetch. 263 books have child
// rows and none of the foreign keys cascade, so this was reachable in normal use.
async function deleteJson(url: string): Promise<void> {
  const res = await fetch(url, { method: 'DELETE' });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* keep the raw text */ }
    const detail = (body && typeof body === 'object' && (body.message || body.error)) || text;
    throw new ApiError(res.status, body, `API error: ${res.status} - ${detail}`);
  }
}

export const api = {
  books: {
    list: (params?: { status?: string; search?: string; favorites?: boolean; sort?: string }) => {
      const searchParams = new URLSearchParams();
      if (params?.status) searchParams.set('status', params.status);
      if (params?.search) searchParams.set('search', params.search);
      if (params?.favorites) searchParams.set('favorites', 'true');
      if (params?.sort) searchParams.set('sort', params.sort);
      return fetchJson<Book[]>(`/api/books?${searchParams}`);
    },
    get: (id: string) => fetchJson<Book>(`/api/books/${id}`),
    create: (data: Partial<Book>) => fetchJson<Book>('/api/books', { method: 'POST', body: data }),
    update: (id: string, data: Partial<Book>) =>
      fetchJson<Book>(`/api/books/${id}`, { method: 'PUT', body: data }),
    /** Throws ApiError(409) with `body.related` when the book has reading log
     *  entries, goal memberships, etc. Pass cascade:true to delete those too. */
    delete: (id: string, opts?: { cascade?: boolean }) =>
      deleteJson(`/api/books/${id}${opts?.cascade ? '?cascade=true' : ''}`),
  },

  authors: {
    list: () => fetchJson<Author[]>('/api/authors'),
    get: (id: string) => fetchJson<Author>(`/api/authors/${id}`),
    create: (data: Partial<Author>) => fetchJson<Author>('/api/authors', { method: 'POST', body: data }),
    update: (id: string, data: Partial<Author>) =>
      fetchJson<Author>(`/api/authors/${id}`, { method: 'PUT', body: data }),
    delete: (id: string) => deleteJson(`/api/authors/${id}`),
  },

  references: {
    /** The recommendations that came out of this book. */
    forBook: (bookId: string) => fetchJson<Recommendation[]>(`/api/references?book_id=${encodeURIComponent(bookId)}`),
    match: (item: { title: string; author?: string | null; isbn?: string | null; doi?: string | null; item_type?: string }) =>
      fetchJson<ReferenceMatch | null>('/api/references/match', { method: 'POST', body: item }),
  },

  recommendations: {
    list: () => fetchJson<Recommendation[]>('/api/recommendations'),
    get: (id: string) => fetchJson<Recommendation>(`/api/recommendations/${id}`),
    create: (data: Partial<Recommendation>) =>
      fetchJson<Recommendation>('/api/recommendations', { method: 'POST', body: data }),
    update: (id: string, data: Partial<Recommendation>) =>
      fetchJson<Recommendation>(`/api/recommendations/${id}`, { method: 'PUT', body: data }),
    /**
     * Remove a recommendation. Pass `ownedAs` (a library book id) when it is
     * being removed because that book is already on the shelf: any learning
     * goal that listed the recommendation then lists the book instead.
     */
    delete: (id: string, opts?: { ownedAs?: string }) =>
      deleteJson(`/api/recommendations/${id}${opts?.ownedAs ? `?owned_as=${encodeURIComponent(opts.ownedAs)}` : ''}`),
    /** Recompute every score from the current library. Cheap: no network, just arithmetic. */
    rescore: () => fetchJson<{
      scored: number; scoredAt: string; booksConsidered: number; goalsConsidered: number;
      distribution: { min: number; p25: number; median: number; p75: number; p90: number; max: number };
    }>('/api/recommendations/score', { method: 'POST' }),
  },

  learningGoals: {
    list: () => fetchJson<LearningGoal[]>('/api/learning-goals'),
    get: (id: string) => fetchJson<LearningGoal>(`/api/learning-goals/${id}`),
    create: (data: Partial<LearningGoal>) =>
      fetchJson<LearningGoal>('/api/learning-goals', { method: 'POST', body: data }),
    update: (id: string, data: Partial<LearningGoal>) =>
      fetchJson<LearningGoal>(`/api/learning-goals/${id}`, { method: 'PUT', body: data }),
    delete: (id: string) => deleteJson(`/api/learning-goals/${id}`),
  },

  learningGoalBooks: {
    list: (goalId?: string) => {
      const params = new URLSearchParams();
      if (goalId) params.set('goal_id', goalId);
      return fetchJson<LearningGoalBook[]>(`/api/learning-goal-books?${params}`);
    },
    get: (id: string) => fetchJson<LearningGoalBook>(`/api/learning-goal-books/${id}`),
    create: (data: Partial<LearningGoalBook>) =>
      fetchJson<LearningGoalBook>('/api/learning-goal-books', { method: 'POST', body: data }),
    update: (id: string, data: Partial<LearningGoalBook>) =>
      fetchJson<LearningGoalBook>(`/api/learning-goal-books/${id}`, { method: 'PUT', body: data }),
    delete: (id: string) => deleteJson(`/api/learning-goal-books/${id}`),
  },

  readingList: {
    list: (year?: number) => {
      const params = new URLSearchParams();
      if (year) params.set('year', year.toString());
      return fetchJson<ReadingList[]>(`/api/reading-list?${params}`);
    },
    get: (id: string) => fetchJson<ReadingList>(`/api/reading-list/${id}`),
    create: (data: Partial<ReadingList>) =>
      fetchJson<ReadingList>('/api/reading-list', { method: 'POST', body: data }),
    update: (id: string, data: Partial<ReadingList>) =>
      fetchJson<ReadingList>(`/api/reading-list/${id}`, { method: 'PUT', body: data }),
    delete: (id: string) => deleteJson(`/api/reading-list/${id}`),
  },

  readingGoals: {
    list: () => fetchJson<ReadingGoal[]>('/api/reading-goals'),
    create: (data: Partial<ReadingGoal>) =>
      fetchJson<ReadingGoal>('/api/reading-goals', { method: 'POST', body: data }),
    update: (id: string, data: Partial<ReadingGoal>) =>
      fetchJson<ReadingGoal>(`/api/reading-goals/${id}`, { method: 'PUT', body: data }),
  },

  next: {
    /** full=true adds allInProgress and uncaps nearlyDone — used by /finish. */
    get: (opts?: { full?: boolean }) =>
      fetchJson<NextPayload>(`/api/next${opts?.full ? '?full=true' : ''}`),
  },

  booksBulk: {
    setStatus: (updates: Array<{ id: string; status: Book['status'] }>) =>
      fetchJson<{ changed: number; previous: Array<{ id: string; status: Book['status'] }> }>(
        '/api/books/bulk-status',
        { method: 'PATCH', body: { updates } }
      ),
  },

  stalled: {
    get: () => fetchJson<{
      stalledCount: number;
      readingCount: number;
      candidates: Array<{
        id: string; title: string; author: string;
        currentPage: number; totalPages: number; pagesLeft: number;
        percentDone: number; lastReadAt: string | null; daysSince: number;
      }>;
    }>('/api/stalled'),
  },

  readingPace: {
    get: () => fetchJson<{
      perBook: Record<string, { title: string; author: string; density: Density | null; pagesPerHour: number; pairs: number; observedMinutes: number }>;
      tiers: Record<string, TierStat>;
      needsTag: Array<{ id: string; title: string; author: string; pagesPerHour: number; pairs: number }>;
      meta: { booksMeasured: number; tiersCalibrated: number; minBooksPerTier: number };
    }>('/api/reading-pace'),
  },

  readingUpdates: {
    list: (bookId?: string) => {
      const params = new URLSearchParams();
      if (bookId) params.set('book_id', bookId);
      return fetchJson<ReadingUpdate[]>(`/api/reading-updates?${params}`);
    },
    create: (data: Partial<ReadingUpdate>) =>
      fetchJson<ReadingUpdate>('/api/reading-updates', { method: 'POST', body: data }),
    delete: (id: string) => deleteJson(`/api/reading-updates/${id}`),
  },

  quotes: {
    list: (bookId?: string) =>
      fetchJson<Quote[]>(`/api/quotes${bookId ? `?book_id=${encodeURIComponent(bookId)}` : ''}`),
    create: (data: QuoteInput & { book_id: string }) =>
      fetchJson<Quote>('/api/quotes', { method: 'POST', body: data }),
    update: (id: string, data: Partial<QuoteInput>) =>
      fetchJson<Quote>(`/api/quotes/${id}`, { method: 'PUT', body: data }),
    /** Hides the quote; nothing is erased. */
    delete: (id: string) => deleteJson(`/api/quotes/${id}`),
  },

  words: {
    list: () => fetchJson<Word[]>('/api/words'),
    create: (data: WordInput & { book_id?: string }) => fetchJson<Word>('/api/words', { method: 'POST', body: data }),
    update: (id: string, data: Partial<WordInput>) => fetchJson<Word>(`/api/words/${id}`, { method: 'PUT', body: data }),
    /** Hides the word; nothing is erased. */
    delete: (id: string) => deleteJson(`/api/words/${id}`),
  },

  notes: {
    list: () => fetchJson<BookNote[]>('/api/notes'),
    /** null when nothing has been written or ticked for this book. */
    forBook: async (bookId: string): Promise<BookNote | null> =>
      (await fetchJson<BookNote[]>(`/api/notes?book_id=${encodeURIComponent(bookId)}`))[0] ?? null,
    save: (bookId: string, data: { body?: string } & { [K in keyof BookMarks]?: boolean }) =>
      fetchJson<BookNote>(`/api/notes/${bookId}`, { method: 'PUT', body: data }),
  },

  /** Pairs the duplicate check was told are different books. */
  duplicateDecisions: {
    list: () => fetchJson<Array<{ rec_id: string; lib_id: string }>>('/api/duplicate-decisions'),
    keepBoth: (pairs: Array<{ rec_id: string; lib_id: string }>) =>
      fetchJson<{ saved: number }>('/api/duplicate-decisions', { method: 'POST', body: { pairs } }),
  },

  lending: {
    list: () => fetchJson<LendingRecord[]>('/api/lending'),
    get: (id: string) => fetchJson<LendingRecord>(`/api/lending/${id}`),
    create: (data: Partial<LendingRecord>) =>
      fetchJson<LendingRecord>('/api/lending', { method: 'POST', body: data }),
    update: (id: string, data: Partial<LendingRecord>) =>
      fetchJson<LendingRecord>(`/api/lending/${id}`, { method: 'PUT', body: data }),
    delete: (id: string) => deleteJson(`/api/lending/${id}`),
  },
};
