import { load, type CheerioAPI } from "cheerio";
import { parsePage, readPageTitle } from "./parser";
import { cleanText as clean } from "./text";
import { upstreamLink } from "./links";
import { sanitizeIliasHtml } from "./html";
import type { Item } from "./types";
import type {
  ObjectChildData,
  ObjectContentLink,
  ObjectPageData,
  ObjectProperty,
  ObjectSection,
} from "./object-types";

const maxBodyChars = 200_000;
const maxLinks = 200;

/**
 * The readable main content of an ILIAS page. Prefer the CO-page container
 * learning modules and wikis render into; fall back to the standard content
 * area. Navigation, headers, footers, dialogs and forms never belong to the
 * body. Returns sanitized HTML, or undefined when nothing readable remains.
 */
export function extractBodyHtml($: CheerioAPI, sourceUrl: string): string | undefined {
  const candidates = [
    ".ilc_PageContent",
    "#ilContent .ilc_PageContent",
    "#il_content",
    ".ilContent",
    "article",
  ];
  for (const selector of candidates) {
    const node = $(selector).first();
    if (!node.length) continue;
    const clone = node.clone();
    clone
      .find(
        "nav, header, footer, form, script, style, .ilTabs, #ilTab, .il-maincontrols, [role='dialog'], dialog, .modal, .il-modal, .ilPageContentHeader, .il-page-content-header",
      )
      .remove();
    const raw = clone.html() || "";
    if (!clean(clone.text())) continue;
    const sanitized = sanitizeIliasHtml(raw.slice(0, maxBodyChars), sourceUrl);
    if (!clean(sanitized.replace(/<[^>]+>/g, " "))) continue;
    // Links inside prose may leave Achilias like forum links, but a link
    // whose command changes or deletes something must never look clickable.
    const doc = load(sanitized);
    doc("a[href]").each((_, el) => {
      const href = doc(el).attr("href") || "";
      try {
        const cmd = (new URL(href).searchParams.get("cmd") || "").toLowerCase();
        if (/(?:delete|remove|save|submit|logout)/.test(cmd)) doc(el).removeAttr("href");
      } catch {
        doc(el).removeAttr("href");
      }
    });
    return doc.html() || sanitized;
  }
  return undefined;
}

/** ILIAS info screens (.ilInfoScreenSec) in ILIAS 10 templates, plus a
 * form-group fallback for older themes. Unknown layouts stay visible as
 * empty: the caller still shows the original-page handoff. */
function infoSections($: CheerioAPI): ObjectSection[] {
  const sections: ObjectSection[] = [];
  $(".ilInfoScreenSec").each((_, el) => {
    const section = $(el);
    const heading =
      clean(section.find(".ilFormHeader h2, h2.ilHeader, h2").first().text()) ||
      "Details";
    const properties: ObjectProperty[] = [];
    section.find(".form-group.row").each((_, row) => {
      const name = clean($(row).find(".il_InfoScreenProperty").first().text()).replace(/:$/, "");
      const valueNode = $(row).find(".il_InfoScreenPropertyValue").first();
      const value = clean(valueNode.text());
      if (name && value) properties.push({ name, value: value.slice(0, 2000) });
    });
    if (properties.length) sections.push({ heading, properties });
  });
  if (sections.length) return sections;
  const properties: ObjectProperty[] = [];
  $(".form-horizontal .form-group.row, .ilFormSection .form-group.row").each((_, row) => {
    const label = clean($(row).find(".control-label, label").first().text()).replace(/:$/, "");
    const value = clean($(row).find(".col-sm-8, .col-md-9, .form-control-static, .ilFormValue").last().text());
    if (label && value && !properties.some((p) => p.name === label && p.value === value))
      properties.push({ name: label, value: value.slice(0, 2000) });
  });
  return properties.length ? [{ heading: "Details", properties }] : [];
}

const excludedContentLink = /(?:logout|login|shib_login)/i;

/** Same-instance content links: LM table-of-contents pages, wiki pages and
 * blog posts link back to the same object (or carry no ref_id). Repository
 * item title links are handled through the items list instead. */
function contentLinks(
  $: CheerioAPI,
  sourceUrl: string,
  objectId: string,
  itemUrls: Set<string>,
): ObjectContentLink[] {
  const scope =
    $(".ilc_PageContent").first().length
      ? $(".ilc_PageContent").first()
      : $("#ilContent, #il_content, body").first();
  const links: ObjectContentLink[] = [];
  const seen = new Set<string>();
  scope.find("a[href]").each((_, el) => {
    const anchor = $(el);
    if (
      anchor.closest(
        "nav, header, footer, #ilTab, .il-tabs, [role='dialog'], dialog, .modal, form, .ilContainerListItemOuter, .il-item",
      ).length
    )
      return;
    const title = clean(anchor.text()).slice(0, 300);
    if (!title || title.length < 2) return;
    const href = anchor.attr("href") || "";
    const url = upstreamLink(href, sourceUrl);
    if (!url || itemUrls.has(url) || seen.has(url)) return;
    if (excludedContentLink.test(url)) return;
    let params: URLSearchParams;
    try {
      params = new URL(url).searchParams;
    } catch {
      return;
    }
    const ref = params.get("ref_id");
    if (ref && ref !== objectId) return;
    const cmd = (params.get("cmd") || "").toLowerCase();
    // Posting/submit commands must never become readable content links.
    if (cmd && cmd !== "getpage" && /(?:save|submit|delete|create|edit|add|remove|start|finish|post)/.test(cmd))
      return;
    if (/baseclass=illogoutgui/i.test(url)) return;
    seen.add(url);
    links.push({ title, url });
  });
  return links.slice(0, maxLinks);
}

export function parseObjectPage(
  html: string,
  sourceUrl: string,
  type: string,
  id: string,
): ObjectPageData {
  const $ = load(html);
  $("script, style").remove();
  const page = parsePage(html, sourceUrl);
  const sections = infoSections($);
  const properties = sections.flatMap((section) => section.properties);
  const bodyHtml = extractBodyHtml($, sourceUrl);
  const items: Item[] = page.items.filter(
    (item) => !(item.type === type && item.id === id),
  );
  const itemUrls = new Set(page.items.map((item) => item.sourceUrl));
  const links = contentLinks($, sourceUrl, id, itemUrls);
  const actions = page.tools
    .filter((tool) => !/logout/i.test(tool.url))
    .map((tool) => ({ title: tool.title, url: tool.url }));
  return {
    type,
    id,
    title: page.title,
    description: page.description,
    sections,
    properties,
    text: page.text,
    bodyHtml,
    items,
    links,
    actions,
    sourceUrl,
    recognized: Boolean(
      sections.length || bodyHtml || items.length || links.length || page.description || page.text.length,
    ),
  };
}

export function parseObjectChildPage(
  html: string,
  sourceUrl: string,
  fallbackTitle: string,
): ObjectChildData {
  const $ = load(html);
  $("script, style").remove();
  const page = parsePage(html, sourceUrl);
  const bodyHtml = extractBodyHtml($, sourceUrl);
  const heading = clean($(".ilc_PageContent h1, .ilc_PageContent h2, article h1, article h2").first().text());
  return {
    title: heading || readPageTitle($) || fallbackTitle,
    text: page.text,
    bodyHtml,
    sourceUrl,
    recognized: Boolean(bodyHtml || page.text.length),
  };
}