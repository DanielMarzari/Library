/**
 * Who recommended it — possibly more than one.
 *
 * `recommended_by` is one text column, but a book is often on two lists at
 * once: BibleProject's bibliography and the ThriftBooks wishlist, say. When two
 * recommendations for the same book are merged, both sources are kept, joined
 * with "; ". Every filter and tally has to split on that, or the merged record
 * silently falls out of both lists it belongs to.
 */
export function splitSources(raw?: string | null): string[] {
  return String(raw ?? "")
    .split(/\s*;\s*/)
    .map(s => s.trim())
    .filter(Boolean);
}

/**
 * The same person is recorded under several spellings — "Tim Mackie" and
 * "Tim Mackie (BibleProject)". Compare on the name with any parenthetical
 * qualifier stripped, so the variants collapse together.
 */
export function sourceKey(s?: string | null): string {
  return (s || "")
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** True when any of the record's sources is the one being filtered on. */
export function hasSource(recSource: string | null | undefined, filter: string): boolean {
  const want = sourceKey(filter);
  return splitSources(recSource).some(s => sourceKey(s) === want);
}

/** Add a source to a `recommended_by` value unless it is already there. */
export function addSource(existing: string | null | undefined, extra: string | null | undefined): string | null {
  const have = splitSources(existing);
  for (const s of splitSources(extra)) {
    if (!have.some(h => sourceKey(h) === sourceKey(s))) have.push(s);
  }
  return have.length ? have.join("; ") : null;
}
