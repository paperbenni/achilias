import { fetchAuthenticatedHtml, fetchPage, IliasError } from "./client";
import { objectUrl, upstreamUrl } from "./config";
import { emptyPage, getWorkspaceContext } from "./workspace-context";
import { loadWorkspacePage } from "./page-cache";
import { indexedSearchItems } from "./search-index";
import { loadMemberships } from "./memberships";
import { parseCalendar, parseMail, type CalendarData, type MailData } from "./account-parser";
import { demoCalendar, demoGradedWork, demoMail } from "./account-demo";
import { itemKey } from "./items";
import type { Item, Workspace } from "./types";
import type { Session } from "./session";

export type AccountKind = "calendar" | "mail" | "grades";

export type AccountState = {
  workspace: Workspace;
  kind: AccountKind;
  calendar: CalendarData | null;
  mail: MailData | null;
  /** Graded objects (tests, surveys, exercises) found across your courses. */
  gradedWork: Item[];
  gradedWorkComplete: boolean;
};

export function calendarUrl(instance: string) {
  return upstreamUrl(instance, "ilias.php?baseClass=ilCalendarInboxGUI").href;
}
export function mailUrl(instance: string) {
  return upstreamUrl(instance, "ilias.php?baseClass=ilMailGUI").href;
}

const gradedTypes = new Set(["tst", "svy", "exc"]);

async function loadGradedWork(session: Session): Promise<{ items: Item[]; complete: boolean }> {
  const byKey = new Map<string, Item>();
  const add = (items: Item[]) => {
    for (const item of items)
      if (gradedTypes.has(item.type) && item.available && !byKey.has(itemKey(item)))
        byKey.set(itemKey(item), item);
  };
  // Cached listings first: instant, and they cover recently opened courses.
  add(await indexedSearchItems(session.id));
  let complete = byKey.size > 0;
  if (!complete) {
    // First visit: walk your memberships (cached pages, bounded fan-out) so
    // the overview is useful without crawling the whole repository.
    const { items: courses } = await loadMemberships(session).catch(() => ({ items: [] as Item[] }));
    const targets = courses.slice(0, 40);
    for (let start = 0; start < targets.length; start += 4) {
      const chunk = targets.slice(start, start + 4);
      const pages = await Promise.allSettled(
        chunk.map((course) =>
          loadWorkspacePage(session.id, objectUrl(session.instance, course.type, course.id), () =>
            fetchPage(session, objectUrl(session.instance, course.type, course.id)),
          ),
        ),
      );
      for (const [index, result] of pages.entries()) {
        if (result.status !== "fulfilled") continue;
        const course = chunk[index];
        add(
          result.value.page.items.map((item) => ({
            ...item,
            context: item.context || course.title,
          })),
        );
      }
    }
    complete = targets.length > 0;
  }
  return { items: [...byKey.values()].slice(0, 200), complete };
}

export async function getAccountState(kind: AccountKind, demo = false): Promise<AccountState> {
  const { workspace, session } = await getWorkspaceContext(demo);
  const sourceFor = (instance: string) =>
    kind === "calendar" ? calendarUrl(instance) : kind === "mail" ? mailUrl(instance) : instance;
  workspace.page = {
    ...emptyPage(sourceFor(workspace.instance), kind === "calendar" ? "Calendar" : kind === "mail" ? "Mail" : "Results & grades"),
    authenticated: workspace.mode === "live",
  };
  const state: AccountState = {
    workspace,
    kind,
    calendar: null,
    mail: null,
    gradedWork: [],
    gradedWorkComplete: false,
  };
  if (demo) {
    if (kind === "calendar") state.calendar = demoCalendar();
    if (kind === "mail") state.mail = demoMail();
    if (kind === "grades") {
      state.gradedWork = demoGradedWork();
      state.gradedWorkComplete = true;
    }
    workspace.page.title =
      kind === "calendar" ? "Calendar" : kind === "mail" ? "Inbox" : "Results & grades";
    workspace.page.sourceUrl = sourceFor(workspace.instance);
    return state;
  }
  if (session?.status !== "connected") return state;
  try {
    if (kind === "calendar" || kind === "mail") {
      const fetched = await fetchAuthenticatedHtml(session, sourceFor(session.instance));
      if (kind === "calendar") {
        state.calendar = parseCalendar(fetched.html, fetched.url);
        workspace.page.title = state.calendar.title;
      } else {
        state.mail = parseMail(fetched.html, fetched.url);
        workspace.page.title = state.mail.title;
      }
      workspace.userName = fetched.page.userName || workspace.userName;
      workspace.page = { ...fetched.page, items: [], title: workspace.page.title };
      workspace.fetchedAt = new Date().toISOString();
      return state;
    }
    const { items, complete } = await loadGradedWork(session);
    state.gradedWork = items;
    state.gradedWorkComplete = complete;
    workspace.page.title = "Results & grades";
    workspace.fetchedAt = new Date().toISOString();
    return state;
  } catch (e) {
    workspace.error =
      e instanceof IliasError || e instanceof Error
        ? e.message
        : "Could not load this page.";
    return state;
  }
}