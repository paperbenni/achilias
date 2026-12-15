import { load } from "cheerio";
import { cleanText as clean } from "./text";
import { readPageTitle } from "./parser";
import { upstreamLink } from "./links";

export type CalendarEventData = {
  title: string;
  /** Date/time label exactly as ILIAS rendered it (lead text or month cell). */
  dateLabel: string;
  description: string;
  sourceUrl: string;
};

export type MailMessageData = {
  sender: string;
  subject: string;
  date: string;
  unread: boolean;
  sourceUrl: string;
};

export type CalendarData = {
  title: string;
  events: CalendarEventData[];
  sourceUrl: string;
  recognized: boolean;
};

export type MailData = {
  title: string;
  messages: MailMessageData[];
  sourceUrl: string;
  recognized: boolean;
};

/**
 * Calendar agenda list (ILIAS UI items: lead text is the date or period,
 * title is a shy button, description below). Month view fallback: cells of
 * .il-cal-month with .il_calevent titles and the .il_cal_monthday number.
 */
export function parseCalendar(html: string, sourceUrl: string): CalendarData {
  const $ = load(html);
  $("script, style").remove();
  const title = readPageTitle($) || "Calendar";
  const events: CalendarEventData[] = [];
  const seen = new Set<string>();
  $(".il-item").each((_, el) => {
    const row = $(el);
    if (row.closest(".il-maincontrols, header, nav, footer").length) return;
    const heading = row
      .find(".il-item-title, .il-item-title a, .il-item-title button, a, button")
      .first();
    const eventTitle = clean(heading.text());
    if (!eventTitle || eventTitle.length < 2) return;
    const dateLabel = clean(row.find(".il-item-lead-text, .il-item-property-name").first().text());
    const description = clean(row.find(".il-item-description").first().text()).slice(0, 1000);
    const link = row.find("a[href]").first();
    const url = upstreamLink(link.attr("href") || "", sourceUrl) || sourceUrl;
    const key = `${dateLabel}\n${eventTitle}`;
    if (seen.has(key)) return;
    seen.add(key);
    events.push({ title: eventTitle, dateLabel, description, sourceUrl: url });
  });
  if (!events.length) {
    $(".il-cal-month td").each((_, el) => {
      const cell = $(el);
      const day = clean(cell.find(".il_cal_monthday").first().text());
      cell.find(".il_calevent").each((_, node) => {
        const eventTitle = clean($(node).text()).slice(0, 300);
        if (!eventTitle) return;
        const key = `${day}\n${eventTitle}`;
        if (seen.has(key)) return;
        seen.add(key);
        events.push({ title: eventTitle, dateLabel: day, description: "", sourceUrl });
      });
    });
  }
  return {
    title,
    events: events.slice(0, 500),
    sourceUrl,
    recognized: events.length > 0 || $(".il-cal-month, .il-calendar").length > 0,
  };
}

const headerPick = (headers: string[], patterns: RegExp[]) => {
  for (const pattern of patterns) {
    const index = headers.findIndex((header) => pattern.test(header));
    if (index >= 0) return index;
  }
  return -1;
};

/**
 * Mail folder table (ILIAS UI data table). Columns are mapped by header
 * label (English/German); without recognisable headers, no rows are guessed.
 * Unread rows render their subject emphasised in ILIAS.
 */
export function parseMail(html: string, sourceUrl: string): MailData {
  const $ = load(html);
  $("script, style").remove();
  const title = readPageTitle($) || "Mail";
  const messages: MailMessageData[] = [];
  $("table").each((_, tableEl) => {
    if (messages.length) return;
    const table = $(tableEl);
    const headers = table
      .find("thead th, thead td")
      .map((_, th) => clean($(th).text()).toLowerCase())
      .get();
    if (!headers.length) return;
    const subjectIdx = headerPick(headers, [/subject|betreff|title|titel/]);
    if (subjectIdx < 0) return;
    const senderIdx = headerPick(headers, [/sender|from|absender|von|author|autor/]);
    const dateIdx = headerPick(headers, [/date|datum|received|empfangen|sent|gesendet/]);
    table.find("tbody tr").each((_, rowEl) => {
      const row = $(rowEl);
      const cells = row.children("td, th");
      if (cells.length <= subjectIdx) return;
      const subjectCell = cells.eq(subjectIdx);
      const link = subjectCell.find("a[href]").first();
      const subject = clean(link.length ? link.text() : subjectCell.text());
      if (!subject) return;
      const url = upstreamLink(link.attr("href") || "", sourceUrl) || sourceUrl;
      const unread =
        /unread|ungelesen/i.test(row.attr("class") || "") ||
        subjectCell.find("strong, b").length > 0;
      messages.push({
        sender: senderIdx >= 0 ? clean(cells.eq(senderIdx).text()) : "",
        subject: subject.slice(0, 300),
        date: dateIdx >= 0 ? clean(cells.eq(dateIdx).text()) : "",
        unread,
        sourceUrl: url,
      });
    });
  });
  return {
    title,
    messages: messages.slice(0, 500),
    sourceUrl,
    recognized: messages.length > 0 || $("table").length > 0,
  };
}