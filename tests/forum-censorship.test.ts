import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { parseForumThread } from "../src/lib/ilias/forum-parser";
import { censorForumPost } from "../src/lib/ilias/forum";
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
  id: "55555555-5555-5555-5555-555555555555",
  instance: FREIBURG,
  createdAt: Date.now(),
  status: "connected",
});

const censorForm1001 = `<form method="post" action="ilias.php?ref_id=402&amp;thr_pk=901&amp;pos_pk=1001&amp;cmd=addCensorship"><input type="hidden" name="csrf_token" value="ctok"><textarea name="cens_message"></textarea></form>`;
const revokeForm1001 = `<form method="post" action="ilias.php?ref_id=402&amp;thr_pk=901&amp;pos_pk=1001&amp;cmd=revokeCensorship&amp;action=viewThread"></form>`;
const censorForm1004 = `<form method="post" action="ilias.php?ref_id=402&amp;thr_pk=901&amp;pos_pk=1004&amp;cmd=addCensorship"><textarea name="cens_message"></textarea></form>`;
const revokeForm1004 = `<form method="post" action="ilias.php?ref_id=402&amp;thr_pk=901&amp;pos_pk=1004&amp;cmd=revokeCensorship&amp;action=viewThread"></form>`;

async function threadCensorship(opts: {
  censored1001?: boolean;
  censored1004?: boolean;
  withControls?: boolean;
}) {
  const html = await fixture("forum-thread");
  if (opts.withControls === false) return html;
  const forms = [
    opts.censored1001 ? revokeForm1001 : censorForm1001,
    opts.censored1004 ? revokeForm1004 : censorForm1004,
  ].join("");
  return html.replace("</ul>", `</ul>${forms}`);
}

async function censorshipUpstream(opts: { withControls?: boolean } = {}) {
  const state = {
    calls: 0,
    posts: [] as { url: string; body: URLSearchParams }[],
    censored1001: false,
    censored1004: true,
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
        const body = new URLSearchParams(
          typeof init.body === "string" ? init.body : "",
        );
        state.posts.push({ url: target, body });
        if (cmd === "addcensorship") {
          if (parsed.searchParams.get("pos_pk") === "1001") state.censored1001 = true;
          if (parsed.searchParams.get("pos_pk") === "1004") state.censored1004 = true;
        }
        if (cmd === "revokecensorship") {
          if (parsed.searchParams.get("pos_pk") === "1001") state.censored1001 = false;
          if (parsed.searchParams.get("pos_pk") === "1004") state.censored1004 = false;
        }
        return new Response(null, {
          status: 302,
          headers: { location: threadUrl },
        });
      }
      const html =
        cmd === "viewthread"
          ? await threadCensorship({
              withControls: opts.withControls,
              censored1001: state.censored1001,
              censored1004: state.censored1004,
            })
          : await fixture("forum");
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return state;
}

test("thread parser exposes censor and revoke forms scoped per post", async () => {
  const thread = parseForumThread(
    await threadCensorship({ censored1004: true }),
    threadUrl,
    "901",
  );
  const first = thread.posts.find((post) => post.id === "1001");
  expect(first?.censorForm?.action).toContain("cmd=addCensorship");
  expect(first?.censorForm?.messageField).toBe("cens_message");
  expect(first?.censorForm?.fields).toContainEqual(["csrf_token", "ctok"]);
  expect(first?.revokeCensorForm).toBeUndefined();
  const pending = thread.posts.find((post) => post.id === "1004");
  expect(pending?.revokeCensorForm?.action).toContain("cmd=revokeCensorship");
  expect(pending?.censorForm).toBeUndefined();
});

test("censoring posts the comment through the recognised form and verifies the flip", async () => {
  const server = await censorshipUpstream();
  const result = await censorForumPost(
    session(),
    "402",
    "901",
    "1001",
    0,
    "Off-topic spam",
  );
  expect(result.censored).toBe(true);
  expect(server.posts).toHaveLength(1);
  expect(server.posts[0].url).toContain("cmd=addCensorship");
  expect(server.posts[0].body.get("cens_message")).toBe("Off-topic spam");
  expect(server.posts[0].body.get("csrf_token")).toBe("ctok");
});

test("revoking posts the revoke form and verifies the flip back", async () => {
  const server = await censorshipUpstream();
  const result = await censorForumPost(session(), "402", "901", "1004");
  expect(result.censored).toBe(false);
  expect(server.posts).toHaveLength(1);
  expect(server.posts[0].url).toContain("cmd=revokeCensorship");
  expect(server.posts[0].body.has("cens_message")).toBe(false);
});

test("censorship without an offered form posts nothing", async () => {
  const server = await censorshipUpstream({ withControls: false });
  await expect(censorForumPost(session(), "402", "901", "1001")).rejects.toThrow(
    /not offered censorship controls/,
  );
  expect(server.posts).toEqual([]);
});

test("censorship is blocked by read-only mode and overlong comments before upstream", async () => {
  const server = await censorshipUpstream();
  await expect(
    censorForumPost(session(true), "402", "901", "1001", 0, "x"),
  ).rejects.toThrow(/read-only/i);
  await expect(
    censorForumPost(session(), "402", "901", "1001", 0, "x".repeat(5001)),
  ).rejects.toThrow(/too long/);
  expect(server.calls).toBe(0);
  expect(server.posts).toEqual([]);
});