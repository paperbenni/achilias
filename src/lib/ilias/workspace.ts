import { membershipsUrl, objectUrl, upstreamUrl } from "./config";
import { fetchPage } from "./client";
import { loadWorkspacePage } from "./page-cache";
import { demoPage } from "./demo";
import { typeNames } from "./items";
import { membershipStatus } from "./memberships";
import { getWorkspaceContext } from "./workspace-context";
import type { IliasPage, Workspace } from "./types";

/**
 * A redirect to the dashboard, login flow, or parent course means ILIAS did
 * not open the requested object. Comparing the final reference prevents a
 * failed course request from rendering an unrelated page as course content.
 */
export function pageMatchesObject(page: IliasPage, type: string, id: string) {
  try {
    const url = new URL(page.sourceUrl);
    const ref = url.searchParams.get("ref_id");
    if (ref) return ref === id;
    const target = url.searchParams.get("target");
    if (target)
      return target === `${type}_${id}` || target.startsWith(`${type}_${id}_`);
    const match = url.pathname.match(/\/go(?:to(?:\.php)?)?\/([a-z]+)\/(\d+)/i);
    return !!match && match[1].toLowerCase() === type && match[2] === id;
  } catch {
    return false;
  }
}

const blockedPageParams = [
  "action",
  "file",
  "mark_read",
  "draft_id",
  "pos_pk",
  "thr_pk",
  "backurl",
  "anchor",
  "token",
  "rtoken",
  "viewmode",
  "target",
] as const;

/**
 * Rebuild a later listing page from the first page's own final controller
 * URL. The page must be one ILIAS offered in that page's pagination links,
 * the object must match, and mutating/catalog parameters are dropped, so
 * no caller-supplied address is ever fetched. Anything else yields
 * undefined and the caller keeps showing the first page.
 */
export function containerPageUrl(
  firstPage: IliasPage,
  instance: string,
  type: string,
  id: string,
  page: number,
) {
  if (!Number.isInteger(page) || page < 1 || page > 9999) return undefined;
  if (!firstPage.pages?.includes(page)) return undefined;
  if (!pageMatchesObject(firstPage, type, id)) return undefined;
  try {
    const url = upstreamUrl(instance, firstPage.sourceUrl);
    if (!/\/ilias\.php$/i.test(url.pathname)) return undefined;
    if (url.searchParams.get("ref_id") !== id) return undefined;
    for (const key of blockedPageParams) url.searchParams.delete(key);
    url.hash = "";
    url.searchParams.set("page", String(page));
    return upstreamUrl(instance, url.href).href;
  } catch {
    return undefined;
  }
}

export async function getWorkspace(
  demo = false,
  type?: string,
  id?: string,
  page = 0,
): Promise<Workspace> {
  const requestedPage =
    Number.isInteger(page) && page >= 0 && page <= 9999 ? page : 0;
  const { workspace, session } = await getWorkspaceContext(demo);
  if (demo) return { ...workspace, page: demoPage(type, id, requestedPage) };
  // Home and My courses must include all memberships, even when the user has
  // no dashboard favorites. Object pages still load their own listing.
  workspace.page.sourceUrl = type && id
    ? objectUrl(workspace.instance, type, id)
    : membershipsUrl(workspace.instance);
  if (session?.status !== "connected") return workspace;
  const sourceUrl = workspace.page.sourceUrl;
  try {
    const first = await loadWorkspacePage(
      session.id,
      sourceUrl,
      () => fetchPage(session, sourceUrl),
    );
    let page = first.page;
    let fetchedAt = first.fetchedAt;
    let effectivePage = 0;
    if (type && id && requestedPage > 0) {
      const targetUrl = containerPageUrl(
        page,
        session.instance,
        type,
        id,
        requestedPage,
      );
      if (targetUrl) {
        const target = await loadWorkspacePage(session.id, targetUrl, () =>
          fetchPage(session, targetUrl),
        );
        page = target.page;
        fetchedAt = target.fetchedAt;
        effectivePage = requestedPage;
      }
    }
    if (type && id && !pageMatchesObject(page, type, id)) {
      return {
        ...workspace,
        page: {
          ...workspace.page,
          title: `${typeNames[type] || "Learning space"} unavailable`,
          description: "",
          items: [],
          tools: [],
          text: [],
          notices: [],
          sourceUrl,
          authenticated: true,
        },
        unavailable: true,
        error:
          "ILIAS did not open this object. You may not have access, or it may have been removed. Open it in ILIAS to check your access.",
      };
    }
    const membership =
      type && id ? await membershipStatus(session, type, id, page) : undefined;
    const listed = type && id ? { ...page, page: effectivePage } : page;
    return {
      ...workspace,
      userName: page.userName || workspace.userName,
      page: membership ? { ...listed, membership } : listed,
      fetchedAt: new Date(fetchedAt).toISOString(),
    };
  } catch (error) {
    return {
      ...workspace,
      page: { ...workspace.page, title: "Let’s get you back to learning" },
      error: error instanceof Error ? error.message : "Could not load ILIAS.",
    };
  }
}

export async function getWorkspaceMetadata(demo = false): Promise<Workspace> {
  return (await getWorkspaceContext(demo)).workspace;
}
