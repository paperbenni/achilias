import type {
  ExerciseState,
  ExerciseUnit,
  Submission,
  UnitSettings,
} from "./exercise-types";
const base = "https://ilias.uni-freiburg.de/";
export const demoExerciseUnits: ExerciseUnit[] = [
  {
    id: "501",
    title: "Übung 01 — Algorithms",
    type: "File submission",
    start: "02 Nov 2026, 09:00",
    deadline: "09 Nov 2026, 18:00",
    mandatory: "Yes",
    instructions:
      "<p>Solve tasks 1–3. Explain your approach and upload a PDF.</p>",
    sourceUrl: base,
    editUrl: base,
  },
  {
    id: "502",
    title: "Übung 02 — Recursion",
    type: "Team file submission",
    start: "09 Nov 2026, 09:00",
    deadline: "16 Nov 2026, 18:00",
    mandatory: "Yes",
    instructions:
      "<p>Work with your team. Submit one PDF with all members listed.</p>",
    sourceUrl: base,
    editUrl: base,
  },
];
export function demoUnitSettings(id?: string): UnitSettings {
  const second = id === "502";
  return {
    title: id
      ? demoExerciseUnits.find((unit) => unit.id === id)?.title ||
        "New exercise unit"
      : "",
    instruction: id
      ? demoExerciseUnits.find((unit) => unit.id === id)?.instructions || ""
      : "",
    instructionText: id
      ? "Solve the tasks, explain your approach, and submit a PDF."
      : "",
    start: second ? "2026-11-09T09:00" : "2026-11-02T09:00",
    deadlineMode: "0",
    deadline: second ? "2026-11-16T18:00" : "2026-11-09T18:00",
    lateDeadline: "",
    mandatory: true,
    version: "demo",
    canEdit: true,
  };
}
export function demoSubmissions(team: boolean): Submission[] {
  return [
    {
      id: "701",
      name: team ? "Maya Chen · Jonas Becker" : "Maya Chen",
      login: team ? "Team 12" : "maya.chen",
      submitted: "08 Nov 2026, 14:32",
      late: false,
      status: "notgraded",
      mark: "",
      notice: "",
      feedback: "",
      downloadUrl: base,
      feedbackUrl: base,
      team,
      originalUrl: base,
      canAssess: true,
      version: "demo",
    },
    {
      id: "702",
      name: team ? "Lea Fischer · Samir Haddad" : "Jonas Becker",
      login: team ? "Team 15" : "jonas.becker",
      submitted: "09 Nov 2026, 19:12",
      late: true,
      status: "passed",
      mark: "8 / 10",
      notice: "Check explanation for task 3 next week.",
      feedback: "Good work. Make the loop invariant explicit next time.",
      downloadUrl: base,
      feedbackUrl: base,
      team,
      originalUrl: base,
      canAssess: true,
      version: "demo",
    },
    {
      id: "703",
      name: team ? "No team assigned" : "Lea Fischer",
      login: team ? "" : "lea.fischer",
      submitted: "",
      late: false,
      status: "notgraded",
      mark: "",
      notice: "",
      feedback: "",
      team,
      originalUrl: base,
      canAssess: !team,
      version: "demo",
    },
  ];
}
export function demoExercise(state: ExerciseState): ExerciseState {
  const currentUnit = state.unitId
    ? demoExerciseUnits.find((unit) => unit.id === state.unitId)
    : undefined;
  state.workspace.page.title =
    currentUnit?.title ||
    (state.creating ? "New exercise unit" : "Algorithms — Übungen");
  state.workspace.page.breadcrumbs = [
    { title: "Introduction to Computer Science", type: "crs", id: "101" },
    { title: "Algorithms — Übungen", type: "exc", id: "401" },
  ];
  return {
    ...state,
    bulkDownload: true,
    submissionsKnown: true,
    units: structuredClone(demoExerciseUnits),
    submissions: state.unitId
      ? demoSubmissions(state.unitId === "502").map((row) =>
          ["501", "502"].includes(state.unitId!)
            ? row
            : {
                ...row,
                submitted: "",
                late: false,
                status: "notgraded" as const,
                mark: "",
                notice: "",
                feedback: "",
                downloadUrl: undefined,
              },
        )
      : [],
    settings:
      state.unitId || state.creating ? demoUnitSettings(state.unitId) : null,
    tutor: true,
    canCreate: true,
    recognized: true,
    peerReviews: [
        { recipient: "Maya Chen", giver: "Alex Example", valid: true },
        { recipient: "Alex Example", giver: "Jonas Becker", valid: false },
      ],
      ownSubmission: {
      recognized: true,
      peerReview: {
        given: "1 of 2",
        received: "0",
        deadline: "20 Nov 2026, 18:00 (demo)",
        giveUrl: base,
      },
      team: {
        members: ["Alex Example", "Maya Chen", "Jonas Becker"],
        memberIds: ["9001", "9002", "9003"],
        canDeleteTeam: true,
        sourceUrl: base,
      },
      canUpload: true,
      canUploadZip: true,
      lateWarning: false,
      maxFiles: 18,
      maxFileSize: 32 * 1024 * 1024,
      sourceUrl: base,
      files: [
        {
          id: "801",
          title: "algorithms-exercises.pdf",
          date: "08 Nov 2026, 14:32",
          late: false,
          owner: "",
        },
        {
          id: "802",
          title: "proof-notes.txt",
          date: "08 Nov 2026, 14:35",
          late: false,
          owner: "",
        },
      ],
    },
  };
}

export function demoPeerReviewData(peerId?: string) {
  const peers = [
    {
      peerId: "9002",
      title: "Maya Chen",
      valid: false,
      lastUpdate: "",
    },
    {
      peerId: "9003",
      title: "Jonas Becker",
      valid: true,
      lastUpdate: "10 Nov 2026, 12:00",
    },
  ];
  const form = peerId
    ? {
        fields: [
          {
            name: "prccc_text_11",
            label: "Clarity of the explanation",
            kind: "text" as const,
            value: "Clear structure, but the base case needs an example.",
          },
          {
            name: "prccc_bool_12",
            label: "Requirements met",
            kind: "select" as const,
            value: "1",
            options: [
              { value: "", label: "Please select" },
              { value: "1", label: "Yes" },
              { value: "-1", label: "No" },
            ],
          },
          {
            name: "prccc_rating_21",
            label: "Overall impression",
            kind: "rating" as const,
            value: "3",
            critId: "21",
            options: [1, 2, 3, 4, 5].map((n) => ({
              value: String(n),
              label: String(n),
            })),
          },
          {
            name: "prccc_file_31",
            label: "Work file",
            kind: "file" as const,
            value: "draft-notes.pdf",
            existingFiles: ["draft-notes.pdf"],
            deleteField: "prccc_file_31_delete",
          },
          {
            name: "prccc_bool_13",
            label: "Images included",
            kind: "checkbox" as const,
            value: "",
          },
        ],
        recipient: peers.find((peer) => peer.peerId === peerId)?.title,
      }
    : null;
  return { peers, peerId, form };
}