/**
 * The books a recommendation came out of. Newer rows keep a JSON array in
 * source_book_ids; older ones only have the single source_book_id.
 */
export function sourceBookIds(r: { source_book_ids?: string | null; source_book_id?: string | null }): string[] {
  try {
    const ids = JSON.parse(r.source_book_ids || "null");
    if (Array.isArray(ids)) {
      const good = ids.filter((v): v is string => typeof v === "string" && !!v);
      if (good.length) return good;
    }
  } catch { /* fall back to the single one */ }
  return r.source_book_id ? [r.source_book_id] : [];
}
