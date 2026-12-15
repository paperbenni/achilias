import { readUpstreamText } from "./client";
import { liveWriteAllowed, requireLiveWrite } from "./write-policy";
import { assessmentProblem, unitProblem } from "./exercise-validation";
import { load } from "cheerio";
import { sanitizeIliasHtml } from "./html";
import { fetchAuthenticatedHtml, fetchUpstream, IliasError } from "./client";
import { objectUrl, upstreamUrl } from "./config";
import { validObjectId } from "./identifiers";
import { emptyPage, getWorkspaceContext } from "./workspace-context";
import type { Session } from "./session";
import type {
  AssessmentInput,
  ExerciseState,
  UnitInput,
} from "./exercise-types";
import {
  exerciseChainCommand,
  exerciseCommand,
  exerciseControls,
  exerciseVersion,
  formFields,
  findOwnPresentationUrl,
  findTeamAutocompleteUrl,
  parseCreateLink,
  parseExerciseUnits,
  findPeerReviewOverviewUrl,
  parseOwnPresentation,
  parseTeamRemoveForm,
  parsePeerReviewItemForm,
  parsePeerReviewPeers,
  parsePeerReviewOverview,
  parseOwnTeamPage,
  parseTeamAddForm,
  parseOwnSubmissionScreen,
  parseBulkDownloadForm,
  parseOwnDeleteForm,
  parseUnitDeleteForm,
  parseOwnUploadForm,

  parseGrading,
  parseUnitForm,
  type ParsedForm,
  formScopeMatches,
} from "./exercise-parser";
import { upstreamLink } from "./links";
import { demoExercise } from "./exercise-demo";
function validIds(...ids: string[]) {
  if (!ids.every(validObjectId))
    throw new IliasError("Invalid exercise address.", 400);
}
function scopedUnitUrl(
  instance: string,
  source: string,
  exerciseId: string,
  unitId: string,
) {
  const url = upstreamUrl(instance, source);
  if (
    !exerciseCommand(
      url.href,
      ["ilexercisemanagementgui"],
      ["members"],
      exerciseId,
    )
  )
    throw new IliasError("The exercise did not offer a submissions page.", 403);
  for (const key of [
    "member_id",
    "part_id",
    "action",
    "file",
    "delivered",
    "cmdMode",
  ])
    url.searchParams.delete(key);
  url.searchParams.set("ass_id", unitId);
  return url.href;
}
export async function fetchExercise(
  session: Session,
  exerciseId: string,
  unitId?: string,
  creating = false,
  details = true,
) {
  validIds(exerciseId, ...(unitId ? [unitId] : []));
  const root = await fetchAuthenticatedHtml(
    session,
    objectUrl(session.instance, "exc", exerciseId),
  );
  const controls = exerciseControls(root.html, root.url, exerciseId);
  // The editor catalog and the members page both hang off the exercise root,
  // so load them together instead of paying two ILIAS round trips in series.
  const catalogRequest =
    (details || creating) && controls.editorUrl
      ? fetchAuthenticatedHtml(session, controls.editorUrl)
      : Promise.resolve(root);
  const membersRequest = controls.membersUrl
    ? fetchAuthenticatedHtml(session, controls.membersUrl)
    : Promise.resolve(null);
  const [catalog, membersPage] = await Promise.all([
    catalogRequest,
    membersRequest,
  ]);
  const rootUnits = parseExerciseUnits(root.html, root.url, exerciseId);
  const units = new Map(
    [
      ...rootUnits,
      ...parseExerciseUnits(catalog.html, catalog.url, exerciseId),
    ].map((unit) => [unit.id, unit]),
  );
  const createUrl = parseCreateLink(catalog.html, catalog.url, exerciseId);
  let members = membersPage;
  if (members)
    for (const unit of parseExerciseUnits(
      members.html,
      members.url,
      exerciseId,
    ))
      if (!units.has(unit.id)) units.set(unit.id, unit);
  if (unitId && !units.has(unitId))
    throw new IliasError(
      "ILIAS has not offered this exercise unit to your account.",
      403,
    );
  if (members && unitId)
    members = await fetchAuthenticatedHtml(
      session,
      scopedUnitUrl(session.instance, members.url, exerciseId, unitId),
    );
  const selectedId =
    unitId ||
    (members && new URL(members.url).searchParams.get("ass_id")) ||
    [...units.keys()][0];
  const grading =
    members && selectedId
      ? parseGrading(members.html, members.url, exerciseId, selectedId)
      : null;
  const bulkDownload = Boolean(
    members &&
      unitId &&
      parseBulkDownloadForm(members.html, members.url, exerciseId, unitId),
  );
  const unit = unitId ? units.get(unitId) : undefined;
  const editorUrl = creating ? createUrl : details ? unit?.editUrl : undefined;
  const editor = editorUrl
    ? await fetchAuthenticatedHtml(session, editorUrl)
    : null;
  const settings = editor
    ? parseUnitForm(editor.html, editor.url, exerciseId, creating, unitId)
    : null;
  if (
    editor &&
    unitId &&
    new URL(editor.url).searchParams.get("ass_id") !== unitId
  )
    throw new IliasError(
      "ILIAS returned a different exercise unit. Open the original editor.",
      409,
    );
  if (unit && settings && editor)
    unit.instructions = sanitizeIliasHtml(
      settings.settings.instruction,
      editor.url,
    );
  return {
    root,
    catalog,
    units: [...units.values()],
    members,
    grading,
    bulkDownload,
    editor,
    settings,
    createUrl,
    controls,
  };
}
export async function getExerciseState(
  exerciseId: string,
  unitId?: string,
  demo = false,
  creating = false,
): Promise<ExerciseState> {
  const { workspace, session } = await getWorkspaceContext(demo);
  workspace.page = {
    ...emptyPage(
      objectUrl(workspace.instance, "exc", exerciseId),
      "Übungen / Exercises",
    ),
    authenticated: workspace.mode === "live",
  };
  const state: ExerciseState = {
    workspace,
    writeAllowed:
      demo || liveWriteAllowed(session, "exc", exerciseId),
    exerciseId,
    unitId,
    creating,
    units: [],
    submissions: [],
    submissionsKnown: false,
    settings: null,
    canCreate: false,
    tutor: false,
    recognized: false,
    hasMore: false,
    bulkDownload: false,
    sourceUrl: workspace.page.sourceUrl,
    ownSubmission: null,
  };
  if (demo) return demoExercise(state);
  if (session?.status !== "connected") return state;
  try {
    const result = await fetchExercise(session, exerciseId, unitId, creating);
    workspace.page = { ...result.root.page, items: [] };
    const currentUnit = unitId
      ? result.units.find((unit) => unit.id === unitId)
      : undefined;
    if (creating) workspace.page.title = "New exercise unit";
    else if (currentUnit) workspace.page.title = currentUnit.title;
    workspace.fetchedAt = new Date().toISOString();
    workspace.userName = result.root.page.userName || workspace.userName;
    const sourceUrl =
      (creating
        ? result.editor?.url
        : unitId
          ? result.members?.url || result.editor?.url
          : undefined) || result.root.url;
    workspace.page.sourceUrl = sourceUrl;
    let ownSubmission: ExerciseState["ownSubmission"] = null;
    if (unitId && !creating) {
      try {
        const discovered = await discoverOwnSubmissionInternal(
          session,
          exerciseId,
          unitId,
          result.root,
        );
        if (discovered.panel.recognized)
          ownSubmission = stripOwnDownloads(discovered.panel);
      } catch {
        ownSubmission = null;
      }
    }
    let peerReviews: ExerciseState["peerReviews"];
    if (unitId && !creating) {
      try {
        const overviewUrl = findPeerReviewOverviewUrl(
          result.catalog.html,
          result.catalog.url,
          exerciseId,
          unitId,
        );
        if (overviewUrl) {
          const overview = await fetchAuthenticatedHtml(session, overviewUrl);
          const parsed = parsePeerReviewOverview(
            overview.html,
            overview.url,
            exerciseId,
            unitId,
            overview.url,
          );
          if (parsed.recognized) peerReviews = parsed.rows;
        }
      } catch {
        peerReviews = undefined;
      }
    }
    return {
      ...state,
      bulkDownload: result.bulkDownload,
      ...(peerReviews ? { peerReviews } : {}),
      ownSubmission,
      units: result.units,
      submissions: unitId ? result.grading?.submissions || [] : [],
      submissionsKnown: result.grading?.recognized || false,
      settings: result.settings?.settings || null,
      canCreate: !!result.createUrl,
      tutor: !!result.controls.membersUrl,
      recognized:
        result.units.length > 0 ||
        !!result.controls.editorUrl ||
        !!result.grading?.recognized,
      hasMore: result.grading?.hasMore || false,
      sourceUrl,
    };
  } catch (error) {
    workspace.error =
      error instanceof Error ? error.message : "Could not load this exercise.";
    return state;
  }
}
export function validateAssessment(input: AssessmentInput) {
  const problem = assessmentProblem(input);
  if (problem) throw new IliasError(problem, 400);
}
function submitFields(form: ParsedForm) {
  const fields = new URLSearchParams(form.fields);
  for (const key of [...fields.keys()])
    if (/^cmd(?:\[|$)/i.test(key)) fields.delete(key);
  if (form.command) fields.set(...form.command);
  return fields;
}
async function postForm(
  session: Session,
  form: ParsedForm,
  fields: URLSearchParams,
) {
  if (!formScopeMatches(form.action, [...fields]))
    throw new IliasError(
      "The ILIAS form contains conflicting routing fields. Use the original editor.",
      409,
    );
  const { response, url } = await fetchUpstream(session, form.action, {
    form: fields,
  });
  const html = await readUpstreamText(response);
  const $ = load(html);
  if (
    $('.ilFormAlert, .alert-danger, .ilFailureMessage, [aria-invalid="true"]')
      .length
  )
    throw new IliasError(
      "ILIAS did not accept these changes. Check the original form for validation details.",
      422,
    );
  return { html, url };
}
export async function saveAssessment(
  session: Session,
  exerciseId: string,
  unitId: string,
  memberId: string,
  input: AssessmentInput,
) {
  validIds(exerciseId, unitId, memberId);
  validateAssessment(input);
  requireLiveWrite(session, "exc", exerciseId);
  const current = await fetchExercise(
    session,
    exerciseId,
    unitId,
    false,
    false,
  );
  const row = current.grading?.submissions.find((row) => row.id === memberId);
  const form = current.grading?.form;
  if (!row?.canAssess || !form)
    throw new IliasError(
      "ILIAS has not granted assessment access to this participant or team.",
      403,
    );
  if (row.version !== input.version)
    throw new IliasError(
      "This assessment changed since you opened it. Refresh before editing it again.",
      409,
    );
  if (
    (input.mark !== undefined && row.mark === null) ||
    (input.notice !== undefined && row.notice === null)
  )
    throw new IliasError(
      "ILIAS has not exposed those assessment fields. Use the original view.",
      409,
    );
  const fields = submitFields(form);
  // ILIAS loops over listed_part_ids, not selected checkboxes. Send exactly one row.
  for (const name of [...new Set([...fields.keys()])])
    if (
      /^(?:listed_part_ids|sel_part_ids|listed_idl_ids|status|mark|notice)(?:\[|$)/.test(
        name,
      )
    )
      fields.delete(name);
  fields.set("listed_part_ids[]", memberId);
  fields.set(`status[${memberId}]`, input.status);
  if (input.mark !== undefined) fields.set(`mark[${memberId}]`, input.mark);
  if (input.notice !== undefined)
    fields.set(`notice[${memberId}]`, input.notice);
  await postForm(session, form, fields);
  const updated = await fetchExercise(
    session,
    exerciseId,
    unitId,
    false,
    false,
  );
  const saved = updated.grading?.submissions.find((row) => row.id === memberId);
  if (
    !saved ||
    saved.status !== input.status ||
    (input.mark !== undefined && saved.mark !== input.mark.trim()) ||
    (input.notice !== undefined && saved.notice !== input.notice.trim())
  )
    throw new IliasError(
      "The request was submitted, but its saved values could not be confirmed. Refresh or check ILIAS before retrying.",
      409,
    );
  return saved;
}
export function validateUnit(input: UnitInput) {
  const problem = unitProblem(input);
  if (problem) throw new IliasError(problem, 400);
}
const plainHtml = (text: string) =>
  text
    .split(/\r?\n/)
    .map(
      (line) =>
        `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") || "<br>"}</p>`,
    )
    .join("");
export async function saveExerciseUnit(
  session: Session,
  exerciseId: string,
  unitId: string | undefined,
  input: UnitInput,
) {
  validateUnit(input);
  validIds(...(unitId ? [exerciseId, unitId] : [exerciseId]));
  requireLiveWrite(session, "exc", exerciseId);
  const current = await fetchExercise(session, exerciseId, unitId, !unitId);
  const editor = current.settings;
  if (!editor?.settings.canEdit)
    throw new IliasError(
      editor?.settings.limitation ||
        "ILIAS has not offered a supported exercise editor.",
      403,
    );
  if (unitId && editor.settings.version !== input.version)
    throw new IliasError(
      "This exercise unit changed since you opened it. Refresh before saving.",
      409,
    );
  const fields = submitFields(editor.form);
  fields.set("title", input.title.trim());
  if (input.instruction !== undefined)
    fields.set("instruction", plainHtml(input.instruction));
  fields.set("start_time", input.start);
  fields.set("deadline_mode", input.deadlineMode);
  // Preserve inactive date values, as the original form does.
  if (input.deadlineMode === "0") {
    fields.set("deadline", input.deadline);
    fields.set("deadline2", input.lateDeadline);
  }
  if (input.mandatory) fields.set("mandatory", "1");
  else fields.delete("mandatory");
  const posted = await postForm(session, editor.form, fields);
  const savedId =
    unitId || new URL(posted.url).searchParams.get("ass_id") || "";
  if (
    !validObjectId(savedId) ||
    (!unitId && current.units.some((unit) => unit.id === savedId))
  )
    throw new IliasError(
      "The request was submitted. Open ILIAS to check whether the new unit was created before retrying.",
      409,
    );
  const updated = await fetchExercise(session, exerciseId, savedId);
  const saved = updated.settings?.settings;
  if (
    !saved ||
    saved.title !== input.title.trim() ||
    saved.start !== input.start ||
    saved.deadlineMode !== input.deadlineMode ||
    saved.mandatory !== input.mandatory ||
    (input.instruction !== undefined &&
      saved.instructionText.trim() !== input.instruction.trim()) ||
    (input.deadlineMode === "0" &&
      (saved.deadline !== input.deadline ||
        saved.lateDeadline !== input.lateDeadline))
  )
    throw new IliasError(
      "The request was submitted, but the saved schedule could not be confirmed. Check ILIAS before retrying.",
      409,
    );
  return { unitId: savedId, settings: saved };
}
function feedbackHtml(text: string, contentType: string) {
  if (!contentType.includes("json")) return text;
  const value = JSON.parse(text);
  if (typeof value === "string") return value;
  if (typeof value.html === "string") return value.html;
  throw new IliasError(
    "This ILIAS feedback dialog needs the original interface.",
    409,
  );
}
async function feedbackForm(
  session: Session,
  exerciseId: string,
  unitId: string,
  memberId: string,
) {
  const current = await fetchExercise(
    session,
    exerciseId,
    unitId,
    false,
    false,
  );
  const row = current.grading?.submissions.find((row) => row.id === memberId);
  if (!row?.feedbackUrl)
    throw new IliasError(
      "ILIAS has not offered learner feedback for this participant or team.",
      403,
    );
  const { response, url } = await fetchUpstream(session, row.feedbackUrl);
  const $ = load(
    feedbackHtml(
      await readUpstreamText(response),
      response.headers.get("content-type") || "",
    ),
  );
  const form = $("form")
    .filter((_, form) => $(form).find("textarea[name]").length === 1)
    .first();
  const action = upstreamLink(form.attr("action") || "", url);
  if (
    !action ||
    !formScopeMatches(action, formFields($, form)) ||
    !exerciseCommand(
      action,
      ["ilexercisesubmissionfeedbackgui"],
      ["validateandsubmitfeedbackform"],
      exerciseId,
      unitId,
      memberId,
    )
  )
    throw new IliasError(
      "This ILIAS feedback form needs the original editor.",
      409,
    );
  const textarea = form.find("textarea[name]");
  const value = String(textarea.val() || "");
  return {
    value,
    version: exerciseVersion([memberId, value]),
    name: textarea.attr("name")!,
    form: { action, fields: formFields($, form) },
  };
}
export async function getLearnerFeedback(
  session: Session,
  exerciseId: string,
  unitId: string,
  memberId: string,
) {
  validIds(exerciseId, unitId, memberId);
  const { value, version } = await feedbackForm(
    session,
    exerciseId,
    unitId,
    memberId,
  );
  return { value, version };
}
export async function saveLearnerFeedback(
  session: Session,
  exerciseId: string,
  unitId: string,
  memberId: string,
  value: string,
  version: string,
) {
  validIds(exerciseId, unitId, memberId);
  if (
    typeof value !== "string" ||
    value.length > 4000 ||
    typeof version !== "string"
  )
    throw new IliasError(
      "Learner feedback is limited to 4,000 characters.",
      400,
    );
  requireLiveWrite(session, "exc", exerciseId);
  const current = await feedbackForm(session, exerciseId, unitId, memberId);
  if (current.version !== version)
    throw new IliasError(
      "The learner feedback changed. Reopen the editor before saving.",
      409,
    );
  if (current.value.replace(/\r\n/g, "\n") === value.replace(/\r\n/g, "\n"))
    return { value: current.value, version: current.version };
  const fields = submitFields(current.form);
  fields.set(current.name, value);
  await postForm(session, current.form, fields);
  const saved = await feedbackForm(session, exerciseId, unitId, memberId);
  if (saved.value.replace(/\r\n/g, "\n") !== value.replace(/\r\n/g, "\n"))
    throw new IliasError(
      "Feedback was submitted but could not be confirmed. Check ILIAS before sending again.",
      409,
    );
  return { value: saved.value, version: saved.version };
}

export const MAX_OWN_UPLOAD_BYTES = 64 * 1024 * 1024;
export type OwnUploadFile = {
  name: string;
  type?: string;
  data: Uint8Array | ArrayBuffer;
};
function byteLength(data: Uint8Array | ArrayBuffer) {
  return data instanceof Uint8Array ? data.byteLength : data.byteLength;
}
function validateOwnFiles(files: OwnUploadFile[]) {
  if (!files.length)
    throw new IliasError("No file was selected for upload.", 400);
  if (files.length > 20)
    throw new IliasError("Submit at most 20 files at once.", 400);
  for (const file of files) {
    if (
      !file.name ||
      file.name === "." ||
      file.name === ".." ||
      /[/\\\x00-\x1f\x7f]/.test(file.name)
    )
      throw new IliasError(
        "A selected file has an unsafe name. Choose the file again.",
        400,
      );
    const size = byteLength(file.data);
    if (size === 0)
      throw new IliasError("One of the selected files is empty.", 400);
    if (size > MAX_OWN_UPLOAD_BYTES)
      throw new IliasError(
        "A selected file is larger than the 64 MiB upload limit.",
        413,
      );
  }
}
function stripOwnDownloads(
  panel: import("./exercise-types").OwnSubmission,
): import("./exercise-types").OwnSubmission {
  return {
    ...panel,
    files: panel.files.map((file) => ({
      id: file.id,
      title: file.title,
      date: file.date,
      late: file.late,
      owner: file.owner,
    })),
  };
}
type OwnDiscovery = {
  panel: import("./exercise-types").OwnSubmission;
  submissionUrl?: string;
  uploadFormUrl?: string;
  zipFormUrl?: string;
  screen?: { html: string; url: string };
};
async function fetchOwnTeam(
  session: Session,
  exerciseId: string,
  unitId: string,
  presentation: {
    teamUrl?: string;
    teamMembers: string[] | null;
    createTeamUrl?: string;
    deleteTeamUrl?: string;
    url: string;
  },
): Promise<import("./exercise-types").OwnSubmissionTeam | undefined> {
  void exerciseId;
  if (presentation.teamUrl) {
    try {
      const teamPage = await fetchAuthenticatedHtml(session, presentation.teamUrl);
      const parsedTeam = parseOwnTeamPage(
        teamPage.html,
        teamPage.url,
        exerciseId,
        teamPage.url,
        unitId,
      );
      if (parsedTeam.recognized)
        return {
          members: parsedTeam.members.length
            ? parsedTeam.members
            : (presentation.teamMembers ?? []),
          memberIds: parsedTeam.memberIds,
          canCreateTeam: Boolean(presentation.createTeamUrl),
          canDeleteTeam: Boolean(presentation.deleteTeamUrl),
          sourceUrl: teamPage.url,
        };
    } catch {
      // Fall back to the presentation property below.
    }
  }
  if (presentation.teamMembers !== null)
    return {
      members: presentation.teamMembers,
      memberIds: presentation.teamMembers.map(() => ""),
      canCreateTeam: Boolean(presentation.createTeamUrl),
      canDeleteTeam: Boolean(presentation.deleteTeamUrl),
      sourceUrl: presentation.url,
    };
  return undefined;
}
async function discoverOwnSubmissionInternal(
  session: Session,
  exerciseId: string,
  unitId: string,
  root?: { html: string; url: string },
): Promise<OwnDiscovery> {
  const rootPage =
    root ??
    (await fetchAuthenticatedHtml(
      session,
      objectUrl(session.instance, "exc", exerciseId),
    ));
  const unrecognized: OwnDiscovery = {
    panel: {
      recognized: false,
      canUpload: false,
      files: [],
      lateWarning: false,
      sourceUrl: rootPage.url,
    },
  };
  const presentationUrl = findOwnPresentationUrl(
    rootPage.html,
    rootPage.url,
    exerciseId,
    unitId,
  );
  if (!presentationUrl) return unrecognized;
  const presentation = await fetchAuthenticatedHtml(
    session,
    presentationUrl,
  );
  const parsedPresentation = parseOwnPresentation(
    presentation.html,
    presentation.url,
    exerciseId,
    unitId,
  );
  if (parsedPresentation.submissionUrl) {
    const screen = await fetchAuthenticatedHtml(
      session,
      parsedPresentation.submissionUrl,
    );
    if (
      !exerciseChainCommand(
        screen.url,
        ["ilAssignmentPresentationGUI", "ilExSubmissionGUI", "ilExSubmissionFileGUI"],
        ["submissionscreen"],
        exerciseId,
        unitId,
      )
    )
      return unrecognized;
    const parsed = parseOwnSubmissionScreen(
      screen.html,
      screen.url,
      exerciseId,
      unitId,
    );
    if (!parsed.recognized) return unrecognized;
    let canUpload = false;
    let uploadLimits: { maxFiles?: number; maxFileSize?: number } = {};
    if (parsed.uploadFormUrl) {
      try {
        const uploadForm = await fetchOwnUploadForm(
          session,
          parsed.uploadFormUrl,
          exerciseId,
          unitId,
        );
        canUpload = true;
        uploadLimits = {
          maxFiles: uploadForm.maxFiles,
          maxFileSize: uploadForm.maxFileSize,
        };
      } catch {
        canUpload = false;
      }
    }
    let canUploadZip = false;
    if (parsed.zipFormUrl) {
      try {
        await fetchOwnUploadForm(
          session,
          parsed.zipFormUrl,
          exerciseId,
          unitId,
          "zip",
        );
        canUploadZip = true;
      } catch {
        canUploadZip = false;
      }
    }
    const team = await fetchOwnTeam(session, exerciseId, unitId, {
      teamUrl: parsedPresentation.teamUrl,
      teamMembers: parsedPresentation.teamMembers,
      createTeamUrl: parsedPresentation.createTeamUrl,
      deleteTeamUrl: parsedPresentation.deleteTeamUrl,
      url: presentation.url,
    });
    return {
      panel: {
        recognized: true,
        canUpload,
        canUploadZip,
        ...(team ? { team } : {}),
        ...(parsedPresentation.peerReview
          ? { peerReview: parsedPresentation.peerReview }
          : {}),
        ...uploadLimits,
        files: parsed.files,
        lateWarning: parsed.lateWarning,
        sourceUrl: screen.url,
      },
      submissionUrl: screen.url,
      uploadFormUrl: parsed.uploadFormUrl,
      zipFormUrl: parsed.zipFormUrl,
      screen: { html: screen.html, url: screen.url },
    };
  }
  if (parsedPresentation.submittedTitles !== null) {
    const team = await fetchOwnTeam(session, exerciseId, unitId, {
      teamUrl: parsedPresentation.teamUrl,
      teamMembers: parsedPresentation.teamMembers,
      createTeamUrl: parsedPresentation.createTeamUrl,
      deleteTeamUrl: parsedPresentation.deleteTeamUrl,
      url: presentation.url,
    });
    return {
      panel: {
        recognized: true,
        canUpload: false,
        ...(team ? { team } : {}),
        ...(parsedPresentation.peerReview
          ? { peerReview: parsedPresentation.peerReview }
          : {}),
        files: parsedPresentation.submittedTitles.map((title) => ({
          id: "",
          title,
          date: "",
          late: null,
          owner: "",
        })),
        lateWarning: false,
        sourceUrl: presentation.url,
      },
    };
  }
  return unrecognized;
}
export async function getOwnSubmissionDownload(
  session: Session,
  exerciseId: string,
  unitId: string,
  deliveredId: string,
) {
  validIds(exerciseId, unitId, deliveredId);
  const discovery = await discoverOwnSubmissionInternal(
    session,
    exerciseId,
    unitId,
  );
  const file = discovery.panel.files.find(
    (row) => row.id === deliveredId && row.downloadUrl,
  );
  if (!file?.downloadUrl)
    throw new IliasError(
      "ILIAS has not offered a download for this submitted file.",
      403,
    );
  return { url: file.downloadUrl, title: file.title };
}
function titleCounts(files: import("./exercise-types").OwnSubmissionFile[]) {
  const counts = new Map<string, number>();
  for (const file of files)
    counts.set(file.title, (counts.get(file.title) || 0) + 1);
  return counts;
}
/**
 * Two-step ILIAS file submission: (1) multipart POST to the standard upload
 * handler, which stages the file and returns its filename; (2) the
 * addUpload form POST carrying that filename. Files run sequentially, are
 * never retried automatically, and each step-2 success is verified by
 * re-reading the submission screen and comparing filename multisets.
 */
export async function submitOwnSubmission(
  session: Session,
  exerciseId: string,
  unitId: string,
  files: OwnUploadFile[],
) {
  validIds(exerciseId, unitId);
  validateOwnFiles(files);
  requireLiveWrite(session, "exc", exerciseId);
  const discovery = await discoverOwnSubmissionInternal(
    session,
    exerciseId,
    unitId,
  );
  if (!discovery.panel.recognized)
    throw new IliasError(
      "ILIAS has not offered a submission panel for this exercise unit.",
      403,
    );
  if (!discovery.uploadFormUrl || !discovery.submissionUrl)
    throw new IliasError(
      "ILIAS is not offering a file upload for this unit (for example, no team is assigned or the deadline has passed). Use the original interface.",
      403,
    );
  const baseline = titleCounts(discovery.panel.files);
  const confirmedTitles: string[] = [];
  const outcomes: import("./exercise-types").OwnSubmissionOutcome[] = [];
  let panel = discovery.panel;
  let halted = false;
  if (files[0]) {
    // Preflight with a fresh upload form: limits and remaining slots.
    const firstForm = await fetchOwnUploadForm(
      session,
      discovery.uploadFormUrl,
      exerciseId,
      unitId,
    );
    const effectiveLimit = Math.min(
      firstForm.maxFileSize,
      MAX_OWN_UPLOAD_BYTES,
    );
    if (files.some((file) => byteLength(file.data) > effectiveLimit))
      throw new IliasError(
        "A selected file is larger than the per-file limit ILIAS allows here.",
        413,
      );
    if (files.length > firstForm.maxFiles)
      throw new IliasError(
        `ILIAS allows ${firstForm.maxFiles} more file(s) for this unit.`,
        400,
      );
  }
  for (const file of files) {
    if (halted) {
      outcomes.push({
        name: file.name,
        status: "skipped",
        message:
          "Not attempted because an earlier file could not be confirmed.",
      });
      continue;
    }
    let freshForm: Awaited<ReturnType<typeof fetchOwnUploadForm>>;
    try {
      freshForm = await fetchOwnUploadForm(
        session,
        discovery.uploadFormUrl,
        exerciseId,
        unitId,
      );
    } catch (error) {
      outcomes.push({
        name: file.name,
        status: "failed",
        message:
          error instanceof Error
            ? error.message
            : "ILIAS did not offer a recognizable upload form.",
      });
      halted = true;
      continue;
    }
    if (confirmedTitles.length >= freshForm.maxFiles) {
      outcomes.push({
        name: file.name,
        status: "failed",
        message: "ILIAS allows no more files for this unit.",
      });
      halted = true;
      continue;
    }
    // Step 1: stage the file through the standard upload handler.
    let filename: string | null = null;
    let step1Message = "ILIAS did not accept this file.";
    try {
      const formData = new FormData();
      formData.append(
        "file",
        new Blob([file.data as BlobPart], {
          type: file.type || "application/octet-stream",
        }),
        file.name,
      );
      const { response } = await fetchUpstream(
        session,
        freshForm.uploadUrl,
        { multipart: formData, timeoutMs: 180_000, writeKind: "exc" },
      );
      const text = await readUpstreamText(response, 1024 * 1024);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        step1Message =
          "ILIAS did not confirm the upload. The file may already have been saved; check ILIAS before retrying.";
        throw new Error("unconfirmed step 1");
      }
      const record = json as {
        status?: unknown;
        filename?: unknown;
        message?: unknown;
      };
      if (
        record.status !== 1 ||
        typeof record.filename !== "string" ||
        !record.filename ||
        record.filename.length > 255 ||
        /[\x00-\x1f\x7f]/.test(record.filename)
      ) {
        step1Message =
          typeof record.message === "string" && record.message
            ? record.message.slice(0, 200)
            : "ILIAS did not accept this file.";
        throw new Error("step 1 rejected");
      }
      filename = record.filename;
    } catch (error) {
      if (filename !== null) throw error;
      if (error instanceof Error && error.message.startsWith("step 1")) {
        outcomes.push({ name: file.name, status: "failed", message: step1Message });
        continue;
      }
      if (error instanceof IliasError && error.status === 409) {
        outcomes.push({
          name: file.name,
          status: "unverified",
          message: error.message,
        });
        halted = true;
        continue;
      }
      if (error instanceof Error && error.message === "unconfirmed step 1") {
        outcomes.push({
          name: file.name,
          status: "unverified",
          message: step1Message,
        });
        halted = true;
        continue;
      }
      // Transport failures already carry the may-have-been-saved wording.
      outcomes.push({
        name: file.name,
        status: "unverified",
        message:
          error instanceof Error
            ? error.message
            : "The upload did not finish. The file may already have been saved; check ILIAS before retrying.",
      });
      halted = true;
      continue;
    }
    // Step 2: hand the staged filename to the exercise via the upload form.
    try {
      const fields = new URLSearchParams(freshForm.form.fields);
      for (const key of [...fields.keys()])
        if (/^props\[deliver\]/.test(key)) fields.delete(key);
      fields.set(freshForm.deliverField, filename);
      if (!formScopeMatches(freshForm.form.action, [...fields]))
        throw new IliasError("scope", 409);
      await postForm(session, freshForm.form, fields);
    } catch {
      outcomes.push({
        name: file.name,
        status: "unconfirmed",
        message:
          "The file was uploaded to ILIAS but could not be confirmed as submitted. Check ILIAS before retrying.",
      });
      halted = true;
      continue;
    }
    // Verify by re-reading the submission screen (filename multiset).
    let verified = false;
    try {
      const screen = await fetchAuthenticatedHtml(
        session,
        discovery.submissionUrl,
      );
      const parsed = parseOwnSubmissionScreen(
        screen.html,
        screen.url,
        exerciseId,
        unitId,
      );
      const counts = titleCounts(parsed.files);
      const expected =
        (baseline.get(filename) || 0) +
        confirmedTitles.filter((title) => title === filename).length +
        1;
      verified = parsed.recognized && counts.get(filename) === expected;
      if (verified) {
        panel = {
          ...panel,
          maxFiles: Math.max(freshForm.maxFiles - 1, 0),
          maxFileSize: freshForm.maxFileSize,
          files: parsed.files,
          canUpload: !!parsed.uploadFormUrl,
          lateWarning: parsed.lateWarning,
          sourceUrl: screen.url,
        };
      }
    } catch {
      verified = false;
    }
    if (!verified) {
      outcomes.push({
        name: file.name,
        status: "unconfirmed",
        message:
          "The file was uploaded to ILIAS but could not be confirmed as submitted. Check ILIAS before retrying.",
      });
      halted = true;
      continue;
    }
    confirmedTitles.push(filename);
    outcomes.push({
      name: file.name,
      status: "confirmed",
      message: "Submitted to ILIAS.",
    });
  }
  return { outcomes, panel: stripOwnDownloads(panel) };
}
async function fetchOwnUploadForm(
  session: Session,
  uploadFormUrl: string,
  exerciseId: string,
  unitId: string,
  variant: "file" | "zip" = "file",
) {
  const page = await fetchAuthenticatedHtml(session, uploadFormUrl);
  if (
    !exerciseChainCommand(
      page.url,
      ["ilAssignmentPresentationGUI", "ilExSubmissionGUI", "ilExSubmissionFileGUI"],
      [variant === "zip" ? "uploadzipform" : "uploadform"],
      exerciseId,
      unitId,
    )
  )
    throw new IliasError(
      "ILIAS did not offer a recognizable upload form. Use the original interface.",
      409,
    );
  const parsed = parseOwnUploadForm(
    page.html,
    page.url,
    exerciseId,
    unitId,
    variant,
  );
  if (!parsed)
    throw new IliasError(
      "ILIAS did not offer a recognizable upload form. Use the original interface.",
      409,
    );
  return parsed;
}
function deleteFields(form: ParsedForm, deliveredId: string) {
  const fields = new URLSearchParams();
  for (const [name, value] of form.fields) {
    if (name === "delivered[]" || /^cmd(?:\[|$)/i.test(name)) continue;
    fields.append(name, value);
  }
  fields.append("delivered[]", deliveredId);
  if (form.command) fields.append(form.command[0], form.command[1]);
  return fields;
}

/**
 * Delete one handed-in file through ILIAS' two-step confirmation:
 * (1) POST the submission-screen table form with cmd[confirmDeleteDelivered]
 * for exactly this file, (2) POST the confirmation form with
 * cmd[deleteDelivered]. Both forms are rediscovered fresh and strictly
 * recognised; the result is verified by re-reading the submission screen.
 * Nothing is retried — an ambiguous outcome is reported as unverified.
 */
export async function deleteOwnSubmission(
  session: Session,
  exerciseId: string,
  unitId: string,
  deliveredId: string,
) {
  validIds(exerciseId, unitId, deliveredId);
  requireLiveWrite(session, "exc", exerciseId);
  const discovery = await discoverOwnSubmissionInternal(
    session,
    exerciseId,
    unitId,
  );
  if (!discovery.panel.recognized || !discovery.screen)
    throw new IliasError(
      "ILIAS has not offered a submission panel for this exercise unit.",
      403,
    );
  const file = discovery.panel.files.find((row) => row.id === deliveredId);
  if (!file)
    throw new IliasError(
      "ILIAS has not offered this submitted file to your account.",
      403,
    );
  const confirmForm = parseOwnDeleteForm(
    discovery.screen.html,
    discovery.screen.url,
    exerciseId,
    unitId,
    deliveredId,
    "confirm",
  );
  if (!confirmForm)
    throw new IliasError(
      "ILIAS is not offering file deletion here (the submission window may have closed). Open your submission in ILIAS to check.",
      409,
    );
  const confirmation = await postForm(
    session,
    confirmForm,
    deleteFields(confirmForm, deliveredId),
  );
  const deleteForm = parseOwnDeleteForm(
    confirmation.html,
    confirmation.url,
    exerciseId,
    unitId,
    deliveredId,
    "delete",
  );
  if (!deleteForm)
    throw new IliasError(
      "ILIAS did not offer the final deletion confirmation, so nothing was deleted. Check ILIAS before retrying.",
      409,
    );
  await postForm(session, deleteForm, deleteFields(deleteForm, deliveredId));
  const after = await discoverOwnSubmissionInternal(
    session,
    exerciseId,
    unitId,
  );
  if (!after.panel.recognized || after.panel.files.some((row) => row.id === deliveredId))
    throw new IliasError(
      "ILIAS has not confirmed that this file was deleted. Check your submission in ILIAS before retrying.",
      409,
    );
  return { deleted: true as const, panel: stripOwnDownloads(after.panel) };
}
/**
 * ZIP variant of the two-step submission. ILIAS extracts the archive during
 * step 1 (handleZipUploadResult persists the contained files) and answers
 * with an empty identifier key; step 2 posts the ZIP form back exactly as
 * the browser leaves it. Because extraction already persisted the files,
 * success is verified by the delivered-file count growing on re-read —
 * a step-2 complaint after extraction is reported alongside, never
 * retried blindly.
 */
export async function submitOwnZipSubmission(
  session: Session,
  exerciseId: string,
  unitId: string,
  file: OwnUploadFile,
) {
  validIds(exerciseId, unitId);
  validateOwnFiles([file]);
  requireLiveWrite(session, "exc", exerciseId);
  const looksZip =
    /\.zip$/i.test(file.name) ||
    file.type === "application/zip" ||
    file.type === "application/x-zip-compressed";
  if (!looksZip)
    throw new IliasError("ZIP upload needs a .zip file.", 400);
  const discovery = await discoverOwnSubmissionInternal(
    session,
    exerciseId,
    unitId,
  );
  if (!discovery.panel.recognized)
    throw new IliasError(
      "ILIAS has not offered a submission panel for this exercise unit.",
      403,
    );
  if (!discovery.zipFormUrl)
    throw new IliasError(
      "ILIAS is not offering ZIP upload for this unit. Use the original interface.",
      403,
    );
  let freshForm: Awaited<ReturnType<typeof fetchOwnUploadForm>>;
  try {
    freshForm = await fetchOwnUploadForm(
      session,
      discovery.zipFormUrl,
      exerciseId,
      unitId,
      "zip",
    );
  } catch {
    throw new IliasError(
      "ILIAS did not offer a recognizable ZIP upload form. Use the original interface.",
      409,
    );
  }
  const effectiveLimit = Math.min(
    freshForm.maxFileSize,
    MAX_OWN_UPLOAD_BYTES,
  );
  if (byteLength(file.data) > effectiveLimit)
    throw new IliasError(
      "This archive is larger than the per-file limit ILIAS allows here.",
      413,
    );
  const baselineCount = discovery.panel.files.length;
  const unverified = (message: string) => ({
    outcomes: [
      { name: file.name, status: "unverified" as const, message },
    ],
    panel: stripOwnDownloads(discovery.panel),
  });
  // Step 1: stage + extract through the standard upload handler.
  let identifierValue = "";
  try {
    const formData = new FormData();
    formData.append(
      "file",
      new Blob([file.data as BlobPart], {
        type: file.type || "application/zip",
      }),
      file.name,
    );
    const { response } = await fetchUpstream(session, freshForm.uploadUrl, {
      multipart: formData,
      timeoutMs: 180_000,
      writeKind: "exc",
    });
    const text = await readUpstreamText(response, 1024 * 1024);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return unverified(
        "ILIAS did not confirm the ZIP upload. Its contents may already have been saved; check ILIAS before retrying.",
      );
    }
    const record = json as Record<string, unknown>;
    if (record.status !== 1) {
      const message =
        typeof record.message === "string" && record.message
          ? record.message.slice(0, 200)
          : "ILIAS did not accept this archive.";
      return {
        outcomes: [{ name: file.name, status: "failed" as const, message }],
        panel: stripOwnDownloads(discovery.panel),
      };
    }
    if (typeof record["mep_id"] === "string") identifierValue = record["mep_id"];
    else if (typeof record[""] === "string") identifierValue = "";
  } catch {
    return unverified(
      "The ZIP upload did not finish. Its contents may already have been saved; check ILIAS before retrying.",
    );
  }
  // Step 2: post the ZIP form back as the browser leaves it.
  let step2Problem = "";
  try {
    const fields = submitFields(freshForm.form);
    fields.set(freshForm.deliverField, identifierValue);
    await postForm(session, freshForm.form, fields);
  } catch (error) {
    step2Problem =
      error instanceof Error
        ? error.message
        : "ILIAS reported a problem with the confirmation step.";
  }
  const after = await discoverOwnSubmissionInternal(
    session,
    exerciseId,
    unitId,
  );
  if (after.panel.recognized && after.panel.files.length > baselineCount) {
    return {
      outcomes: [
        {
          name: file.name,
          status: "confirmed" as const,
          message:
            "ZIP uploaded to ILIAS; its files are listed below." +
            (step2Problem ? ` (${step2Problem})` : ""),
        },
      ],
      panel: stripOwnDownloads(after.panel),
    };
  }
  return {
    outcomes: [
      {
        name: file.name,
        status: "unverified" as const,
        message:
          "ILIAS has not confirmed this ZIP upload." +
          (step2Problem ? ` ${step2Problem}` : "") +
          " Check your submission in ILIAS before retrying.",
      },
    ],
    panel: stripOwnDownloads(after.panel),
  };
}
function deleteUnitFields(form: ParsedForm, unitId: string) {
  const routing = new Set([
    "ref_id",
    "ass_id",
    "member_id",
    "part_id",
    "cmdclass",
    "cmdnode",
    "baseclass",
  ]);
  const fields = new URLSearchParams();
  for (const [name, value] of form.fields) {
    const key = name.toLowerCase().replace(/[ .]/g, "_").replace(/\[.*$/, "");
    if (routing.has(key) || name === "id[]" || /^cmd(?:\[|$)/i.test(name))
      continue;
    fields.append(name, value);
  }
  fields.append("id[]", unitId);
  if (form.command) fields.append(form.command[0], form.command[1]);
  return fields;
}

async function fetchUnitCatalog(
  session: Session,
  exerciseId: string,
) {
  const root = await fetchAuthenticatedHtml(
    session,
    objectUrl(session.instance, "exc", exerciseId),
  );
  const controls = exerciseControls(root.html, root.url, exerciseId);
  if (!controls.editorUrl)
    throw new IliasError(
      "ILIAS has not offered the exercise editor to your account.",
      403,
    );
  const catalog = await fetchAuthenticatedHtml(session, controls.editorUrl);
  return { catalog, units: parseExerciseUnits(catalog.html, catalog.url, exerciseId) };
}

/**
 * Delete one exercise unit through ILIAS' two-step confirmation
 * (confirmAssignmentsDeletion → deleteAssignments). Deleting a unit in
 * ILIAS also deletes its submissions, files, teams, marks, and peer-review
 * data — the caller confirms that explicitly with the user. Both forms are
 * rediscovered fresh and strictly recognised for this unit, the
 * confirmation page must name the unit, and the result is verified by
 * re-reading the editor catalog. Never retried.
 */
export async function deleteExerciseUnit(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  validIds(exerciseId, unitId);
  requireLiveWrite(session, "exc", exerciseId);
  const { catalog, units } = await fetchUnitCatalog(session, exerciseId);
  const unit = units.find((candidate) => candidate.id === unitId);
  if (!unit)
    throw new IliasError(
      "ILIAS has not offered this exercise unit to your account.",
      403,
    );
  const confirmForm = parseUnitDeleteForm(
    catalog.html,
    catalog.url,
    exerciseId,
    unitId,
    "confirm",
  );
  if (!confirmForm)
    throw new IliasError(
      "ILIAS is not offering unit deletion here. Open the exercise editor in ILIAS to check.",
      409,
    );
  const confirmation = await postForm(
    session,
    confirmForm,
    deleteUnitFields(confirmForm, unitId),
  );
  const deleteForm = parseUnitDeleteForm(
    confirmation.html,
    confirmation.url,
    exerciseId,
    unitId,
    "delete",
  );
  if (!deleteForm)
    throw new IliasError(
      "ILIAS did not offer the final deletion confirmation, so nothing was deleted. Check ILIAS before retrying.",
      409,
    );
  const confirmText = load(confirmation.html).text().replace(/\s+/g, " ");
  const expectedTitle = unit.title.replace(/\s+/g, " ").trim();
  if (expectedTitle && !confirmText.includes(expectedTitle))
    throw new IliasError(
      "ILIAS' deletion confirmation did not name this unit, so nothing was deleted. Check ILIAS before retrying.",
      409,
    );
  await postForm(session, deleteForm, deleteUnitFields(deleteForm, unitId));
  const after = await fetchUnitCatalog(session, exerciseId);
  if (after.units.some((candidate) => candidate.id === unitId))
    throw new IliasError(
      "ILIAS has not confirmed that this unit was deleted. Check the exercise in ILIAS before retrying.",
      409,
    );
  return { deleted: true as const };
}
const bulkStartedPattern =
  /ZIP archive with all download files is now created in the background|ZIP-Archiv mit allen Download-Dateien wird jetzt im Hintergrund erstellt/i;

function bulkFields(form: ParsedForm) {
  const routing = new Set([
    "ref_id",
    "ass_id",
    "member_id",
    "part_id",
    "cmdclass",
    "cmdnode",
    "baseclass",
  ]);
  const fields = new URLSearchParams();
  for (const [name, value] of form.fields) {
    const key = name.toLowerCase().replace(/[ .]/g, "_").replace(/\[.*$/, "");
    if (routing.has(key) || /^cmd(?:\[|$)/i.test(name)) continue;
    fields.append(name, value);
  }
  if (form.command) fields.append(form.command[0], form.command[1]);
  return fields;
}

/**
 * Request ILIAS' background bulk ZIP for one unit's submissions. ILIAS does
 * not stream the archive directly: downloadSubmissions starts a background
 * task and the ZIP is later downloaded from the Notification Centre. The
 * toolbar form is rediscovered fresh on the scoped members page, submitted
 * behind the write gate, and success is verified from ILIAS' own
 * confirmation notice on the re-read members page. Never retried — a
 * missing notice is reported as unconfirmed because the task may still
 * have been started.
 */
export async function requestBulkSubmissionDownload(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  validIds(exerciseId, unitId);
  requireLiveWrite(session, "exc", exerciseId);
  const root = await fetchAuthenticatedHtml(
    session,
    objectUrl(session.instance, "exc", exerciseId),
  );
  const controls = exerciseControls(root.html, root.url, exerciseId);
  if (!controls.membersUrl)
    throw new IliasError(
      "ILIAS has not offered a submissions overview to your account.",
      403,
    );
  const scopedUrl = scopedUnitUrl(
    session.instance,
    controls.membersUrl,
    exerciseId,
    unitId,
  );
  const members = await fetchAuthenticatedHtml(session, scopedUrl);
  const form = parseBulkDownloadForm(
    members.html,
    members.url,
    exerciseId,
    unitId,
  );
  if (!form)
    throw new IliasError(
      "ILIAS is not offering bulk download for this unit. Open the submissions overview in ILIAS to check.",
      409,
    );
  const result = await postForm(session, form, bulkFields(form));
  const text = load(result.html).text().replace(/\s+/g, " ");
  if (!bulkStartedPattern.test(text))
    throw new IliasError(
      "ILIAS has not confirmed that the bulk ZIP was started. A background task may still have been created — check ILIAS (Notification Centre) before requesting it again.",
      409,
    );
  return { requested: true as const };
}
type PeerReviewDiscovery = {
  panel: { html: string; url: string };
  sourceUrl: string;
  peers: import("./exercise-parser").PeerReviewPeerItem[];
};

/**
 * Rediscover the give-feedback panel from the assignment presentation.
 * The panel URL (editPeerReview) is only ever taken from the validated
 * presentation link; peer edit links are then taken from the fresh panel.
 */
async function discoverPeerReviewPanel(
  session: Session,
  exerciseId: string,
  unitId: string,
  rootPage?: { html: string; url: string },
): Promise<PeerReviewDiscovery | null> {
  const root =
    rootPage ??
    (await fetchAuthenticatedHtml(
      session,
      objectUrl(session.instance, "exc", exerciseId),
    ));
  const presentationUrl = findOwnPresentationUrl(
    root.html,
    root.url,
    exerciseId,
    unitId,
  );
  if (!presentationUrl) return null;
  const presentation = await fetchAuthenticatedHtml(session, presentationUrl);
  const parsed = parseOwnPresentation(
    presentation.html,
    presentation.url,
    exerciseId,
    unitId,
  );
  const giveUrl = parsed.peerReview?.giveUrl;
  if (!giveUrl) return null;
  const panel = await fetchAuthenticatedHtml(session, giveUrl);
  return {
    panel,
    sourceUrl: panel.url,
    peers: parsePeerReviewPeers(panel.html, panel.url, exerciseId, unitId),
  };
}

export async function getPeerReviewGiving(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  validIds(exerciseId, unitId);
  const discovery = await discoverPeerReviewPanel(session, exerciseId, unitId);
  if (!discovery)
    return { peers: [] as import("./exercise-types").PeerReviewPeer[], sourceUrl: undefined as string | undefined };
  return {
    sourceUrl: discovery.sourceUrl,
    peers: discovery.peers.map((peer) => ({
      peerId: peer.peerId,
      title: peer.title,
      valid: peer.valid,
      lastUpdate: peer.lastUpdate,
    })),
  };
}

async function fetchPeerReviewItem(
  session: Session,
  exerciseId: string,
  unitId: string,
  peerId: string,
) {
  const discovery = await discoverPeerReviewPanel(session, exerciseId, unitId);
  const peer = discovery?.peers.find((candidate) => candidate.peerId === peerId);
  if (!discovery || !peer)
    throw new IliasError(
      "ILIAS has not offered a peer review for this recipient. Refresh the peer-review page.",
      404,
    );
  const page = await fetchAuthenticatedHtml(session, peer.editUrl);
  return parsePeerReviewItemForm(
    page.html,
    page.url,
    exerciseId,
    unitId,
    peerId,
  );
}

export async function getPeerReviewItemForm(
  session: Session,
  exerciseId: string,
  unitId: string,
  peerId: string,
) {
  validIds(exerciseId, unitId, peerId);
  return fetchPeerReviewItem(session, exerciseId, unitId, peerId);
}

function peerReviewSubmittedFields(
  form: ParsedForm,
  fields: import("./exercise-types").PeerReviewField[],
  values: Record<string, string>,
) {
  const known = new Map(fields.map((field) => [field.name, field]));
  for (const key of Object.keys(values))
    if (!known.has(key))
      throw new IliasError("Unknown peer-review field.", 400);
  const params = new URLSearchParams();
  for (const [name, value] of form.fields) {
    if (known.has(name) || /^cmd(?:\[|$)/i.test(name)) continue;
    params.append(name, value);
  }
  for (const field of fields) {
    const submitted = values[field.name] ?? field.value;
    if (submitted.length > 20000)
      throw new IliasError("A peer-review answer is too long.", 400);
    if (field.kind === "select") {
      if (!field.options?.some((option) => option.value === submitted))
        throw new IliasError("Invalid selection for a peer-review criterion.", 400);
      params.set(field.name, submitted);
    } else if (field.kind === "checkbox") {
      if (submitted === "1") params.set(field.name, "1");
      else if (submitted !== "")
        throw new IliasError("Invalid checkbox value.", 400);
    } else if (field.kind === "file") {
      // File criteria travel as multipart parts (phase 2 in savePeerReview).
    } else if (field.kind === "rating") {
      // Ratings save via per-criterion AJAX (phase 1 in savePeerReview);
      // the form POST itself ignores them in ILIAS.
      if (
        submitted !== "" &&
        !field.options?.some((option) => option.value === submitted)
      )
        throw new IliasError("Invalid rating value.", 400);
    } else params.set(field.name, submitted);
  }
  if (form.command) params.append(form.command[0], form.command[1]);
  return params;
}

/**
 * Save one peer review through the recognised criteria form. Rating and
 * file criteria fail closed before anything is posted (ratings save via
 * per-criterion AJAX in ILIAS, files via upload inputs — neither is
 * guessed here). Verified by re-reading the item form and comparing every
 * criterion value; never retried.
 */
const MAX_PEER_REVIEW_UPLOAD_BYTES = 64 * 1024 * 1024;

export type PeerReviewFileUpload = {
  field: string;
  name: string;
  type?: string;
  data: Uint8Array;
};

export async function savePeerReview(
  session: Session,
  exerciseId: string,
  unitId: string,
  peerId: string,
  values: Record<string, string>,
  files: PeerReviewFileUpload[] = [],
  deletions: string[] = [],
) {
  validIds(exerciseId, unitId, peerId);
  requireLiveWrite(session, "exc", exerciseId);
  const parsed = await fetchPeerReviewItem(session, exerciseId, unitId, peerId);
  if (!parsed.supported || !parsed.form)
    throw new IliasError(parsed.reason || "Unsupported peer-review form.", 409);
  const fields = peerReviewSubmittedFields(parsed.form, parsed.fields, values);
  const savedRatings: string[] = [];
  for (const field of parsed.fields) {
    if (field.kind !== "rating" || !field.critId || !parsed.ratingAjaxUrl)
      continue;
    const submitted = values[field.name] ?? field.value;
    if (!submitted || submitted === field.value) continue;
    try {
      const ajaxFields = new URLSearchParams({
        peer_id: peerId,
        crit_id: field.critId,
        value: submitted,
      });
      const { response } = await fetchUpstream(session, parsed.ratingAjaxUrl, {
        form: ajaxFields,
        writeKind: "exc",
        writeId: exerciseId,
      });
      await response.body?.cancel().catch(() => undefined);
      savedRatings.push(field.label);
    } catch {
      throw new IliasError(
        `The rating for "${field.label}" could not be saved, so your peer review was not submitted.` +
          (savedRatings.length
            ? ` Ratings already saved remain saved: ${savedRatings.join(", ")}.`
            : "") +
          " Check ILIAS before retrying.",
        409,
      );
    }
  }
  const fileFields = parsed.fields.filter((field) => field.kind === "file");
  const fileByField = new Map<string, PeerReviewFileUpload>();
  let totalFileBytes = 0;
  for (const upload of files) {
    const known = fileFields.find((field) => field.name === upload.field);
    if (!known)
      throw new IliasError("Unknown peer-review file field.", 400);
    const name = upload.name.trim();
    if (
      !name ||
      name.length > 255 ||
      /[\\/\x00-\x1f\x7f]/.test(name) ||
      upload.data.byteLength === 0
    )
      throw new IliasError("One of the selected files is empty or has an unsafe name.", 400);
    totalFileBytes += upload.data.byteLength;
    if (totalFileBytes > MAX_PEER_REVIEW_UPLOAD_BYTES)
      throw new IliasError("Peer-review attachments are limited to 64 MiB in total.", 413);
    fileByField.set(upload.field, upload);
  }
  for (const fieldName of deletions) {
    const known = fileFields.find(
      (field) => field.name === fieldName && field.deleteField,
    );
    if (!known)
      throw new IliasError("Unknown peer-review file deletion.", 400);
  }
  if (fileFields.length) {
    const formData = new FormData();
    for (const [name, value] of fields) formData.append(name, value);
    for (const field of fileFields) {
      const upload = fileByField.get(field.name);
      if (upload)
        formData.append(
          field.name,
          new Blob([upload.data as BlobPart], {
            type: upload.type || "application/octet-stream",
          }),
          upload.name.trim(),
        );
      else formData.append(field.name, new File([], ""));
      if (field.deleteField && deletions.includes(field.name))
        formData.append(field.deleteField, "1");
    }
    const { response } = await fetchUpstream(session, parsed.form.action, {
      multipart: formData,
      allowEmptyMultipart: true,
      timeoutMs: 180_000,
      writeKind: "exc",
      writeId: exerciseId,
    });
    const html = await readUpstreamText(response);
    const $ = load(html);
    if (
      $('.ilFormAlert, .alert-danger, .ilFailureMessage, [aria-invalid="true"]')
        .length
    )
      throw new IliasError(
        "ILIAS did not accept this peer review. Check the original form for validation details.",
        422,
      );
  } else {
    await postForm(session, parsed.form, fields);
  }
  const after = await fetchPeerReviewItem(session, exerciseId, unitId, peerId);
  const matches = (current: string, submitted: string) =>
    current === submitted;
  const verified =
    after.supported &&
    parsed.fields.every((field) => {
      const now = after.fields.find((candidate) => candidate.name === field.name);
      if (!now) return false;
      const rawSubmitted = values[field.name] !== undefined ? values[field.name] : field.value;
      const submitted =
        field.kind === "rating" && rawSubmitted === ""
          ? field.value
          : field.kind === "checkbox"
            ? rawSubmitted === "1"
              ? "1"
              : ""
            : rawSubmitted;
      if (field.kind === "file") {
        const upload = fileByField.get(field.name);
        const expectedExisting = [
          ...(deletions.includes(field.name) ? [] : (field.existingFiles || [])),
          ...(upload ? [upload.name.trim()] : []),
        ].sort();
        const actualExisting = [...(now.existingFiles || [])].sort();
        return (
          actualExisting.length === expectedExisting.length &&
          actualExisting.every((name, i) => name === expectedExisting[i])
        );
      }
      return matches(now.value, submitted);
    });
  if (!verified)
    throw new IliasError(
      "ILIAS has not confirmed this saved peer review. Check the peer review in ILIAS before retrying.",
      409,
    );
  return { saved: true as const };
}

export async function getPeerReviewState(
  exerciseId: string,
  unitId: string,
  peerId: string | undefined,
  demo = false,
): Promise<import("./exercise-types").PeerReviewState> {
  const { workspace, session } = await getWorkspaceContext(demo);
  const base: import("./exercise-types").PeerReviewState = {
    workspace,
    exerciseId,
    unitId,
    peers: [],
    form: null,
    writeAllowed: demo || liveWriteAllowed(session, "exc", exerciseId),
  };
  if (demo) {
    const { demoPeerReviewData } = await import("./exercise-demo");
    return { ...base, ...demoPeerReviewData(peerId) };
  }
  if (session?.status !== "connected") return base;
  try {
    workspace.page = {
      ...emptyPage(
        objectUrl(workspace.instance, "exc", exerciseId),
        "Peer review",
      ),
      authenticated: true,
    };
    const giving = await getPeerReviewGiving(session, exerciseId, unitId);
    const withPeers = { ...base, peers: giving.peers, sourceUrl: giving.sourceUrl };
    if (!peerId) return withPeers;
    const item = await getPeerReviewItemForm(session, exerciseId, unitId, peerId);
    return {
      ...withPeers,
      peerId,
      form: item.supported
        ? { fields: item.fields, recipient: item.recipient }
        : null,
      unsupportedReason: item.supported ? undefined : item.reason,
    };
  } catch (e) {
    workspace.error =
      e instanceof Error ? e.message : "Could not load peer reviews.";
    return base;
  }
}
function teamRemoveFields(form: ParsedForm, ids: string[]) {
  const routing = new Set([
    "ref_id",
    "ass_id",
    "member_id",
    "part_id",
    "cmdclass",
    "cmdnode",
    "baseclass",
  ]);
  const fields = new URLSearchParams();
  for (const [name, value] of form.fields) {
    const key = name.toLowerCase().replace(/[ .]/g, "_").replace(/\[.*$/, "");
    if (routing.has(key) || name === "id[]" || /^cmd(?:\[|$)/i.test(name))
      continue;
    fields.append(name, value);
  }
  for (const id of ids) fields.append("id[]", id);
  if (form.command) fields.append(form.command[0], form.command[1]);
  return fields;
}

async function fetchTeamChangeContext(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  const root = await fetchAuthenticatedHtml(
    session,
    objectUrl(session.instance, "exc", exerciseId),
  );
  const presentationUrl = findOwnPresentationUrl(
    root.html,
    root.url,
    exerciseId,
    unitId,
  );
  if (!presentationUrl)
    throw new IliasError(
      "ILIAS has not offered a submission panel for this exercise unit.",
      403,
    );
  const presentation = await fetchAuthenticatedHtml(session, presentationUrl);
  const parsed = parseOwnPresentation(
    presentation.html,
    presentation.url,
    exerciseId,
    unitId,
  );
  return { presentation, parsed };
}

/**
 * Create a team for the current user through ILIAS' createTeam link.
 * When adoptable teams exist ILIAS shows an adoption form instead of
 * creating — that path is reported unsupported and nothing is created.
 * Verified by re-reading the presentation team property.
 */
export async function createOwnTeam(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  validIds(exerciseId, unitId);
  requireLiveWrite(session, "exc", exerciseId);
  const { presentation, parsed } = await fetchTeamChangeContext(
    session,
    exerciseId,
    unitId,
  );
  void presentation;
  if (parsed.teamMembers && parsed.teamMembers.length > 0)
    throw new IliasError("You already have a team for this unit.", 409);
  if (!parsed.createTeamUrl)
    throw new IliasError(
      "ILIAS is not offering team creation here (for example, the deadline has passed). Open the unit in ILIAS to check.",
      409,
    );
  const created = await fetchAuthenticatedHtml(session, parsed.createTeamUrl);
  if (/createadoptedteam/i.test(created.html)) {
    // The second next-class segment carries the command in the rendered
    // form action; an adoption select means ILIAS created nothing yet.
    const adoptForm = /cmd=createadoptedteam/i.test(created.html);
    if (adoptForm)
      throw new IliasError(
        "ILIAS offers adopting an existing team instead of creating a new one. Use the original interface for that.",
        409,
      );
  }
  const after = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (!after.parsed.teamMembers?.length)
    throw new IliasError(
      "ILIAS has not confirmed this team creation. Check the unit in ILIAS before retrying.",
      409,
    );
  return { created: true as const };
}

/**
 * Remove one member from the current user's team via ILIAS' two-step
 * confirmation (table form → confirmation form). Verified by re-reading
 * the team page: the member must be gone. ILIAS resets the removed
 * member's submission validity — the UI warns about that.
 */
export async function removeOwnTeamMember(
  session: Session,
  exerciseId: string,
  unitId: string,
  memberId: string,
) {
  validIds(exerciseId, unitId, memberId);
  requireLiveWrite(session, "exc", exerciseId);
  const { parsed } = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (!parsed.teamUrl)
    throw new IliasError(
      "ILIAS has not offered a team page for this unit.",
      403,
    );
  const teamPage = await fetchAuthenticatedHtml(session, parsed.teamUrl);
  const team = parseOwnTeamPage(
    teamPage.html,
    teamPage.url,
    exerciseId,
    teamPage.url,
    unitId,
  );
  const memberIndex = team.memberIds.indexOf(memberId);
  if (memberIndex < 0)
    throw new IliasError(
      "ILIAS has not offered this team member for removal.",
      404,
    );
  const memberName = team.members[memberIndex] || memberId;
  const confirm = parseTeamRemoveForm(
    teamPage.html,
    teamPage.url,
    exerciseId,
    unitId,
    "confirm",
  );
  if (!confirm || !confirm.memberIdsInForm.includes(memberId))
    throw new IliasError(
      "ILIAS is not offering member removal here. Open the team page in ILIAS to check.",
      409,
    );
  const confirmation = await postForm(
    session,
    confirm.form,
    teamRemoveFields(confirm.form, [memberId]),
  );
  const removal = parseTeamRemoveForm(
    confirmation.html,
    confirmation.url,
    exerciseId,
    unitId,
    "delete",
  );
  if (
    !removal ||
    removal.memberIdsInForm.length !== 1 ||
    removal.memberIdsInForm[0] !== memberId
  )
    throw new IliasError(
      "ILIAS did not offer the final removal confirmation, so nobody was removed. Check ILIAS before retrying.",
      409,
    );
  await postForm(
    session,
    removal.form,
    teamRemoveFields(removal.form, [memberId]),
  );
  const afterPage = await fetchAuthenticatedHtml(session, parsed.teamUrl);
  const afterTeam = parseOwnTeamPage(
    afterPage.html,
    afterPage.url,
    exerciseId,
    afterPage.url,
    unitId,
  );
  const stillThere = afterTeam.memberIds.length
    ? afterTeam.memberIds.includes(memberId)
    : afterTeam.members.includes(memberName);
  if (stillThere)
    throw new IliasError(
      "ILIAS has not confirmed this removal. Check the team in ILIAS before retrying.",
      409,
    );
  return { removed: true as const, memberId };
}

/**
 * Delete the whole team through its recognised confirmDeleteTeam link
 * (two-step confirmation, or ILIAS' direct path for a sole member).
 * Verified by re-reading the presentation: no team members remain.
 */
export async function deleteOwnTeam(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  validIds(exerciseId, unitId);
  requireLiveWrite(session, "exc", exerciseId);
  const { parsed } = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (!parsed.deleteTeamUrl)
    throw new IliasError(
      "ILIAS is not offering team deletion here. Open the unit in ILIAS to check.",
      409,
    );
  let memberIdsBefore: string[] = [];
  if (parsed.teamUrl) {
    const teamPage = await fetchAuthenticatedHtml(session, parsed.teamUrl);
    memberIdsBefore = parseOwnTeamPage(
      teamPage.html,
      teamPage.url,
      exerciseId,
      teamPage.url,
      unitId,
    ).memberIds.filter(Boolean);
  }
  const confirmation = await fetchAuthenticatedHtml(
    session,
    parsed.deleteTeamUrl,
  );
  const removal = parseTeamRemoveForm(
    confirmation.html,
    confirmation.url,
    exerciseId,
    unitId,
    "delete",
  );
  if (removal) {
    const idsKnown =
      memberIdsBefore.length > 0 &&
      memberIdsBefore.every((id) => removal.memberIdsInForm.includes(id)) &&
      removal.memberIdsInForm.every((id) => memberIdsBefore.includes(id));
    if (memberIdsBefore.length > 0 && !idsKnown)
      throw new IliasError(
        "ILIAS' team-deletion confirmation did not match the current team, so nothing was deleted. Check ILIAS before retrying.",
        409,
      );
    await postForm(
      session,
      removal.form,
      teamRemoveFields(removal.form, removal.memberIdsInForm),
    );
  }
  const after = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (after.parsed.teamMembers && after.parsed.teamMembers.length > 0)
    throw new IliasError(
      "ILIAS has not confirmed this team deletion. Check the unit in ILIAS before retrying.",
      409,
    );
  return { deleted: true as const };
}
async function fetchTeamPageForChange(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  const { parsed } = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (!parsed.teamUrl)
    throw new IliasError(
      "ILIAS has not offered a team page for this unit.",
      403,
    );
  const teamPage = await fetchAuthenticatedHtml(session, parsed.teamUrl);
  return { parsed, teamPage };
}

/**
 * Search users for team membership through the team page's recognised
 * autocomplete endpoint. Read-only (no write gate); the endpoint URL is
 * rediscovered and chain-validated from the fresh team page, and only the
 * search term crosses over.
 */
export async function searchTeamMembers(
  session: Session,
  exerciseId: string,
  unitId: string,
  term: string,
) {
  validIds(exerciseId, unitId);
  const query = term.trim();
  if (query.length < 3 || query.length > 100)
    throw new IliasError("Type at least 3 characters to search members.", 400);
  const { teamPage } = await fetchTeamPageForChange(session, exerciseId, unitId);
  const autocompleteUrl = findTeamAutocompleteUrl(
    teamPage.html,
    teamPage.url,
    exerciseId,
    unitId,
  );
  if (!autocompleteUrl)
    throw new IliasError(
      "ILIAS is not offering member search here. Open the team page in ILIAS to check.",
      409,
    );
  const { response } = await fetchUpstream(session, autocompleteUrl, {
    form: new URLSearchParams({ term: query }),
    readOnlyPost: true,
    writeKind: "exc",
    writeId: exerciseId,
  });
  let json: unknown;
  try {
    json = JSON.parse(await readUpstreamText(response, 256 * 1024));
  } catch {
    throw new IliasError(
      "ILIAS returned an unexpected member-search response.",
      502,
    );
  }
  const items = (json as { items?: unknown }).items;
  if (!Array.isArray(items))
    throw new IliasError(
      "ILIAS returned an unexpected member-search response.",
      502,
    );
  const candidates: import("./exercise-types").TeamMemberCandidate[] = [];
  for (const item of items.slice(0, 25)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const login = typeof record.value === "string" ? record.value.trim() : "";
    if (!login || login.length > 100 || /[\s,]/u.test(login)) continue;
    candidates.push({
      login,
      label:
        (typeof record.label === "string" && record.label.trim()) ||
        login,
      id: typeof record.id === "number" || typeof record.id === "string" ? String(record.id) : "",
    });
  }
  return { candidates };
}

/**
 * Add one member to the current user's team through the recognised
 * autocomplete toolbar form. The login must come from a search candidate
 * the user picked; verified by the team membership growing on re-read.
 */
export async function addOwnTeamMember(
  session: Session,
  exerciseId: string,
  unitId: string,
  loginRaw: string,
) {
  validIds(exerciseId, unitId);
  const login = loginRaw.trim();
  if (!login || login.length > 100 || /[\s,]/u.test(login))
    throw new IliasError("Invalid login.", 400);
  requireLiveWrite(session, "exc", exerciseId);
  const { teamPage } = await fetchTeamPageForChange(session, exerciseId, unitId);
  const before = parseOwnTeamPage(
    teamPage.html,
    teamPage.url,
    exerciseId,
    teamPage.url,
    unitId,
  );
  const form = parseTeamAddForm(
    teamPage.html,
    teamPage.url,
    exerciseId,
    unitId,
  );
  if (!form)
    throw new IliasError(
      "ILIAS is not offering member addition here. Open the team page in ILIAS to check.",
      409,
    );
  const fields = new URLSearchParams();
  for (const [name, value] of form.fields) {
    if (name === "user_login" || /^cmd(?:\[|$)/i.test(name)) continue;
    fields.append(name, value);
  }
  fields.set("user_login", login);
  if (form.command) fields.append(form.command[0], form.command[1]);
  await postForm(session, form, fields);
  const afterPage = await fetchTeamPageForChange(session, exerciseId, unitId);
  const after = parseOwnTeamPage(
    afterPage.teamPage.html,
    afterPage.teamPage.url,
    exerciseId,
    afterPage.teamPage.url,
    unitId,
  );
  const beforeIds = new Set(before.memberIds.filter(Boolean));
  const grew = after.memberIds.some(
    (id) => id && !beforeIds.has(id),
  );
  if (!grew && !(after.members.length > before.members.length))
    throw new IliasError(
      "ILIAS has not confirmed this member addition (the user may already be in the team). Check the team page in ILIAS before retrying.",
      409,
    );
  return { added: true as const, login };
}