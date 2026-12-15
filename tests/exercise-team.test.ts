import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { parseTeamRemoveForm } from "../src/lib/ilias/exercise-parser";
import {
  createOwnTeam,
  deleteOwnTeam,
  removeOwnTeamMember,
} from "../src/lib/ilias/exercise";
import { FREIBURG } from "../src/lib/ilias/config";
import type { Session } from "../src/lib/ilias/session";

const base = FREIBURG;
const rootUrl =
  base + "ilias.php?ref_id=401&cmdClass=ilObjExerciseGUI&cmd=showOverview";
const teamUrl =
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
  id: "77777777-7777-7777-7777-777777777777",
  instance: base,
  createdAt: Date.now(),
  status: "connected",
});

type Member = { id: string; name: string };

function teamPageHtml(members: Member[], withForm = true) {
  const rows = members
    .map(
      (m) =>
        `<tr><td><input type="checkbox" name="id[]" value="${m.id}"></td><td>${m.name}</td></tr>`,
    )
    .join("");
  const table = `<table><thead><tr><th></th><th>Name</th></tr></thead><tbody>${rows}</tbody></table>`;
  if (!withForm)
    return `<!doctype html><html><body><a href="logout.php">Logout</a>${table}</body></html>`;
  return `<!doctype html><html><body><a href="logout.php">Logout</a>
<form method="post" action="ilias.php?ref_id=401&amp;cmdClass=ilExSubmissionTeamGUI&amp;cmdNode=7:21:77&amp;cmd=submissionScreenTeam&amp;ass_id=501">
${table}
<input type="submit" name="cmd[confirmRemoveTeamMember]" value="Remove">
</form></body></html>`;
}

function confirmHtml(ids: string[]) {
  const items = ids
    .map((id) => `<input type="hidden" name="id[]" value="${id}">`)
    .join("");
  return `<!doctype html><html><body><a href="logout.php">Logout</a>
<form method="post" action="ilias.php?ref_id=401&amp;cmdClass=ilExSubmissionTeamGUI&amp;cmdNode=7:21:77&amp;cmd=confirmRemoveTeamMember&amp;ass_id=501">
${items}
<input type="submit" name="cmd[removeTeamMember]" value="Remove">
</form></body></html>`;
}

async function teamUpstream(
  opts: {
    adopt?: boolean;
    noForm?: boolean;
    startCreated?: boolean;
    startMembers?: Member[];
    presentation?: "create" | "team" | "teamDelete";
  } = {},
) {
  const root = await fixture("root");
  const presCreate = await fixture("presentation-create");
  const presTeam = await fixture("presentation-team");
  const presTeamDelete = await fixture("presentation-team-delete");
  const state = {
    calls: 0,
    posts: [] as { label: string; body: URLSearchParams }[],
    gets: [] as string[],
    created: opts.startCreated ?? false,
    members: (opts.startMembers || [
      { id: "9001", name: "Alex Example" },
      { id: "9002", name: "Maya Chen" },
    ]) as Member[],
  };
  const presentationHtml = () => {
    if (state.members.length === 0) return presCreate;
    if (opts.presentation === "teamDelete") return presTeamDelete;
    if (state.created || opts.presentation === "team") return presTeam;
    return presCreate;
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
        if (body.has("cmd[confirmRemoveTeamMember]")) {
          state.posts.push({ label: "confirm", body });
          return new Response(confirmHtml(body.getAll("id[]")), {
            headers: { "content-type": "text/html" },
          });
        }
        if (body.has("cmd[removeTeamMember]")) {
          state.posts.push({ label: "remove", body });
          const ids = body.getAll("id[]");
          state.members = state.members.filter((m) => !ids.includes(m.id));
          return new Response(null, {
            status: 302,
            headers: { location: teamUrl },
          });
        }
        throw new Error(`Unexpected POST ${target.href}`);
      }
      state.gets.push(target.href);
      if (cmd === "createteam") {
        if (opts.adopt)
          return new Response(
            `<html><body><a href="logout.php">Logout</a><form method="post" action="ilias.php?ref_id=401&amp;cmd=createAdoptedTeam"><select name="ass_adpt"></select></form></body></html>`,
            { headers: { "content-type": "text/html" } },
          );
        state.created = true;
        state.members = [{ id: "9001", name: "Alex Example" }];
        return new Response(null, {
          status: 302,
          headers: { location: rootUrl },
        });
      }
      if (cmd === "confirmdeleteteam")
        return new Response(
          confirmHtml(state.members.map((m) => m.id)),
          { headers: { "content-type": "text/html" } },
        );
      const html =
        cmdClass === "ilAssignmentPresentationGUI"
          ? presentationHtml()
          : cmd === "submissionscreenteam"
            ? teamPageHtml(state.members, opts.noForm !== true)
            : cmd === "submissionscreen"
              ? await fixture("submission")
              : root;
      void presTeam;
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return state;
}

test("team remove form recognition is scoped to this unit's team page", async () => {
  const html = teamPageHtml([
    { id: "9001", name: "Alex Example" },
    { id: "9002", name: "Maya Chen" },
  ]);
  const parsed = parseTeamRemoveForm(html, teamUrl, "401", "501", "confirm");
  expect(parsed?.memberIdsInForm).toEqual(["9001", "9002"]);
  expect(parsed?.form.command?.[0]).toBe("cmd[confirmRemoveTeamMember]");
  expect(
    parseTeamRemoveForm(html, teamUrl, "401", "502", "confirm"),
  ).toBeNull();
});

test("creating a team follows the recognised link and verifies membership", async () => {
  const server = await teamUpstream();
  const result = await createOwnTeam(session(), "401", "501");
  expect(result.created).toBe(true);
  expect(server.gets.some((g) => g.includes("cmd=createTeam"))).toBe(true);
  expect(server.posts).toEqual([]);
});

test("adoptable teams are reported unsupported instead of creating", async () => {
  const server = await teamUpstream({ adopt: true });
  await expect(createOwnTeam(session(), "401", "501")).rejects.toThrow(
    /adopting an existing team/,
  );
  expect(server.created).toBe(false);
});

test("removing a member goes through both confirmation stages and verifies", async () => {
  const server = await teamUpstream({ presentation: "team" });
  const result = await removeOwnTeamMember(session(), "401", "501", "9002");
  expect(result.removed).toBe(true);
  expect(server.posts.map((p) => p.label)).toEqual(["confirm", "remove"]);
  for (const post of server.posts)
    expect(post.body.getAll("id[]")).toEqual(["9002"]);
  expect(server.members.map((m) => m.id)).toEqual(["9001"]);
});

test("removal without an offered form posts nothing", async () => {
  const server = await teamUpstream({ noForm: true, presentation: "team" });
  await expect(
    removeOwnTeamMember(session(), "401", "501", "9002"),
  ).rejects.toThrow(/not offering member removal/);
  expect(server.posts).toEqual([]);
});

test("deleting the whole team removes every member through the confirmation", async () => {
  const server = await teamUpstream({
    presentation: "teamDelete",
    startMembers: [
      { id: "9001", name: "Alex Example" },
      { id: "9002", name: "Maya Chen" },
    ],
  });
  const result = await deleteOwnTeam(session(), "401", "501");
  expect(result.deleted).toBe(true);
  expect(server.posts.map((p) => p.label)).toEqual(["remove"]);
  expect(server.posts[0].body.getAll("id[]").sort()).toEqual(["9001", "9002"]);
  expect(server.members).toEqual([]);
});

test("team changes are blocked by read-only mode before any upstream call", async () => {
  const server = await teamUpstream();
  await expect(createOwnTeam(session(true), "401", "501")).rejects.toThrow(/read-only/i);
  await expect(
    removeOwnTeamMember(session(true), "401", "501", "9002"),
  ).rejects.toThrow(/read-only/i);
  await expect(deleteOwnTeam(session(true), "401", "501")).rejects.toThrow(/read-only/i);
  expect(server.calls).toBe(0);
});