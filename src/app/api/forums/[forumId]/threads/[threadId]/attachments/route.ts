import { currentSession } from "@/lib/ilias/session";
import { downloadHeaders, downloadResponse } from "@/lib/ilias/download";
import { fetchUpstream, IliasError } from "@/lib/ilias/client";
import { fileSignInRequired } from "@/lib/auth-navigation";
import {
  forumOrder,
  forumPageNumber,
  getForumAttachmentDownload,
} from "@/lib/ilias/forum";
import { validObjectId } from "@/lib/ilias/identifiers";

export const runtime = "nodejs";

/**
 * Authenticated attachment download. The browser supplies only positional
 * selectors (post, index, page, order, expected title); the actual file URL
 * is rediscovered from a fresh thread fetch and streamed through the same
 * private attachment handling as repository files.
 */
export async function GET(
  request: Request,
  {
    params,
  }: {
    params: Promise<{ forumId: string; threadId: string }>;
  },
) {
  const { forumId, threadId } = await params;
  const query = new URL(request.url).searchParams;
  const postId = query.get("post") || "";
  const indexRaw = query.get("index") || "";
  const title = query.get("title") || undefined;
  const headers = downloadHeaders();
  let page: number;
  let order;
  try {
    page = forumPageNumber(query.get("page") || undefined);
    order = forumOrder(query.get("order") || undefined);
  } catch {
    return Response.json(
      { error: "Invalid attachment page." },
      { status: 400, headers },
    );
  }
  if (
    !validObjectId(forumId) ||
    !validObjectId(threadId) ||
    !validObjectId(postId) ||
    !/^\d{1,3}$/.test(indexRaw) ||
    (title !== undefined && title.length > 300)
  )
    return Response.json(
      { error: "Invalid attachment." },
      { status: 400, headers },
    );
  const session = await currentSession();
  if (session?.status !== "connected")
    return fileSignInRequired(
      request,
      "Connect your account to download attachments.",
    );
  try {
    const attachment = await getForumAttachmentDownload(
      session,
      forumId,
      threadId,
      postId,
      Number(indexRaw),
      page,
      order,
      title,
    );
    const { response } = await fetchUpstream(session, attachment.url, {
      file: true,
    });
    return await downloadResponse(response, attachment.title);
  } catch (e) {
    if (e instanceof IliasError && e.status === 401)
      return fileSignInRequired(request, e.message);
    return Response.json(
      { error: e instanceof Error ? e.message : "Download failed." },
      { status: e instanceof IliasError ? e.status : 502, headers },
    );
  }
}