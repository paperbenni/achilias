import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { parseForumPostForm } from "../src/lib/ilias/forum-parser";
import { createForumPost } from "../src/lib/ilias/forum";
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
  id: "33333333-3333-3333-3333-333333333333",
  instance: FREIBURG,
  createdAt: Date.now(),
  status: "connected",
});

const editorHtml = (withFile: boolean) => `
<html><body><a href="logout.php">Logout</a>
<form method="post" action="ilias.php?ref_id=402&amp;thr_pk=901&amp;pos_pk=1001&amp;cmd=savePost">
<input type="hidden" name="draft_id" value="7">
<input type="text" name="subject" value="">
<textarea name="message"></textarea>
${withFile ? '<input type="file" name="userfile[0]">' : ""}
<input type="submit" name="cmd[savePost]" value="Save">
</form></body></html>`;

async function postingUpstream(
  opts: { withFile?: boolean; attachmentKept?: boolean } = {},
) {
  const calls: string[] = [];
  const posts: { body: FormData | URLSearchParams | string }[] = [];
  let saved = false;
  upstreamTransport.fetch = mock(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const target = String(input);
      calls.push(target);
      const parsed = new URL(target);
      if (target.includes("goto.php"))
        return new Response(null, { status: 302, headers: { location: url } });
      if (init?.method === "POST") {
        posts.push({
          body: (init.body || "") as FormData | URLSearchParams | string,
        });
        saved = true;
        return new Response(null, {
          status: 302,
          headers: { location: threadUrl },
        });
      }
      if (parsed.searchParams.get("action") === "showreply")
        return new Response(editorHtml(opts.withFile !== false), {
          headers: { "content-type": "text/html" },
        });
      let html = await fixture(
        parsed.searchParams.get("cmd") === "viewThread"
          ? "forum-thread"
          : "forum",
      );
      if (saved && opts.attachmentKept === false)
        html = html.replaceAll('title="notes.pdf"', 'title="other.pdf"');
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return { calls, posts };
}

const notesPdf = () => ({
  name: "notes.pdf",
  type: "application/pdf",
  data: new Uint8Array([37, 80, 68, 70]),
});

test("reply with attachment posts multipart userfile[0] and verifies the saved attachment", async () => {
  const { posts } = await postingUpstream();
  const result = await createForumPost(
    session(),
    "402",
    "reply",
    "901",
    "1001",
    "Binary search",
    "Because each step discards half.",
    [notesPdf()],
  );
  expect(result.verified).toBe(true);
  expect(posts).toHaveLength(1);
  const body = posts[0].body as FormData;
  expect(body).toBeInstanceOf(FormData);
  const file = body.get("userfile[0]");
  expect(file).toBeInstanceOf(File);
  expect((file as File).name).toBe("notes.pdf");
  expect(body.get("subject")).toBe("Binary search");
});

test("attachments on a form without a file input post nothing", async () => {
  const { posts } = await postingUpstream({ withFile: false });
  await expect(
    createForumPost(session(), "402", "reply", "901", "1001", "Binary search", "Hi", [
      notesPdf(),
    ]),
  ).rejects.toThrow(/did not offer file attachments/);
  expect(posts).toEqual([]);
});

test("a saved post missing the attachment is reported without retrying", async () => {
  const { posts } = await postingUpstream({ attachmentKept: false });
  await expect(
    createForumPost(session(), "402", "reply", "901", "1001", "Binary search", "Hi", [
      notesPdf(),
    ]),
  ).rejects.toThrow(/not showing the attachment/);
  expect(posts).toHaveLength(1);
});

test("attachment posting is blocked by read-only mode before any upstream call", async () => {
  const { calls, posts } = await postingUpstream();
  await expect(
    createForumPost(session(true), "402", "reply", "901", "1001", "Binary search", "Hi", [
      notesPdf(),
    ]),
  ).rejects.toThrow(/read-only/i);
  expect(calls).toEqual([]);
  expect(posts).toEqual([]);
});

test("post form parser exposes wizard file fields only when offered", () => {
  const source = threadUrl;
  const withFile = parseForumPostForm(
    editorHtml(true),
    source,
    "402",
    "reply",
    { threadId: "901", postId: "1001" },
  );
  expect(withFile?.fileFields).toEqual(["userfile[0]"]);
  const without = parseForumPostForm(
    editorHtml(false),
    source,
    "402",
    "reply",
    { threadId: "901", postId: "1001" },
  );
  expect(without?.fileFields).toEqual([]);
});