"use client";

export const dynamic = "force-dynamic";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { api } from "@/lib/api-client";
import { searchBooks, enrichBook, lookupDoi, looksLikeDoi, BookSearchResult } from "@/lib/bookLookup";
import Link from "next/link";
import { safeCoverUrl } from "@/lib/coverUrl";
import { canonicalAuthor } from "@/lib/authorAliases";
import { AppNav } from "@/components/AppNav";
import { findDuplicates, type DupFinding, type DupItem } from "@/lib/duplicates";
import { splitSources, hasSource } from "@/lib/sources";

// "Not a duplicate" is remembered per PAIR, not per recommendation. Keyed on
// the recommendation alone, dismissing one wrong match also silenced every
// later, correct one for the same book.
//
// The answers live on the server (duplicate_decisions), so they hold on every
// device. They used to live in this browser's localStorage; anything still
// there is sent up once and then read from the server like the rest.
const DISMISSED_PAIRS_KEY = "library-dismissed-dupe-pairs";
const pairKey = (f: { rec: { id: string }; lib: { id: string } }) => `${f.rec.id}|${f.lib.id}`;
function loadLocalDismissedPairs(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_PAIRS_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
  } catch { return new Set(); }
}
async function loadDismissedPairs(): Promise<Set<string>> {
  const local = loadLocalDismissedPairs();
  try {
    const server = new Set((await api.duplicateDecisions.list()).map(d => `${d.rec_id}|${d.lib_id}`));
    const unsent = [...local].filter(k => !server.has(k));
    if (unsent.length > 0) {
      await api.duplicateDecisions.keepBoth(unsent.map(k => { const [rec_id, lib_id] = k.split("|"); return { rec_id, lib_id }; }));
    }
    try { localStorage.removeItem(DISMISSED_PAIRS_KEY); } catch { /* nothing to clear */ }
    return new Set([...server, ...local]);
  } catch {
    // Server unreachable: fall back to what this browser remembers.
    return local;
  }
}
async function saveDismissedPair(f: { rec: { id: string }; lib: { id: string } }) {
  try {
    await api.duplicateDecisions.keepBoth([{ rec_id: f.rec.id, lib_id: f.lib.id }]);
  } catch {
    // Keep the answer locally; it is sent up the next time the page loads.
    try {
      const all = loadLocalDismissedPairs();
      all.add(pairKey(f));
      localStorage.setItem(DISMISSED_PAIRS_KEY, JSON.stringify([...all]));
    } catch { /* storage unavailable: the pair will simply be asked about again */ }
  }
}

interface Recommendation {
  id: string;
  title: string;
  // Nullable columns come back as null from better-sqlite3, not undefined.
  author?: string | null;
  isbn?: string | null;
  cover_url?: string | null;
  recommended_by?: string | null;
  notes?: string | null;
  topic?: string | null;
  interest?: string | null;
  year?: number | null;
  lowest_price?: number | null;
  thriftbooks_price?: number | null;
  amazon_price?: number | null;
  abe_checked_at?: string | null;
  thrift_checked_at?: string | null;
  amazon_checked_at?: string | null;
  source_book_id?: string | null;
  // Multiple books that recommended this item. On the wire this is a JSON
  // string (or null); the client normalizes to string[] on load.
  source_book_ids?: string[];
  created_at: string;
  // Article support
  item_type?: "book" | "article";
  doi?: string;
  journal?: string;
  url?: string;
}

// Backfill: legacy rows only have source_book_id. Newer rows have a JSON array
// in source_book_ids. Whatever the server returns, hand back a real string[].
function normalizeRec(raw: any): Recommendation {
  let ids: string[] = [];
  if (typeof raw.source_book_ids === "string" && raw.source_book_ids.trim()) {
    try {
      const parsed = JSON.parse(raw.source_book_ids);
      if (Array.isArray(parsed)) ids = parsed.filter((v) => typeof v === "string");
    } catch { /* fall through to legacy */ }
  } else if (Array.isArray(raw.source_book_ids)) {
    ids = raw.source_book_ids.filter((v: unknown) => typeof v === "string");
  }
  if (ids.length === 0 && raw.source_book_id) ids = [raw.source_book_id];
  return { ...raw, source_book_ids: ids };
}

// Escape one CSV cell — quote it when it holds a comma, quote, newline, or
// edge whitespace, doubling any embedded quotes. Same rules as /api/export-csv.
function csvEscape(val: unknown): string {
  if (val === null || val === undefined) return "";
  const s = String(val);
  return /[",\n\r]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

type AddMode = "book" | "article";

type SortMode = "recent" | "cheapest_asc" | "abe_asc" | "abe_desc" | "thrift_asc" | "thrift_desc" | "amazon_asc" | "amazon_desc" | "alpha";

// Build a search URL to a bookstore. Prefer ISBN when available; fall back to
// title + author. sortby=17 = "Lowest Total Price" on AbeBooks.
function storeUrl(
  store: "abe" | "thrift" | "amazon",
  isbn?: string | null,
  title?: string | null,
  author?: string | null,
): string {
  const hasIsbn = isbn && isbn.replace(/\D/g, "").length >= 10;
  const q = hasIsbn ? isbn : [title, author].filter(Boolean).join(" ");
  const enc = encodeURIComponent(q || "");
  switch (store) {
    case "abe":
      return hasIsbn
        ? `https://www.abebooks.com/servlet/SearchResults?isbn=${enc}&sortby=17`
        : `https://www.abebooks.com/servlet/SearchResults?kn=${enc}&sortby=17`;
    case "thrift":
      return `https://www.thriftbooks.com/browse/?b.search=${enc}`;
    case "amazon":
      return `https://www.amazon.com/s?k=${enc}&i=stripbooks`;
  }
}

interface LibraryBook {
  id: string;
  title: string;
  author: string;
  status: string;
}

// -----------------------------------------------------------------------------
// Edit modal — lets the user change any field on a recommendation, and pick
// multiple books from the library as the "recommended in" source(s).
// -----------------------------------------------------------------------------
interface EditRecModalProps {
  rec: Recommendation;
  libraryBooks: LibraryBook[];
  onClose: () => void;
  onSaved: (updated: Recommendation) => void;
  onDeleted: (id: string) => void;
}

function EditRecModal({ rec, libraryBooks, onClose, onSaved, onDeleted }: EditRecModalProps) {
  const [title, setTitle] = useState(rec.title || "");
  const [author, setAuthor] = useState(rec.author || "");
  const [coverUrl, setCoverUrl] = useState(rec.cover_url || "");
  const [recommendedBy, setRecommendedBy] = useState(rec.recommended_by || "");
  const [notes, setNotes] = useState(rec.notes || "");
  const [topic, setTopic] = useState(rec.topic || "");
  const [sourceIds, setSourceIds] = useState<string[]>(rec.source_book_ids || []);
  const [sourceQuery, setSourceQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const bookById = useMemo(() => {
    const m: Record<string, LibraryBook> = {};
    libraryBooks.forEach(b => { m[b.id] = b; });
    return m;
  }, [libraryBooks]);

  const sourceMatches = useMemo(() => {
    const q = sourceQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    return libraryBooks
      .filter(b =>
        !sourceIds.includes(b.id) &&
        (b.title.toLowerCase().includes(q) || (b.author || "").toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [sourceQuery, libraryBooks, sourceIds]);

  const addSource = (id: string) => {
    setSourceIds(prev => prev.includes(id) ? prev : [...prev, id]);
    setSourceQuery("");
  };
  const removeSource = (id: string) => setSourceIds(prev => prev.filter(x => x !== id));

  const handleSave = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      const payload: any = {
        title: title.trim(),
        author: author.trim() || null,
        cover_url: coverUrl.trim() || null,
        recommended_by: recommendedBy.trim() || null,
        notes: notes.trim() || null,
        topic: topic.trim() || null,
        source_book_ids: sourceIds.length > 0 ? JSON.stringify(sourceIds) : null,
        source_book_id: sourceIds[0] || null,
      };
      const updated = await api.recommendations.update(rec.id, payload);
      onSaved(normalizeRec(updated));
      onClose();
    } catch (err) {
      console.error("Save recommendation error:", err);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    try {
      await api.recommendations.delete(rec.id);
      onDeleted(rec.id);
      onClose();
    } catch (err) {
      console.error("Delete recommendation error:", err);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-surface border border-border-custom rounded-t-2xl sm:rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-border-custom flex items-center justify-between sticky top-0 bg-surface z-10">
          <h2 className="text-base font-semibold text-foreground">Edit recommendation</h2>
          <button onClick={onClose} className="text-muted hover:text-foreground text-xl leading-none">×</button>
        </div>

        <div className="p-5 space-y-3">
          <div>
            <label className="block text-xs text-muted mb-1">Title</label>
            <input value={title} onChange={e => setTitle(e.target.value)}
              className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-600" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-muted mb-1">Author</label>
              <input value={author} onChange={e => setAuthor(e.target.value)}
                className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-600" />
            </div>
            <div>
              <label className="block text-xs text-muted mb-1">Topic</label>
              <input value={topic} onChange={e => setTopic(e.target.value)}
                className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-600" />
            </div>
          </div>
          <div>
            <label className="block text-xs text-muted mb-1">Cover URL</label>
            <input value={coverUrl} onChange={e => setCoverUrl(e.target.value)} type="url"
              className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-600" />
          </div>
          <div>
            <label className="block text-xs text-muted mb-1">Recommended by</label>
            <input value={recommendedBy} onChange={e => setRecommendedBy(e.target.value)}
              className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-600" />
          </div>
          <div>
            <label className="block text-xs text-muted mb-1">Notes</label>
            <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2}
              className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-600" />
          </div>

          {/* Multi-select: source books */}
          <div>
            <label className="block text-xs text-muted mb-1">Referenced in library books ({sourceIds.length})</label>
            <div className="flex flex-wrap gap-1.5 mb-2 min-h-[24px]">
              {sourceIds.length === 0 && (
                <span className="text-xs text-muted italic">None yet — search below to add.</span>
              )}
              {sourceIds.map(id => {
                const b = bookById[id];
                const label = b ? `${b.title}${b.author ? " · " + b.author : ""}` : id;
                return (
                  <span key={id} className="inline-flex items-center gap-1.5 bg-blue-500/10 border border-blue-500/30 text-blue-300 rounded-lg px-2 py-1 text-[11px] max-w-full">
                    <span className="truncate max-w-[220px]">{label}</span>
                    <button type="button" onClick={() => removeSource(id)} className="text-blue-300/70 hover:text-blue-200 flex-shrink-0" aria-label="Remove source">✕</button>
                  </span>
                );
              })}
            </div>
            <div className="relative">
              <input value={sourceQuery} onChange={e => setSourceQuery(e.target.value)}
                placeholder="Search library to add a source book…"
                className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-blue-600" />
              {sourceMatches.length > 0 && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-surface-2 border border-border-custom rounded-lg shadow-lg z-20 max-h-56 overflow-y-auto">
                  {sourceMatches.map(b => (
                    <button key={b.id} type="button" onClick={() => addSource(b.id)}
                      className="w-full text-left px-3 py-2 hover:bg-border-custom border-b border-border-custom last:border-0 transition-colors">
                      <div className="font-medium text-foreground text-sm truncate">{b.title}</div>
                      <div className="text-xs text-muted truncate">{b.author || "Unknown"}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-border-custom flex items-center justify-between sticky bottom-0 bg-surface">
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-red-400">Delete?</span>
              <button onClick={handleDelete} className="px-2.5 py-1 bg-red-600 text-white rounded text-xs font-medium">Yes</button>
              <button onClick={() => setConfirmDelete(false)} className="px-2.5 py-1 bg-surface-2 text-muted rounded text-xs">No</button>
            </div>
          ) : (
            <button onClick={() => setConfirmDelete(true)} className="text-xs text-muted hover:text-red-400 transition-colors">Delete</button>
          )}
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-3 py-1.5 bg-surface-2 text-muted rounded-lg text-xs font-medium hover:text-foreground transition-colors">Cancel</button>
            <button onClick={handleSave} disabled={saving || !title.trim()}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-border-custom disabled:text-muted text-white rounded-lg text-xs font-medium transition-colors">
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function RecommendationsPage() {
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [allRecs, setAllRecs] = useState<Recommendation[]>([]);
  const [libraryBooks, setLibraryBooks] = useState<LibraryBook[]>([]);
  const [libraryTitles, setLibraryTitles] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<BookSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const [recommendedBy, setRecommendedBy] = useState("");
  const [notes, setNotes] = useState("");
  const [selectedResult, setSelectedResult] = useState<BookSearchResult | null>(null);
  const [addingLoading, setAddingLoading] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [sourceBookId, setSourceBookId] = useState<string | null>(null);
  const [sourceBookTitle, setSourceBookTitle] = useState("");
  const [sourceBookQuery, setSourceBookQuery] = useState("");
  const [showSourceBookResults, setShowSourceBookResults] = useState(false);
  const [bookIdMap, setBookIdMap] = useState<Record<string, string>>({});
  const [topicSearch, setTopicSearch] = useState("");
  const [showTopicDropdown, setShowTopicDropdown] = useState(false);
  const [showSourceDropdown, setShowSourceDropdown] = useState(false);
  const [sourceSearch, setSourceSearch] = useState("");
  const [filterTopic, setFilterTopic] = useState<string | null>(null);
  const [excludeTopic, setExcludeTopic] = useState<string | null>(null);
  const [filterSource, setFilterSource] = useState<string | null>(null);
  const [excludeSource, setExcludeSource] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingRec, setEditingRec] = useState<Recommendation | null>(null);

  // If we arrived via the shelf page's "+ Add" (routes to /manage#add) or the
  // detail modal's "Edit →" (routes to /manage?edit=<id>), respond on first
  // render.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.hash === "#add") setShowAddForm(true);
    const params = new URLSearchParams(window.location.search);
    const editId = params.get("edit");
    if (editId) {
      // Wait for recommendations to load, then open the edit modal.
      // (The load runs in another effect below; polling that state directly
      // isn't clean, so we set a one-shot flag the load-effect can read.)
      pendingEditIdRef.current = editId;
    }
  }, []);

  // Ref carries a deep-link edit target from URL to the load handler below.
  const pendingEditIdRef = useRef<string | null>(null);

  // -- Add-flow extensions: article support + manual fallback when nothing
  // can be found in Open Library / Crossref. The user can always save by
  // hand from this form even with no search hit.
  const [addMode, setAddMode] = useState<AddMode>("book");
  const [manualTitle, setManualTitle] = useState("");
  const [manualAuthor, setManualAuthor] = useState("");
  const [manualIsbn, setManualIsbn] = useState("");
  const [manualCoverUrl, setManualCoverUrl] = useState("");
  const [articleDoi, setArticleDoi] = useState("");
  const [articleJournal, setArticleJournal] = useState("");
  const [articleYear, setArticleYear] = useState("");
  const [articleUrl, setArticleUrl] = useState("");
  const [doiLooking, setDoiLooking] = useState(false);
  const [lookupHint, setLookupHint] = useState<{ kind: "info" | "warn" | "ok"; msg: string } | null>(null);
  const [page, setPage] = useState(1);
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const [fetchingPrices, setFetchingPrices] = useState(false);
  const [priceProgress, setPriceProgress] = useState({ done: 0, total: 0 });
  const [fetchingCovers, setFetchingCovers] = useState(false);
  const [coverProgress, setCoverProgress] = useState({ done: 0, total: 0, hits: 0 });
  const [possibleDupes, setPossibleDupes] = useState<Array<DupFinding<Recommendation, DupItem>>>([]);
  const [showDupes, setShowDupes] = useState(true);
  const PAGE_SIZE = 60;

  // Load recommendations and library titles, auto-removing owned books
  useEffect(() => {
    const loadData = async () => {
      try {
        setLoading(true);

        // Load all recommendations
        const rawRecsData = await api.recommendations.list();
        const allRecsData = rawRecsData.map(normalizeRec);

        // Load library books
        const books = await api.books.list();

        const existingTitles = new Set(
          (books || []).map((b) => b.title.toLowerCase())
        );
        setLibraryTitles(existingTitles);
        setLibraryBooks(books || []);
        // Build book ID map for source_book_id lookups
        const bookMap: Record<string, string> = {};
        (books || []).forEach(b => { bookMap[b.id] = b.title; });
        setBookIdMap(bookMap);

        // Recommendations that are already in the library.
        //
        // This is a review list, never an action: matches used to be
        // hard-deleted right here on every page load, on the strength of a
        // title prefix alone. The matching itself now lives in
        // lib/duplicates, which only raises a pair when the identifiers
        // agree or the authors agree AND it is the same title — see there
        // for why sharing an author and a few title words is not evidence.
        const findings = findDuplicates<Recommendation, DupItem>(allRecsData, books || []);
        const dismissed = await loadDismissedPairs();
        setPossibleDupes(findings.filter(f => !dismissed.has(pairKey(f))));

        setAllRecs(allRecsData);
        setRecommendations(allRecsData);
        // Deep-link: if we were sent /manage?edit=<id>, open that rec's edit
        // modal now that the data is loaded.
        if (pendingEditIdRef.current) {
          const target = allRecsData.find(r => r.id === pendingEditIdRef.current);
          if (target) setEditingRec(target);
          pendingEditIdRef.current = null;
        }
        setLoading(false);
      } catch (error) {
        console.error("Error loading recommendations:", error);
        setLoading(false);
      }
    };

    loadData();
  }, []);

  // Stats calculations (owned books are already removed from allRecs)
  const stats = useMemo(() => {
    const timRecs = allRecs.filter(r => hasSource(r.recommended_by, "Tim Mackie"));
    const otherRecs = allRecs.filter(r => !hasSource(r.recommended_by, "Tim Mackie"));

    return {
      total: allRecs.length,
      timTotal: timRecs.length,
      otherTotal: otherRecs.length,
    };
  }, [allRecs]);

  // Search for books
  const handleSearch = useCallback(async (query: string) => {
    setSearchQuery(query);
    if (query.trim().length < 2) {
      setSearchResults([]);
      setShowSearchResults(false);
      return;
    }
    setSearching(true);
    try {
      const results = await searchBooks(query, 5);
      setSearchResults(results);
      setShowSearchResults(true);
    } catch (error) {
      console.error("Search error:", error);
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  }, []);

  // Reset all add-form state after a save (or when cancelling)
  const resetAddForm = () => {
    setSearchQuery("");
    setRecommendedBy("");
    setNotes("");
    setSourceBookId(null);
    setSourceBookTitle("");
    setSourceBookQuery("");
    setSelectedResult(null);
    setSearchResults([]);
    setShowSearchResults(false);
    setAddMode("book");
    setManualTitle("");
    setManualAuthor("");
    setManualIsbn("");
    setManualCoverUrl("");
    setArticleDoi("");
    setArticleJournal("");
    setArticleYear("");
    setArticleUrl("");
    setLookupHint(null);
  };

  // Add recommendation. Accepts:
  //  - a search result (legacy book flow)
  //  - manual book fields (no search hit)
  //  - manual article fields with optional DOI
  const handleAddRecommendation = async (book: BookSearchResult | null = null) => {
    const bookToAdd = book || selectedResult;
    setAddingLoading(true);
    try {
      let payload: Record<string, unknown>;

      if (addMode === "article") {
        // Article path — title required, everything else optional.
        const title = manualTitle.trim();
        if (!title) {
          alert("Article needs at least a title.");
          setAddingLoading(false);
          return;
        }
        payload = {
          title,
          author: manualAuthor.trim() || null,
          cover_url: manualCoverUrl.trim() || null,
          recommended_by: recommendedBy.trim() || null,
          notes: notes.trim() || null,
          source_book_id: sourceBookId || null,
          item_type: "article",
          doi: articleDoi.trim() || null,
          journal: articleJournal.trim() || null,
          url: articleUrl.trim() || null,
          year: articleYear ? parseInt(articleYear) || null : null,
        };
      } else if (bookToAdd) {
        // Book path with a chosen Open Library / Google Books result.
        const enrichedBook = await enrichBook(bookToAdd);
        payload = {
          title: enrichedBook.title,
          author: enrichedBook.author || null,
          isbn: enrichedBook.isbn || null,
          cover_url: enrichedBook.cover_url || null,
          recommended_by: recommendedBy.trim() || null,
          notes: notes.trim() || null,
          source_book_id: sourceBookId || null,
          item_type: "book",
        };
      } else {
        // Manual book path (no search match).
        const title = manualTitle.trim();
        if (!title) {
          alert("At least a title is required.");
          setAddingLoading(false);
          return;
        }
        payload = {
          title,
          author: manualAuthor.trim() || null,
          isbn: manualIsbn.trim() || null,
          cover_url: manualCoverUrl.trim() || null,
          recommended_by: recommendedBy.trim() || null,
          notes: notes.trim() || null,
          source_book_id: sourceBookId || null,
          item_type: "book",
        };
      }

      const data = await api.recommendations.create(payload as any);
      const normalized = normalizeRec(data);
      setRecommendations((prev) => [normalized, ...prev]);
      setAllRecs((prev) => [normalized, ...prev]);
      resetAddForm();
      setShowAddForm(false);

      // If the new rec has no cover, try Open Library in the background so it
      // doesn't block the UI. Books only — articles rarely have one.
      if (!normalized.cover_url && normalized.item_type !== "article") {
        (async () => {
          try {
            const q = normalized.isbn || `${normalized.title}${normalized.author ? " " + normalized.author : ""}`;
            const results = await searchBooks(q, 1);
            if (results.length === 0) return;
            const enriched = await enrichBook(results[0]);
            if (!enriched.cover_url) return;
            await api.recommendations.update(normalized.id, { cover_url: enriched.cover_url } as any);
            setRecommendations(prev => prev.map(r => r.id === normalized.id ? { ...r, cover_url: enriched.cover_url } : r));
            setAllRecs(prev => prev.map(r => r.id === normalized.id ? { ...r, cover_url: enriched.cover_url } : r));
          } catch { /* best-effort */ }
        })();
      }
    } catch (error) {
      console.error("Error adding recommendation:", error);
      alert("Failed to save. Check the console for details.");
    } finally {
      setAddingLoading(false);
    }
  };

  // -- DOI lookup helper for article mode (Crossref).
  const handleDoiLookup = async () => {
    const raw = articleDoi.trim();
    if (!raw) {
      setLookupHint({ kind: "warn", msg: "Enter a DOI to lookup, or fill in by hand." });
      return;
    }
    if (!looksLikeDoi(raw)) {
      setLookupHint({ kind: "warn", msg: `"${raw}" doesn't look like a DOI (10.xxxx/...). Fill in by hand if you'd like.` });
      return;
    }
    setDoiLooking(true);
    setLookupHint(null);
    try {
      const found = await lookupDoi(raw);
      if (!found) {
        setLookupHint({ kind: "warn", msg: `Crossref has no record for ${raw}. Fill in by hand and save anyway.` });
        return;
      }
      if (!manualTitle.trim()) setManualTitle(found.title);
      if (!manualAuthor.trim()) setManualAuthor(found.author);
      if (!articleJournal.trim() && found.journal) setArticleJournal(found.journal);
      if (!articleYear.trim() && found.publication_year) setArticleYear(String(found.publication_year));
      if (!articleUrl.trim() && found.url) setArticleUrl(found.url);
      setLookupHint({ kind: "ok", msg: `Found: "${found.title}"${found.journal ? ` in ${found.journal}` : ""}.` });
    } catch (e) {
      setLookupHint({
        kind: "warn",
        msg: `Crossref lookup failed${e instanceof Error ? ` (${e.message})` : ""}. Fill in by hand if you'd like.`,
      });
    } finally {
      setDoiLooking(false);
    }
  };

  // Delete recommendation
  const handleDelete = async (id: string) => {
    try {
      await api.recommendations.delete(id);
      setRecommendations((prev) => prev.filter((r) => r.id !== id));
      setAllRecs((prev) => prev.filter((r) => r.id !== id));
      setDeleteConfirm(null);
    } catch (error) {
      console.error("Error deleting:", error);
    }
  };

  // Helper: get all tags for a recommendation (from topic + notes)
  const getRecTags = useCallback((rec: Recommendation): string[] => {
    const tags: string[] = [];
    if (rec.topic) tags.push(rec.topic);
    // notes sometimes has additional tags (not duplicates of topic)
    if (rec.notes && rec.notes !== rec.topic && rec.notes !== rec.interest) {
      // Split comma-separated notes into individual tags
      rec.notes.split(",").forEach(n => {
        const t = n.trim();
        if (t && t !== rec.topic && !t.startsWith("Mentioned")) tags.push(t);
      });
    }
    return tags;
  }, []);

  // Derived filter data — count tags across topic + notes
  const allTopics = useMemo(() => {
    const counts: Record<string, number> = {};
    recommendations.forEach(r => {
      getRecTags(r).forEach(tag => { counts[tag] = (counts[tag] || 0) + 1; });
    });
    return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0]));
  }, [recommendations, getRecTags]);

  // Collection badges (Mentioned on Podcast, Mentioned in Classroom, etc.)
  const allCollections = useMemo(() => {
    const counts: Record<string, number> = {};
    recommendations.forEach(r => {
      if (r.interest) {
        r.interest.split(",").forEach(i => {
          const t = i.trim();
          if (t && t.startsWith("Mentioned")) counts[t] = (counts[t] || 0) + 1;
        });
      }
    });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [recommendations]);

  const allSources = useMemo(() => {
    const counts: Record<string, number> = {};
    // A record on two lists counts once under each.
    recommendations.forEach(r => { for (const src of splitSources(r.recommended_by)) counts[src] = (counts[src] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [recommendations]);

  // Most-recommended authors across the whole (unfiltered) rec set. Splits on
  // "&" and "," so co-authored books credit each author, and normalizes aliases
  // (Tom Wright / N.T. Wright, etc.) so they don't show up as separate people.
  const topAuthors = useMemo(() => {
    const counts: Record<string, number> = {};
    allRecs.forEach(r => {
      const a = (r.author || "").trim();
      if (!a) return;
      a.split(/,| and | & /i).forEach(part => {
        const raw = part.trim();
        if (!raw || raw.toLowerCase() === "unknown") return;
        const n = canonicalAuthor(raw);
        counts[n] = (counts[n] || 0) + 1;
      });
    });
    return Object.entries(counts)
      .filter(([, c]) => c >= 2) // authors with just 1 rec aren't interesting here
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
  }, [allRecs]);

  // 3-state filter: null = all, filterTopic = include, excludeTopic = exclude
  const toggleTopicFilter = (topic: string) => {
    if (filterTopic === topic) {
      // Second click: switch to exclude
      setFilterTopic(null);
      setExcludeTopic(topic);
    } else if (excludeTopic === topic) {
      // Third click: clear
      setExcludeTopic(null);
    } else {
      // First click: include
      setFilterTopic(topic);
      setExcludeTopic(null);
    }
  };

  const toggleSourceFilter = (source: string) => {
    if (filterSource === source) {
      setFilterSource(null);
      setExcludeSource(source);
    } else if (excludeSource === source) {
      setExcludeSource(null);
    } else {
      setFilterSource(source);
      setExcludeSource(null);
    }
  };

  const filteredRecs = useMemo(() => {
    const filtered = recommendations.filter(rec => {
      const tags = getRecTags(rec);
      if (filterTopic && !tags.includes(filterTopic)) return false;
      if (excludeTopic && tags.includes(excludeTopic)) return false;
      const recSources = splitSources(rec.recommended_by);
      if (filterSource && !recSources.includes(filterSource)) return false;
      if (excludeSource && recSources.includes(excludeSource)) return false;
      if (searchFilter) {
        const q = searchFilter.toLowerCase();
        // Include each author's canonical form so a search for "N.T. Wright"
        // still hits a rec whose author field says "Tom Wright" (and vice versa).
        const authorParts = (rec.author || "").split(/,| and | & /i)
          .map(p => p.trim())
          .filter(Boolean);
        const canon = authorParts.map(canonicalAuthor).join(" ");
        const haystack = [
          rec.title,
          rec.author || "",
          canon,
          rec.recommended_by || "",
          getRecTags(rec).join(" "),
          rec.interest || "",
        ].join(" ").toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    // Apply sort
    switch (sortMode) {
      case "alpha":
        filtered.sort((a, b) => a.title.localeCompare(b.title));
        break;
      case "abe_asc":
        filtered.sort((a, b) => (a.lowest_price ?? 9999) - (b.lowest_price ?? 9999));
        break;
      case "abe_desc":
        filtered.sort((a, b) => (b.lowest_price ?? 0) - (a.lowest_price ?? 0));
        break;
      case "thrift_asc":
        filtered.sort((a, b) => (a.thriftbooks_price ?? 9999) - (b.thriftbooks_price ?? 9999));
        break;
      case "thrift_desc":
        filtered.sort((a, b) => (b.thriftbooks_price ?? 0) - (a.thriftbooks_price ?? 0));
        break;
      case "amazon_asc":
        filtered.sort((a, b) => (a.amazon_price ?? 9999) - (b.amazon_price ?? 9999));
        break;
      case "amazon_desc":
        filtered.sort((a, b) => (b.amazon_price ?? 0) - (a.amazon_price ?? 0));
        break;
      case "cheapest_asc": {
        const min = (r: Recommendation) => Math.min(
          r.lowest_price ?? Infinity,
          r.thriftbooks_price ?? Infinity,
          r.amazon_price ?? Infinity,
        );
        filtered.sort((a, b) => (min(a) === Infinity ? 9999 : min(a)) - (min(b) === Infinity ? 9999 : min(b)));
        break;
      }
      case "recent":
      default:
        break;
    }
    return filtered;
  }, [recommendations, filterTopic, excludeTopic, filterSource, excludeSource, searchFilter, getRecTags, sortMode]);

  const paginatedRecs = useMemo(() => {
    return filteredRecs.slice(0, page * PAGE_SIZE);
  }, [filteredRecs, page]);

  // Refresh prices for visible recs (both AbeBooks + ThriftBooks), batching at 50
  const PRICE_BATCH = 50;

  const handleRefreshPrices = async () => {
    // Refresh ALL filtered recs — re-fetch even if they already have prices
    const recsToPrice = filteredRecs.slice(0, PRICE_BATCH);
    if (recsToPrice.length === 0) return;
    setFetchingPrices(true);
    setPriceProgress({ done: 0, total: recsToPrice.length });

    for (let i = 0; i < recsToPrice.length; i++) {
      const rec = recsToPrice[i];
      const updates: Partial<Recommendation> = {};

      // Always fetch AbeBooks price
      try {
        const resp = await fetch("/api/fetch-price", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: rec.title, author: rec.author, isbn: rec.isbn, recId: rec.id }),
        });
        const data = await resp.json();
        if (data.price != null) updates.lowest_price = data.price;
      } catch (e) {
        console.log("AbeBooks fetch skipped for", rec.title);
      }

      // Always fetch ThriftBooks price
      try {
        const resp = await fetch("/api/fetch-thriftbooks-price", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: rec.title, author: rec.author, recId: rec.id }),
        });
        const data = await resp.json();
        if (data.price != null) updates.thriftbooks_price = data.price;
      } catch (e) {
        console.log("ThriftBooks fetch skipped for", rec.title);
      }

      if (Object.keys(updates).length > 0) {
        setRecommendations(prev => prev.map(r => r.id === rec.id ? { ...r, ...updates } : r));
        setAllRecs(prev => prev.map(r => r.id === rec.id ? { ...r, ...updates } : r));
      }

      setPriceProgress({ done: i + 1, total: recsToPrice.length });
      await new Promise(r => setTimeout(r, 1000));
    }
    setFetchingPrices(false);
  };

  // Walk visible recs without a cover and try Open Library. Uses the same
  // enrichBook helper the add-form uses, so behavior stays consistent.
  const COVER_BATCH = 50;
  const handleFetchMissingCovers = async () => {
    const missing = filteredRecs.filter(r => !r.cover_url).slice(0, COVER_BATCH);
    if (missing.length === 0) return;
    setFetchingCovers(true);
    setCoverProgress({ done: 0, total: missing.length, hits: 0 });
    let hits = 0;
    for (let i = 0; i < missing.length; i++) {
      const rec = missing[i];
      try {
        const q = rec.isbn || `${rec.title}${rec.author ? " " + rec.author : ""}`;
        const results = await searchBooks(q, 1);
        if (results.length > 0) {
          const enriched = await enrichBook(results[0]);
          if (enriched.cover_url) {
            await api.recommendations.update(rec.id, { cover_url: enriched.cover_url } as any);
            setRecommendations(prev => prev.map(r => r.id === rec.id ? { ...r, cover_url: enriched.cover_url } : r));
            setAllRecs(prev => prev.map(r => r.id === rec.id ? { ...r, cover_url: enriched.cover_url } : r));
            hits += 1;
          }
        }
      } catch (e) {
        console.log("Cover fetch skipped for", rec.title);
      }
      setCoverProgress({ done: i + 1, total: missing.length, hits });
      await new Promise(r => setTimeout(r, 300));
    }
    setFetchingCovers(false);
  };

  // Download whatever is currently in view (filters + sort applied) as a
  // lightweight CSV: readable columns only — no cover URLs, internal ids, or
  // raw source_book_ids JSON. Built in the browser, so there's no round trip.
  const handleExportCsv = useCallback(() => {
    if (filteredRecs.length === 0) return;

    const columns: Array<[string, (r: Recommendation) => unknown]> = [
      ["title", r => r.title],
      ["author", r => r.author],
      ["type", r => r.item_type || "book"],
      ["recommended_by", r => r.recommended_by],
      ["topic", r => r.topic],
      ["notes", r => r.notes],
      ["year", r => r.year],
      ["isbn", r => r.isbn],
      ["journal", r => r.journal],
      ["doi", r => r.doi],
      ["url", r => r.url],
      ["abebooks_price", r => r.lowest_price],
      ["thriftbooks_price", r => r.thriftbooks_price],
      ["amazon_price", r => r.amazon_price],
      // Source books resolve to titles. Ids we can't resolve are dropped rather
      // than leaked into the export as opaque strings.
      ["referenced_in", r =>
        (r.source_book_ids || []).map(id => bookIdMap[id]).filter(Boolean).join("; ")],
      ["added", r => (r.created_at || "").slice(0, 10)],
    ];

    const csv = [
      columns.map(([name]) => name).join(","),
      ...filteredRecs.map(rec => columns.map(([, read]) => csvEscape(read(rec))).join(",")),
    ].join("\n");

    // Lead with a BOM so Excel reads the accents and em-dashes as UTF-8.
    const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `recommendations-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }, [filteredRecs, bookIdMap]);

  const hasMore = paginatedRecs.length < filteredRecs.length;

  // Reset page when filters change
  useEffect(() => { setPage(1); }, [filterTopic, excludeTopic, filterSource, excludeSource, searchFilter]);

  // Close dropdowns on click outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-dropdown]')) {
        setShowTopicDropdown(false);
        setShowSourceDropdown(false);
        setTopicSearch("");
        setSourceSearch("");
      }
    };
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, []);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-10 bg-background/80 backdrop-blur-md border-b border-border-custom">
        <div className="w-full px-4 py-3">
          <div className="flex items-center gap-3">
            <AppNav />
            <div className="flex-1 min-w-0">
              <h1 className="text-xl font-bold tracking-tight truncate">Recommendations · Manage</h1>
              <p className="text-[10px] text-muted-2">{filteredRecs.length.toLocaleString()} books to explore</p>
            </div>
            <Link
              href="/recommendations"
              className="text-xs text-muted hover:text-foreground transition-colors hidden sm:inline"
              title="Back to the shelf view"
            >
              ← Shelf view
            </Link>
            <button
              onClick={() => setShowAddForm(!showAddForm)}
              className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
            >
              + Add
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-screen-xl mx-auto w-full px-4 py-4">
        {/* Stats Cards */}
        {!loading && (
          <div className="grid grid-cols-3 gap-3 mb-5">
            <div className="bg-surface border border-border-custom rounded-xl p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted font-medium">Total Recs</p>
              <p className="text-2xl font-bold text-foreground mt-1">{stats.total.toLocaleString()}</p>
              <p className="text-[10px] text-muted mt-0.5">books to explore</p>
            </div>
            <div className="bg-surface border border-border-custom rounded-xl p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted font-medium">Tim&apos;s Library</p>
              <p className="text-2xl font-bold text-foreground mt-1">{stats.timTotal.toLocaleString()}</p>
              <p className="text-[10px] text-muted mt-0.5">from BibleProject</p>
            </div>
            <div className="bg-surface border border-border-custom rounded-xl p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted font-medium">Other Recs</p>
              <p className="text-2xl font-bold text-foreground mt-1">{stats.otherTotal}</p>
              <p className="text-[10px] text-muted mt-0.5">other sources</p>
            </div>
          </div>
        )}

        {/* Most-recommended authors — click a chip to filter by that author */}
        {!loading && topAuthors.length > 0 && (
          <div className="bg-surface border border-border-custom rounded-xl p-3 mb-5">
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] uppercase tracking-wider text-muted font-medium">
                Most-Recommended Authors
              </p>
              <p className="text-[10px] text-muted">
                {topAuthors.length} of {topAuthors.length === 12 ? "top 12" : "authors"}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {topAuthors.map(([author, count]) => {
                const active = searchFilter.trim().toLowerCase() === author.toLowerCase();
                return (
                  <button
                    key={author}
                    onClick={() => setSearchFilter(active ? "" : author)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors border ${
                      active
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : "bg-surface-2 text-foreground border-border-custom hover:bg-emerald-500/10 hover:text-emerald-500 hover:border-emerald-500/30"
                    }`}
                    title={`${count} recommendation${count === 1 ? "" : "s"} — click to filter`}
                  >
                    {author}
                    <span className={`ml-1 ${active ? "opacity-80" : "text-muted"}`}>{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Collapsible Add Form */}
        {showAddForm && (
          <div className="bg-surface border border-border-custom rounded-xl p-4 mb-5 animate-in slide-in-from-top-2">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-foreground">Add a Recommendation</h2>
              <button onClick={() => { setShowAddForm(false); resetAddForm(); }} className="text-muted hover:text-foreground text-sm">✕</button>
            </div>

            {/* Book / Article toggle */}
            <div className="flex gap-1 p-1 bg-surface-2 rounded-lg mb-3">
              {([
                { key: "book", label: "📚 Book" },
                { key: "article", label: "📄 Article" },
              ] as { key: AddMode; label: string }[]).map((t) => {
                const active = addMode === t.key;
                return (
                  <button
                    key={t.key}
                    onClick={() => { setAddMode(t.key); setLookupHint(null); }}
                    className={`flex-1 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      active
                        ? "bg-emerald-600 text-white"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-3">
              {addMode === "book" && (
                <>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="Search by title or ISBN (optional)..."
                      value={searchQuery}
                      onChange={(e) => handleSearch(e.target.value)}
                      className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                    />
                    {showSearchResults && (
                      <div className="absolute top-full left-0 right-0 mt-1 bg-surface-2 border border-border-custom rounded-lg shadow-lg z-20 max-h-48 overflow-y-auto">
                        {searching ? (
                          <div className="p-3 text-center text-muted text-sm">Searching...</div>
                        ) : searchResults.length > 0 ? (
                          searchResults.map((result, idx) => (
                            <button
                              key={idx}
                              onClick={() => { setSelectedResult(result); setShowSearchResults(false); }}
                              className="w-full text-left px-3 py-2 hover:bg-border-custom border-b border-border-custom last:border-0 transition-colors"
                            >
                              <div className="font-medium text-foreground text-sm">{result.title}</div>
                              <div className="text-xs text-muted">{result.author || "Unknown"}</div>
                            </button>
                          ))
                        ) : (
                          <div className="p-3 text-center text-muted text-sm">
                            No results — fill in by hand below.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  {selectedResult ? (
                    <div className="flex items-center gap-3 bg-surface-2 rounded-lg p-2.5">
                      {selectedResult.cover_url && (
                        <img src={safeCoverUrl(selectedResult.cover_url)} alt="" className="w-10 h-14 object-cover rounded" />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-foreground text-sm truncate">{selectedResult.title}</p>
                        <p className="text-xs text-muted">{selectedResult.author}</p>
                      </div>
                      <button onClick={() => setSelectedResult(null)} className="text-muted hover:text-foreground text-xs">✕</button>
                    </div>
                  ) : (
                    <>
                      <p className="text-[10px] uppercase tracking-wider text-muted font-medium pt-1">
                        Or enter by hand (skip the search)
                      </p>
                      <input
                        type="text"
                        placeholder="Title *"
                        value={manualTitle}
                        onChange={(e) => setManualTitle(e.target.value)}
                        className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <input
                          type="text"
                          placeholder="Author"
                          value={manualAuthor}
                          onChange={(e) => setManualAuthor(e.target.value)}
                          className="bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                        />
                        <input
                          type="text"
                          placeholder="ISBN"
                          value={manualIsbn}
                          onChange={(e) => setManualIsbn(e.target.value)}
                          className="bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                        />
                      </div>
                      <input
                        type="url"
                        placeholder="Cover image URL"
                        value={manualCoverUrl}
                        onChange={(e) => setManualCoverUrl(e.target.value)}
                        className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                      />
                    </>
                  )}
                </>
              )}

              {addMode === "article" && (
                <>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="DOI (optional) — e.g. 10.1038/nature12373"
                      value={articleDoi}
                      onChange={(e) => setArticleDoi(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleDoiLookup()}
                      className="flex-1 bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={handleDoiLookup}
                      disabled={doiLooking}
                      className="bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 border border-emerald-500/30 px-3 py-2 rounded-lg text-xs font-medium transition-colors disabled:opacity-50"
                    >
                      {doiLooking ? "..." : "Lookup"}
                    </button>
                  </div>
                  {lookupHint && (
                    <div
                      className={`rounded-lg px-3 py-2 text-xs ${
                        lookupHint.kind === "ok"
                          ? "bg-emerald-500/10 text-emerald-300 border border-emerald-500/30"
                          : lookupHint.kind === "warn"
                          ? "bg-amber-500/10 text-amber-300 border border-amber-500/30"
                          : "bg-surface-2 text-muted"
                      }`}
                    >
                      {lookupHint.msg}
                    </div>
                  )}
                  <input
                    type="text"
                    placeholder="Title *"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                  />
                  <input
                    type="text"
                    placeholder="Author(s)"
                    value={manualAuthor}
                    onChange={(e) => setManualAuthor(e.target.value)}
                    className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Journal"
                      value={articleJournal}
                      onChange={(e) => setArticleJournal(e.target.value)}
                      className="bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="Year"
                      value={articleYear}
                      onChange={(e) => setArticleYear(e.target.value)}
                      className="bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                    />
                  </div>
                  <input
                    type="url"
                    placeholder="URL"
                    value={articleUrl}
                    onChange={(e) => setArticleUrl(e.target.value)}
                    className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
                  />
                </>
              )}

              <div className="grid grid-cols-2 gap-3">
                <input type="text" placeholder="Recommended by..." value={recommendedBy} onChange={(e) => setRecommendedBy(e.target.value)}
                  className="bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600" />
                <input type="text" placeholder="Notes..." value={notes} onChange={(e) => setNotes(e.target.value)}
                  className="bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600" />
              </div>
              {/* Referenced in book search */}
              <div className="relative">
                {sourceBookId ? (
                  <div className="flex items-center gap-2 bg-blue-500/10 border border-blue-500/30 rounded-lg px-3 py-2">
                    <span className="text-xs text-blue-400">Referenced in:</span>
                    <span className="text-sm text-foreground font-medium flex-1 truncate">{sourceBookTitle}</span>
                    <button onClick={() => { setSourceBookId(null); setSourceBookTitle(""); }} className="text-blue-400 hover:text-blue-300 text-xs">✕</button>
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      placeholder="Referenced in book... (search your library)"
                      value={sourceBookQuery}
                      onChange={(e) => {
                        setSourceBookQuery(e.target.value);
                        setShowSourceBookResults(e.target.value.trim().length >= 2);
                      }}
                      className="w-full bg-surface-2 border border-border-custom rounded-lg px-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                    {showSourceBookResults && sourceBookQuery.trim().length >= 2 && (
                      <div className="absolute top-full left-0 right-0 mt-1 bg-surface-2 border border-border-custom rounded-lg shadow-lg z-20 max-h-48 overflow-y-auto">
                        {libraryBooks
                          .filter(b => b.title.toLowerCase().includes(sourceBookQuery.toLowerCase()) || b.author?.toLowerCase().includes(sourceBookQuery.toLowerCase()))
                          .slice(0, 8)
                          .map((book) => (
                            <button
                              key={book.id}
                              type="button"
                              onClick={() => {
                                setSourceBookId(book.id);
                                setSourceBookTitle(`${book.title} by ${book.author || "Unknown"}`);
                                setSourceBookQuery("");
                                setShowSourceBookResults(false);
                              }}
                              className="w-full text-left px-3 py-2 hover:bg-border-custom border-b border-border-custom last:border-0 transition-colors"
                            >
                              <div className="font-medium text-foreground text-sm">{book.title}</div>
                              <div className="text-xs text-muted">{book.author || "Unknown"}</div>
                            </button>
                          ))}
                        {libraryBooks.filter(b => b.title.toLowerCase().includes(sourceBookQuery.toLowerCase()) || b.author?.toLowerCase().includes(sourceBookQuery.toLowerCase())).length === 0 && (
                          <div className="p-3 text-center text-muted text-sm">No matching books</div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
              <button
                onClick={() => handleAddRecommendation()}
                disabled={
                  addingLoading ||
                  // Need at least a title from one of: selected result, manual title
                  !(selectedResult?.title.trim() || manualTitle.trim())
                }
                className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:bg-border-custom disabled:text-muted text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
              >
                {addingLoading ? "Adding..." : addMode === "article" ? "+ Add Article" : "+ Add Recommendation"}
              </button>
            </div>
          </div>
        )}

        {/* Search & Sort Bar */}
        <div className="mb-4 space-y-2">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="text"
                placeholder="Search recommendations..."
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                className="w-full bg-surface border border-border-custom rounded-lg pl-9 pr-3 py-2 text-sm text-foreground placeholder-muted focus:outline-none focus:ring-1 focus:ring-emerald-600"
              />
            </div>
          </div>

          {/* Sort + Price row — plain toggles for Recent / A-Z / Cheapest;
              a single cycling button for each of Abe / Thrift / Amazon that
              rotates unsorted → ↑ (highest first) → ↓ (lowest first) → unsorted. */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] text-muted uppercase tracking-wider font-medium">Sort:</span>
            {([
              { value: "recent"       as SortMode, label: "Recent" },
              { value: "alpha"        as SortMode, label: "A-Z" },
              { value: "cheapest_asc" as SortMode, label: "Cheapest" },
            ]).map(s => (
              <button
                key={s.value}
                onClick={() => setSortMode(s.value)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                  sortMode === s.value ? "bg-foreground text-background" : "bg-surface-2 text-muted hover:text-foreground"
                }`}
              >
                {s.label}
              </button>
            ))}
            {([
              { label: "Abe",    key: "abe",    tone: "abe"    as const },
              { label: "Thrift", key: "thrift", tone: "thrift" as const },
              { label: "Amazon", key: "amazon", tone: "amazon" as const },
            ]).map(({ label, key, tone }) => {
              const asc  = `${key}_asc`  as SortMode;
              const desc = `${key}_desc` as SortMode;
              const cycle = () => {
                if (sortMode === desc)      setSortMode(asc);
                else if (sortMode === asc)  setSortMode("recent");
                else                        setSortMode(desc);
              };
              const arrow = sortMode === desc ? " ↑" : sortMode === asc ? " ↓" : "";
              const active = sortMode === asc || sortMode === desc;
              const activeCls =
                tone === "abe"    ? "bg-emerald-600 text-white"
              : tone === "thrift" ? "bg-blue-600 text-white"
              : tone === "amazon" ? "bg-amber-600 text-white"
              :                     "bg-foreground text-background";
              return (
                <button
                  key={key}
                  onClick={cycle}
                  title={`Sort by ${label} price — cycles ${label}, ${label} ↑ (highest first), ${label} ↓ (lowest first)`}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    active ? activeCls : "bg-surface-2 text-muted hover:text-foreground"
                  }`}
                >
                  {label}{arrow}
                </button>
              );
            })}
            <div className="ml-auto flex items-center gap-2">
              <button
                onClick={handleExportCsv}
                disabled={filteredRecs.length === 0}
                className="px-2.5 py-1 bg-surface-2 text-muted rounded text-[10px] font-medium hover:text-foreground disabled:opacity-40 disabled:hover:text-muted transition-colors"
                title={`Download the ${filteredRecs.length.toLocaleString()} recommendation${filteredRecs.length === 1 ? "" : "s"} shown as a CSV`}
              >
                ⬇ Export CSV
              </button>
              {fetchingCovers ? (
                <span className="text-[10px] text-muted animate-pulse">
                  Covers... {coverProgress.done}/{coverProgress.total} · {coverProgress.hits} found
                </span>
              ) : (
                <button
                  onClick={handleFetchMissingCovers}
                  className="px-2.5 py-1 bg-emerald-500/10 text-emerald-500 rounded text-[10px] font-medium hover:bg-emerald-500/20 transition-colors"
                  title="Look up cover images for the first 50 visible recs that don't have one"
                >
                  🖼 Fetch Covers
                </button>
              )}
              {fetchingPrices ? (
                <span className="text-[10px] text-muted animate-pulse">
                  Refreshing... {priceProgress.done}/{priceProgress.total}
                </span>
              ) : (
                <button
                  onClick={handleRefreshPrices}
                  className="px-2.5 py-1 bg-amber-500/10 text-amber-500 rounded text-[10px] font-medium hover:bg-amber-500/20 transition-colors"
                  title="Refresh prices for first 50 visible books (both AbeBooks and ThriftBooks)"
                >
                  ↻ Refresh Prices
                </button>
              )}
            </div>
          </div>

          {/* Compact filter row: Source dropdown + Collection pills + Topic dropdown */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Source dropdown */}
            {allSources.length > 0 && (
              <div className="relative" data-dropdown>
                <button
                  onClick={() => { setShowSourceDropdown(!showSourceDropdown); setShowTopicDropdown(false); }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors border ${
                    filterSource ? "bg-blue-600 text-white border-blue-600" :
                    excludeSource ? "bg-red-500/20 text-red-400 border-red-500/30" :
                    "bg-surface-2 text-muted border-border-custom hover:text-foreground"
                  }`}
                >
                  <span>{filterSource ? filterSource : excludeSource ? `Not: ${excludeSource}` : "Source"}</span>
                  <svg className="w-3 h-3 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                </button>
                {showSourceDropdown && (
                  <div className="absolute top-full left-0 mt-1 bg-surface border border-border-custom rounded-lg shadow-xl z-30 min-w-[220px] max-h-72 overflow-hidden">
                    <div className="p-2 border-b border-border-custom">
                      <input
                        type="text"
                        placeholder="Search sources..."
                        value={sourceSearch}
                        onChange={(e) => setSourceSearch(e.target.value)}
                        className="w-full bg-surface-2 border border-border-custom rounded px-2 py-1 text-xs text-foreground placeholder-muted focus:outline-none"
                        autoFocus
                      />
                    </div>
                    <div className="overflow-y-auto max-h-56">
                      <button
                        onClick={() => { setFilterSource(null); setExcludeSource(null); setShowSourceDropdown(false); setSourceSearch(""); }}
                        className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${!filterSource && !excludeSource ? "bg-blue-600/10 text-blue-400 font-medium" : "text-muted hover:bg-surface-2"}`}
                      >
                        All Sources
                      </button>
                      {allSources
                        .filter(([s]) => !sourceSearch || s.toLowerCase().includes(sourceSearch.toLowerCase()))
                        .map(([source, count]) => (
                        <button
                          key={source}
                          onClick={() => { toggleSourceFilter(source); setShowSourceDropdown(false); setSourceSearch(""); }}
                          className={`w-full text-left px-3 py-1.5 text-xs transition-colors flex justify-between ${
                            filterSource === source ? "bg-blue-600/10 text-blue-400 font-medium" :
                            excludeSource === source ? "bg-red-500/10 text-red-400 line-through" :
                            "text-foreground hover:bg-surface-2"
                          }`}
                        >
                          <span className="truncate">{source}</span>
                          <span className="text-muted ml-2 flex-shrink-0">{count}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Collection pills inline (only a few) */}
            {allCollections.map(([coll, count]) => (
              <button
                key={coll}
                onClick={() => toggleTopicFilter(coll)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors border ${
                  filterTopic === coll ? "bg-amber-600 text-white border-amber-600" :
                  excludeTopic === coll ? "bg-red-500/20 text-red-400 border-red-500/30 line-through" :
                  "bg-amber-500/10 text-amber-500 border-amber-500/20 hover:bg-amber-500/20"
                }`}
              >
                {excludeTopic === coll && "− "}{coll} <span className="opacity-60">({count})</span>
              </button>
            ))}

            {/* Topic dropdown */}
            {allTopics.length > 0 && (
              <div className="relative" data-dropdown>
                <button
                  onClick={() => { setShowTopicDropdown(!showTopicDropdown); setShowSourceDropdown(false); }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors border ${
                    filterTopic && !allCollections.some(([c]) => c === filterTopic) ? "bg-emerald-600 text-white border-emerald-600" :
                    excludeTopic && !allCollections.some(([c]) => c === excludeTopic) ? "bg-red-500/20 text-red-400 border-red-500/30" :
                    "bg-surface-2 text-muted border-border-custom hover:text-foreground"
                  }`}
                >
                  <span>{
                    filterTopic && !allCollections.some(([c]) => c === filterTopic) ? filterTopic :
                    excludeTopic && !allCollections.some(([c]) => c === excludeTopic) ? `Not: ${excludeTopic}` :
                    `Topic (${allTopics.length})`
                  }</span>
                  <svg className="w-3 h-3 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                </button>
                {showTopicDropdown && (
                  <div className="absolute top-full left-0 mt-1 bg-surface border border-border-custom rounded-lg shadow-xl z-30 min-w-[260px] max-h-80 overflow-hidden">
                    <div className="p-2 border-b border-border-custom">
                      <input
                        type="text"
                        placeholder="Search topics..."
                        value={topicSearch}
                        onChange={(e) => setTopicSearch(e.target.value)}
                        className="w-full bg-surface-2 border border-border-custom rounded px-2 py-1 text-xs text-foreground placeholder-muted focus:outline-none"
                        autoFocus
                      />
                    </div>
                    <div className="overflow-y-auto max-h-64">
                      <button
                        onClick={() => { setFilterTopic(null); setExcludeTopic(null); setShowTopicDropdown(false); setTopicSearch(""); }}
                        className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${!filterTopic && !excludeTopic ? "bg-emerald-600/10 text-emerald-400 font-medium" : "text-muted hover:bg-surface-2"}`}
                      >
                        All Topics
                      </button>
                      {allTopics
                        .filter(([t]) => !topicSearch || t.toLowerCase().includes(topicSearch.toLowerCase()))
                        .map(([topic, count]) => (
                        <button
                          key={topic}
                          onClick={() => { toggleTopicFilter(topic); setShowTopicDropdown(false); setTopicSearch(""); }}
                          className={`w-full text-left px-3 py-1.5 text-xs transition-colors flex justify-between ${
                            filterTopic === topic ? "bg-emerald-600/10 text-emerald-400 font-medium" :
                            excludeTopic === topic ? "bg-red-500/10 text-red-400 line-through" :
                            "text-foreground hover:bg-surface-2"
                          }`}
                        >
                          <span className="truncate">{topic}</span>
                          <span className="text-muted ml-2 flex-shrink-0">{count}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Active filter clear button */}
            {(filterTopic || excludeTopic || filterSource || excludeSource) && (
              <button
                onClick={() => { setFilterTopic(null); setExcludeTopic(null); setFilterSource(null); setExcludeSource(null); }}
                className="px-2 py-1 rounded-lg text-[11px] font-medium text-red-400 hover:bg-red-500/10 transition-colors"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>

        {/* Recommendations already in the library */}
        {possibleDupes.length > 0 && showDupes && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-4 mb-4">
            <div className="flex items-start justify-between mb-3">
              <div>
                <p className="text-sm font-medium text-amber-600">
                  <span className="font-bold">{possibleDupes.length}</span> recommendation{possibleDupes.length !== 1 ? "s" : ""} you may already own
                </p>
                <p className="text-[11px] text-amber-600/70 mt-0.5">
                  ✓ same book: removes the recommendation — your library copy is never touched. ✕ different books: keeps both and stops asking.
                </p>
              </div>
              <button
                onClick={() => setShowDupes(false)}
                className="flex-shrink-0 text-amber-600 hover:text-amber-700 ml-2 text-xs"
              >
                hide
              </button>
            </div>
            <div className="space-y-4 max-h-96 overflow-y-auto">
              {([
                { tier: "same" as const, label: "Same book" },
                { tier: "probable" as const, label: "Possibly the same — check these" },
              ]).map(({ tier, label }) => {
                const group = possibleDupes.filter(f => f.match.confidence === tier);
                if (group.length === 0) return null;
                return (
                  <div key={tier}>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-600/80 mb-1.5">
                      {label} · {group.length}
                    </p>
                    <div className="space-y-2">
                      {group.map((f) => {
                        const key = pairKey(f);
                        const drop = () => setPossibleDupes(prev => prev.filter(x => pairKey(x) !== key));
                        return (
                          <div key={key} className="flex items-start gap-2 text-xs bg-background/40 rounded-md p-2">
                            <div className="flex gap-1.5 flex-shrink-0 pt-0.5">
                              <button
                                onClick={async () => {
                                  // Confirmed duplicate — remove from recommendations
                                  try {
                                    // ownedAs: goals that listed the
                                    // recommendation now list the library copy.
                                    await api.recommendations.delete(f.rec.id, { ownedAs: f.lib.id });
                                    setRecommendations(prev => prev.filter(r => r.id !== f.rec.id));
                                    setAllRecs(prev => prev.filter(r => r.id !== f.rec.id));
                                    drop();
                                  } catch {}
                                }}
                                className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-500 hover:bg-emerald-500/30 flex items-center justify-center font-bold transition-colors"
                                title="Same book — remove the recommendation"
                                aria-label={`Remove the recommendation ${f.rec.title}`}
                              >
                                ✓
                              </button>
                              <button
                                onClick={() => {
                                  // Not a duplicate — remember this PAIR, so the
                                  // recommendation can still be matched to a
                                  // different library book later.
                                  void saveDismissedPair(f);
                                  drop();
                                }}
                                className="w-6 h-6 rounded-full bg-red-500/20 text-red-500 hover:bg-red-500/30 flex items-center justify-center font-bold transition-colors"
                                title="Different books — keep the recommendation"
                                aria-label={`Keep the recommendation ${f.rec.title}`}
                              >
                                ✕
                              </button>
                            </div>
                            {/* Both records in full, author included on each
                                side: a title set against a title-and-author
                                can't be judged. */}
                            <div className="min-w-0 flex-1">
                              <div className="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-0.5">
                                <span className="text-[10px] uppercase tracking-wider text-amber-600/60 pt-px">Wanted</span>
                                <span className="min-w-0">
                                  <strong className="text-foreground">{f.rec.title}</strong>
                                  <span className="text-muted"> — {f.rec.author || "no author recorded"}</span>
                                </span>
                                <span className="text-[10px] uppercase tracking-wider text-amber-600/60 pt-px">In library</span>
                                <span className="min-w-0">
                                  <strong className="text-foreground">{f.lib.title}</strong>
                                  <span className="text-muted"> — {f.lib.author || "no author recorded"}</span>
                                </span>
                              </div>
                              <p className="text-[11px] text-amber-600 mt-1">{f.match.reason}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Recommendations List */}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="animate-spin rounded-full h-8 w-8 border-2 border-border-custom border-t-emerald-500" />
          </div>
        ) : filteredRecs.length === 0 ? (
          <div className="text-center py-20">
            <p className="text-4xl mb-3">📚</p>
            <p className="text-muted text-sm">
              {searchFilter || filterTopic || filterSource ? "No books match your filters" : "No recommendations yet"}
            </p>
          </div>
        ) : (
          <>
            {/* Compact table/list view for large collections */}
            <div className="bg-surface border border-border-custom rounded-xl overflow-hidden">
              <div className="divide-y divide-border-custom">
                {paginatedRecs.map((rec) => (
                  <div
                    key={rec.id}
                    className="group flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2/50 transition-colors relative"
                  >
                    {/* Cover thumbnail */}
                    {rec.cover_url ? (
                      <img src={safeCoverUrl(rec.cover_url)} alt="" className="w-8 h-11 object-cover rounded flex-shrink-0" />
                    ) : (
                      <div className="w-8 h-11 bg-surface-2 rounded flex-shrink-0 flex items-center justify-center">
                        <span className="text-[10px] text-muted">
                          {rec.item_type === "article" ? "📄" : "📖"}
                        </span>
                      </div>
                    )}

                    {/* Title & Author */}
                    <div className="flex-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => setEditingRec(rec)}
                        className="text-left w-full"
                        title="Edit recommendation"
                      >
                        <p className="text-sm font-medium text-foreground truncate hover:text-emerald-400 transition-colors">
                          {rec.item_type === "article" && (
                            <span className="px-1.5 py-0.5 bg-blue-500/10 text-blue-400 rounded text-[9px] font-medium mr-1.5">
                              Article
                            </span>
                          )}
                          {rec.title}
                        </p>
                      </button>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        {rec.author && (
                          <span className="text-xs text-muted truncate">{rec.author}</span>
                        )}
                        {rec.item_type === "article" && (rec.journal || rec.year || rec.doi) && (
                          <span className="text-[10px] text-muted/80 truncate">
                            {[rec.journal, rec.year, rec.doi].filter(Boolean).join(" · ")}
                          </span>
                        )}
                        {getRecTags(rec).map((tag, i) => (
                          <span
                            key={i}
                            onClick={(e) => { e.stopPropagation(); toggleTopicFilter(tag); }}
                            className="px-1.5 py-0 bg-emerald-500/10 text-emerald-500 rounded text-[9px] font-medium flex-shrink-0 cursor-pointer hover:bg-emerald-500/20"
                          >
                            {tag}
                          </span>
                        ))}
                        {rec.interest && rec.interest.split(",").map(i => i.trim()).filter(i => i.startsWith("Mentioned")).map((coll, i) => (
                          <span
                            key={`c${i}`}
                            className="px-1.5 py-0 bg-amber-500/10 text-amber-500 rounded text-[9px] font-medium flex-shrink-0 hidden sm:inline"
                          >
                            {coll}
                          </span>
                        ))}
                        {(rec.source_book_ids || []).filter(id => bookIdMap[id]).map(id => (
                          <span key={id} className="px-1.5 py-0 bg-blue-500/10 text-blue-400 rounded text-[9px] font-medium flex-shrink-0 hidden sm:inline">
                            via {bookIdMap[id]}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Price badges (AbeBooks + ThriftBooks + Amazon) — always
                        all three, so a store with no copy reads "$-" instead of
                        silently vanishing. Same rule as the shelf. */}
                    {rec.item_type !== "article" && ([
                      { store: "abe" as const,    letter: "A", price: rec.lowest_price,      checked: rec.abe_checked_at,    name: "AbeBooks",    tone: "bg-emerald-500/10 hover:bg-emerald-500/25 text-emerald-500" },
                      { store: "thrift" as const, letter: "T", price: rec.thriftbooks_price, checked: rec.thrift_checked_at, name: "ThriftBooks", tone: "bg-blue-500/10 hover:bg-blue-500/25 text-blue-400" },
                      { store: "amazon" as const, letter: "Z", price: rec.amazon_price,      checked: rec.amazon_checked_at, name: "Amazon",      tone: "bg-amber-500/10 hover:bg-amber-500/25 text-amber-400" },
                    ]).map(({ store, letter, price, checked, name, tone }) => (
                      <a
                        key={store}
                        href={storeUrl(store, rec.isbn, rec.title, rec.author)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold flex-shrink-0 transition-colors ${
                          price != null ? tone : "bg-surface-2 text-muted-2 hover:text-muted"
                        }`}
                        title={
                          price != null
                            ? `Open on ${name}`
                            : checked
                              ? `No copy found on ${name} (checked ${checked.slice(0, 10)}) — open to look yourself`
                              : `Not looked up on ${name} yet — open to look yourself`
                        }
                      >
                        {letter} {price != null ? `$${price.toFixed(2)}` : "$-"}
                      </a>
                    ))}

                    {/* Source badge */}
                    {rec.recommended_by && (
                      <span className="text-[10px] text-muted hidden md:inline flex-shrink-0 max-w-[120px] truncate">
                        {rec.recommended_by}
                      </span>
                    )}

                    {/* Actions (visible on hover) */}
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0">
                      {rec.item_type !== "article" && (
                        <Link
                          href={`/?addRec=${rec.id}`}
                          className="px-2 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-[9px] font-semibold transition-colors"
                          title="Add to your library — opens the add form pre-filled"
                        >
                          + Library
                        </Link>
                      )}
                      <button
                        onClick={() => setEditingRec(rec)}
                        className="px-2 py-1 bg-surface-2 text-muted hover:text-foreground rounded text-[9px] font-medium transition-colors"
                        title="Edit"
                      >
                        Edit
                      </button>
                      <a
                        href={storeUrl("amazon", rec.isbn, rec.title, rec.author)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1 bg-amber-500/10 text-amber-500 rounded text-[9px] font-medium hover:bg-amber-500/20 transition-colors"
                      >
                        Amazon
                      </a>
                      <a
                        href={storeUrl("abe", rec.isbn, rec.title, rec.author)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1 bg-emerald-500/10 text-emerald-500 rounded text-[9px] font-medium hover:bg-emerald-500/20 transition-colors"
                      >
                        Abe
                      </a>
                      <a
                        href={storeUrl("thrift", rec.isbn, rec.title, rec.author)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1 bg-blue-500/10 text-blue-400 rounded text-[9px] font-medium hover:bg-blue-500/20 transition-colors"
                      >
                        Thrift
                      </a>
                      {deleteConfirm === rec.id ? (
                        <div className="flex gap-1">
                          <button
                            onClick={() => handleDelete(rec.id)}
                            className="px-2 py-1 bg-red-600 text-white rounded text-[9px] font-medium"
                          >
                            Yes
                          </button>
                          <button
                            onClick={() => setDeleteConfirm(null)}
                            className="px-2 py-1 bg-surface-2 text-muted rounded text-[9px] font-medium"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setDeleteConfirm(rec.id)}
                          className="px-1.5 py-1 text-muted hover:text-red-400 rounded text-[9px] transition-colors"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Load More */}
            {hasMore && (
              <div className="text-center mt-4">
                <button
                  onClick={() => setPage(p => p + 1)}
                  className="bg-surface-2 hover:bg-border-custom text-foreground px-6 py-2 rounded-lg text-sm font-medium transition-colors"
                >
                  Show more ({filteredRecs.length - paginatedRecs.length} remaining)
                </button>
              </div>
            )}

            {/* Result count footer */}
            <p className="text-center text-[10px] text-muted mt-3">
              Showing {paginatedRecs.length} of {filteredRecs.length.toLocaleString()} recommendations
            </p>
          </>
        )}
      </main>

      {editingRec && (
        <EditRecModal
          rec={editingRec}
          libraryBooks={libraryBooks}
          onClose={() => setEditingRec(null)}
          onSaved={(updated) => {
            setRecommendations(prev => prev.map(r => r.id === updated.id ? { ...r, ...updated } : r));
            setAllRecs(prev => prev.map(r => r.id === updated.id ? { ...r, ...updated } : r));
          }}
          onDeleted={(id) => {
            setRecommendations(prev => prev.filter(r => r.id !== id));
            setAllRecs(prev => prev.filter(r => r.id !== id));
          }}
        />
      )}
    </div>
  );
}
