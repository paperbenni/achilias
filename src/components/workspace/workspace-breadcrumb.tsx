"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import {
  Award,
  Bookmark,
  BookOpen,
  CalendarDays,
  ChevronRight,
  GraduationCap,
  Home,
  LayoutDashboard,
  Mail,
  Settings2,
  type LucideIcon,
} from "lucide-react";
import type { WorkspaceCrumb } from "@/lib/ilias/breadcrumbs";
import {
  crumbFor,
  demoHref,
  type WorkspaceViewName,
} from "./nav-items";

const FALLBACK_ICONS: Partial<Record<WorkspaceViewName, LucideIcon>> = {
  home: Home,
  saved: Bookmark,
  settings: Settings2,
  calendar: CalendarDays,
  mail: Mail,
  grades: Award,
  object: BookOpen,
};

/**
 * Header breadcrumb trail: visited ancestors as links, with the current
 * view as fallback. Owns its scroll container and keeps the current page
 * visible as the trail grows or the viewport resizes.
 */
export function WorkspaceBreadcrumb({
  crumbs,
  view,
  pageTitle,
  demo,
}: {
  crumbs: WorkspaceCrumb[];
  view: WorkspaceViewName;
  pageTitle: string;
  demo: boolean;
}) {
  const breadcrumbNav = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = breadcrumbNav.current;
    if (!nav) return;
    // Deep repository paths should scroll, not squeeze labels to zero width.
    // Keep the current page visible after navigation and viewport changes.
    const showCurrent = () => {
      nav.scrollLeft = nav.scrollWidth;
    };
    showCurrent();
    const observer = new ResizeObserver(showCurrent);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [pageTitle, crumbs, view]);
  const FallbackIcon = FALLBACK_ICONS[view] ?? GraduationCap;
  return (
    <nav
      ref={breadcrumbNav}
      aria-label="Breadcrumb"
      tabIndex={0}
      className="min-w-0 overflow-x-auto"
    >
      <ol className="flex w-max items-center gap-3">
        <li className="flex shrink-0 items-center gap-3">
          <LayoutDashboard
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <Link
            prefetch={demo}
            href={demoHref("/", demo)}
            className="text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            Workspace
          </Link>
        </li>
        {crumbs.length ? (
          crumbs.map((crumb, index) => {
            const current = index === crumbs.length - 1;
            return (
              <li
                key={`${crumb.title}-${index}`}
                aria-current={current ? "page" : undefined}
                className="flex shrink-0 items-center gap-3"
              >
                <ChevronRight
                  className="size-3 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                {current || !crumb.href ? (
                  <span
                    className={`max-w-[40vw] truncate text-sm sm:max-w-96 ${current ? "font-medium" : "text-muted-foreground"}`}
                  >
                    {crumb.title}
                  </span>
                ) : (
                  <Link
                    prefetch={demo}
                    href={crumb.href}
                    className="max-w-64 truncate text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {crumb.title}
                  </Link>
                )}
              </li>
            );
          })
        ) : (
          <>
            <li aria-hidden="true" className="flex items-center">
              <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
            </li>
            <li
              aria-current="page"
              className="flex min-w-0 items-center gap-3"
            >
              <FallbackIcon
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span className="truncate text-sm font-medium">
                {crumbFor(view, pageTitle)}
              </span>
            </li>
          </>
        )}
      </ol>
    </nav>
  );
}