import { fetchAuthenticatedHtml, IliasError } from "./client";
import { objectUrl } from "./config";
import { emptyPage, getWorkspaceContext } from "./workspace-context";
import { pageMatchesObject } from "./workspace";
import { parseObjectChildPage, parseObjectPage } from "./object-parser";
import { demoObjectChild, demoObjectPage } from "./object-demo";
import { isNativeObjectType } from "./items";
import { validObjectId } from "./identifiers";
import type { ObjectState } from "./object-types";

export function objectChildIndex(value?: string) {
  if (!value) return undefined;
  if (!/^\d{1,4}$/.test(value)) throw new Error("Invalid content page.");
  const index = Number(value);
  if (index > 999) throw new Error("Invalid content page.");
  return index;
}

function assertObject(type: string, id: string) {
  if (!isNativeObjectType(type) || !validObjectId(id))
    throw new IliasError("Invalid ILIAS object.", 400);
}

/**
 * Native reader for object types that previously only opened in ILIAS
 * (tests, surveys, learning modules, wikis, blogs, sessions, polls,
 * bookings, glossaries, …). Reads are plain GETs of the object's landing
 * page — starting an attempt, voting, or booking still happens in ILIAS
 * through the offered action links, never by submitting a form here.
 */
export async function getObjectState(
  type: string,
  id: string,
  demo = false,
  childIndex?: number,
): Promise<ObjectState> {
  const normalized = type.toLowerCase();
  assertObject(normalized, id);
  const { workspace, session } = await getWorkspaceContext(demo);
  workspace.page = {
    ...emptyPage(objectUrl(workspace.instance, normalized, id), "ILIAS object"),
    authenticated: workspace.mode === "live",
  };
  const base: ObjectState = {
    workspace,
    object: null,
    child: null,
    ...(childIndex === undefined ? {} : { childIndex }),
    type: normalized,
    id,
  };
  if (demo) {
    const object = demoObjectPage(normalized, id);
    workspace.page.title = object.title;
    workspace.page.description = object.description;
    workspace.page.sourceUrl = object.sourceUrl;
    workspace.page.breadcrumbs = [{ title: object.title, type: normalized, id }];
    if (childIndex !== undefined) {
      const child = demoObjectChild(normalized, id, childIndex);
      if (!child) {
        workspace.error = "This content page is not available in the demo.";
        return { ...base, object, child: null };
      }
      workspace.page.title = child.title;
      workspace.page.sourceUrl = child.sourceUrl;
      return { ...base, object, child };
    }
    return { ...base, object };
  }
  if (session?.status !== "connected") return base;
  try {
    const landing = await fetchAuthenticatedHtml(
      session,
      objectUrl(session.instance, normalized, id),
    );
    if (!pageMatchesObject(landing.page, normalized, id)) {
      workspace.unavailable = true;
      workspace.error =
        "ILIAS did not open this object. You may not have access, or it may have been removed. Open it in ILIAS to check your access.";
      workspace.page = {
        ...workspace.page,
        title: "Object unavailable",
        sourceUrl: objectUrl(workspace.instance, normalized, id),
        authenticated: true,
      };
      return base;
    }
    const object = parseObjectPage(landing.html, landing.url, normalized, id);
    workspace.userName = landing.page.userName || workspace.userName;
    workspace.page = {
      ...landing.page,
      items: [],
      title: childIndex === undefined ? object.title : workspace.page.title,
    };
    if (childIndex !== undefined) {
      const link = object.links[childIndex];
      if (!link) {
        workspace.error =
          "ILIAS no longer offers this content page here. Go back and pick a page from the current list.";
        return { ...base, object };
      }
      // The child address is only ever taken from a fresh landing page we
      // just fetched, never from the request — an index, not a URL.
      const childPage = await fetchAuthenticatedHtml(session, link.url);
      const child = parseObjectChildPage(childPage.html, childPage.url, link.title);
      workspace.page = {
        ...landing.page,
        items: [],
        title: child.title,
        sourceUrl: child.sourceUrl,
      };
      workspace.fetchedAt = new Date().toISOString();
      return { ...base, object, child };
    }
    workspace.fetchedAt = new Date().toISOString();
    return { ...base, object };
  } catch (e) {
    workspace.error =
      e instanceof Error ? e.message : "Could not load this object.";
    return base;
  }
}