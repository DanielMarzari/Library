import Database from 'better-sqlite3';
import path from 'path';

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    const dbPath = process.env.DATABASE_PATH || path.join(process.cwd(), 'library.db');
    db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    ensureAllTables(db);
  }
  return db;
}

function ensureAllTables(db: Database.Database) {
  // Get existing tables
  const existing = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>)
      .map(r => r.name)
  );

  // `books` is the root table and must be created here like every other one.
  // This used to be a comment saying it "should already exist from initial
  // migration" — but no such migration lives in this repo, so a fresh database
  // came up with every table EXCEPT books and the app failed on first query.
  //
  // ANOTHER APP READS THIS TABLE. The Bible workspace (bible.danmarzari.com,
  // a separate repo) opens the production library.db read-only and looks books
  // up by title and author. It reads exactly these columns:
  //
  //     id, title, author, isbn, item_type, publication_year, journal
  //
  // and keeps `id` as its key to a Library item. Nothing here will tell you if
  // you break it, so before renaming or dropping one of those seven, or
  // changing how `id` is assigned, tell whoever is working on that app.
  // Adding columns is safe. Deleting a book row is safe too: it keeps its own
  // copy of the title, author and ISBN.
  // It can also read quotes, through the `quotes_with_books` view further down.
  if (!existing.has('books')) {
    db.exec(`
      CREATE TABLE books (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        isbn TEXT,
        cover_url TEXT,
        description TEXT,
        status TEXT NOT NULL,
        rating INTEGER,
        created_at TEXT,
        updated_at TEXT,
        pages INTEGER,
        start_date TEXT,
        complete_date TEXT,
        source TEXT,
        lcc TEXT,
        ddc TEXT,
        topics TEXT,
        intro_pages INTEGER,
        start_page INTEGER,
        end_page INTEGER,
        reading_pages INTEGER,
        volume TEXT,
        current_page INTEGER,
        auto_topics TEXT,
        favorite INTEGER DEFAULT 0,
        original_cover_url TEXT,
        cover_blob BLOB,
        cover_content_type TEXT,
        item_type TEXT NOT NULL DEFAULT 'book',
        doi TEXT,
        journal TEXT,
        publication_year INTEGER,
        url TEXT,
        density TEXT
      )
    `);
  }

  if (!existing.has('authors')) {
    db.exec(`
      CREATE TABLE authors (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        ethnicity TEXT,
        nationality TEXT,
        image_url TEXT,
        religious_tradition TEXT,
        profile_url TEXT,
        gender TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  if (!existing.has('recommendations')) {
    db.exec(`
      CREATE TABLE recommendations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT,
        isbn TEXT,
        cover_url TEXT,
        recommended_by TEXT,
        notes TEXT,
        topic TEXT,
        interest TEXT,
        year INTEGER,
        lowest_price REAL,
        thriftbooks_price REAL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  if (!existing.has('reading_list')) {
    db.exec(`
      CREATE TABLE reading_list (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL,
        year INTEGER NOT NULL DEFAULT 2026,
        priority INTEGER DEFAULT 0,
        added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
      )
    `);
  }

  if (!existing.has('reading_goals')) {
    db.exec(`
      CREATE TABLE reading_goals (
        id TEXT PRIMARY KEY,
        year INTEGER NOT NULL,
        target INTEGER NOT NULL DEFAULT 12,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  if (!existing.has('reading_updates')) {
    db.exec(`
      CREATE TABLE reading_updates (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL,
        pages_read INTEGER,
        current_page INTEGER,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
      )
    `);
  }

  if (!existing.has('learning_goals')) {
    db.exec(`
      CREATE TABLE learning_goals (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        color TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  if (!existing.has('learning_goal_books')) {
    db.exec(`
      CREATE TABLE learning_goal_books (
        id TEXT PRIMARY KEY,
        goal_id TEXT NOT NULL,
        book_id TEXT NOT NULL,
        priority INTEGER DEFAULT 0,
        added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (goal_id) REFERENCES learning_goals(id) ON DELETE CASCADE,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
      )
    `);
  }

  if (!existing.has('lending')) {
    db.exec(`
      CREATE TABLE lending (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL,
        borrower_name TEXT NOT NULL,
        lent_date TEXT NOT NULL,
        due_date TEXT,
        returned_date TEXT,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
      )
    `);
  }

  // Ensure extra columns exist on tables that may have been created before these were added
  // "These two are different books." One row per pair the duplicate check on
  // Recommendations -> Manage raised and was told is NOT a duplicate. Kept here
  // rather than in the browser so the answer holds on every device: it used to
  // live in localStorage, which meant the phone asked again about everything
  // the laptop had already settled.
  if (!existing.has('duplicate_decisions')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS duplicate_decisions (
        rec_id TEXT NOT NULL,
        lib_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (rec_id, lib_id)
      )
    `);
  }

  const addColumnSafe = (table: string, column: string, type: string) => {
    try {
      const cols = new Set(
        (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(c => c.name)
      );
      if (!cols.has(column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      }
    } catch { /* table might not exist yet, that's fine */ }
  };

  addColumnSafe('recommendations', 'source_book_id', 'TEXT');
  addColumnSafe('books', 'cover_blob', 'BLOB');
  addColumnSafe('books', 'cover_content_type', 'TEXT');
  addColumnSafe('recommendations', 'thriftbooks_price', 'REAL');
  addColumnSafe('recommendations', 'amazon_price', 'REAL');
  addColumnSafe('recommendations', 'starred', 'INTEGER DEFAULT 0');

  // A NULL price used to mean two different things — "we never looked" and "no
  // copy is for sale" — and the shelf rendered both as a missing chip. These
  // stamps separate them: price NULL + checked_at set is a real "unavailable"
  // ($- on the shelf), price NULL + checked_at NULL is simply not looked up yet.
  // Without the distinction a scraper run can't tell what it still owes, and a
  // blocked request looks identical to an out-of-print book.
  // How much this reader would actually want the book, recomputed from the
  // library on demand (see src/lib/recScore.ts). Stored rather than computed
  // per request because the shelf sorts and filters on it, and because keeping
  // the reasons alongside the number is what makes the ranking arguable.
  addColumnSafe('recommendations', 'score', 'REAL');
  addColumnSafe('recommendations', 'score_reasons', 'TEXT');
  addColumnSafe('recommendations', 'scored_at', 'TEXT');

  addColumnSafe('recommendations', 'abe_checked_at', 'TEXT');
  addColumnSafe('recommendations', 'thrift_checked_at', 'TEXT');
  addColumnSafe('recommendations', 'amazon_checked_at', 'TEXT');

  // Cookbooks, devotionals and reference works are read out of order, so
  // "I am now on page N" is meaningless for them. A 'range' book logs page
  // SPANS instead, and its progress is the union of those spans.
  //
  // range_start is NULL on every existing reading_updates row, and that NULL is
  // itself the marker for a linear log — no backfill needed. A range row still
  // writes current_page (the span's high end) and pages_read (its length), so
  // pace measurement and the daily history keep working untouched.
  addColumnSafe('books', 'reading_mode', "TEXT NOT NULL DEFAULT 'linear'");
  addColumnSafe('reading_updates', 'range_start', 'INTEGER');
  addColumnSafe('authors', 'religious_tradition', 'TEXT');
  addColumnSafe('authors', 'profile_url', 'TEXT');
  addColumnSafe('authors', 'gender', 'TEXT');
  addColumnSafe('authors', 'ethnicity', 'TEXT');

  // Article support — items in `books` can be either a book or an article.
  addColumnSafe('books', 'item_type', "TEXT NOT NULL DEFAULT 'book'");
  addColumnSafe('books', 'doi', 'TEXT');
  addColumnSafe('books', 'journal', 'TEXT');
  addColumnSafe('books', 'publication_year', 'INTEGER');
  addColumnSafe('books', 'url', 'TEXT');

  // Article support on recommendations — same shape as books so they map 1:1
  // when promoting a rec → library.
  addColumnSafe('recommendations', 'item_type', "TEXT NOT NULL DEFAULT 'book'");
  addColumnSafe('recommendations', 'doi', 'TEXT');
  addColumnSafe('recommendations', 'journal', 'TEXT');
  addColumnSafe('recommendations', 'url', 'TEXT');

  // SQLite forbids NOT NULL + non-constant DEFAULT on ADD COLUMN, so keep this
  // nullable on the migration. App code always supplies a value on insert.
  addColumnSafe('learning_goals', 'updated_at', "TEXT");

  // Density / technicality tier — nullable. Values: easy | moderate | hard | technical | dense
  addColumnSafe('books', 'density', 'TEXT');

  // Multiple source books per recommendation — JSON-encoded array of book IDs.
  // Legacy `source_book_id` (single) is preserved for backward compat and
  // treated as `[source_book_id]` at read time.
  addColumnSafe('recommendations', 'source_book_ids', 'TEXT');

  // Let learning goals include recommendations too, not just owned books. One of
  // book_id / rec_id is set on each row; the app enforces exclusivity.
  addColumnSafe('learning_goal_books', 'rec_id', 'TEXT');

  // Author demographic enrichment — country of origin, birth/death years for
  // age derivation, ethnicity as a Wikidata-sourced string.
  addColumnSafe('authors', 'country', 'TEXT');
  addColumnSafe('authors', 'birth_year', 'INTEGER');
  addColumnSafe('authors', 'death_year', 'INTEGER');

  // Additional diversity dimensions.
  //   discipline   — role/field (biblical scholar, pastor, poet, philosopher…)
  //   era          — historical era (Ancient / Medieval / … / Contemporary)
  //   denomination — finer religious tradition than religious_tradition
  //   school       — intellectual lineage for secular authors (Continental,
  //                  Frankfurt School, Modernism, etc.); nullable when
  //                  denomination already captures the person.
  addColumnSafe('authors', 'discipline', 'TEXT');
  addColumnSafe('authors', 'era', 'TEXT');
  addColumnSafe('authors', 'denomination', 'TEXT');
  addColumnSafe('authors', 'school', 'TEXT');

  // Quotes copied out of books.
  //
  // A quote outlives its book. Someone typed it in by hand, so deleting the
  // book's record must not take it along: book_id goes NULL and source_title /
  // author, filled in by the book DELETE route first, say where it came from.
  // For the same reason removing a quote only stamps deleted_at. The Bible
  // workspace shows quotes inside its own pages and needs to tell "removed"
  // from "never existed".
  //
  //   page    free text, because it isn't always a number: 176, 176-78, xii, ch. 3
  //   author  only when it isn't the book's author: an essay in an edited
  //           volume, or someone the author is quoting. NULL = the book's.
  //   tags    JSON array
  db.exec(`
    CREATE TABLE IF NOT EXISTS quotes (
      id TEXT PRIMARY KEY,
      book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
      body TEXT NOT NULL,
      page TEXT,
      author TEXT,
      tags TEXT NOT NULL DEFAULT '[]',
      source_title TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_quotes_book ON quotes(book_id);
  `);

  // What Dan makes of a book once he's read it: one note a book, and three
  // things he ticks off as he finishes with it. Each tick is the date it was
  // made, NULL until then. A written note outlives its book, as a quote does.
  db.exec(`
    CREATE TABLE IF NOT EXISTS book_notes (
      id TEXT PRIMARY KEY,
      book_id TEXT UNIQUE REFERENCES books(id) ON DELETE SET NULL,
      body TEXT NOT NULL DEFAULT '',
      summarized_at TEXT,
      quotes_done_at TEXT,
      references_done_at TEXT,
      source_title TEXT,
      source_author TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Words met in reading and not known, kept to be studied. The meaning can be
  // filled in later, and a word needn't have come from a book.
  db.exec(`
    CREATE TABLE IF NOT EXISTS words (
      id TEXT PRIMARY KEY,
      word TEXT NOT NULL,
      meaning TEXT,
      book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
      page TEXT,
      source_title TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_words_book ON words(book_id);
  `);

  // What other apps read. The Bible workspace should SELECT from this view and
  // not from the table, so the table can change shape behind it. Keep these
  // column names; adding to the end is safe. (See the note above `books`.)
  //
  // It is rebuilt whenever the definition below differs from the stored one.
  const quoteView = `CREATE VIEW quotes_with_books AS
    SELECT
      q.id, q.body, q.page, q.tags,
      COALESCE(NULLIF(q.author, ''), b.author, '') AS author,
      COALESCE(b.title, q.source_title, '') AS title,
      q.book_id, b.author AS book_author, b.isbn, b.volume, b.item_type,
      b.journal, b.publication_year, b.doi, b.url,
      q.created_at, q.updated_at, q.deleted_at
    FROM quotes q LEFT JOIN books b ON b.id = q.book_id`;
  const storedView = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'view' AND name = 'quotes_with_books'")
    .get() as { sql: string } | undefined;
  if (storedView?.sql !== quoteView) {
    db.transaction(() => {
      db.exec('DROP VIEW IF EXISTS quotes_with_books');
      db.exec(quoteView);
    })();
  }

  // Indexes. These existed in production but not in code, so a rebuilt database
  // would have come up correct-but-slow with no indication anything was missing.
  // IF NOT EXISTS makes this a no-op on the live database.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_books_status ON books(status);
    CREATE INDEX IF NOT EXISTS idx_books_author ON books(author);
    CREATE INDEX IF NOT EXISTS idx_books_title ON books(title);
    CREATE INDEX IF NOT EXISTS idx_learning_goal_books_goal ON learning_goal_books(goal_id);
    CREATE INDEX IF NOT EXISTS idx_learning_goal_books_book ON learning_goal_books(book_id);
    CREATE INDEX IF NOT EXISTS idx_recommendations_topic ON recommendations(topic);
    CREATE INDEX IF NOT EXISTS idx_recommendations_author ON recommendations(author);
  `);

  // Backfill: books marked read but missing complete_date get one derived from
  // updated_at (the most recent write to the row). This is only a proxy for the
  // real "marked read" moment — the DB doesn't log status transitions — but it
  // is the least-wrong choice available. Idempotent: once every read row has a
  // date, this UPDATE hits nothing on subsequent boots.
  try {
    db.exec(`
      UPDATE books
      SET complete_date = substr(updated_at, 1, 10)
      WHERE status = 'read'
        AND (complete_date IS NULL OR complete_date = '')
        AND updated_at IS NOT NULL
    `);
  } catch (e) {
    console.error('complete_date backfill skipped:', e);
  }
}
