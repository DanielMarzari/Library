import Link from "next/link";
import { coverSrc } from "@/lib/coverUrl";
import type { Book } from "@/types/book";

/** A book's cover, title and author, and a way to its page. `book` is missing once its record is deleted. */
export function BookLine({ book, title, href, action }: { book?: Book; title: string; href?: string; action: string }) {
  const cover = book ? coverSrc(book) : "";
  return (
    <div className="flex items-center gap-3">
      {cover && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt="" loading="lazy" className="h-12 w-8 shrink-0 rounded object-cover" />
      )}
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold leading-snug text-foreground">{title || "Unknown book"}</h3>
        <p className="truncate text-xs text-muted">{book?.author ?? "No longer in your library"}</p>
      </div>
      {href && (
        <Link href={href} className="shrink-0 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-border-custom">{action}</Link>
      )}
    </div>
  );
}
