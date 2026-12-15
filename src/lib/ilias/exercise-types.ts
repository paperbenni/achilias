import type { Workspace } from "./types";
import type { AssessmentStatus } from "./exercise-validation";
export type {
  AssessmentStatus,
  AssessmentInput,
  UnitInput,
} from "./exercise-validation";
export type ExerciseUnit = {
  id: string;
  title: string;
  type: string;
  start: string;
  deadline: string;
  mandatory: string;
  instructions: string;
  sourceUrl: string;
  editUrl?: string;
};
export type Submission = {
  id: string;
  name: string;
  login: string;
  team: boolean;
  /** Team members for team rows, when ILIAS listed them separately. */
  members?: string[];
  submitted: string | null;
  late: boolean | null;
  status: AssessmentStatus | null;
  mark: string | null;
  notice: string | null;
  feedback: string | null;
  downloadUrl?: string;
  feedbackUrl?: string;
  originalUrl: string;
  canAssess: boolean;
  version: string;
};
export type UnitSettings = {
  title: string;
  instruction: string;
  instructionText: string;
  start: string;
  deadlineMode: string;
  deadline: string;
  lateDeadline: string;
  mandatory: boolean;
  version: string;
  canEdit: boolean;
  limitation?: string;
};
export type TeamMemberCandidate = {
  login: string;
  label: string;
  id: string;
};
export type PeerReviewState = {
  workspace: Workspace;
  exerciseId: string;
  unitId: string;
  peers: PeerReviewPeer[];
  peerId?: string;
  form: { fields: PeerReviewField[]; recipient?: string } | null;
  /** Why the form cannot be submitted natively, when ILIAS offered an unsupported one. */
  unsupportedReason?: string;
  writeAllowed: boolean;
  sourceUrl?: string;
};
export type ExerciseState = {
  writeAllowed: boolean;
  workspace: Workspace;
  exerciseId: string;
  unitId?: string;
  creating: boolean;
  units: ExerciseUnit[];
  submissions: Submission[];
  submissionsKnown: boolean;
  settings: UnitSettings | null;
  canCreate: boolean;
  tutor: boolean;
  recognized: boolean;
  hasMore: boolean;
  bulkDownload: boolean;
  sourceUrl: string;
  ownSubmission: OwnSubmission | null;
  /** Tutor peer-review overview rows for the selected unit, when offered. */
  peerReviews?: PeerReviewRow[];
  /** Peers this learner must review (give-feedback panel), when offered. */
  peerReviewPeers?: PeerReviewPeer[];
};
/** One file the learner has already handed in. The id is empty when ILIAS
 * only listed the title (the no-upload panel path). downloadUrl is
 * server-side only and stripped before the state reaches the browser. */
export type OwnSubmissionFile = {
  id: string;
  title: string;
  date: string;
  late: boolean | null;
  owner: string;
  downloadUrl?: string;
};
/** The learner's own submission panel for one unit, when ILIAS offers one. */
export type OwnPeerReviewStatus = {
  given?: string;
  received?: string;
  deadline?: string;
  giveUrl?: string;
};
export type PeerReviewPeer = {
  peerId: string;
  title: string;
  valid: boolean | null;
  lastUpdate: string;
};
export type PeerReviewField = {
  name: string;
  label: string;
  kind: "text" | "select" | "checkbox" | "rating" | "file";
  value: string;
  options?: { value: string; label: string }[];
  required?: boolean;
  /** Criterion id for rating fields (AJAX crit_id parameter). */
  critId?: string;
  /** Existing file titles for file criteria. */
  existingFiles?: string[];
  /** Deletion checkbox name for file criteria, when offered. */
  deleteField?: string;
};
export type PeerReviewRow = {
  recipient: string;
  giver: string;
  /** ILIAS marks the review valid once the giver submitted it. */
  valid: boolean;
};
export type OwnSubmissionTeam = {
  members: string[];
  /** Aligned with members when ILIAS rendered row checkboxes; else "". */
  memberIds?: string[];
  canCreateTeam?: boolean;
  canDeleteTeam?: boolean;
  sourceUrl: string;
};
export type OwnSubmission = {
  recognized: boolean;
  canUpload: boolean;
  /** The learner's own team for team units, when ILIAS lists one. */
  team?: OwnSubmissionTeam;
  peerReview?: OwnPeerReviewStatus;
  /** ILIAS offers the ZIP upload form (extracts into separate files). */
  canUploadZip?: boolean;
  files: OwnSubmissionFile[];
  maxFiles?: number;
  maxFileSize?: number;
  lateWarning: boolean;
  sourceUrl: string;
};
export type OwnSubmissionOutcome = {
  name: string;
  status: "confirmed" | "failed" | "unconfirmed" | "unverified" | "skipped";
  message: string;
};
export function exerciseHref(
  exerciseId: string,
  demo = false,
  unitId?: string,
) {
  return `/exercises/${exerciseId}${unitId ? `/units/${unitId}` : ""}${demo ? "?demo=1" : ""}`;
}

/** A row counts as submitted when ILIAS shows a date or any uploaded file. */
export function hasSubmission(row: Submission) {
  return !!row.submitted || !!row.downloadUrl;
}

export function submissionCounts(rows: Submission[], known: boolean) {
  return {
    all: known ? rows.length : null,
    review:
      known && !rows.some((row) => hasSubmission(row) && row.status === null)
        ? rows.filter((row) => hasSubmission(row) && row.status === "notgraded")
            .length
        : null,
    missing:
      known && !rows.some((row) => row.submitted === null && !row.downloadUrl)
        ? rows.filter((row) => row.submitted === "" && !row.downloadUrl).length
        : null,
    late:
      known && !rows.some((row) => row.late === null)
        ? rows.filter((row) => row.late).length
        : null,
  };
}
