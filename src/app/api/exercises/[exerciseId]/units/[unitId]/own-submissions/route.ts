import { fetchUpstream, IliasError } from "@/lib/ilias/client";
import { downloadResponse } from "@/lib/ilias/download";
import {
  deleteOwnSubmission,
  getOwnSubmissionDownload,
  MAX_OWN_UPLOAD_BYTES,
  submitOwnSubmission,
  submitOwnZipSubmission,
  type OwnUploadFile,
} from "@/lib/ilias/exercise";
import { validObjectId } from "@/lib/ilias/identifiers";
import { currentSession } from "@/lib/ilias/session";
import { getWorkspaceContext } from "@/lib/ilias/workspace-context";
import { errorResponse, noStore, sameOriginFailure } from "@/lib/api";
export const runtime = "nodejs";
const MAX_BODY_BYTES = MAX_OWN_UPLOAD_BYTES + 1024 * 1024;
const MAX_FILES = 20;
function isFileValue(value: FormDataEntryValue): value is File {
  return (
    typeof value === "object" &&
    "name" in value &&
    "arrayBuffer" in value &&
    typeof (value as File).name === "string" &&
    typeof (value as File).arrayBuffer === "function"
  );
}
async function readBoundedBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new IliasError("The upload body is missing.", 400);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new IliasError(
          "The upload is larger than the 64 MiB limit.",
          413,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
export async function POST(
  request: Request,
  {
    params,
  }: {
    params: Promise<{ exerciseId: string; unitId: string }>;
  },
) {
  const originFailure = sameOriginFailure(request);
  if (originFailure) return originFailure;
  const { exerciseId, unitId } = await params;
  if (!validObjectId(exerciseId) || !validObjectId(unitId))
    return Response.json(
      { error: "Invalid exercise unit." },
      { status: 400, headers: noStore },
    );
  const contentType = request.headers.get("content-type") || "";
  if (
    !/^multipart\/form-data\b/i.test(contentType) ||
    !/boundary=/i.test(contentType)
  )
    return Response.json(
      { error: "An upload must be sent as multipart form data." },
      { status: 400, headers: noStore },
    );
  const declaredLength = Number(request.headers.get("content-length"));
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_BODY_BYTES
  )
    return Response.json(
      { error: "The upload is larger than the 64 MiB limit." },
      { status: 413, headers: noStore },
    );
  const { session, workspace } = await getWorkspaceContext();
  if (session?.status !== "connected")
    return Response.json(
      { error: "Connect your account to submit files." },
      { status: 401, headers: noStore },
    );
  if (request.headers.get("x-achilias-connection") !== workspace.storageKey)
    return Response.json(
      {
        error:
          "Your connection changed. Refresh before submitting files.",
      },
      { status: 409, headers: noStore },
    );
  try {
    const body = await readBoundedBody(request);
    const formData = await new Response(body, {
      headers: { "content-type": contentType },
    }).formData();
    const entries = formData.getAll("files").filter(isFileValue);
    if (!entries.length)
      return Response.json(
        { error: "No file was selected for upload." },
        { status: 400, headers: noStore },
      );
    if (entries.length > MAX_FILES)
      return Response.json(
        { error: "Submit at most 20 files at once." },
        { status: 400, headers: noStore },
      );
    const files: OwnUploadFile[] = [];
    for (const entry of entries)
      files.push({
        name: entry.name,
        type: entry.type || undefined,
        data: new Uint8Array(await entry.arrayBuffer()),
      });
    const result =
      formData.get("zip") === "1"
        ? files.length === 1
          ? await submitOwnZipSubmission(session, exerciseId, unitId, files[0])
          : null
        : await submitOwnSubmission(session, exerciseId, unitId, files);
    if (!result)
      return Response.json(
        { error: "Upload one ZIP archive at a time." },
        { status: 400, headers: noStore },
      );
    return Response.json(result, { headers: noStore });
  } catch (error) {
    return errorResponse(error, {
      message: "Could not upload your file to ILIAS.",
      status: 502,
    });
  }
}
export async function GET(
  request: Request,
  {
    params,
  }: {
    params: Promise<{ exerciseId: string; unitId: string }>;
  },
) {
  const { exerciseId, unitId } = await params;
  const delivered = new URL(request.url).searchParams.get("delivered") || "";
  if (
    !validObjectId(exerciseId) ||
    !validObjectId(unitId) ||
    !validObjectId(delivered)
  )
    return Response.json(
      { error: "Invalid submitted file." },
      { status: 400, headers: noStore },
    );
  const session = await currentSession();
  if (session?.status !== "connected")
    return Response.json(
      { error: "Connect your account to download your files." },
      { status: 401, headers: noStore },
    );
  try {
    const file = await getOwnSubmissionDownload(
      session,
      exerciseId,
      unitId,
      delivered,
    );
    const { response } = await fetchUpstream(session, file.url, {
      file: true,
    });
    return await downloadResponse(response, file.title);
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not download this file.",
      },
      {
        status: error instanceof IliasError ? error.status : 502,
        headers: noStore,
      },
    );
  }
}
export async function DELETE(
  request: Request,
  {
    params,
  }: {
    params: Promise<{ exerciseId: string; unitId: string }>;
  },
) {
  const originFailure = sameOriginFailure(request);
  if (originFailure) return originFailure;
  const { exerciseId, unitId } = await params;
  if (!validObjectId(exerciseId) || !validObjectId(unitId))
    return Response.json(
      { error: "Invalid exercise unit." },
      { status: 400, headers: noStore },
    );
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > 4096)
    return Response.json(
      { error: "Invalid deletion request." },
      { status: 413, headers: noStore },
    );
  const { session, workspace } = await getWorkspaceContext();
  if (session?.status !== "connected")
    return Response.json(
      { error: "Connect your account to manage your submission." },
      { status: 401, headers: noStore },
    );
  if (request.headers.get("x-achilias-connection") !== workspace.storageKey)
    return Response.json(
      { error: "Your connection changed. Refresh before deleting files." },
      { status: 409, headers: noStore },
    );
  let deliveredId = "";
  try {
    const body = await request.text();
    if (body.length > 4096) throw new Error("too large");
    const parsed = JSON.parse(body) as { delivered?: unknown };
    if (typeof parsed.delivered === "string") deliveredId = parsed.delivered;
  } catch {
    return Response.json(
      { error: "Invalid deletion request." },
      { status: 400, headers: noStore },
    );
  }
  if (!validObjectId(deliveredId))
    return Response.json(
      { error: "Invalid submitted file." },
      { status: 400, headers: noStore },
    );
  try {
    const result = await deleteOwnSubmission(
      session,
      exerciseId,
      unitId,
      deliveredId,
    );
    return Response.json(result, { headers: noStore });
  } catch (error) {
    return errorResponse(error, {
      message: "Could not delete this file in ILIAS.",
      status: 502,
    });
  }
}