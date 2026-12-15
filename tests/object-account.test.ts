import { describe, expect, test } from "bun:test";
import { parseObjectPage, parseObjectChildPage } from "../src/lib/ilias/object-parser";
import { parseCalendar, parseMail } from "../src/lib/ilias/account-parser";
import { parseForumPostForm } from "../src/lib/ilias/forum-parser";
import { forumMessageHtml } from "../src/lib/ilias/forum";
import { isNativeObjectType, objectHref } from "../src/lib/ilias/items";

const source = "https://ilias.example/ilias.php?baseClass=ilObjTestGUI&ref_id=403";

const testInfoHtml = `
<html><head><title>Check your understanding</title></head><body>
<div class="il-page-content-header"><h1>Check your understanding</h1></div>
<div id="il_description">A short practice quiz.</div>
<form name="formInfoScreen" method="post" action="ilias.php?baseClass=ilObjTestGUI&amp;cmd=startTest&amp;ref_id=403">
  <div class="ilInfoScreenSec form-horizontal" id="infoscreen_section_1">
    <div class="ilFormHeader clearfix"><h2 class="ilHeader">Test information</h2></div>
    <div class="form-group row">
      <div class="il_InfoScreenProperty control-label">Passes allowed</div>
      <div class="il_InfoScreenPropertyValue">Unlimited</div>
    </div>
    <div class="form-group row">
      <div class="il_InfoScreenProperty control-label">Questions</div>
      <div class="il_InfoScreenPropertyValue">8</div>
    </div>
  </div>
  <button type="submit" name="cmd" value="startTest">Start test</button>
</form>
<ul id="ilTab"><li><a href="ilias.php?baseClass=ilObjTestGUI&amp;ref_id=403&amp;cmd=results">Results</a></li></ul>
<script>alert(1)</script>
</body></html>`;

const lmHtml = `
<html><body>
<div class="ilc_PageContent">
  <h1>Getting started</h1>
  <p>Welcome.</p>
  <ul>
    <li><a href="ilias.php?ref_id=405&amp;cmd=getPage&amp;pg_id=71">1 · What is an algorithm?</a></li>
    <li><a href="ilias.php?ref_id=405&amp;cmd=getPage&amp;pg_id=72">2 · Describing</a></li>
    <li><a href="https://evil.example/phish">External</a></li>
    <li><a href="ilias.php?ref_id=999&amp;cmd=getPage&amp;pg_id=1">Other object</a></li>
    <li><a href="ilias.php?ref_id=405&amp;cmd=deletePage&amp;pg_id=72">Delete</a></li>
  </ul>
</div>
</body></html>`;

describe("native object types", () => {
  test("activity types route to the native reader, web links stay external", () => {
    for (const type of ["tst", "svy", "lm", "htlm", "sahs", "wiki", "sess", "blog", "poll", "book", "mcst", "cwrk", "glos"])
      expect(isNativeObjectType(type)).toBe(true);
    expect(isNativeObjectType("webr")).toBe(false);
    expect(isNativeObjectType("crs")).toBe(false);
    expect(objectHref("tst", "403")).toBe("/objects/tst/403");
    expect(objectHref("wiki", "406", true)).toBe("/objects/wiki/406?demo=1");
    expect(objectHref("webr", "7")).toBeUndefined();
  });
});

describe("parseObjectPage", () => {
  test("reads info-screen sections and keeps start actions as handoffs only", () => {
    const page = parseObjectPage(testInfoHtml, source, "tst", "403");
    expect(page.title).toContain("Check your understanding");
    expect(page.sections[0]?.heading).toBe("Test information");
    expect(page.properties).toContainEqual({ name: "Passes allowed", value: "Unlimited" });
    expect(page.properties).toContainEqual({ name: "Questions", value: "8" });
    expect(page.recognized).toBe(true);
    // The start button is a form submit, never a content link or action URL we would fetch.
    expect(page.links.some((link) => /startTest/.test(link.url))).toBe(false);
    expect(page.actions.map((a) => a.title)).toContain("Results");
  });

  test("extracts LM contents, drops external/other-object/mutating links", () => {
    const page = parseObjectPage(lmHtml, "https://ilias.example/ilias.php?ref_id=405", "lm", "405");
    expect(page.links.map((link) => link.title)).toEqual([
      "1 · What is an algorithm?",
      "2 · Describing",
    ]);
    expect(page.bodyHtml).toContain("Welcome.");
    // Prose links may leave Achilias, but mutating commands lose their href.
    expect(page.bodyHtml).not.toContain("cmd=deletePage");
  });

  test("child pages read the CO-page body without scripts", () => {
    const child = parseObjectChildPage(
      `<html><body><div class="ilc_PageContent"><h2>Page one</h2><p>Hello <script>x()</script>world</p></div></body></html>`,
      "https://ilias.example/ilias.php?ref_id=405&cmd=getPage&pg_id=71",
      "Fallback",
    );
    expect(child.title).toBe("Page one");
    expect(child.bodyHtml).toContain("Hello");
    expect(child.bodyHtml).not.toContain("<script>");
    expect(child.recognized).toBe(true);
  });
});

describe("calendar and mail parsers", () => {
  test("agenda items keep lead-text dates", () => {
    const html = `
      <html><body><div class="il-page-content-header"><h1>Calendar</h1></div>
      <div class="il-item"><span class="il-item-lead-text">Tue, 13 Jan 2027, 10:00–12:00</span>
      <span class="il-item-title"><button>Algorithms lecture</button></span>
      <p class="il-item-description">Weekly lecture</p></div></body></html>`;
    const calendar = parseCalendar(html, "https://ilias.example/ilias.php?baseClass=ilCalendarInboxGUI");
    expect(calendar.recognized).toBe(true);
    expect(calendar.events).toHaveLength(1);
    expect(calendar.events[0]).toMatchObject({
      title: "Algorithms lecture",
      dateLabel: "Tue, 13 Jan 2027, 10:00–12:00",
    });
  });

  test("mail rows map by header and detect emphasised unread subjects", () => {
    const html = `
      <html><body><table>
      <thead><tr><th>From</th><th>Subject</th><th>Date</th></tr></thead>
      <tbody>
        <tr><td>tutor@example.org</td><td><strong><a href="ilias.php?baseClass=ilMailGUI&amp;type=read&amp;mail_id=5">Feedback ready</a></strong></td><td>12 Jan 2027</td></tr>
        <tr><td>lec@example.org</td><td><a href="ilias.php?baseClass=ilMailGUI&amp;type=read&amp;mail_id=6">Slides</a></td><td>11 Jan 2027</td></tr>
      </tbody></table></body></html>`;
    const mail = parseMail(html, "https://ilias.example/ilias.php?baseClass=ilMailGUI");
    expect(mail.messages).toHaveLength(2);
    expect(mail.messages[0]).toMatchObject({ sender: "tutor@example.org", subject: "Feedback ready", unread: true });
    expect(mail.messages[1]?.unread).toBe(false);
    expect(mail.messages[0]?.sourceUrl).toContain("mail_id=5");
  });

  test("unrecognised mail layouts yield no guessed rows", () => {
    const mail = parseMail("<html><body><p>Folder view</p></body></html>", "https://ilias.example/ilias.php?baseClass=ilMailGUI");
    expect(mail.messages).toEqual([]);
  });
});

describe("forum post form recognition", () => {
  const replyForm = (action: string, buttons: string) => `
    <html><body><form method="post" action="${action}">
      <input type="hidden" name="draft_id" value="7">
      <input type="text" name="subject" value="">
      <textarea name="message"></textarea>
      ${buttons}
    </form></body></html>`;
  const page = "https://ilias.example/ilias.php?baseClass=ilObjForumGUI&ref_id=402&cmd=viewThread&thr_pk=902&action=showreply&pos_pk=1002";

  test("recognises the reply form and preserves hidden fields", () => {
    const parsed = parseForumPostForm(
      replyForm(
        "ilias.php?baseClass=ilObjForumGUI&amp;cmd=savePost&amp;ref_id=402&amp;thr_pk=902&amp;pos_pk=1002",
        `<button type="submit" name="savePost" value="Save">Save</button><button type="submit" name="cancelDraft" value="Cancel">Cancel</button>`,
      ),
      page,
      "402",
      "reply",
      { threadId: "902", postId: "1002" },
    );
    expect(parsed?.button).toBe("savePost");
    expect(parsed?.fields).toContainEqual(["draft_id", "7"]);
  });

  test("rejects wrong forum, wrong command, and missing button", () => {
    const buttons = `<button type="submit" name="savePost" value="Save">Save</button>`;
    expect(
      parseForumPostForm(
        replyForm("ilias.php?baseClass=ilObjForumGUI&amp;cmd=savePost&amp;ref_id=999&amp;thr_pk=902", buttons),
        page, "402", "reply", { threadId: "902" },
      ),
    ).toBeNull();
    expect(
      parseForumPostForm(
        replyForm("ilias.php?baseClass=ilObjForumGUI&amp;cmd=viewThread&amp;ref_id=402&amp;thr_pk=902", buttons),
        page, "402", "reply", { threadId: "902" },
      ),
    ).toBeNull();
    expect(
      parseForumPostForm(
        replyForm("ilias.php?baseClass=ilObjForumGUI&amp;cmd=savePost&amp;ref_id=402&amp;thr_pk=902", `<button type="submit" name="quotePost">Quote</button>`),
        page, "402", "reply", { threadId: "902" },
      ),
    ).toBeNull();
  });

  test("recognises new-topic form with addThread only", () => {
    const parsed = parseForumPostForm(
      replyForm(
        "ilias.php?baseClass=ilObjForumGUI&amp;cmd=addThread&amp;ref_id=402",
        `<input type="submit" name="addThread" value="Create">`,
      ),
      page, "402", "topic",
    );
    expect(parsed?.button).toBe("addThread");
    expect(
      parseForumPostForm(
        replyForm(
          "ilias.php?baseClass=ilObjForumGUI&amp;cmd=savePost&amp;ref_id=402",
          `<button type="submit" name="savePost">Save</button>`,
        ),
        page, "402", "topic",
      ),
    ).toBeNull();
  });

  test("message conversion escapes markup and keeps paragraphs", () => {
    expect(forumMessageHtml("Hello <b>world</b>\nsecond line\n\nNew para")).toBe(
      "<p>Hello &lt;b&gt;world&lt;/b&gt;<br>second line</p><p>New para</p>",
    );
  });
});