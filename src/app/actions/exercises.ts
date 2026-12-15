"use server";
import { revalidatePath } from "next/cache";
import { requireWorkspaceConnection } from "@/lib/ilias/workspace-context";
import {
  deleteExerciseUnit,
  getLearnerFeedback,
  savePeerReview,
  saveLearnerFeedback,
  saveAssessment,
  requestBulkSubmissionDownload,
  saveExerciseUnit,
} from "@/lib/ilias/exercise";
import type { AssessmentInput, UnitInput } from "@/lib/ilias/exercise-types";
const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "The tutor action could not finish. Check ILIAS before retrying.";
export async function assessSubmission(
  exerciseId: string,
  unitId: string,
  memberId: string,
  input: AssessmentInput,
  connection: string,
) {
  try {
    const saved = await saveAssessment(
      await requireWorkspaceConnection(connection),
      exerciseId,
      unitId,
      memberId,
      input,
    );
    revalidatePath("/", "layout");
    return { saved };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function updateExerciseUnit(
  exerciseId: string,
  unitId: string | undefined,
  input: UnitInput,
  connection: string,
) {
  try {
    const saved = await saveExerciseUnit(
      await requireWorkspaceConnection(connection),
      exerciseId,
      unitId,
      input,
    );
    revalidatePath("/", "layout");
    return { saved };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function loadFeedback(
  exerciseId: string,
  unitId: string,
  memberId: string,
  connection: string,
) {
  try {
    return {
      editor: await getLearnerFeedback(
        await requireWorkspaceConnection(connection),
        exerciseId,
        unitId,
        memberId,
      ),
    };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function sendFeedback(
  exerciseId: string,
  unitId: string,
  memberId: string,
  value: string,
  version: string,
  connection: string,
) {
  try {
    const saved = await saveLearnerFeedback(
      await requireWorkspaceConnection(connection),
      exerciseId,
      unitId,
      memberId,
      value,
      version,
    );
    revalidatePath("/", "layout");
    return { saved };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export async function deleteExerciseUnitAction(
  exerciseId: string,
  unitId: string,
  connection: string,
) {
  try {
    const session = await requireWorkspaceConnection(connection);
    const result = await deleteExerciseUnit(session, exerciseId, unitId);
    revalidatePath("/", "layout");
    return { deleted: result.deleted };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function requestBulkDownloadAction(
  exerciseId: string,
  unitId: string,
  connection: string,
) {
  try {
    const session = await requireWorkspaceConnection(connection);
    const result = await requestBulkSubmissionDownload(session, exerciseId, unitId);
    return { requested: result.requested };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function savePeerReviewAction(
  exerciseId: string,
  unitId: string,
  peerId: string,
  values: Record<string, string>,
  connection: string,
  files: { field: string; file: File }[] = [],
  deletions: string[] = [],
) {
  try {
    if (
      !values ||
      typeof values !== "object" ||
      Object.keys(values).length > 50 ||
      Object.values(values).some((value) => typeof value !== "string")
    )
      return { error: "Invalid peer-review values." };
    const session = await requireWorkspaceConnection(connection);
    if (files.length > 10 || deletions.length > 10)
      return { error: "Invalid peer-review upload." };
    let totalBytes = 0;
    const uploads = [];
    for (const entry of files) {
      totalBytes += entry.file.size;
      if (entry.file.size > 64 * 1024 * 1024 || totalBytes > 64 * 1024 * 1024)
        return { error: "Peer-review attachments are limited to 64 MiB in total." };
      uploads.push({
        field: entry.field,
        name: entry.file.name,
        type: entry.file.type || undefined,
        data: new Uint8Array(await entry.file.arrayBuffer()),
      });
    }
    const result = await savePeerReview(
      session,
      exerciseId,
      unitId,
      peerId,
      values,
      uploads,
      deletions,
    );
    revalidatePath("/", "layout");
    return { saved: result.saved };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}