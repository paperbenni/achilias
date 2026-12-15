import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { parseUnitDeleteForm } from "../src/lib/ilias/exercise-parser";
import { deleteExerciseUnit } from "../src/lib/ilias/exercise";
import type { Session } from "../src/lib/ilias/session";

const base = "https://ilias.uni-freiburg.de/";
const rootUrl =
  base + "ilias.php?ref_id=401&cmdClass=ilObjExerciseGUI&cmd=showOverview";
const catalogUrl =
  base +
  "ilias.php?ref_id=401&cmdClass=ilExAssignmentEditorGUI&cmdNode=5:9&cmd=listAssignments";
const fixture = (name: string) =>
  readFile(new URL(`./fixtures/exercise-editor-${name}.html`, import.meta.url), "utf8");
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

async function editorUpstream(
  opts: { confirmMissing?: boolean; stillThere?: boolean; confirmRenamed?: boolean } = {},
) {
  const root = await fixture("root");
  const catalog = await fixture("catalog");
  const catalogDeleted = await fixture("catalog-deleted");
  const confirm = (await fixture("delete-confirm")).replace(
    opts.confirmRenamed ? "Übung 01 — Algorithms" : "Übung 01 — Algorithms",
    opts.confirmRenamed ? "Anderer Titel" : "Übung 01 — Algorithms",
  );
  const state = {
    posts: [] as { label: string; body: URLSearchParams }[],
    deleted: false,
    gets: 0,
  };
  upstreamTransport.fetch = mock(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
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
        if (body.has("cmd[confirmAssignmentsDeletion]")) {
          state.posts.push({ label: "confirm", body });
          return new Response(opts.confirmMissing ? catalog : confirm, {
            headers: { "content-type": "text/html" },
          });
        }
        if (body.has("cmd[deleteAssignments]")) {
          state.posts.push({ label: "delete", body });
          state.deleted = true;
          return new Response(null, {
            status: 302,
            headers: { location: catalogUrl },
          });
        }
        throw new Error(`Unexpected POST ${target.href}`);
      }
      state.gets++;
      if (cmd === "listAssignments")
        return new Response(
          state.deleted && !opts.stillThere ? catalogDeleted : catalog,
          { headers: { "content-type": "text/html" } },
        );
      return new Response(root, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return state;
}

test("unit deletion posts confirm then delete for exactly the chosen unit and verifies removal", async () => {
  const server = await editorUpstream();
  const result = await deleteExerciseUnit(session(), "401", "501");
  expect(result.deleted).toBe(true);
  expect(server.posts.map((post) => post.label)).toEqual(["confirm", "delete"]);
  for (const post of server.posts)
    expect(post.body.getAll("id[]")).toEqual(["501"]);
});

test("unit deletion is blocked by read-only mode before any upstream request", async () => {
  const server = await editorUpstream();
  await expect(deleteExerciseUnit(session(true), "401", "501")).rejects.toThrow(
    /read-only/i,
  );
  expect(server.posts).toEqual([]);
  expect(server.gets).toBe(0);
});

test("missing final confirmation stops after the harmless confirm step", async () => {
  const server = await editorUpstream({ confirmMissing: true });
  await expect(deleteExerciseUnit(session(), "401", "501")).rejects.toThrow(
    /final deletion confirmation/,
  );
  expect(server.posts.map((post) => post.label)).toEqual(["confirm"]);
});

test("a renamed confirmation aborts before the delete POST", async () => {
  const server = await editorUpstream({ confirmRenamed: true });
  await expect(deleteExerciseUnit(session(), "401", "501")).rejects.toThrow(
    /did not name this unit/,
  );
  expect(server.posts.map((post) => post.label)).toEqual(["confirm"]);
});

test("a unit still listed after delete is reported unconfirmed, posted exactly once", async () => {
  const server = await editorUpstream({ stillThere: true });
  await expect(deleteExerciseUnit(session(), "401", "501")).rejects.toThrow(
    /not confirmed/,
  );
  expect(server.posts.map((post) => post.label)).toEqual(["confirm", "delete"]);
});

test("deleting a unit the catalog did not offer makes no POST", async () => {
  const server = await editorUpstream();
  await expect(deleteExerciseUnit(session(), "401", "999")).rejects.toThrow(
    /not offered this exercise unit/,
  );
  expect(server.posts).toEqual([]);
});

test("unit delete recognition rejects another exercise's form and wrong stage", async () => {
  const catalog = await fixture("catalog");
  const wrongRef = catalog.replace("ref_id=401&amp;", "ref_id=999&amp;");
  expect(
    parseUnitDeleteForm(wrongRef, catalogUrl, "401", "501", "confirm"),
  ).toBeNull();
  expect(
    parseUnitDeleteForm(catalog, catalogUrl, "401", "501", "delete"),
  ).toBeNull();
  const parsed = parseUnitDeleteForm(catalog, catalogUrl, "401", "501", "confirm");
  expect(parsed?.command).toEqual(["cmd[confirmAssignmentsDeletion]", "Delete"]);
  expect(parsed?.fields.some(([name]) => name === "id[]")).toBe(false);
});