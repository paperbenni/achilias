import {
  fetchAuthenticatedHtml,
  fetchUpstream,
  IliasError,
  readUpstreamText,
} from "./client";
import { requireLiveWrite } from "./write-policy";
import { formToParams } from "./html-forms";
import {
  loadOwnPresentation,
  postForm,
  submitFields,
  validIds,
  MAX_OWN_UPLOAD_BYTES,
} from "./exercise-shared";
import {
  exerciseChainCommand,
  formScopeMatches,
  parseOwnDeleteForm,
  parseOwnSubmissionScreen,
  parseOwnTeamPage,
  parseOwnUploadForm,
  type ParsedForm,
} from "./exercise-parser";
import type { Session } from "./session";
import type {
} from "./exercise-types";

/** Learner own-submission flows: upload, ZIP upload, delete, downloads. */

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


export function stripOwnDownloads(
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
  if (presentation.teamUrl) {
    try {
      const teamPage = await fetchAuthenticatedHtml(session, presentation.teamUrl);
      const parsedTeam = parseOwnTeamPage(
        teamPage.html,
        teamPage.url,
        exerciseId,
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



export async function discoverOwnSubmissionInternal(
  session: Session,
  exerciseId: string,
  unitId: string,
  root?: { html: string; url: string },
): Promise<OwnDiscovery> {
  const { root: rootPage, presentation, parsed: parsedPresentation } =
    await loadOwnPresentation(session, exerciseId, unitId, root);
  const unrecognized: OwnDiscovery = {
    panel: {
      recognized: false,
      canUpload: false,
      files: [],
      lateWarning: false,
      sourceUrl: rootPage.url,
    },
  };
  if (!presentation || !parsedPresentation) return unrecognized;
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
  return formToParams(form.fields, {
    skipNames: ["delivered[]"],
    append: [["delivered[]", deliveredId]],
    command: form.command,
  });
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


