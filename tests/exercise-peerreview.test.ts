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

function ratingWidget(rating: string) {
  const stars = [1, 2, 3, 4, 5]
    .map((n) => {
      const on = Number(rating) >= n;
      return `<li class="il-rating-star"><a href="#" onclick="il.ExcPeerReview.saveCrit(this, 9002, '21', ${n})"><img class="ilRatingIcon" src="icon_rate_${on ? "on" : "off"}.svg"></a></li>`;
    })
    .join("");
  return `<div class="crit_widget" data-crit-id="21"><ul class="il-rating-stars">${stars}</ul></div>`;
}
function itemFormHtml(state: { text: string; bool12: string; bool13: string; rating: string; fileExisting: string[] }, opts: { fileCriteria?: boolean } = {}) {
  return `<!doctype html><html><body><a href="logout.php">Logout</a>
<form method="post" action="ilias.php?ref_id=401&amp;cmdClass=ilExPeerReviewGUI&amp;cmdNode=7:21:77&amp;cmd=updatePeerReview&amp;ass_id=501&amp;peer_id=9002">
<input type="hidden" name="csrf_token" value="peer-token">
<div class="form-group row"><label class="control-label">Feedback Recipient</label><div class="col-sm-8"><div class="form-control-static">Maya Chen</div></div></div>
<div class="form-group row"><label class="control-label" for="prccc_text_11">Clarity of the explanation</label><div class="col-sm-8"><textarea id="prccc_text_11" name="prccc_text_11" rows="10">${state.text}</textarea></div></div>
<div class="form-group row"><label class="control-label" for="prccc_bool_12">Requirements met</label><div class="col-sm-8"><select id="prccc_bool_12" name="prccc_bool_12"><option value="">Please select</option><option value="1"${state.bool12 === "1" ? " selected" : ""}>Yes</option><option value="-1"${state.bool12 === "-1" ? " selected" : ""}>No</option></select></div></div>
<div class="form-group row"><label class="control-label">Images included</label><div class="col-sm-8"><input type="checkbox" name="prccc_bool_13" value="1"${state.bool13 === "1" ? " checked" : ""}></div></div>
<div class="form-group row"><label class="control-label">Overall impression</label><div class="col-sm-8">${ratingWidget(state.rating)}</div></div>
${opts.fileCriteria ? `<div class="form-group row"><label class="control-label">Work file</label><div class="col-sm-8">${state.fileExisting.length ? `<div style="margin-bottom:3px"><span class="subtitle">${state.fileExisting.join("<br />")}</span></div>` : ""}<input type="file" name="prccc_file_31">${state.fileExisting.length ? '<input type="checkbox" name="prccc_file_31_delete" value="1"> <label>Delete existing file</label>' : ""}</div></div>` : ""}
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
      rating: "3",
      fileExisting: ["draft-notes.pdf"],
    },
    lastUpload: null as { name: string; deleteFlag: boolean } | null,
    ajaxPosts: [] as URLSearchParams[],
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
        if (cmd === "updatecritajax") {
          const body = new URLSearchParams(
            typeof init.body === "string" ? init.body : "",
          );
          state.ajaxPosts.push(body);
          if (opts.persist !== false)
            state.values.rating = body.get("value") || state.values.rating;
          return new Response(ratingWidget(state.values.rating), {
            headers: { "content-type": "text/html" },
          });
        }
        if (cmd !== "updatepeerreview")
          throw new Error(`Unexpected POST ${target.href}`);
        const rawBody = init.body as FormData | string;
        const isFormData = rawBody instanceof FormData;
        const textOf = (name: string) =>
          isFormData
            ? String((rawBody as FormData).get(name) || "")
            : new URLSearchParams(String(rawBody || "")).get(name) || "";
        const hasField = (name: string) =>
          isFormData
            ? (rawBody as FormData).has(name)
            : new URLSearchParams(String(rawBody || "")).has(name);
        const fileEntry = isFormData
          ? ((rawBody as FormData).get("prccc_file_31") as File | null)
          : null;
        const deleteFlag = textOf("prccc_file_31_delete") === "1";
        const captured = new URLSearchParams();
        if (isFormData) {
          for (const [k, v] of (rawBody as FormData).entries())
            if (typeof v === "string") captured.append(k, v);
        } else {
          for (const [k, v] of new URLSearchParams(String(rawBody || "")))
            captured.append(k, v);
        }
        state.posts.push(captured);
        if (fileEntry || deleteFlag)
          state.lastUpload = {
            name: fileEntry?.name || "",
            deleteFlag,
          };
        if (opts.persist !== false) {
          state.values = {
            ...state.values,
            text: textOf("prccc_text_11"),
            bool12: textOf("prccc_bool_12"),
            bool13: hasField("prccc_bool_13") ? "1" : "",
          };
          if (deleteFlag) state.values.fileExisting = [];
          if (fileEntry?.name)
            state.values.fileExisting = [
              ...state.values.fileExisting,
              fileEntry.name,
            ];
        }
        return new Response(null, {
          status: 302,
          headers: { location: itemUrl },
        });
      }
      const ajaxScript = `<script>il.ExcPeerReview.setAjax('ilias.php?ref_id=401&cmdClass=ilExPeerReviewGUI&cmdNode=7:21:77&cmd=updateCritAjax&cmdMode=asynch&ass_id=501');</script>`;
      const html =
        cmdClass === "ilAssignmentPresentationGUI"
          ? presentation
          : cmd === "editpeerreview"
            ? list
            : cmd === "editpeerreviewitem"
              ? opts.rating
                ? itemFormHtml(state.values, { fileCriteria: true })
                : itemFormHtml(state.values)
              : root;
      return new Response(
        cmd === "editpeerreviewitem" ? html + ajaxScript : html,
        { headers: { "content-type": "text/html" } },
      );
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
  const withRating = parsePeerReviewItemForm(
    itemFormHtml({ text: "t", bool12: "1", bool13: "", rating: "4", fileExisting: [] }) +
      `<script>il.ExcPeerReview.setAjax('ilias.php?ref_id=401&cmdClass=ilExPeerReviewGUI&cmdNode=7:21:77&cmd=updateCritAjax&cmdMode=asynch&ass_id=501');</script>`,
    itemUrl,
    "401",
    "501",
    "9002",
  );
  expect(withRating.supported).toBe(true);
  expect(withRating.ratingAjaxUrl).toContain("cmd=updateCritAjax");
  expect(
    withRating.fields.find((f) => f.kind === "rating"),
  ).toMatchObject({ name: "prccc_rating_21", critId: "21", value: "4" });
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

test("rating criteria save via the recognised AJAX endpoint before the form", async () => {
  const server = await peerUpstream();
  const result = await savePeerReview(session(), "401", "501", "9002", {
    prccc_rating_21: "5",
  });
  expect(result.saved).toBe(true);
  expect(server.ajaxPosts).toHaveLength(1);
  expect(server.ajaxPosts[0].get("peer_id")).toBe("9002");
  expect(server.ajaxPosts[0].get("crit_id")).toBe("21");
  expect(server.ajaxPosts[0].get("value")).toBe("5");
  expect(server.posts).toHaveLength(1);
  expect(server.posts[0].has("prccc_rating_21")).toBe(false);
});

test("file criteria upload via multipart and verify the new file", async () => {
  const server = await peerUpstream({ rating: true });
  const result = await savePeerReview(
    session(),
    "401",
    "501",
    "9002",
    { prccc_text_11: "With attachment." },
    [
      {
        field: "prccc_file_31",
        name: "final-notes.pdf",
        type: "application/pdf",
        data: new Uint8Array([37, 80, 68, 70]),
      },
    ],
  );
  expect(result.saved).toBe(true);
  expect(server.lastUpload).toEqual({ name: "final-notes.pdf", deleteFlag: false });
  expect(server.posts[0].get("prccc_text_11")).toBe("With attachment.");
});

test("deleting the existing peer file verifies it is gone", async () => {
  const server = await peerUpstream({ rating: true });
  const result = await savePeerReview(
    session(),
    "401",
    "501",
    "9002",
    {},
    [],
    ["prccc_file_31"],
  );
  expect(result.saved).toBe(true);
  expect(server.lastUpload).toEqual({ name: "", deleteFlag: true });
});

test("unknown file field is rejected before posting", async () => {
  const server = await peerUpstream({ rating: true });
  await expect(
    savePeerReview(session(), "401", "501", "9002", {}, [
      { field: "prccc_file_99", name: "x.pdf", data: new Uint8Array([1]) },
    ]),
  ).rejects.toThrow(/Unknown peer-review file field/);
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