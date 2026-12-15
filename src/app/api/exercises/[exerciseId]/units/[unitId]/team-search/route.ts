import { getWorkspaceContext } from "@/lib/ilias/workspace-context";
import { validObjectId } from "@/lib/ilias/identifiers";
import { searchTeamMembers } from "@/lib/ilias/exercise";
import { errorResponse, noStore, sameOriginFailure } from "@/lib/api";

export const runtime = "nodejs";

/**
 * Read-only member search for the team page autocomplete. The upstream
 * endpoint is rediscovered and validated by searchTeamMembers; the
 * browser only supplies the search term.
 */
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
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > 4096)
    return Response.json(
      { error: "Invalid search request." },
      { status: 413, headers: noStore },
    );
  const { session, workspace } = await getWorkspaceContext();
  if (session?.status !== "connected")
    return Response.json(
      { error: "Connect your account to search team members." },
      { status: 401, headers: noStore },
    );
  if (request.headers.get("x-achilias-connection") !== workspace.storageKey)
    return Response.json(
      { error: "Your connection changed. Refresh before searching members." },
      { status: 409, headers: noStore },
    );
  let query = "";
  try {
    const body = await request.text();
    if (body.length > 4096) throw new Error("too large");
    const parsed = JSON.parse(body) as { query?: unknown };
    if (typeof parsed.query === "string") query = parsed.query;
  } catch {
    return Response.json(
      { error: "Invalid search request." },
      { status: 400, headers: noStore },
    );
  }
  try {
    const result = await searchTeamMembers(session, exerciseId, unitId, query);
    return Response.json(result, { headers: noStore });
  } catch (error) {
    return errorResponse(error, {
      message: "Could not search team members.",
      status: 502,
    });
  }
}