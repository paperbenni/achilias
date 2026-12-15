import { fetchAuthenticatedHtml, fetchUpstream } from "@/lib/ilias/client";
import { objectUrl } from "@/lib/ilias/config";
import { validObjectId } from "@/lib/ilias/identifiers";
import {
  getWorkspaceContext,
  loaderPage,
} from "@/lib/ilias/workspace-context";
import { Download } from "lucide-react";
import { notFound } from "next/navigation";
import { WorkspaceView } from "@/components/workspace/workspace-view";
import { OriginalLink } from "@/components/navigation/original-link";
import { MediaPlayer } from "./media-player";

export type MediaKind = "video" | "audio" | "pdf" | "file" | "unavailable";

async function probeMedia(
  session: NonNullable<Awaited<ReturnType<typeof getWorkspaceContext>>["session"]>,
  instance: string,
  id: string,
): Promise<{ kind: MediaKind; title: string }> {
  let title = "Media file";
  try {
    const landing = await fetchAuthenticatedHtml(
      session,
      objectUrl(instance, "file", id),
    );
    if (landing.page.title) title = landing.page.title;
  } catch {
    // The ranged probe below still decides playback; fall back to generic.
  }
  const { response } = await fetchUpstream(
    session,
    objectUrl(instance, "file", id, true),
    { file: true, range: "bytes=0-1" },
  );
  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  await response.body?.cancel().catch(() => undefined);
  const kind: MediaKind = contentType.startsWith("video/")
    ? "video"
    : contentType.startsWith("audio/")
      ? "audio"
      : contentType.includes("application/pdf")
        ? "pdf"
        : "file";
  return { kind, title };
}

export async function MediaPage({
  id,
  demo,
}: {
  id: string;
  demo: boolean;
}) {
  if (!validObjectId(id)) notFound();
  const { workspace, session } = await getWorkspaceContext(demo);
  loaderPage(workspace, objectUrl(workspace.instance, "file", id), "Media file");
  let kind: MediaKind = demo ? "unavailable" : "file";
  let title = "Media file";
  if (!demo && session?.status === "connected") {
    try {
      const probed = await probeMedia(session, workspace.instance, id);
      kind = probed.kind;
      title = probed.title;
      workspace.page.title = title;
      workspace.fetchedAt = new Date().toISOString();
    } catch (e) {
      workspace.error =
        e instanceof Error ? e.message : "Could not load this media file.";
      kind = "unavailable";
    }
  }
  return (
    <WorkspaceView data={workspace} view="object">
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-3">
          <h1 className="page-title">{title}</h1>
          <p className="text-sm text-muted-foreground">
            {kind === "video"
              ? "Video from your ILIAS course, streamed through your session."
              : kind === "audio"
                ? "Audio from your ILIAS course, streamed through your session."
                : "File from your ILIAS course."}
          </p>
        </div>
        {demo ? (
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Demo workspace: connect your ILIAS account and media files play
            here natively (video and audio stream with seeking; other files
            download through the authenticated proxy).
          </p>
        ) : kind === "video" || kind === "audio" ? (
          <MediaPlayer
            kind={kind}
            src={`/api/files/${id}?view=1`}
            title={title}
          />
        ) : kind === "pdf" ? (
          <p className="text-sm text-muted-foreground">
            This is a PDF — it opens in your browser PDF viewer from the
            course listing.
          </p>
        ) : kind === "file" ? (
          <div>
            <a
              href={`/api/files/${id}`}
              className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium"
            >
              <Download className="size-4" aria-hidden="true" />
              Download file
            </a>
          </div>
        ) : null}
        <div>
          <OriginalLink href={workspace.page.sourceUrl}>
            Open original in ILIAS
          </OriginalLink>
        </div>
      </div>
    </WorkspaceView>
  );
}