import type { Breadcrumb, IliasPage, Item } from "./types";
const base = "https://ilias.uni-freiburg.de/";
const demoPageSize = 6;
const item = (
  id: string,
  type: string,
  title: string,
  description = "",
  meta = "",
  context?: string,
): Item => ({
  id,
  type,
  title,
  description,
  meta,
  ...(context ? { context } : {}),
  available: true,
  sourceUrl: `${base}goto.php?target=${type}_${id}`,
});
export const demoCourses = [
  item(
    "101",
    "crs",
    "Introduction to Computer Science",
    "Algorithms, data structures, and the art of solving problems.",
    "Winter semester · Example course",
  ),
  item(
    "102",
    "crs",
    "Linear Algebra I",
    "Vectors, matrices, and the structures behind them.",
    "Winter semester · Example course",
  ),
  item(
    "103",
    "crs",
    "Human–Computer Interaction",
    "Understanding people. Designing better interactions.",
    "Winter semester · Example course",
  ),
  item(
    "104",
    "crs",
    "Foundations of Mathematics",
    "Logic, proofs, and a language for clear thinking.",
    "Winter semester · Example course",
  ),
];
const demoGroups = [
  item(
    "601",
    "grp",
    "Gruppe 02",
    "Exercise group for the Algorithms course. Tuesdays, 14:00–16:00.",
    "Group · Example group",
    "Introduction to Computer Science › Exercise groups",
  ),
  item(
    "602",
    "grp",
    "Gruppe 02",
    "Exercise group for Linear Algebra. Wednesdays, 10:00–12:00.",
    "Group · Example group",
    "Linear Algebra I › Exercise groups",
  ),
  item(
    "603",
    "grp",
    "Gruppe 02",
    "Exercise group for HCI. Thursdays, 16:00–18:00.",
    "Group · Example group",
    "Human–Computer Interaction › Exercise groups",
  ),
];
/** Deep demo index: every course and its materials, with duplicate names in context. */
export function demoSearchItems() {
  const items = [...demoCourses];
  for (const course of demoCourses) {
    const firstPage = demoPage("crs", course.id);
    const materials = firstPage.pages
      ? firstPage.pages.flatMap((page) => demoPage("crs", course.id, page).items)
      : firstPage.items;
    for (const material of materials)
      items.push({
        ...material,
        id: `${course.id}${material.id}`,
        context: material.context || course.title,
      });
    for (const material of demoPage("fold", "201").items)
      items.push({
        ...material,
        id: `${course.id}9${material.id}`,
        context: `${course.title} › Lecture materials`,
      });
  }
  items.push(...demoGroups);
  return items;
}
function demoBreadcrumbs(type?: string, id?: string): Breadcrumb[] {
  const course = demoCourses.find((c) => c.id === id);
  const group =
    type === "grp" ? demoGroups.find((g) => g.id === id) : undefined;
  if (type === "crs" && course)
    return [{ title: course.title, type: "crs", id: course.id }];
  if (type === "grp" && group) {
    const courseTitle = group.context?.split("›")[0].trim();
    const parent = demoCourses.find((entry) => entry.title === courseTitle);
    if (parent)
      return [
        { title: parent.title, type: "crs", id: parent.id },
        { title: group.title, type: "grp", id: group.id },
      ];
  }
  if (type === "fold")
    return [
      { title: "Introduction to Computer Science", type: "crs", id: "101" },
      { title: "Lecture materials", type: "fold", id: "201" },
    ];
  return [];
}
export function demoPage(type?: string, id?: string, page = 0): IliasPage {
  const course = demoCourses.find((c) => c.id === id);
  const group =
    type === "grp" ? demoGroups.find((g) => g.id === id) : undefined;
  const isFolder = type === "fold";
  const listed: IliasPage = {
    title:
      group?.title ||
      (isFolder ? "Lecture materials" : course?.title || "Your learning space"),
    description:
      group?.description ||
      (isFolder
        ? "Slides and reading, all in one place."
        : course?.description || ""),
    sourceUrl: group?.sourceUrl || `${base}ilias.php?baseClass=ilDashboardGUI`,
    authenticated: true,
    userName: "Alex",
    hasMore: false,
    notices: [],
    breadcrumbs: demoBreadcrumbs(type, id),
    tools:
      course || isFolder || group
        ? [
            { title: "Content", url: base },
            { title: "Members", url: base },
            { title: "Learning progress", url: base },
          ]
        : [],
    text: group
      ? [
          "This is an example exercise group. In a connected account, the group members and materials come from your ILIAS course.",
        ]
      : course
        ? [
            "Welcome to the course. Start with the lecture materials, then work through the weekly exercises.",
            "Office hours: Tuesdays, 14:00–15:00. Please use the course forum for questions about the material.",
          ]
        : [],
    items: group
      ? demoPage("fold", "201").items.map((material) => ({
          ...material,
          context: group.title,
        }))
      : isFolder
        ? [
            item(
              "301",
              "file",
              "01 — Getting started.pdf",
              "Lecture slides · Example PDF",
              "PDF · 1 page",
              "Lecture materials",
            ),
            item(
              "302",
              "file",
              "02 — Thinking in algorithms.pdf",
              "Lecture slides · Example PDF",
              "PDF · 1 page",
              "Lecture materials",
            ),
          ]
        : course
          ? [
              item(
                "201",
                "fold",
                "Lecture materials",
                "Slides and reading for every lecture.",
                "2 example files",
                course.title,
              ),
              item(
                "301",
                "file",
                "Course handbook.pdf",
                "Everything you need to get started.",
                "PDF · 1 page",
                course.title,
              ),
              item(
                "401",
                "exc",
                "Exercises / Übungen",
                "Übungseinheiten, Abgaben und Bewertungen.",
                "Übungseinheiten · Tutor workspace",
                course.title,
              ),
              item(
                "402",
                "frm",
                "Questions & discussion",
                "A place to ask, help, and learn together.",
                "",
                course.title,
              ),
              item(
                "403",
                "tst",
                "Check your understanding",
                "A short practice quiz after the first lecture.",
                "",
                course.title,
              ),
              item(
                "405",
                "lm",
                "Getting started with algorithms",
                "The first chapters of the lecture script.",
                "",
                course.title,
              ),
              item(
                "406",
                "wiki",
                "Course glossary wiki",
                "Definitions collected by the seminar group.",
                "",
                course.title,
              ),
              item(
                "408",
                "sess",
                "Excursion: university library tour",
                "Meet at the main entrance. Bring your student card.",
                "",
                course.title,
              ),
              item(
                "409",
                "file",
                "03 — Recursion.pdf",
                "Lecture slides · Example PDF",
                "PDF · 1 page",
                course.title,
              ),
              item(
                "410",
                "exc",
                "Exercise 2: Sorting networks",
                "Übungseinheiten, Abgaben und Bewertungen.",
                "Übungseinheiten · Tutor workspace",
                course.title,
              ),
              item(
                "411",
                "lm",
                "Analysing algorithms",
                "The later chapters of the lecture script.",
                "",
                course.title,
              ),
              item(
                "412",
                "wiki",
                "Complexity glossary",
                "Definitions collected by the seminar group.",
                "",
                course.title,
              ),
            ]
          : demoCourses,
  };
  const requestedPage =
    Number.isInteger(page) && page >= 0 && page <= 9999 ? page : 0;
  const pageCount = Math.max(1, Math.ceil(listed.items.length / demoPageSize));
  const currentPage = Math.min(requestedPage, pageCount - 1);
  return {
    ...listed,
    hasMore: currentPage < pageCount - 1,
    ...(pageCount > 1
      ? {
          pages: Array.from({ length: pageCount }, (_, index) => index),
          page: currentPage,
        }
      : {}),
    items: listed.items.slice(
      currentPage * demoPageSize,
      (currentPage + 1) * demoPageSize,
    ),
  };
}
