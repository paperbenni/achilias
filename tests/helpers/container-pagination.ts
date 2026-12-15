import { mock } from "bun:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { upstreamTransport } from "../../src/lib/ilias/upstream-transport";

const id = randomUUID();
mock.module("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: id }) }),
}));

const { saveSession } = await import("../../src/lib/ilias/session");
const { getWorkspace, containerPageUrl } = await import(
  "../../src/lib/ilias/workspace"
);
const { parsePage } = await import("../../src/lib/ilias/parser");
const { demoPage, demoSearchItems } = await import(
  "../../src/lib/ilias/demo"
);
const { clearWorkspacePages } = await import(
  "../../src/lib/ilias/page-cache"
);

const instance = "https://ilias.uni-freiburg.de/";
await saveSession({
  id,
  instance,
  status: "connected",
  createdAt: Date.now(),
  userName: "Pagination test",
});

const html = (body: string) =>
  new Response(body, { headers: { "content-type": "text/html" } });
const redirect = (location: string) =>
  new Response(null, { status: 302, headers: { location } });

const listing = (itemId: string, itemTitle: string, links: string) =>
  `<!doctype html><html><body>
<a href="logout.php">Logout</a>
<h1 class="il-page-content-header">Algorithms</h1>
<ul id="ilTab"><li><a href="ilias.php?ref_id=12&cmd=view">Content</a></li><li><a href="ilias.php?ref_id=12&cmd=unsubscribe">Leave</a></li></ul>
<div class="ilContainerListItemOuter" id="lg_div_${itemId}"><h3><a class="il_ContainerItemTitle" href="goto.php?target=fold_${itemId}">${itemTitle}</a></h3></div>
${links}
</body></html>`;

const pageLink = (page: number) =>
  `ilias.php?cmdClass=ilObjCourseGUI&amp;cmd=view&amp;ref_id=12&amp;page=${page}`;

const firstPageHtml = listing(
  "201",
  "Lecture materials",
  `<div class="il-viewcontrol-pagination">
<a href="${pageLink(0)}">1</a>
<a href="${pageLink(1)}">2</a>
<button data-action="${pageLink(2)}">3</button>
<a href="https://evil.example/ilias.php?ref_id=12&amp;cmd=view&amp;page=3">evil origin</a>
<a href="ilias.php?cmdClass=ilObjCourseGUI&amp;cmd=view&amp;ref_id=999&amp;page=4">wrong ref</a>
<a href="ilias.php?cmdClass=ilObjCourseGUI&amp;cmd=delete&amp;ref_id=12&amp;page=5">delete</a>
<a href="ilias.php?cmdClass=ilObjCourseGUI&amp;cmd=view&amp;ref_id=12&amp;page=6&amp;action=deleteItem">action</a>
<a href="ilias.php?cmdClass=ilObjCourseGUI&amp;cmd=view&amp;ref_id=12&amp;page=10000">huge page</a>
</div>`,
);
const secondPageHtml = listing(
  "202",
  "Page two folder",
  `<div class="il-viewcontrol-pagination"><a href="${pageLink(0)}">1</a><a href="${pageLink(1)}">2</a><a href="${pageLink(2)}">3</a></div>`,
);
const thirdPageHtml = listing(
  "203",
  "Page three folder",
  `<div class="il-viewcontrol-pagination"><a href="${pageLink(0)}">1</a><a href="${pageLink(1)}">2</a></div>`,
);

const requestedUrls: string[] = [];
upstreamTransport.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  requestedUrls.push(url.href);
  if (url.pathname.endsWith("/goto.php"))
    return redirect(
      "ilias.php?cmdClass=ilObjCourseGUI&cmd=view&ref_id=12",
    );
  if (url.searchParams.get("baseClass") === "ilMembershipOverviewGUI")
    return html(
      `<!doctype html><html><body><a href="logout.php">Logout</a><h1>My courses</h1><div class="il-item"><span class="il-item-title"><a href="goto.php?target=crs_12">Algorithms</a></span></div></body></html>`,
    );
  if (url.searchParams.get("ref_id") === "12") {
    const page = url.searchParams.get("page");
    if (page === null || page === "0") return html(firstPageHtml);
    if (page === "1") return html(secondPageHtml);
    if (page === "2") return html(thirdPageHtml);
  }
  throw new Error(`Unexpected URL ${url.href}`);
}) as typeof fetch;

// Parser: only same-controller, read-only page links are offered.
const parsed = parsePage(
  firstPageHtml,
  instance + "ilias.php?cmdClass=ilObjCourseGUI&cmd=view&ref_id=12",
);
assert.deepEqual(parsed.pages, [0, 1, 2]);
assert.equal(parsed.page, 0);
assert.equal(parsed.hasMore, true);

const parsedLast = parsePage(
  thirdPageHtml,
  instance + "ilias.php?cmdClass=ilObjCourseGUI&cmd=view&ref_id=12&page=2",
);
assert.deepEqual(parsedLast.pages, [0, 1]);
assert.equal(parsedLast.page, 2);
assert.equal(parsedLast.hasMore, false);

// Unrecognised pagination markup keeps the generic hasMore fallback.
const unrecognised = parsePage(
  '<a href="logout.php">Logout</a><h1>Algorithms</h1><div class="il-viewcontrol-pagination">Next</div>',
  instance + "ilias.php?ref_id=12",
);
assert.equal(unrecognised.pages, undefined);
assert.equal(unrecognised.hasMore, true);

// Derivation: page 2+ rebuilds on the first page's own controller URL.
assert.equal(
  containerPageUrl(parsed, instance, "crs", "12", 1),
  instance + "ilias.php?cmdClass=ilObjCourseGUI&cmd=view&ref_id=12&page=1",
);
assert.equal(containerPageUrl(parsed, instance, "crs", "12", 0), undefined);
assert.equal(containerPageUrl(parsed, instance, "crs", "12", 3), undefined);
assert.equal(containerPageUrl(parsed, instance, "crs", "12", 5), undefined);
assert.equal(containerPageUrl(parsed, instance, "crs", "99", 1), undefined);
assert.equal(containerPageUrl(parsed, instance, "crs", "12", 10000), undefined);

// Workspace: first page unchanged, later pages fetched from derived URLs.
await clearWorkspacePages();
requestedUrls.length = 0;
const first = await getWorkspace(false, "crs", "12");
assert.equal(first.error, undefined);
assert.deepEqual(first.page.items.map((item) => item.title), [
  "Lecture materials",
]);
assert.deepEqual(first.page.pages, [0, 1, 2]);
assert.equal(first.page.page, 0);
assert.equal(first.page.hasMore, true);

await clearWorkspacePages();
requestedUrls.length = 0;
const second = await getWorkspace(false, "crs", "12", 1);
assert.equal(second.error, undefined);
assert.deepEqual(second.page.items.map((item) => item.title), [
  "Page two folder",
]);
assert.equal(second.page.page, 1);
assert.ok(
  requestedUrls.includes(
    instance + "ilias.php?cmdClass=ilObjCourseGUI&cmd=view&ref_id=12&page=1",
  ),
);
assert.ok(
  requestedUrls.every(
    (url) =>
      !url.includes("evil.example") &&
      !url.includes("cmd=delete") &&
      !url.includes("ref_id=999") &&
      !url.includes("page=10000"),
  ),
);

// The derived page reuses the 30s cache keyed by its final URL.
const pageOneRequests = requestedUrls.filter((url) =>
  url.includes("page=1"),
).length;
const secondAgain = await getWorkspace(false, "crs", "12", 1);
assert.equal(secondAgain.page.page, 1);
assert.equal(
  requestedUrls.filter((url) => url.includes("page=1")).length,
  pageOneRequests,
);

await clearWorkspacePages();
const third = await getWorkspace(false, "crs", "12", 2);
assert.deepEqual(third.page.items.map((item) => item.title), [
  "Page three folder",
]);
assert.equal(third.page.page, 2);
assert.equal(third.page.hasMore, false);

// An unoffered page falls back to the first listing page.
await clearWorkspacePages();
const unoffered = await getWorkspace(false, "crs", "12", 7);
assert.deepEqual(unoffered.page.items.map((item) => item.title), [
  "Lecture materials",
]);
assert.equal(unoffered.page.page, 0);

// Demo: local slicing, no upstream, search index still covers every page.
const demoFirst = demoPage("crs", "101");
assert.deepEqual(demoFirst.pages, [0, 1]);
assert.equal(demoFirst.page, 0);
assert.equal(demoFirst.hasMore, true);
assert.equal(demoFirst.items.length, 6);
const demoSecond = demoPage("crs", "101", 1);
assert.equal(demoSecond.page, 1);
assert.equal(demoSecond.hasMore, false);
assert.ok(
  demoSecond.items.some((item) => item.title === "Complexity glossary"),
);
assert.ok(
  !demoFirst.items.some((item) => item.title === "Complexity glossary"),
);
assert.equal(demoPage("crs", "101", 99).page, 1);
assert.equal(demoPage("fold", "201").pages, undefined);
assert.equal(demoPage("fold", "201").hasMore, false);
assert.ok(
  demoSearchItems().some((item) => item.title === "Complexity glossary"),
);

console.log("verified");
