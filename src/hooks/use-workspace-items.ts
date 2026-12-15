"use client";

import { useMemo, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import type { ItemListProps } from "@/components/workspace/item-list";
import {
  isExternalItem,
  isFileItem,
  isNavigableItem,
  isSupportedItemType,
  itemHref,
  itemKey,
  itemOpenHref,
} from "@/lib/ilias/items";
import { mergeItems } from "@/lib/ilias/library";
import type { Item, Workspace } from "@/lib/ilias/types";
import type { WorkspaceViewName } from "@/components/workspace/nav-items";
import type { useLibrary } from "./use-library";

/**
 * Item derivations for workspace views: page items with browse context
 * cleanup, merged library items, text filtering, course/rest split, and
 * the open/remember actions shared by lists, search, and cards.
 */
export function useWorkspaceItems({
  data,
  view,
  demo,
  layout,
  query,
  library,
  setSearchOpen,
  onSelectUnavailable,
}: {
  data: Workspace;
  view: WorkspaceViewName;
  demo: boolean;
  layout: string;
  query: string;
  library: ReturnType<typeof useLibrary>;
  setSearchOpen: (open: boolean) => void;
  onSelectUnavailable: Dispatch<SetStateAction<Item | null>>;
}) {
  const router = useRouter();
  const local = library.library;
  const { remember, toggleSave } = library;

  function contextualItem(item: Item) {
    const onPage = data.page.items.some(
      (pageItem) => itemKey(pageItem) === itemKey(item),
    );
    return item.context || view !== "browse" || !onPage
      ? item
      : { ...item, context: data.page.title };
  }
  function rememberItem(item: Item) {
    remember(contextualItem(item));
  }
  function openItem(item: Item) {
    const enriched = contextualItem(item);
    setSearchOpen(false);
    if (!enriched.available) {
      onSelectUnavailable(enriched);
      return;
    }
    remember(enriched);
    if (isExternalItem(enriched) || isFileItem(enriched)) {
      window.open(
        itemOpenHref(enriched, demo),
        "_blank",
        "noopener,noreferrer",
      );
    } else if (isNavigableItem(enriched)) {
      router.push(itemHref(enriched, demo));
    } else {
      onSelectUnavailable(enriched);
    }
  }

  const pageItems = useMemo(
    () =>
      view === "browse"
        ? data.page.items.map((item) =>
            item.context === data.page.title
              ? { ...item, context: undefined }
              : item,
          )
        : data.page.items,
    [data.page.items, data.page.title, view],
  );
  const allItems = useMemo(
    () => mergeItems(pageItems, local.saved, local.recent),
    [pageItems, local],
  );
  const normalizedFilter = query.toLowerCase();
  const items = (view === "saved" ? local.saved : pageItems).filter((item) =>
    `${item.title} ${item.description} ${item.meta} ${item.context || ""}`
      .toLowerCase()
      .includes(normalizedFilter),
  );
  const courses = items.filter(
    (item) => item.type === "crs" || item.type === "grp",
  );
  const rest = items.filter(
    (item) => item.type !== "crs" && item.type !== "grp",
  );
  const unsupported = pageItems.filter(
    (item) => !isSupportedItemType(item.type),
  );
  const itemListProps: ItemListProps = {
    layout,
    saved: local.saved,
    demo,
    connection: data.storageKey,
    onOpen: openItem,
    onVisit: rememberItem,
    onToggleSave: toggleSave,
  };

  return {
    pageItems,
    allItems,
    items,
    courses,
    rest,
    unsupported,
    itemListProps,
    openItem,
    rememberItem,
  };
}