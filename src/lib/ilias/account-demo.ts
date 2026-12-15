import { FREIBURG } from "./config";
import type { CalendarData, MailData } from "./account-parser";
import type { Item } from "./types";

export function demoCalendar(): CalendarData {
  return {
    title: "Calendar",
    sourceUrl: `${FREIBURG}ilias.php?baseClass=ilCalendarInboxGUI`,
    recognized: true,
    events: [
      {
        title: "Algorithms lecture",
        dateLabel: "Tue, 13 Jan 2027, 10:00–12:00",
        description: "Weekly lecture in HS 1.",
        sourceUrl: `${FREIBURG}ilias.php?baseClass=ilCalendarInboxGUI`,
      },
      {
        title: "Exercise group 02",
        dateLabel: "Tue, 13 Jan 2027, 14:00–16:00",
        description: "Tutorial session.",
        sourceUrl: `${FREIBURG}ilias.php?baseClass=ilCalendarInboxGUI`,
      },
      {
        title: "Library tour (session)",
        dateLabel: "Tue, 20 Jan 2027, 10:00–12:00",
        description: "Meet at the main entrance.",
        sourceUrl: `${FREIBURG}ilias.php?baseClass=ilCalendarInboxGUI`,
      },
    ],
  };
}

export function demoMail(): MailData {
  return {
    title: "Inbox",
    sourceUrl: `${FREIBURG}ilias.php?baseClass=ilMailGUI`,
    recognized: true,
    messages: [
      {
        sender: "tutor@example.org",
        subject: "Exercise 3 feedback is ready",
        date: "12 Jan 2027, 09:41",
        unread: true,
        sourceUrl: `${FREIBURG}ilias.php?baseClass=ilMailGUI`,
      },
      {
        sender: "lecturer@example.org",
        subject: "Slides for Tuesday’s lecture",
        date: "11 Jan 2027, 18:02",
        unread: false,
        sourceUrl: `${FREIBURG}ilias.php?baseClass=ilMailGUI`,
      },
    ],
  };
}

export function demoGradedWork(): Item[] {
  const item = (id: string, type: string, title: string, meta: string): Item => ({
    id,
    type,
    title,
    description: "",
    meta,
    context: "Introduction to Computer Science",
    available: true,
    sourceUrl: `${FREIBURG}goto.php?target=${type}_${id}&demo=1`,
  });
  return [
    item("403", "tst", "Check your understanding", "Test · Introduction to Computer Science"),
    item("401", "exc", "Exercises / Übungen", "Exercise · Introduction to Computer Science"),
    item("404", "svy", "Course evaluation survey", "Survey · Introduction to Computer Science"),
  ];
}