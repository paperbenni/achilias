import { liveWriteAllowed, requireLiveWrite } from "./write-policy";
import { assessmentProblem, unitProblem } from "./exercise-validation";
import { load } from "cheerio";
import { formToParams } from "./html-forms";
import { sanitizeIliasHtml } from "./html";
import {
  fetchAuthenticatedHtml,
  fetchUpstream,
  IliasError,
  readUpstreamText,
} from "./client";
import { objectUrl } from "./config";
import { validObjectId } from "./identifiers";
import {
  getWorkspaceContext,
  loaderError,
  loaderPage,
} from "./workspace-context";
import type { Session } from "./session";
import type {
  AssessmentInput,
  ExerciseState,
  UnitInput,
} from "./exercise-types";
import {
  fetchExerciseRoot,
  postForm,
  scopedUnitUrl,
  submitFields,
  validIds,
} from "./exercise-shared";
import {
  discoverOwnSubmissionInternal,
  stripOwnDownloads,
} from "./exercise-own-submission";
import {
  exerciseCommand,
  exerciseVersion,
  formFields,
  parseCreateLink,
  parseExerciseUnits,
  findPeerReviewOverviewUrl,
  parsePeerReviewOverview,
  parseBulkDownloadForm,
  parseUnitDeleteForm,

  parseGrading,
  parseUnitForm,
  type ParsedForm,
  formScopeMatches,
} from "./exercise-parser";
import { upstreamLink } from "./links";
import { demoExercise } from "./exercise-demo";
export async function fetchExercise(
  session: Session,
  exerciseId: string,
  unitId?: string,
  creating = false,
  details = true,
) {
  validIds(exerciseId, ...(unitId ? [unitId] : []));
  const { root, controls } = await fetchExerciseRoot(session, exerciseId);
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
  loaderPage(
    workspace,
    objectUrl(workspace.instance, "exc", exerciseId),
    "Übungen / Exercises",
  );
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
    loaderError(workspace, error, "Could not load this exercise.");
    return state;
  }
}
function validateAssessment(input: AssessmentInput) {
  const problem = assessmentProblem(input);
  if (problem) throw new IliasError(problem, 400);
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

function deleteUnitFields(form: ParsedForm, unitId: string) {
  return formToParams(form.fields, {
    skipNames: ["id[]"],
    skipRouting: true,
    append: [["id[]", unitId]],
    command: form.command,
  });
}

async function fetchUnitCatalog(
  session: Session,
  exerciseId: string,
) {
  const { controls } = await fetchExerciseRoot(session, exerciseId);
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
  return formToParams(form.fields, {
    skipRouting: true,
    command: form.command,
  });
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
  const { controls } = await fetchExerciseRoot(session, exerciseId);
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

export {
  deleteOwnSubmission,
  getOwnSubmissionDownload,
  submitOwnSubmission,
  submitOwnZipSubmission,
} from "./exercise-own-submission";
export type { OwnUploadFile } from "./exercise-own-submission";
export { getPeerReviewState, savePeerReview } from "./exercise-peerreview";
export {
  addOwnTeamMember,
  createOwnTeam,
  deleteOwnTeam,
  removeOwnTeamMember,
  searchTeamMembers,
} from "./exercise-teams";
export { MAX_OWN_UPLOAD_BYTES } from "./exercise-shared";
