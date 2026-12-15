"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

/**
 * Numbered page navigation shared by forum thread/topic pagination and
 * container listing pagination. Callers own the href shape; this owns
 * only the nav/button markup.
 */
export function ListingPagination({
  currentPage,
  pages,
  label,
  hrefFor,
  prefetch,
  includeCurrent = false,
}: {
  currentPage: number;
  pages: readonly number[];
  label: string;
  hrefFor: (page: number) => string;
  prefetch: boolean;
  includeCurrent?: boolean;
}) {
  const visible = includeCurrent
    ? [...new Set([currentPage, ...pages])].sort((a, b) => a - b)
    : [...pages].sort((a, b) => a - b);
  if (!visible.length) return null;
  return (
    <nav
      aria-label={label}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <span className="text-xs text-muted-foreground">
        Page {currentPage + 1}
      </span>
      <div className="flex flex-wrap gap-1">
        {visible.map((page) => (
          <Button
            key={page}
            size="sm"
            variant={page === currentPage ? "secondary" : "ghost"}
            asChild
          >
            <Link
              prefetch={prefetch}
              href={hrefFor(page)}
              aria-current={page === currentPage ? "page" : undefined}
              aria-label={`Page ${page + 1}`}
            >
              {page + 1}
            </Link>
          </Button>
        ))}
      </div>
    </nav>
  );
}