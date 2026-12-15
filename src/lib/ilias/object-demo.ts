import { objectUrl } from "./config";
import { typeNames } from "./items";
import type { ObjectPageData } from "./object-types";

const base = "https://ilias.uni-freiburg.de/";

/** Example landing pages per object type. Demo ids from course fixtures get
 * rich content; any other demo id falls back to a per-type example so search
 * results (whose demo ids are remapped) still open. */
export function demoObjectPage(type: string, id: string): ObjectPageData {
  const sourceUrl = objectUrl(base, type, id);
  const name = typeNames[type] || "ILIAS object";
  const known: Record<string, Partial<ObjectPageData>> = {
    tst: {
      title: "Check your understanding",
      description: "A short practice quiz after the first lecture.",
      sections: [
        {
          heading: "Test information",
          properties: [
            { name: "Passes allowed", value: "Unlimited" },
            { name: "Questions", value: "8" },
            { name: "Available", value: "Until 28 February 2027, 23:59" },
            { name: "Attempts", value: "0 of unlimited started" },
          ],
        },
      ],
      text: ["Answer the questions at your own pace. Your answers are saved only when you finish in ILIAS."],
      actions: [
        { title: "Results", url: `${base}ilias.php?baseClass=ilObjTestGUI&ref_id=${id}&cmd=results` },
        { title: "Information", url: sourceUrl },
      ],
    },
    svy: {
      title: "Course evaluation survey",
      description: "Five minutes, anonymous. Help improve the course.",
      sections: [
        {
          heading: "Survey information",
          properties: [
            { name: "Questions", value: "12" },
            { name: "Anonymous", value: "Yes" },
            { name: "Available until", value: "15 February 2027" },
          ],
        },
      ],
      text: ["Your answers are collected anonymously."],
    },
    lm: {
      title: "Getting started with algorithms",
      description: "The first two chapters of the lecture script as a learning module.",
      sections: [
        {
          heading: "Learning module",
          properties: [
            { name: "Pages", value: "14" },
            { name: "Learning progress", value: "Not started" },
          ],
        },
      ],
      links: [
        { title: "1 · What is an algorithm?", url: `${base}ilias.php?ref_id=${id}&cmd=getPage&pg_id=71` },
        { title: "2 · Describing algorithms", url: `${base}ilias.php?ref_id=${id}&cmd=getPage&pg_id=72` },
        { title: "3 · Worked example", url: `${base}ilias.php?ref_id=${id}&cmd=getPage&pg_id=73` },
      ],
    },
    wiki: {
      title: "Course glossary wiki",
      description: "Definitions collected by the seminar group.",
      sections: [
        {
          heading: "Wiki",
          properties: [
            { name: "Pages", value: "3 example pages" },
            { name: "Last edited", value: "Example date" },
          ],
        },
      ],
      links: [
        { title: "Algorithm", url: `${base}ilias.php?ref_id=${id}&cmd=showPage&wid=11` },
        { title: "Recursion", url: `${base}ilias.php?ref_id=${id}&cmd=showPage&wid=12` },
      ],
    },
    blog: {
      title: "Study notes blog",
      description: "Weekly notes from the tutoring team.",
      links: [
        { title: "Week 1 — Sorting in practice", url: `${base}ilias.php?ref_id=${id}&cmd=showPost&blog_posting=21` },
        { title: "Week 2 — Graphs everywhere", url: `${base}ilias.php?ref_id=${id}&cmd=showPost&blog_posting=22` },
      ],
    },
    sess: {
      title: "Excursion: university library tour",
      description: "Meet at the main entrance. Bring your student card.",
      sections: [
        {
          heading: "Session",
          properties: [
            { name: "Date", value: "Tuesday, 20 January 2027, 10:00–12:00" },
            { name: "Location", value: "Universitätsbibliothek, main entrance" },
            { name: "Booking required", value: "No" },
          ],
        },
      ],
    },
    poll: {
      title: "Preferred exercise slot",
      description: "Vote for the tutorial time that suits you best.",
      sections: [
        {
          heading: "Poll",
          properties: [
            { name: "Ends", value: "25 January 2027" },
            { name: "Your vote", value: "Not voted yet" },
          ],
        },
      ],
    },
    book: {
      title: "Lab places booking",
      description: "Reserve a place in the computer lab.",
      sections: [
        {
          heading: "Booking",
          properties: [
            { name: "Available places", value: "Example pool" },
            { name: "Booking period", value: "Until 1 February 2027" },
          ],
        },
      ],
    },
    glos: {
      title: "Terms glossary",
      description: "Definitions for the lecture.",
      links: [
        { title: "Algorithm", url: `${base}ilias.php?ref_id=${id}&cmd=showDefinition&term_id=31` },
      ],
    },
  };
  const rich = known[type];
  return {
    type,
    id,
    title: rich?.title || `Example ${name.toLowerCase()}`,
    description: rich?.description || "Example content for this ILIAS object type.",
    sections: rich?.sections || [
      {
        heading: name,
        properties: [{ name: "Availability", value: "Example object" }],
      },
    ],
    properties: rich?.sections?.flatMap((s) => s.properties) || [],
    text: rich?.text || [],
    items: [],
    links: rich?.links || [],
    actions: rich?.actions || [{ title: "Information", url: sourceUrl }],
    sourceUrl,
    recognized: true,
  };
}

export function demoObjectChild(type: string, id: string, index: number) {
  const page = demoObjectPage(type, id);
  const link = page.links[index];
  if (!link) return null;
  return {
    title: link.title.replace(/^\d+ · /, ""),
    text: [],
    bodyHtml:
      "<p>This is an example page. In a connected account, the page content is read from ILIAS and shown here.</p><p>Paragraphs, lists, and formatting from the original page are preserved; interactive elements stay in ILIAS.</p>",
    sourceUrl: link.url,
    recognized: true,
  };
}