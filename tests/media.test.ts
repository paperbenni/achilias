import { describe, expect, test } from "bun:test";
import {
  isMediaFileItem,
  itemHref,
  itemOpenHref,
  normalizeItemType,
} from "../src/lib/ilias/items";
import { parsePage } from "../src/lib/ilias/parser";
import { downloadResponse } from "../src/lib/ilias/download";
import type { Item } from "../src/lib/ilias/types";

const item = (over: Partial<Item> = {}): Item => ({
  id: "777",
  type: "file",
  title: "lecture.mp4",
  description: "",
  meta: "",
  sourceUrl: "https://ilias.example/goto.php?target=file_777",
  available: true,
  ...over,
});

describe("media classification", () => {
  test("video/audio files by extension or meta are media items", () => {
    expect(isMediaFileItem(item())).toBe(true);
    expect(isMediaFileItem(item({ title: "solution_02", meta: "MP4 · 12 MB" }))).toBe(true);
    expect(isMediaFileItem(item({ title: "podcast.mp3" }))).toBe(true);
    expect(isMediaFileItem(item({ type: "mcst", title: "lecture.mp4" }))).toBe(false);
    expect(isMediaFileItem(item({ title: "slides.pdf", meta: "PDF · 9 pages" }))).toBe(false);
    expect(isMediaFileItem(item({ title: "solution_02" }))).toBe(false);
  });

  test("media hrefs go to the watch page; other files keep the proxy viewer", () => {
    expect(itemHref(item())).toBe("/media/777");
    expect(itemHref(item(), true)).toBe("/media/777?demo=1");
    expect(itemOpenHref(item())).toBe("/media/777");
    expect(itemHref(item({ title: "slides.pdf", meta: "PDF · 9 pages" }))).toBe("/api/files/777");
    expect(itemOpenHref(item({ title: "slides.pdf", meta: "PDF · 9 pages" }))).toBe("/api/files/777?view=1");
  });

  test("unknown items with media extensions normalise to files", () => {
    expect(normalizeItemType(item({ type: "unknown", title: "solution_02.mp4" })).type).toBe("file");
    expect(normalizeItemType(item({ type: "unknown", title: "solution_02" })).type).toBe("unknown");
  });
});

test("parser classifies extension-only media titles as files", () => {
  const page = parsePage(
    `<html><body><a href="logout.php">Logout</a>
     <div class="il-item"><div class="il-item-title"><a href="ilias.php?ref_id=777&amp;cmd=view">solution_02.mp4</a></div></div>
     </body></html>`,
    "https://ilias.example/ilias.php?ref_id=100&cmd=view",
  );
  expect(page.items).toHaveLength(1);
  expect(page.items[0]).toMatchObject({ type: "file", id: "777", title: "solution_02.mp4" });
});

describe("inline media streaming", () => {
  test("video responses stream inline with range headers preserved", async () => {
    const upstream = new Response(new Uint8Array([0, 1, 2, 3]), {
      status: 206,
      headers: {
        "Content-Type": "video/mp4",
        "Content-Range": "bytes 0-3/100",
        "Content-Length": "4",
        "Accept-Ranges": "bytes",
        "Content-Disposition": 'attachment; filename="lecture.mp4"',
      },
    });
    const out = await downloadResponse(upstream, "lecture.mp4", { inlineMedia: true });
    expect(out.status).toBe(206);
    expect(out.headers.get("content-type")).toBe("video/mp4");
    expect(out.headers.get("content-range")).toBe("bytes 0-3/100");
    expect(out.headers.get("accept-ranges")).toBe("bytes");
    expect(out.headers.get("content-disposition")).toContain("inline");
    expect(out.headers.get("content-security-policy")).toBe("default-src 'none'");
  });

  test("html responses are still rejected as sign-in pages", async () => {
    const upstream = new Response("<html>login</html>", {
      headers: { "Content-Type": "text/html" },
    });
    await expect(
      downloadResponse(upstream, "x.mp4", { inlineMedia: true }),
    ).rejects.toMatchObject({ status: 401 });
  });
});