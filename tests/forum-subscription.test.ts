import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import {
  parseForumOverview,
  parseForumThread,
} from "../src/lib/ilias/forum-parser";
import { toggleForumSubscription } from "../src/lib/ilias/forum";
import { FREIBURG } from "../src/lib/ilias/config";

const url =
  FREIBURG +
  "ilias.php?ref_id=402&cmdClass=ilobjforumgui&cmdNode=a:b&cmd=showThreads";
const threadUrl = url.replace("showThreads", "viewThread") + "&thr_pk=901";
const originalFetch = upstreamTransport.fetch;
afterEach(() => {
  upstreamTransport.fetch = originalFetch;
});

const link = (cmd: string, ref = "402", extra = "") =>
  `<a href="ilias.php?ref_id=${ref}&cmd=${cmd}${extra}">Notify me</a>`;

test("overview recognises the forum-notification actions ILIAS 10 offers", () => {
  const subscribe = parseForumOverview(
    `<h1>Forum</h1>${link("enableForumNotification")}`,
    url,
    "402",
  );
  expect(subscribe.subscribeUrl).toContain("cmd=enableForumNotification");
  expect(new URL(subscribe.subscribeUrl!).searchParams.get("ref_id")).toBe(
    "402",
  );
  expect(subscribe.unsubscribeUrl).toBeUndefined();

  const unsubscribe = parseForumOverview(
    `<h1>Forum</h1>${link("disableForumNotification")}`,
    url,
    "402",
  );
  expect(unsubscribe.unsubscribeUrl).toContain(
    "cmd=disableForumNotification",
  );
  expect(unsubscribe.subscribeUrl).toBeUndefined();
});

test("subscription actions are rejected for another forum, another command, or a thread scope on the overview", () => {
  const wrongRef = parseForumOverview(
    link("enableForumNotification", "999") +
      link("disableForumNotification", "999"),
    url,
    "402",
  );
  expect(wrongRef.subscribeUrl).toBeUndefined();
  expect(wrongRef.unsubscribeUrl).toBeUndefined();

  // toggleThreadNotification is thread-level; enable_notifications is the
  // legacy settings command. Neither is the forum subscription.
  for (const cmd of [
    "toggleThreadNotification",
    "enable_notifications",
    "subscribe",
    "showThreadNotification",
    "markAllRead",
  ]) {
    const forum = parseForumOverview(link(cmd), url, "402");
    expect(forum.subscribeUrl).toBeUndefined();
    expect(forum.unsubscribeUrl).toBeUndefined();
  }

  const scoped = parseForumOverview(
    link("enableForumNotification", "402", "&thr_pk=901"),
    url,
    "402",
  );
  expect(scoped.subscribeUrl).toBeUndefined();
});

test("thread pages recognise the forum-level action only for this forum and thread", () => {
  const offered = parseForumThread(
    `<ul id="ilFrmPostList"></ul>${link("disableForumNotification", "402", "&thr_pk=901")}`,
    threadUrl,
    "901",
  );
  expect(offered.unsubscribeUrl).toContain("cmd=disableForumNotification");

  const wrongThread = parseForumThread(
    `<ul id="ilFrmPostList"></ul>${link("enableForumNotification", "402", "&thr_pk=999")}`,
    threadUrl,
    "901",
  );
  expect(wrongThread.subscribeUrl).toBeUndefined();

  const wrongForum = parseForumThread(
    `<ul id="ilFrmPostList"></ul>${link("enableForumNotification", "999", "&thr_pk=901")}`,
    threadUrl,
    "901",
  );
  expect(wrongForum.subscribeUrl).toBeUndefined();

  const threadLevelOnly = parseForumThread(
    `<ul id="ilFrmPostList"></ul>${link("toggleThreadNotification", "402", "&thr_pk=901")}`,
    threadUrl,
    "901",
  );
  expect(threadLevelOnly.subscribeUrl).toBeUndefined();
  expect(threadLevelOnly.unsubscribeUrl).toBeUndefined();
});

test("a subscription link written inside a post cannot impersonate the forum action", () => {
  const html = `<ul id="ilFrmPostList"><li><div class="ilFrmPostContentContainer"><a id="1001"></a><div class="ilFrmPostContent">${link("enableForumNotification")}</div></div></li></ul>`;
  const thread = parseForumThread(html, threadUrl, "901");
  expect(thread.subscribeUrl).toBeUndefined();
  expect(thread.unsubscribeUrl).toBeUndefined();
});

function mockForumPage(overviewHtml: string) {
  const calls: string[] = [];
  upstreamTransport.fetch = mock(async (input: Parameters<typeof fetch>[0]) => {
    const target = String(input);
    calls.push(target);
    if (target.includes("goto.php"))
      return new Response(null, { status: 302, headers: { location: url } });
    return new Response(`<a href="logout.php">Logout</a>${overviewHtml}`, {
      headers: { "content-type": "text/html" },
    });
  }) as unknown as typeof fetch;
  return calls;
}

const writableSession = {
  id: "33333333-3333-3333-3333-333333333333",
  instance: FREIBURG,
  status: "connected" as const,
  readOnly: false,
  createdAt: Date.now(),
};

test("toggling subscription follows the action ILIAS offers on a fresh forum page, once", async () => {
  const calls = mockForumPage(
    `<h1>Forum</h1>${link("enableForumNotification")}`,
  );
  const result = await toggleForumSubscription(writableSession, "402");
  expect(result).toEqual({ subscribed: true });
  const actionCalls = calls.filter((call) =>
    /enableForumNotification|disableForumNotification/.test(call),
  );
  expect(actionCalls).toHaveLength(1);
  const actionUrl = new URL(actionCalls[0]);
  expect(actionUrl.searchParams.get("cmd")).toBe("enableForumNotification");
  expect(actionUrl.searchParams.get("ref_id")).toBe("402");

  const offCalls = mockForumPage(
    `<h1>Forum</h1>${link("disableForumNotification")}`,
  );
  const off = await toggleForumSubscription(writableSession, "402");
  expect(off).toEqual({ subscribed: false });
  expect(
    offCalls.filter((call) => call.includes("cmd=disableForumNotification")),
  ).toHaveLength(1);
});

test("toggling subscription refuses when ILIAS offers no action, without any mutation call", async () => {
  const calls = mockForumPage("<h1>Forum</h1><p>No actions here.</p>");
  await expect(
    toggleForumSubscription(writableSession, "402"),
  ).rejects.toThrow(/has not offered a subscribe or unsubscribe/i);
  expect(
    calls.some((call) =>
      /enableForumNotification|disableForumNotification/.test(call),
    ),
  ).toBe(false);
});

test("the live-write gate runs before any upstream request for subscription changes", async () => {
  const calls = mockForumPage(
    `<h1>Forum</h1>${link("enableForumNotification")}`,
  );
  await expect(
    toggleForumSubscription({ ...writableSession, readOnly: true }, "402"),
  ).rejects.toThrow(/read-only/i);
  expect(calls).toEqual([]);
});
