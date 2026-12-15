import type { Item } from "./types";
import type { Workspace } from "./types";

export type ObjectProperty = { name: string; value: string };
export type ObjectSection = { heading: string; properties: ObjectProperty[] };
/** A same-instance link found in the object's own content (TOC, wiki page, blog post). */
export type ObjectContentLink = { title: string; url: string };
/** A tab/action link ILIAS offered; it stays a handoff to the original page. */
export type ObjectAction = { title: string; url: string };

export type ObjectPageData = {
  type: string;
  id: string;
  title: string;
  description: string;
  /** ILIAS info-screen sections (availability, attempts, status, …). */
  sections: ObjectSection[];
  /** Flattened info-screen properties for compact display. */
  properties: ObjectProperty[];
  /** Introduction paragraphs when no richer body was found. */
  text: string[];
  /** Sanitized main content, when ILIAS rendered one on the landing page. */
  bodyHtml?: string;
  /** Child repository items ILIAS listed on this page. */
  items: Item[];
  /** Content links (learning-module pages, wiki pages, blog posts). */
  links: ObjectContentLink[];
  /** Page actions/tabs offered by ILIAS; always opened in the original. */
  actions: ObjectAction[];
  sourceUrl: string;
  recognized: boolean;
};

/** One content sub-page (LM page, wiki page, blog post) read natively. */
export type ObjectChildData = {
  title: string;
  text: string[];
  bodyHtml?: string;
  sourceUrl: string;
  recognized: boolean;
};

export type ObjectState = {
  workspace: Workspace;
  object: ObjectPageData | null;
  child: ObjectChildData | null;
  /** Index into ObjectPageData.links when a child page was requested. */
  childIndex?: number;
  type: string;
  id: string;
};

export function objectHrefFor(type: string, id: string, demo = false, childIndex?: number) {
  const base = `/objects/${type}/${id}`;
  const path = childIndex === undefined ? base : `${base}/page`;
  const params = new URLSearchParams();
  if (demo) params.set("demo", "1");
  if (childIndex !== undefined) params.set("child", String(childIndex));
  return params.size ? `${path}?${params}` : path;
}
