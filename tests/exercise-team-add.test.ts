import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  findTeamAutocompleteUrl,
  parseTeamAddForm,
} from "../src/lib/ilias/exercise-parser";
import { addOwnTeamMember, searchTeamMembers } from "../src/lib/ilias/exercise";
import { FREIBURG } from "../src/lib/ilias/config";
import type { Session } from "../src/lib/ilias/session";

const base = FREIBURG;
const rootUrl =
  base + "ilias.php?ref_id=401&cmdClass=ilObjExerciseGUI&cmd=showOverview";
const teamPageUrl =
  base +
  "ilias.php?ref_id=401&cmdClass=ilExSubmissionTeamGUI&cmdNode=7:21:77&cmd=submissionScreenTeam&ass_id=501";
const fixture = (name: string) =>
  readFile(new URL(`./fixtures/exercise-learner-${name}.html`, import.meta.url), "utf8");
const originalFetch = upstreamTransport.fetch;
afterEach(() => {
  upstreamTransport.fetch = originalFetch;
});
const session = (readOnly = false): Session => ({
  readOnly,
  id: "88888888-8888-8888-8888-888888888888",
  instance: base,
  createdAt: Date.now(),
  status: "connected",
});

function teamPageWithToolbar(
  members: { id: string; name: string }[],
  withToolbar = true,
) {
  const rows = members
    .map(
      (m) =>
        `<tr><td><input type="checkbox" name="id[]" value="${m.id}"></td><td>${m.name}</td></tr>`,
    )
    .join("");
  const toolbar = withToolbar
    ? `<form id="ilToolbar" method="post" action="ilias.php?ref_id=401&amp;cmdClass=ilRepositorySearchGUI&amp;cmdNode=7:21:77:99&amp;cmd=submissionScreenTeam&amp;ass_id=501"><input type="hidden" name="csrf_token" value="ct"><input name="user_login" data-source="ilias.php?ref_id=401&amp;cmdClass=ilRepositorySearchGUI&amp;cmdNode=7:21:77:99&amp;cmd=doUserAutoComplete&amp;cmdMode=asynch&amp;ass_id=501"><input type="submit" name="cmd[addUserFromAutoComplete]" value="Add"></form>`
    : "";
  return `<!doctype html><html><body><a href="logout.php">Logout</a>${toolbar}<table><tbody>${rows}</tbody></table></body></html>`;
}

async function addMemberUpstream(
  opts: { withToolbar?: boolean } = {},
) {
  const root = await fixture("root");
  const presentation = await fixture("presentation-team");
  const state = {
    calls: 0,
    posts: [] as URLSearchParams[],
    searches: [] as string[],
    members: [
      { id: "9001", name: "Alex Example" },
      { id: "9002", name: "Maya Chen" },
    ],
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
      const cmd = (target.searchParams.get("cmd") || "").toLowerCase();
      const cmdClass = target.searchParams.get("cmdClass") || "";
      if (init?.method === "POST") {
        const body = new URLSearchParams(
          typeof init.body === "string" ? init.body : "",
        );
        if (cmd === "douserautocomplete") {
          const term = body.get("term") || "";
          state.searches.push(term);
          const hits = /lea|fischer/i.test(term)
            ? [
                {
                  value: "lea.fischer",
                  label: "Fischer, Lea [lea.fischer]",
                  id: 9004,
                },
              ]
            : [];
          return new Response(
            JSON.stringify({ items: hits, hasMoreResults: false }),
            { headers: { "content-type": "application/json" } },
          );
        }
        if (body.has("cmd[addUserFromAutoComplete]")) {
          state.posts.push(body);
          if (body.get("user_login") === "lea.fischer")
            state.members = [
              ...state.members,
              { id: "9004", name: "Lea Fischer" },
            ];
          return new Response(null, {
            status: 302,
            headers: { location: teamPageUrl },
          });
        }
        throw new Error(`Unexpected POST ${target.href}`);
      }
      const html =
        cmdClass === "ilAssignmentPresentationGUI"
          ? presentation
          : cmd === "submissionscreenteam"
            ? teamPageWithToolbar(state.members, opts.withToolbar !== false)
            : root;
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return state;
}

test("team page parsers find the autocomplete endpoint and add form", async () => {
  const html = teamPageWithToolbar([{ id: "9001", name: "Alex Example" }]);
  const url = findTeamAutocompleteUrl(html, teamPageUrl, "401", "501");
  expect(url).toContain("cmd=doUserAutoComplete");
  const form = parseTeamAddForm(html, teamPageUrl, "401", "501");
  expect(form?.command?.[0]).toBe("cmd[addUserFromAutoComplete]");
  expect(form?.fields).toContainEqual(["csrf_token", "ct"]);
  expect(
    findTeamAutocompleteUrl(html, teamPageUrl, "401", "502"),
  ).toBeUndefined();
});

test("member search returns candidates and enforces the minimum term length", async () => {
  const server = await addMemberUpstream();
  const result = await searchTeamMembers(session(), "401", "501", "lea");
  expect(result.candidates).toEqual([
    { login: "lea.fischer", label: "Fischer, Lea [lea.fischer]", id: "9004" },
  ]);
  expect(server.searches).toEqual(["lea"]);
  await expect(searchTeamMembers(session(), "401", "501", "ab")).rejects.toThrow(
    /at least 3 characters/,
  );
});

test("adding a member posts the picked login through the toolbar form and verifies growth", async () => {
  const server = await addMemberUpstream();
  const result = await addOwnTeamMember(session(), "401", "501", "lea.fischer");
  expect(result.added).toBe(true);
  expect(server.posts).toHaveLength(1);
  expect(server.posts[0].get("user_login")).toBe("lea.fischer");
  expect(server.posts[0].get("csrf_token")).toBe("ct");
  expect(server.members.map((m) => m.id)).toContain("9004");
});

test("adding without an offered toolbar form posts nothing", async () => {
  const server = await addMemberUpstream({ withToolbar: false });
  await expect(
    addOwnTeamMember(session(), "401", "501", "lea.fischer"),
  ).rejects.toThrow(/not offering member addition/);
  expect(server.posts).toEqual([]);
});

test("member addition is blocked by read-only mode before upstream", async () => {
  const server = await addMemberUpstream();
  await expect(
    addOwnTeamMember(session(true), "401", "501", "lea.fischer"),
  ).rejects.toThrow(/read-only/i);
  expect(server.calls).toBe(0);
});

test("search without an autocomplete endpoint is reported, not guessed", async () => {
  await addMemberUpstream({ withToolbar: false });
  await expect(
    searchTeamMembers(session(), "401", "501", "lea"),
  ).rejects.toThrow(/not offering member search/);
});