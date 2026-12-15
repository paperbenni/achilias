import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  parsePeerReviewItemForm,
  parsePeerReviewPeers,
} from "../src/lib/ilias/exercise-parser";
import { savePeerReview } from "../src/lib/ilias/exercise";
import { FREIBURG } from "../src/lib/ilias/config";
import type { Session } from "../src/lib/ilias/session";

const base = FREIBURG;
const rootUrl =
  base + "ilias.php?ref_id=401&cmdClass=ilObjExerciseGUI&cmd=showOverview";
const itemUrl =
  base +
  "ilias.php?ref_id=401&cmdClass=ilExPeerReviewGUI&cmdNode=7:21:77&cmd=editPeerReviewItem&ass_id=501&peer_id=9002";
const fixture = (name: string) =>
  readFile(new URL(`./fixtures/exercise-${name}.html`, import.meta.url), "utf8");
const originalFetch = upstreamTransport.fetch;
afterEach(() => {
  upstreamTransport.fetch = originalFetch;
});
const session = (readOnly = false): Session => ({
  readOnly,
  id: "66666666-6666-6666-6666-666666666666",
  instance: base,
  createdAt: Date.now(),
  status: "connected",
});

function itemFormHtml(state: { text: string; bool12: string; bool13: string }) {
  return `<!doctype html><html><body><a href="logout.php">Logout</a>
<form method="post" action="ilias.php?ref_id=401&amp;cmdClass=ilExPeerReviewGUI&amp;cmdNode=7:21:77&amp;cmd=updatePeerReview&amp;ass_id=501&amp;peer_id=9002">
<input type="hidden" name="csrf_token" value="peer-token">
<div class="form-group row"><label class="control-label">Feedback Recipient</label><div class="col-sm-8"><div class="form-control-static">Maya Chen</div></div></div>
<div class="form-group row"><label class="control-label" for="prccc_text_11">Clarity of the explanation</label><div class="col-sm-8"><textarea id="prccc_text_11" name="prccc_text_11" rows="10">${state.text}</textarea></div></div>
<div class="form-group row"><label class="control-label" for="prccc_bool_12">Requirements met</label><div class="col-sm-8"><select id="prccc_bool_12" name="prccc_bool_12"><option value="">Please select</option><option value="1"${state.bool12 === "1" ? " selected" : ""}>Yes</option><option value="-1"${state.bool12 === "-1" ? " selected" : ""}>No</option></select></div></div>
<div class="form-group row"><label class="control-label">Images included</label><div class="col-sm-8"><input type="checkbox" name="prccc_bool_13" value="1"${state.bool13 === "1" ? " checked" : ""}></div></div>
<button type="submit" name="cmd[updatePeerReview]" value="Save">Save</button>
</form></body></html>`;
}

async function peerUpstream(
  opts: { persist?: boolean; rating?: boolean } = {},
) {
  const root = await fixture("learner-root");
  const presentation = await fixture("learner-presentation-peer");
  const list = await fixture("peer-give-list");
  const state = {
    calls: 0,
    posts: [] as URLSearchParams[],
    values: {
      text: "Clear structure, but the base case needs an example.",
      bool12: "1",
      bool13: "1",
    },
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
        if (cmd !== "updatepeerreview")
          throw new Error(`Unexpected POST ${target.href}`);
        const body = new URLSearchParams(
          typeof init.body === "string" ? init.body : "",
        );
        state.posts.push(body);
        if (opts.persist !== false) {
          state.values = {
            text: body.get("prccc_text_11") || "",
            bool12: body.get("prccc_bool_12") || "",
            bool13: body.has("prccc_bool_13") ? "1" : "",
          };
        }
        return new Response(null, {
          status: 302,
          headers: { location: itemUrl },
        });
      }
      const html =
        cmdClass === "ilAssignmentPresentationGUI"
          ? presentation
          : cmd === "editpeerreview"
            ? list
            : cmd === "editpeerreviewitem"
              ? opts.rating
                ? itemFormHtml(state.values).replace(
                    "</form>",
                    '<div class="crit_widget"></div></form>',
                  )
                : itemFormHtml(state.values)
              : root;
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return state;
}

test("peer list parser reads recipients, validity, and validated edit links", async () => {
  const peers = parsePeerReviewPeers(
    await fixture("peer-give-list"),
    itemUrl,
    "401",
    "501",
  );
  expect(peers.map((p) => [p.peerId, p.title, p.valid])).toEqual([
    ["9002", "Maya Chen", false],
    ["9003", "Jonas Becker", true],
  ]);
  expect(peers[0].editUrl).toContain("cmd=editPeerReviewItem");
});

test("item form parser recognises text, select, and checkbox criteria", async () => {
  const parsed = parsePeerReviewItemForm(
    await fixture("peer-item-form"),
    itemUrl,
    "401",
    "501",
    "9002",
  );
  expect(parsed.supported).toBe(true);
  expect(parsed.recipient).toBe("Maya Chen");
  expect(parsed.fields.map((f) => [f.name, f.kind, f.value])).toEqual([
    ["prccc_text_11", "text", "Clear structure, but the base case needs an example."],
    ["prccc_bool_12", "select", "1"],
    ["prccc_bool_13", "checkbox", "1"],
  ]);
});

test("saving a peer review posts recognised fields and verifies by re-reading", async () => {
  const server = await peerUpstream();
  const result = await savePeerReview(session(), "401", "501", "9002", {
    prccc_text_11: "Updated feedback text.",
    prccc_bool_12: "-1",
    prccc_bool_13: "",
  });
  expect(result.saved).toBe(true);
  expect(server.posts).toHaveLength(1);
  const body = server.posts[0];
  expect(body.get("prccc_text_11")).toBe("Updated feedback text.");
  expect(body.get("prccc_bool_12")).toBe("-1");
  expect(body.has("prccc_bool_13")).toBe(false);
  expect(body.get("csrf_token")).toBe("peer-token");
});

test("rating criteria fail closed before posting", async () => {
  const server = await peerUpstream({ rating: true });
  await expect(
    savePeerReview(session(), "401", "501", "9002", { prccc_text_11: "x" }),
  ).rejects.toThrow(/rating or file criteria/);
  expect(server.posts).toEqual([]);
});

test("unpersisted values are reported unconfirmed with exactly one POST", async () => {
  const server = await peerUpstream({ persist: false });
  await expect(
    savePeerReview(session(), "401", "501", "9002", {
      prccc_text_11: "Updated feedback text.",
    }),
  ).rejects.toThrow(/not confirmed/);
  expect(server.posts).toHaveLength(1);
});

test("peer review saving is blocked by read-only mode before upstream", async () => {
  const server = await peerUpstream();
  await expect(
    savePeerReview(session(true), "401", "501", "9002", { prccc_text_11: "x" }),
  ).rejects.toThrow(/read-only/i);
  expect(server.calls).toBe(0);
});

test("unknown peer makes no POST", async () => {
  const server = await peerUpstream();
  await expect(
    savePeerReview(session(), "401", "501", "9999", { prccc_text_11: "x" }),
  ).rejects.toThrow(/not offered a peer review/);
  expect(server.posts).toEqual([]);
});