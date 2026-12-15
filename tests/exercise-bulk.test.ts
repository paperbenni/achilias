import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { parseBulkDownloadForm } from "../src/lib/ilias/exercise-parser";
import { requestBulkSubmissionDownload } from "../src/lib/ilias/exercise";
import type { Session } from "../src/lib/ilias/session";

const base = "https://ilias.uni-freiburg.de/";
const rootUrl =
  base + "ilias.php?ref_id=401&cmdClass=ilObjExerciseGUI&cmd=showOverview";
const membersUrl =
  base +
  "ilias.php?ref_id=401&cmdClass=ilExerciseManagementGUI&cmdNode=m:t&cmd=members&ass_id=501";
const fixture = (name: string) =>
  readFile(new URL(`./fixtures/exercise-${name}.html`, import.meta.url), "utf8");
const originalFetch = upstreamTransport.fetch;
afterEach(() => {
  upstreamTransport.fetch = originalFetch;
});
const session = (readOnly = false): Session => ({
  readOnly,
  id: "00000000-0000-0000-0000-000000000000",
  instance: base,
  createdAt: Date.now(),
  status: "pending",
});

async function bulkUpstream(
  opts: { membersFixture?: string; notice?: boolean } = {},
) {
  const root = await fixture("members-root");
  const members = await fixture(opts.membersFixture || "members-bulk");
  const done = await fixture("members-bulk-done");
  const state = {
    posts: [] as { url: string; body: URLSearchParams }[],
    started: false,
    calls: 0,
  };
  upstreamTransport.fetch = mock(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      state.calls++;
      const target = new URL(String(input));
      if (target.pathname.endsWith("goto.php"))
        return new Response(null, {
          status: 302,
          headers: { location: rootUrl },
        });
      const cmd = target.searchParams.get("cmd") || "";
      if (init?.method === "POST") {
        const body = new URLSearchParams(
          typeof init.body === "string" ? init.body : "",
        );
        if (!body.has("cmd[downloadSubmissions]"))
          throw new Error(`Unexpected POST ${target.href}`);
        state.posts.push({ url: target.href, body });
        state.started = true;
        return new Response(null, {
          status: 302,
          headers: { location: membersUrl },
        });
      }
      if (cmd === "showOverview")
        return new Response(root, { headers: { "content-type": "text/html" } });
      if (cmd === "members")
        return new Response(
          state.started && opts.notice !== false ? done : members,
          { headers: { "content-type": "text/html" } },
        );
      throw new Error(`Unexpected GET ${target.href}`);
    },
  ) as unknown as typeof fetch;
  return state;
}

test("bulk request posts the recognised toolbar form hidden-fields-only and verifies the started notice", async () => {
  const server = await bulkUpstream();
  const result = await requestBulkSubmissionDownload(session(), "401", "501");
  expect(result.requested).toBe(true);
  expect(server.posts).toHaveLength(1);
  const [post] = server.posts;
  expect(new URL(post.url).searchParams.get("ass_id")).toBe("501");
  expect(post.body.has("cmd[downloadSubmissions]")).toBe(true);
  expect(post.body.get("csrf_token")).toBe("toolbar-token");
  expect(post.body.has("listed_part_ids[]")).toBe(false);
  expect([...post.body.keys()].some((key) => key.startsWith("status["))).toBe(false);
});

test("bulk request is blocked by read-only mode before any upstream call", async () => {
  const server = await bulkUpstream();
  await expect(
    requestBulkSubmissionDownload(session(true), "401", "501"),
  ).rejects.toThrow(/read-only/i);
  expect(server.calls).toBe(0);
  expect(server.posts).toEqual([]);
});

test("missing started notice is reported unconfirmed with exactly one POST", async () => {
  const server = await bulkUpstream({ notice: false });
  await expect(
    requestBulkSubmissionDownload(session(), "401", "501"),
  ).rejects.toThrow(/not confirmed/);
  expect(server.posts).toHaveLength(1);
});

test("members page without the toolbar form offers no bulk download", async () => {
  const server = await bulkUpstream({ membersFixture: "submissions" });
  await expect(
    requestBulkSubmissionDownload(session(), "401", "501"),
  ).rejects.toThrow(/not offering bulk download/);
  expect(server.posts).toEqual([]);
});

test("bulk form recognition is scoped to this exercise and unit", async () => {
  const html = await fixture("members-bulk");
  const parsed = parseBulkDownloadForm(html, membersUrl, "401", "501");
  expect(parsed?.command).toEqual([
    "cmd[downloadSubmissions]",
    "Download All Submissions",
  ]);
  expect(parsed?.fields).toEqual([["csrf_token", "toolbar-token"]]);
  expect(parseBulkDownloadForm(html, membersUrl, "401", "502")).toBeNull();
  expect(
    parseBulkDownloadForm(html.replace("ref_id=401", "ref_id=999"), membersUrl, "401", "501"),
  ).toBeNull();
});