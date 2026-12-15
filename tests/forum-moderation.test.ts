import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { parseForumThread } from "../src/lib/ilias/forum-parser";
import {
  activateForumPost,
  deleteForumPost,
  markForumPostUnread,
} from "../src/lib/ilias/forum";
import { FREIBURG } from "../src/lib/ilias/config";
import type { Session } from "../src/lib/ilias/session";

const url =
  FREIBURG +
  "ilias.php?ref_id=402&cmdClass=ilobjforumgui&cmdNode=a:b&cmd=showThreads";
const threadUrl =
  FREIBURG +
  "ilias.php?ref_id=402&cmdClass=ilobjforumgui&cmdNode=a:b&cmd=viewThread&thr_pk=901&page=0&viewmode=1";
const fixture = (name: string) =>
  readFile(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8");
const originalFetch = upstreamTransport.fetch;
afterEach(() => {
  upstreamTransport.fetch = originalFetch;
});
const session = (readOnly = false): Session => ({
  readOnly,
  id: "44444444-4444-4444-4444-444444444444",
  instance: FREIBURG,
  createdAt: Date.now(),
  status: "connected",
});

const activationForm = `<form id="form_frm_activate_post_1004" method="post" action="ilias.php?ref_id=402&amp;thr_pk=901&amp;pos_pk=1004&amp;cmd=performPostActivation"><input type="hidden" name="csrf_token" value="tok"></form>`;
const deleteLink = `<a href="ilias.php?ref_id=402&amp;thr_pk=901&amp;pos_pk=1004&amp;cmd=deletePosting">Delete</a>`;
const markUnreadLink = `<a href="ilias.php?ref_id=402&amp;thr_pk=901&amp;pos_pk=1001&amp;cmd=markPostUnread">Mark unread</a>`;
const markReadLink = `<a href="ilias.php?ref_id=402&amp;thr_pk=901&amp;pos_pk=1001&amp;cmd=markPostRead">Mark read</a>`;

async function threadWithModeration(opts: {
  withControls?: boolean;
  activated?: boolean;
  deleted?: boolean;
  unread?: boolean;
}) {
  let html = await fixture("forum-thread");
  if (opts.withControls !== false) {
    html = html.replace(
      '<div class="il-item-actions">',
      `<div class="il-item-actions">${markUnreadLink}`,
    );
    html = html.replace(
      "</ul>",
      `</ul>${activationForm}${deleteLink}`,
    );
  }
  if (opts.activated) html = html.replace(activationForm, "");
  if (opts.unread) html = html.replace(markUnreadLink, markReadLink);
  if (opts.deleted) {
    const anchor = html.indexOf('id="1004"');
    const start = html.lastIndexOf("<li", anchor);
    const end = html.indexOf("</li>", anchor) + "</li>".length;
    html = html.slice(0, start) + html.slice(end);
  }
  return html;
}

async function moderationUpstream(opts: { withControls?: boolean } = {}) {
  const state = {
    calls: 0,
    posts: [] as { url: string; body: string }[],
    gets: [] as string[],
    activated: false,
    deleted: false,
    unread: false,
  };
  upstreamTransport.fetch = mock(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      state.calls++;
      const target = String(input);
      const parsed = new URL(target);
      if (target.includes("goto.php"))
        return new Response(null, { status: 302, headers: { location: url } });
      const cmd = (parsed.searchParams.get("cmd") || "").toLowerCase();
      if (init?.method === "POST") {
        if (cmd !== "performpostactivation")
          throw new Error(`Unexpected POST ${target}`);
        state.posts.push({ url: target, body: String(init.body || "") });
        state.activated = true;
        return new Response(null, {
          status: 302,
          headers: { location: threadUrl },
        });
      }
      if (cmd === "deleteposting") {
        state.gets.push(target);
        state.deleted = true;
        return new Response(null, {
          status: 302,
          headers: { location: threadUrl },
        });
      }
      if (cmd === "markpostunread") {
        state.gets.push(target);
        state.unread = true;
        return new Response(null, {
          status: 302,
          headers: { location: threadUrl },
        });
      }
      const threadHtml = await threadWithModeration({
        withControls: opts.withControls,
        activated: state.activated,
        deleted: state.deleted,
        unread: state.unread,
      });
      const html =
        cmd === "viewthread" ? threadHtml : await fixture("forum");
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return state;
}

test("thread parser exposes activation form, delete link, and mark-unread scoped per post", async () => {
  const thread = parseForumThread(
    await threadWithModeration({}),
    threadUrl,
    "901",
  );
  const pending = thread.posts.find((post) => post.id === "1004");
  expect(pending?.activateForm?.action).toContain("cmd=performPostActivation");
  expect(pending?.activateForm?.fields).toContainEqual(["csrf_token", "tok"]);
  expect(pending?.deleteUrl).toContain("cmd=deletePosting");
  expect(pending?.deleteUrl).toContain("pos_pk=1004");
  const first = thread.posts.find((post) => post.id === "1001");
  expect(first?.markUnreadUrl).toContain("cmd=markPostUnread");
  expect(first?.activateForm).toBeUndefined();
});

test("activation posts the recognised form and verifies it is no longer offered", async () => {
  const server = await moderationUpstream();
  const result = await activateForumPost(session(), "402", "901", "1004");
  expect(result.activated).toBe(true);
  expect(server.posts).toHaveLength(1);
  expect(server.posts[0].body).toContain("csrf_token=tok");
});

test("activation without an offered form posts nothing", async () => {
  const server = await moderationUpstream({ withControls: false });
  await expect(activateForumPost(session(), "402", "901", "1004")).rejects.toThrow(
    /not offered post activation/,
  );
  expect(server.posts).toEqual([]);
});

test("deletion follows the recognised URL and verifies the post is gone", async () => {
  const server = await moderationUpstream();
  const result = await deleteForumPost(session(), "402", "901", "1004");
  expect(result.deleted).toBe(true);
  expect(server.gets).toHaveLength(1);
  expect(server.gets[0]).toContain("cmd=deletePosting");
});

test("deletion without an offered link does nothing", async () => {
  const server = await moderationUpstream({ withControls: false });
  await expect(deleteForumPost(session(), "402", "901", "1004")).rejects.toThrow(
    /not offered deletion/,
  );
  expect(server.gets).toEqual([]);
});

test("mark unread follows the offered action and verifies unread state", async () => {
  const server = await moderationUpstream();
  const result = await markForumPostUnread(session(), "402", "901", "1001");
  expect(result.unread).toBe(true);
  expect(server.gets).toHaveLength(1);
  expect(server.gets[0]).toContain("cmd=markPostUnread");
});

test("moderation is blocked by read-only mode before any upstream call", async () => {
  const server = await moderationUpstream();
  await expect(activateForumPost(session(true), "402", "901", "1004")).rejects.toThrow(
    /read-only/i,
  );
  await expect(deleteForumPost(session(true), "402", "901", "1004")).rejects.toThrow(
    /read-only/i,
  );
  expect(server.calls).toBe(0);
});