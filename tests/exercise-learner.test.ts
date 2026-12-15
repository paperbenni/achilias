import { upstreamTransport } from "../src/lib/ilias/upstream-transport";
import { afterEach, expect, mock, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  exerciseChainCommand,
  parseOwnPresentation,
  parseOwnSubmissionScreen,
  parseOwnUploadForm,
} from "../src/lib/ilias/exercise-parser";
import {
  getOwnSubmissionDownload,
  submitOwnSubmission,
} from "../src/lib/ilias/exercise";
import type { Session } from "../src/lib/ilias/session";
const base = "https://ilias.uni-freiburg.de/";
const rootUrl =
  base + "ilias.php?ref_id=401&cmdClass=ilObjExerciseGUI&cmd=showOverview";
const screenUrl =
  base +
  "ilias.php?ref_id=401&cmdClass=ilExSubmissionFileGUI&cmdNode=7:21:33&cmd=submissionScreen&ass_id=501";
const fixture = (name: string) =>
  readFile(new URL(`./fixtures/exercise-learner-${name}.html`, import.meta.url), "utf8");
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
const CLASSES = [
  "ilAssignmentPresentationGUI",
  "ilExSubmissionGUI",
  "ilExSubmissionFileGUI",
];
test("chain validator accepts the cmdNode encoding and the repeated-cmdClass encoding, rejects wrong order, wrong ref and duplicates", () => {
  expect(
    exerciseChainCommand(
      screenUrl,
      CLASSES,
      ["submissionscreen"],
      "401",
      "501",
    ),
  ).toBe(true);
  expect(
    exerciseChainCommand(
      base +
        "ilias.php?ref_id=401&cmdClass=ilAssignmentPresentationGUI&cmdClass=ilExSubmissionGUI&cmdClass=ilExSubmissionFileGUI&cmd=submissionScreen&ass_id=501",
      CLASSES,
      ["submissionscreen"],
      "401",
      "501",
    ),
  ).toBe(true);
  expect(
    exerciseChainCommand(
      base +
        "ilias.php?ref_id=401&cmdClass=ilExSubmissionGUI&cmdClass=ilAssignmentPresentationGUI&cmdClass=ilExSubmissionFileGUI&cmd=submissionScreen&ass_id=501",
      CLASSES,
      ["submissionscreen"],
      "401",
      "501",
    ),
  ).toBe(false);
  expect(
    exerciseChainCommand(
      screenUrl.replace("ref_id=401", "ref_id=999"),
      CLASSES,
      ["submissionscreen"],
      "401",
      "501",
    ),
  ).toBe(false);
  expect(
    exerciseChainCommand(
      screenUrl.replace("ass_id=501", "ass_id=502"),
      CLASSES,
      ["submissionscreen"],
      "401",
      "501",
    ),
  ).toBe(false);
  expect(
    exerciseChainCommand(
      screenUrl + "&cmd=download",
      CLASSES,
      ["submissionscreen"],
      "401",
      "501",
    ),
  ).toBe(false);
  // No cmdNode token for a multi-class chain in the single-cmdClass encoding.
  expect(
    exerciseChainCommand(
      base +
        "ilias.php?ref_id=401&cmdClass=ilExSubmissionFileGUI&cmd=submissionScreen&ass_id=501",
      CLASSES,
      ["submissionscreen"],
      "401",
      "501",
    ),
  ).toBe(false);
});
test("submission screen parser keeps delivered files with validated downloads and the uploadForm link", async () => {
  const parsed = parseOwnSubmissionScreen(
    await fixture("submission"),
    rootUrl,
    "401",
    "501",
  );
  expect(parsed.recognized).toBe(true);
  expect(parsed.files.map((file) => [file.id, file.title, file.date])).toEqual([
    ["801", "algorithms-exercises.pdf", "08. Nov 2026, 14:32"],
    ["802", "proof-notes.txt", "08. Nov 2026, 14:35"],
  ]);
  expect(parsed.files[0].downloadUrl).toContain("cmd=download");
  expect(parsed.files[0].downloadUrl).toContain("delivered=801");
  expect(parsed.uploadFormUrl).toContain("cmd=uploadForm");
  const tampered = (await fixture("submission"))
    .replace("delivered=801", "delivered=802")
    .replace("ass_id=501&delivered=802", "ass_id=502&delivered=802");
  const parsedTampered = parseOwnSubmissionScreen(
    tampered,
    rootUrl,
    "401",
    "501",
  );
  expect(parsedTampered.files[0].downloadUrl).toBeUndefined();
});
test("upload form parser reads Dropzone init limits and rejects chunked, disabled, wrong-identifier and wrong-chain variants", async () => {
  const html = await fixture("upload");
  const parsed = parseOwnUploadForm(html, rootUrl, "401", "501");
  expect(parsed).not.toBeNull();
  expect(parsed!.deliverField).toBe("props[deliver][input_0][]");
  expect(parsed!.maxFiles).toBe(18);
  expect(parsed!.maxFileSize).toBe(33554432);
  expect(parsed!.uploadUrl).toContain("cmdClass=ilRepoStandardUploadHandlerGUI");
  expect(parsed!.uploadUrl).toContain("cmd=upload");
  expect(parsed!.form.fields).toEqual([["csrf_token", "fresh-upload-token"]]);
  // chunked = true (second-to-last init argument)
  expect(
    parseOwnUploadForm(
      html.replace(", false, 2097152)", ", true, 2097152)"),
      rootUrl,
      "401",
      "501",
    ),
  ).toBeNull();
  // identifier parameter must be exactly filename
  expect(
    parseOwnUploadForm(
      html.replace("'filename', 0", "'mep_id', 0"),
      rootUrl,
      "401",
      "501",
    ),
  ).toBeNull();
  // disabled input
  expect(
    parseOwnUploadForm(
      html.replace(", false, {", ", true, {"),
      rootUrl,
      "401",
      "501",
    ),
  ).toBeNull();
  // wrong ref in the upload handler URL
  expect(
    parseOwnUploadForm(
      html.replace(/ref_id=401&cmdClass=ilRepoStandardUploadHandlerGUI/g, "ref_id=999&cmdClass=ilRepoStandardUploadHandlerGUI"),
      rootUrl,
      "401",
      "501",
    ),
  ).toBeNull();
  // wrong form action chain
  expect(
    parseOwnUploadForm(
      html.replace("cmd=addUpload", "cmd=deleteDelivered"),
      rootUrl,
      "401",
      "501",
    ),
  ).toBeNull();
  // missing dynamic deliver input
  expect(
    parseOwnUploadForm(
      html.replace('name="props[deliver][input_0][]"', 'name="other[]"'),
      rootUrl,
      "401",
      "501",
    ),
  ).toBeNull();
});
test("presentation parser finds the submission link, and the no-team property without an upload affordance", async () => {
  const withLink = parseOwnPresentation(
    await fixture("presentation"),
    rootUrl,
    "401",
    "501",
  );
  expect(withLink.submissionUrl).toContain("cmd=submissionScreen");
  expect(withLink.submittedTitles).toEqual([
    "algorithms-exercises.pdf",
    "proof-notes.txt",
  ]);
  const noTeam = parseOwnPresentation(
    await fixture("presentation-noteam"),
    rootUrl,
    "401",
    "502",
  );
  expect(noTeam.submissionUrl).toBeUndefined();
  expect(noTeam.submittedTitles).toEqual([]);
});
type FakeFile = { id: string; title: string; date: string };
async function learnerUpstream() {
  const [root, presentation, uploadTemplate] = await Promise.all([
    fixture("root"),
    fixture("presentation"),
    fixture("upload"),
  ]);
  const state = {
    files: [
      { id: "801", title: "algorithms-exercises.pdf", date: "08. Nov 2026, 14:32" },
      { id: "802", title: "proof-notes.txt", date: "08. Nov 2026, 14:35" },
    ] as FakeFile[],
    step1: "ok" as "ok" | "fail" | "redirect" | "garbage",
    step2: "ok" as "ok" | "fail",
    step1Calls: [] as { name: string; size: number; field: string }[],
    step2Calls: [] as URLSearchParams[],
    getCount: 0,
  };
  const screenHtml = () =>
    `<!doctype html><html><body><a href="logout.php">Logout</a><h1>Übung 01</h1>` +
    `<div><a href="${screenUrl.replace("cmd=submissionScreen", "cmd=uploadForm")}">Add file</a></div>` +
    `<table><thead><tr><th></th><th>Filename</th><th>Date</th><th>Action</th></tr></thead><tbody>` +
    state.files
      .map(
        (file) =>
          `<tr><td><input type="checkbox" id="deli_${file.id}" name="delivered[]" value="${file.id}"></td>` +
          `<td><label for="deli_${file.id}">${file.title}</label></td><td>${file.date}</td>` +
          `<td><a href="${screenUrl.replace("cmd=submissionScreen", `cmd=download&delivered=${file.id}`)}">Download</a></td></tr>`,
      )
      .join("") +
    `</tbody></table></body></html>`;
  const uploadHtml = () =>
    uploadTemplate.replace(", 18, 33554432,", `, ${20 - state.files.length}, 33554432,`);
  upstreamTransport.fetch = mock(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const target = new URL(String(input));
      if (target.pathname.endsWith("goto.php"))
        return new Response(null, {
          status: 302,
          headers: { location: rootUrl },
        });
      const cmd = target.searchParams.get("cmd") || "";
      const cmdClass = target.searchParams.get("cmdClass") || "";
      if (init?.method === "POST") {
        if (cmd === "upload" && cmdClass === "ilRepoStandardUploadHandlerGUI") {
          const body = init.body as FormData;
          const entry = body.get("file");
          if (!entry || typeof entry === "string")
            throw new Error("missing file part");
          state.step1Calls.push({
            name: entry.name,
            size: entry.size,
            field: "file",
          });
          if (state.step1 === "redirect")
            return new Response(null, {
              status: 302,
              headers: { location: screenUrl },
            });
          if (state.step1 === "garbage")
            return new Response("not json", {
              headers: { "content-type": "text/html" },
            });
          if (state.step1 === "fail")
            return new Response(
              JSON.stringify({ status: 0, message: "Rejected by handler" }),
              { headers: { "content-type": "application/json" } },
            );
          return new Response(
            JSON.stringify({ status: 1, filename: entry.name }),
            { headers: { "content-type": "application/json" } },
          );
        }
        if (cmd === "addUpload") {
          const fields = new URLSearchParams(
            typeof init.body === "string" ? init.body : "",
          );
          state.step2Calls.push(fields);
          if (state.step2 === "fail")
            return new Response(
              '<html><body><div class="ilFormAlert">Invalid file</div></body></html>',
              { headers: { "content-type": "text/html" } },
            );
          const title = fields.get("props[deliver][input_0][]") || "";
          state.files.push({
            id: String(900 + state.files.length),
            title,
            date: "09. Nov 2026, 18:00",
          });
          return new Response(null, {
            status: 302,
            headers: { location: screenUrl },
          });
        }
        throw new Error(`Unexpected POST ${target.href}`);
      }
      state.getCount++;
      if (cmdClass === "ilAssignmentPresentationGUI")
        return new Response(presentation, {
          headers: { "content-type": "text/html" },
        });
      if (cmd === "submissionScreen")
        return new Response(screenHtml(), {
          headers: { "content-type": "text/html" },
        });
      if (cmd === "uploadForm")
        return new Response(uploadHtml(), {
          headers: { "content-type": "text/html" },
        });
      return new Response(root, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return state;
}
const pdf = (name = "solution.pdf", size = 12) => ({
  name,
  type: "application/pdf",
  data: new Uint8Array(size).fill(7),
});
test("happy path stages via multipart, posts the returned filename to addUpload, and verifies by re-reading the submission screen", async () => {
  const server = await learnerUpstream();
  const result = await submitOwnSubmission(session(), "401", "501", [pdf()]);
  expect(result.outcomes).toEqual([
    { name: "solution.pdf", status: "confirmed", message: "Submitted to ILIAS." },
  ]);
  expect(server.step1Calls).toEqual([
    { name: "solution.pdf", size: 12, field: "file" },
  ]);
  expect(server.step2Calls).toHaveLength(1);
  expect(server.step2Calls[0].get("props[deliver][input_0][]")).toBe(
    "solution.pdf",
  );
  expect(server.step2Calls[0].get("csrf_token")).toBe("fresh-upload-token");
  expect(result.panel.files.map((file) => file.title)).toContain("solution.pdf");
  expect(result.panel.files.every((file) => !file.downloadUrl)).toBe(true);
});
test("multiple files upload sequentially and verify against the filename multiset", async () => {
  const server = await learnerUpstream();
  const result = await submitOwnSubmission(session(), "401", "501", [
    pdf("a.pdf", 3),
    pdf("a.pdf", 4),
    pdf("b.pdf", 5),
  ]);
  expect(result.outcomes.map((outcome) => outcome.status)).toEqual([
    "confirmed",
    "confirmed",
    "confirmed",
  ]);
  expect(server.step1Calls.map((call) => call.name)).toEqual([
    "a.pdf",
    "a.pdf",
    "b.pdf",
  ]);
  expect(server.step2Calls).toHaveLength(3);
});
test("step 1 status other than 1 fails the file and never reaches step 2", async () => {
  const server = await learnerUpstream();
  server.step1 = "fail";
  const result = await submitOwnSubmission(session(), "401", "501", [pdf()]);
  expect(result.outcomes[0].status).toBe("failed");
  expect(result.outcomes[0].message).toContain("Rejected by handler");
  expect(server.step1Calls).toHaveLength(1);
  expect(server.step2Calls).toHaveLength(0);
});
test("a redirect or garbage reply at step 1 is unverified, halts the batch and is never retried", async () => {
  for (const mode of ["redirect", "garbage"] as const) {
    const server = await learnerUpstream();
    server.step1 = mode;
    const result = await submitOwnSubmission(session(), "401", "501", [
      pdf("one.pdf"),
      pdf("two.pdf"),
    ]);
    expect(result.outcomes.map((outcome) => outcome.status)).toEqual([
      "unverified",
      "skipped",
    ]);
    expect(server.step1Calls).toHaveLength(1);
    expect(server.step2Calls).toHaveLength(0);
  }
});
test("step 1 ok plus a rejected step 2 is reported as saved but unconfirmed", async () => {
  const server = await learnerUpstream();
  server.step2 = "fail";
  const result = await submitOwnSubmission(session(), "401", "501", [pdf()]);
  expect(result.outcomes[0].status).toBe("unconfirmed");
  expect(result.outcomes[0].message).toContain("Check ILIAS");
  expect(server.step1Calls).toHaveLength(1);
  expect(server.step2Calls).toHaveLength(1);
});
test("read-only preference, empty files, path names and oversize files are rejected before any upload dispatch", async () => {
  const server = await learnerUpstream();
  await expect(
    submitOwnSubmission(session(true), "401", "501", [pdf()]),
  ).rejects.toMatchObject({ status: 403 });
  expect(server.step1Calls).toHaveLength(0);
  await expect(
    submitOwnSubmission(session(), "401", "501", [
      { name: "empty.pdf", data: new Uint8Array(0) },
    ]),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    submitOwnSubmission(session(), "401", "501", [
      { name: "../evil.pdf", data: new Uint8Array(3) },
    ]),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    submitOwnSubmission(session(), "401", "501", [
      { name: "big.pdf", data: new Uint8Array(33554432 + 1) },
    ]),
  ).rejects.toMatchObject({ status: 413 });
  expect(server.step1Calls).toHaveLength(0);
  expect(server.step2Calls).toHaveLength(0);
});
test("own-file downloads are rediscovered from the fresh table and unknown ids are refused", async () => {
  const server = await learnerUpstream();
  void server;
  const found = await getOwnSubmissionDownload(session(), "401", "501", "801");
  expect(found.title).toBe("algorithms-exercises.pdf");
  expect(found.url).toContain("delivered=801");
  await expect(
    getOwnSubmissionDownload(session(), "401", "501", "999"),
  ).rejects.toMatchObject({ status: 403 });
});
test("demo exercise state carries a learner panel fixture with upload affordance", async () => {
  const { demoExercise } = await import("../src/lib/ilias/exercise-demo");
  const { emptyPage } = await import("../src/lib/ilias/workspace-context");
  const state = demoExercise({
    readOnly: false,
    writeAllowed: true,
    exerciseId: "401",
    unitId: "501",
    creating: false,
    units: [],
    submissions: [],
    submissionsKnown: false,
    settings: null,
    canCreate: false,
    tutor: true,
    recognized: false,
    hasMore: false,
    bulkDownload: false,
    sourceUrl: base,
    ownSubmission: null,
    workspace: {
      readOnly: false,
      mode: "demo",
      instance: base,
      instanceName: "demo",
      userName: "Alex",
      page: emptyPage(base),
    },
  } as Parameters<typeof demoExercise>[0]);
  expect(state.ownSubmission?.recognized).toBe(true);
  expect(state.ownSubmission?.canUpload).toBe(true);
  expect(state.ownSubmission?.files).toHaveLength(2);
});
async function deleteUpstream(
  opts: { confirmMissing?: boolean; stillThere?: boolean } = {},
) {
  const root = await fixture("root");
  const presentation = await fixture("presentation");
  const screen = await fixture("submission");
  const screenDeleted = await fixture("submission-deleted");
  const confirm = await fixture("delete-confirm");
  const upload = await fixture("upload");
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
      const cmdClass = target.searchParams.get("cmdClass") || "";
      if (init?.method === "POST") {
        const body = new URLSearchParams(
          typeof init.body === "string" ? init.body : "",
        );
        if (body.has("cmd[confirmDeleteDelivered]")) {
          state.posts.push({ label: "confirm", body });
          return new Response(opts.confirmMissing ? screen : confirm, {
            headers: { "content-type": "text/html" },
          });
        }
        if (body.has("cmd[deleteDelivered]")) {
          state.posts.push({ label: "delete", body });
          state.deleted = true;
          return new Response(null, {
            status: 302,
            headers: { location: screenUrl },
          });
        }
        throw new Error(`Unexpected POST ${target.href}`);
      }
      state.gets++;
      if (cmdClass === "ilAssignmentPresentationGUI")
        return new Response(presentation, {
          headers: { "content-type": "text/html" },
        });
      if (cmd === "submissionScreen")
        return new Response(
          state.deleted && !opts.stillThere ? screenDeleted : screen,
          { headers: { "content-type": "text/html" } },
        );
      if (cmd === "uploadForm")
        return new Response(upload, {
          headers: { "content-type": "text/html" },
        });
      return new Response(root, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return state;
}

test("delete posts confirm then delete for exactly the chosen file and verifies by re-reading", async () => {
  const server = await deleteUpstream();
  const { deleteOwnSubmission } = await import("../src/lib/ilias/exercise");
  const result = await deleteOwnSubmission(session(), "401", "501", "801");
  expect(result.deleted).toBe(true);
  expect(server.posts.map((post) => post.label)).toEqual(["confirm", "delete"]);
  for (const post of server.posts) {
    expect(post.body.getAll("delivered[]")).toEqual(["801"]);
  }
  expect(result.panel.files.map((file) => file.title)).toEqual([
    "proof-notes.txt",
  ]);
  expect(result.panel.files.every((file) => !file.downloadUrl)).toBe(true);
});

test("delete is rejected by the read-only gate before any upstream request", async () => {
  const server = await deleteUpstream();
  const { deleteOwnSubmission } = await import("../src/lib/ilias/exercise");
  await expect(
    deleteOwnSubmission(session(true), "401", "501", "801"),
  ).rejects.toThrow(/read-only/i);
  expect(server.posts).toEqual([]);
  expect(server.gets).toBe(0);
});

test("missing final confirmation stops after the harmless confirm step, without retrying", async () => {
  const server = await deleteUpstream({ confirmMissing: true });
  const { deleteOwnSubmission } = await import("../src/lib/ilias/exercise");
  await expect(
    deleteOwnSubmission(session(), "401", "501", "801"),
  ).rejects.toThrow(/final deletion confirmation/);
  expect(server.posts.map((post) => post.label)).toEqual(["confirm"]);
});

test("a file still listed after delete is reported as unconfirmed, posted exactly once", async () => {
  const server = await deleteUpstream({ stillThere: true });
  const { deleteOwnSubmission } = await import("../src/lib/ilias/exercise");
  await expect(
    deleteOwnSubmission(session(), "401", "501", "801"),
  ).rejects.toThrow(/not confirmed/);
  expect(server.posts.map((post) => post.label)).toEqual(["confirm", "delete"]);
});

test("deleting a file ILIAS did not offer makes no POST", async () => {
  const server = await deleteUpstream();
  const { deleteOwnSubmission } = await import("../src/lib/ilias/exercise");
  await expect(
    deleteOwnSubmission(session(), "401", "501", "999"),
  ).rejects.toThrow(/not offered this submitted file/);
  expect(server.posts).toEqual([]);
});

test("delete form recognition rejects another exercise's form", async () => {
  const { parseOwnDeleteForm } = await import(
    "../src/lib/ilias/exercise-parser"
  );
  const html = (await fixture("submission")).replace(
    "ref_id=401&amp;cmdClass=ilExSubmissionFileGUI&amp;cmdNode=7:21:33&amp;cmd=submissionScreen",
    "ref_id=999&amp;cmdClass=ilExSubmissionFileGUI&amp;cmdNode=7:21:33&amp;cmd=submissionScreen",
  );
  expect(
    parseOwnDeleteForm(html, screenUrl, "401", "501", "801", "confirm"),
  ).toBeNull();
  const parsed = parseOwnDeleteForm(
    await fixture("submission"),
    screenUrl,
    "401",
    "501",
    "801",
    "confirm",
  );
  expect(parsed?.command).toEqual(["cmd[confirmDeleteDelivered]", "Delete"]);
  expect(parsed?.fields.some(([name]) => name === "delivered[]")).toBe(false);
});
async function zipUpstream(
  opts: { step1Fail?: boolean; step2Alert?: boolean } = {},
) {
  const root = await fixture("root");
  const presentation = await fixture("presentation");
  const screen = await fixture("submission");
  const screenDone = await fixture("submission-zip-done");
  const upload = await fixture("upload");
  const uploadZip = await fixture("upload-zip");
  const state = {
    step1Calls: 0,
    step2: [] as URLSearchParams[],
    extracted: false,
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
      const cmdClass = target.searchParams.get("cmdClass") || "";
      if (init?.method === "POST") {
        if (cmd === "upload" && cmdClass === "ilRepoStandardUploadHandlerGUI") {
          state.step1Calls++;
          if (opts.step1Fail)
            return new Response(
              JSON.stringify({ status: 0, message: "Not a valid archive" }),
              { headers: { "content-type": "application/json" } },
            );
          state.extracted = true;
          return new Response(
            JSON.stringify({ status: 1, message: "", "": "bundle.zip" }),
            { headers: { "content-type": "application/json" } },
          );
        }
        if (cmd === "addUpload") {
          state.step2.push(
            new URLSearchParams(typeof init.body === "string" ? init.body : ""),
          );
          expect(target.searchParams.get("zip")).toBe("1");
          if (opts.step2Alert)
            return new Response(
              '<html><body><div class="ilFormAlert">Confirmation hiccup</div></body></html>',
              { headers: { "content-type": "text/html" } },
            );
          return new Response(null, {
            status: 302,
            headers: { location: screenUrl },
          });
        }
        throw new Error(`Unexpected POST ${target.href}`);
      }
      if (cmdClass === "ilAssignmentPresentationGUI")
        return new Response(presentation, {
          headers: { "content-type": "text/html" },
        });
      if (cmd === "submissionScreen")
        return new Response(state.extracted ? screenDone : screen, {
          headers: { "content-type": "text/html" },
        });
      if (cmd === "uploadForm")
        return new Response(upload, { headers: { "content-type": "text/html" } });
      if (cmd === "uploadZipForm")
        return new Response(uploadZip, {
          headers: { "content-type": "text/html" },
        });
      return new Response(root, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  return state;
}

const zipFile = () => ({
  name: "bundle.zip",
  type: "application/zip",
  data: new Uint8Array(20).fill(3),
});

test("zip upload stages extraction, posts the zip=1 form, and verifies by file count", async () => {
  const server = await zipUpstream();
  const { submitOwnZipSubmission } = await import("../src/lib/ilias/exercise");
  const result = await submitOwnZipSubmission(session(), "401", "501", zipFile());
  expect(result.outcomes[0].status).toBe("confirmed");
  expect(server.step1Calls).toBe(1);
  expect(server.step2).toHaveLength(1);
  expect(
    result.panel.files.map((file) => file.title),
  ).toContain("extracted-notes.md");
  expect(result.panel.files.every((file) => !file.downloadUrl)).toBe(true);
});

test("zip step-2 complaint still confirms when extraction persisted, without retrying", async () => {
  const server = await zipUpstream({ step2Alert: true });
  const { submitOwnZipSubmission } = await import("../src/lib/ilias/exercise");
  const result = await submitOwnZipSubmission(session(), "401", "501", zipFile());
  expect(result.outcomes[0].status).toBe("confirmed");
  expect(result.outcomes[0].message).toContain("did not accept these changes");
  expect(server.step2).toHaveLength(1);
});

test("zip step-1 rejection fails without step 2", async () => {
  const server = await zipUpstream({ step1Fail: true });
  const { submitOwnZipSubmission } = await import("../src/lib/ilias/exercise");
  const result = await submitOwnZipSubmission(session(), "401", "501", zipFile());
  expect(result.outcomes[0]).toMatchObject({
    status: "failed",
    message: "Not a valid archive",
  });
  expect(server.step2).toEqual([]);
  expect(server.extracted).toBe(false);
});

test("zip upload requires a zip file and the read-only gate blocks before upstream", async () => {
  const server = await zipUpstream();
  const { submitOwnZipSubmission } = await import("../src/lib/ilias/exercise");
  await expect(
    submitOwnZipSubmission(session(), "401", "501", {
      name: "notes.txt",
      type: "text/plain",
      data: new Uint8Array(3),
    }),
  ).rejects.toThrow(/\.zip/);
  await expect(
    submitOwnZipSubmission(session(true), "401", "501", zipFile()),
  ).rejects.toThrow(/read-only/i);
  expect(server.step1Calls).toBe(0);
});

test("upload form parser keeps file and zip variants strictly apart", async () => {
  const zipParsed = parseOwnUploadForm(
    await fixture("upload-zip"),
    screenUrl,
    "401",
    "501",
    "zip",
  );
  expect(zipParsed?.maxFiles).toBe(1);
  expect(
    parseOwnUploadForm(await fixture("upload-zip"), screenUrl, "401", "501", "file"),
  ).toBeNull();
  expect(
    parseOwnUploadForm(await fixture("upload"), screenUrl, "401", "501", "zip"),
  ).toBeNull();
  expect(
    parseOwnUploadForm(await fixture("upload"), screenUrl, "401", "501"),
  ).not.toBeNull();
});
test("grading parser extracts team members from br-separated name cells", async () => {
  const { parseGrading } = await import("../src/lib/ilias/exercise-parser");
  const html = `
    <form action="ilias.php?ref_id=401&amp;cmdClass=ilExerciseManagementGUI&amp;cmdNode=m:t&amp;cmd=saveStatusAll&amp;ass_id=501">
    <table id="tbl_exc_mem"><thead><tr><th></th><th>Team</th><th>Login</th><th>Abgabedatum</th><th>Bewertung</th><th>Note</th><th>Interne Notiz</th><th>Rückmeldung</th><th>Aktionen</th></tr></thead>
    <tbody><tr>
      <td><input type="hidden" name="listed_part_ids[]" value="701"></td>
      <td>Maya Chen<br>Jonas Becker<br><div class="small">(42)</div></td>
      <td></td><td>08. Nov 2026</td>
      <td><select name="status[701]"><option value="notgraded" selected>Nicht bewertet</option></select></td>
      <td><input name="mark[701]" value=""></td>
      <td><input name="notice[701]" value=""></td><td></td><td></td>
    </tr></tbody></table></form>`;
  const parsed = parseGrading(html, screenUrl, "401", "501");
  expect(parsed.submissions).toHaveLength(1);
  expect(parsed.submissions[0].team).toBe(true);
  expect(parsed.submissions[0].members).toEqual(["Maya Chen", "Jonas Becker"]);
  expect(parsed.submissions[0].name).toBe("Maya Chen, Jonas Becker");
});

test("presentation parser reads team members and the validated team page link", async () => {
  const parsed = parseOwnPresentation(
    await fixture("presentation-team"),
    rootUrl,
    "401",
    "501",
  );
  expect(parsed.teamMembers).toEqual(["Alex Example", "Maya Chen"]);
  expect(parsed.teamUrl).toContain("cmd=submissionScreenTeam");
});

test("team page parser lists members without access-warning text and rejects foreign chains", async () => {
  const { parseOwnTeamPage } = await import("../src/lib/ilias/exercise-parser");
  const teamUrl =
    base +
    "ilias.php?ref_id=401&cmdClass=ilExSubmissionTeamGUI&cmdNode=7:21:77&cmd=submissionScreenTeam&ass_id=501";
  const parsed = parseOwnTeamPage(
    await fixture("team"),
    teamUrl,
    "401",
    teamUrl,
    "501",
  );
  expect(parsed).toEqual({
    recognized: true,
    members: ["Alex Example", "Maya Chen"],
    memberIds: ["9001", "9002"],
  });
  const foreign = teamUrl.replace("ref_id=401", "ref_id=999");
  expect(
    parseOwnTeamPage(await fixture("team"), foreign, "401", foreign, "501")
      .recognized,
  ).toBe(false);
});

test("discovered panel carries the own team from the team page", async () => {
  const [root, presentationTeam, screen, upload, uploadZip, teamPage] =
    await Promise.all([
      fixture("root"),
      fixture("presentation-team"),
      fixture("submission"),
      fixture("upload"),
      fixture("upload-zip"),
      fixture("team"),
    ]);
  let extracted = false;
  upstreamTransport.fetch = mock(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const target = new URL(String(input));
      if (target.pathname.endsWith("goto.php"))
        return new Response(null, {
          status: 302,
          headers: { location: rootUrl },
        });
      const cmd = target.searchParams.get("cmd") || "";
      const cmdClass = target.searchParams.get("cmdClass") || "";
      if (init?.method === "POST") {
        if (cmd === "upload") {
          extracted = true;
          return new Response(
            JSON.stringify({ status: 1, message: "", "": "bundle.zip" }),
            { headers: { "content-type": "application/json" } },
          );
        }
        if (cmd === "addUpload")
          return new Response(null, {
            status: 302,
            headers: { location: screenUrl },
          });
        throw new Error(`Unexpected POST ${target.href}`);
      }
      const html =
        cmdClass === "ilAssignmentPresentationGUI"
          ? presentationTeam
          : cmd === "submissionScreenTeam"
            ? teamPage
            : cmd === "submissionScreen"
              ? extracted
                ? await fixture("submission-zip-done")
                : screen
              : cmd === "uploadForm"
                ? upload
                : cmd === "uploadZipForm"
                  ? uploadZip
                  : root;
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  const { submitOwnZipSubmission } = await import("../src/lib/ilias/exercise");
  const result = await submitOwnZipSubmission(session(), "401", "501", zipFile());
  expect(result.outcomes[0].status).toBe("confirmed");
  expect(result.panel.team?.members).toEqual(["Alex Example", "Maya Chen"]);
  expect(result.panel.team?.sourceUrl).toContain("cmd=submissionScreenTeam");
});

test("presentation parser reads peer review status and the give-feedback link", async () => {
  const parsed = parseOwnPresentation(
    await fixture("presentation-peer"),
    rootUrl,
    "401",
    "501",
  );
  expect(parsed.peerReview).toMatchObject({
    given: "1 of 2",
    received: "0",
    deadline: "20. Nov 2026, 18:00",
  });
  expect(parsed.peerReview?.giveUrl).toContain("cmd=editPeerReview");
  const plain = parseOwnPresentation(
    await fixture("presentation"),
    rootUrl,
    "401",
    "501",
  );
  expect(plain.peerReview).toBeNull();
});

test("peer review overview parser reads giver/recipient/valid rows and rejects foreign chains", async () => {
  const { findPeerReviewOverviewUrl, parsePeerReviewOverview } = await import(
    "../src/lib/ilias/exercise-parser"
  );
  const catalog = await readFile(
    new URL("./fixtures/exercise-editor-catalog-peer.html", import.meta.url),
    "utf8",
  );
  const found = findPeerReviewOverviewUrl(catalog, screenUrl, "401", "501");
  expect(found).toContain("cmd=showPeerReviewOverview");
  expect(findPeerReviewOverviewUrl(catalog, screenUrl, "401", "502")).toBeUndefined();
  const parsed = parsePeerReviewOverview(
    await fixture("peer-overview"),
    screenUrl,
    "401",
    "501",
    found!,
  );
  expect(parsed.recognized).toBe(true);
  expect(parsed.rows).toEqual([
    { recipient: "Maya Chen", giver: "Alex Example", valid: true },
    { recipient: "Alex Example", giver: "Jonas Becker", valid: false },
    { recipient: "Jonas Becker", giver: "Maya Chen", valid: false },
  ]);
  const foreign = found!.replace("ref_id=401", "ref_id=999");
  expect(
    parsePeerReviewOverview(await fixture("peer-overview"), screenUrl, "401", "501", foreign)
      .recognized,
  ).toBe(false);
});

test("discovered learner panel carries peer review status from the presentation", async () => {
  const [root, presentationPeer, screen, uploadZip] = await Promise.all([
    fixture("root"),
    fixture("presentation-peer"),
    fixture("submission"),
    fixture("upload-zip"),
  ]);
  let extracted = false;
  upstreamTransport.fetch = mock(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const target = new URL(String(input));
      if (target.pathname.endsWith("goto.php"))
        return new Response(null, {
          status: 302,
          headers: { location: rootUrl },
        });
      const cmd = target.searchParams.get("cmd") || "";
      const cmdClass = target.searchParams.get("cmdClass") || "";
      if (init?.method === "POST") {
        if (cmd === "upload") {
          extracted = true;
          return new Response(
            JSON.stringify({ status: 1, message: "", "": "bundle.zip" }),
            { headers: { "content-type": "application/json" } },
          );
        }
        if (cmd === "addUpload")
          return new Response(null, {
            status: 302,
            headers: { location: screenUrl },
          });
        throw new Error(`Unexpected POST ${target.href}`);
      }
      const html =
        cmdClass === "ilAssignmentPresentationGUI"
          ? presentationPeer
          : cmd === "submissionScreen"
            ? extracted
              ? await fixture("submission-zip-done")
              : screen
            : cmd === "uploadZipForm"
              ? uploadZip
              : root;
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  ) as unknown as typeof fetch;
  const { submitOwnZipSubmission } = await import("../src/lib/ilias/exercise");
  const result = await submitOwnZipSubmission(session(), "401", "501", zipFile());
  expect(result.outcomes[0].status).toBe("confirmed");
  expect(result.panel.peerReview).toMatchObject({
    given: "1 of 2",
    received: "0",
  });
  expect(result.panel.peerReview?.giveUrl).toContain("cmd=editPeerReview");
});