"use server";
import { revalidatePath } from "next/cache";
import { requireWorkspaceConnection } from "@/lib/ilias/workspace-context";
import {
  activateForumPost as activateForumPostLive,
  censorForumPost as censorForumPostLive,
  createForumPost,
  deleteForumPost as deleteForumPostLive,
  markForumPostUnread as markForumPostUnreadLive,
  toggleForumSubscription as toggleForumSubscriptionLive,
} from "@/lib/ilias/forum";

const errorMessage = (
  error: unknown,
  fallback = "Posting could not finish. Check ILIAS before retrying — your post may already be saved.",
) => (error instanceof Error ? error.message : fallback);

export async function createPost(
  forumId: string,
  mode: "reply" | "topic",
  threadId: string | undefined,
  postId: string | undefined,
  subject: string,
  message: string,
  connection: string,
  files: File[] = [],
) {
  try {
    const session = await requireWorkspaceConnection(connection);
    if (files.length > 10)
      return { error: "Attach at most 10 files." };
    const uploads = [];
    let totalBytes = 0;
    for (const file of files) {
      totalBytes += file.size;
      if (file.size > 64 * 1024 * 1024 || totalBytes > 64 * 1024 * 1024)
        return { error: "Attachments are limited to 64 MiB in total." };
      uploads.push({
        name: file.name,
        type: file.type || undefined,
        data: new Uint8Array(await file.arrayBuffer()),
      });
    }
    const result = await createForumPost(
      session,
      forumId,
      mode,
      threadId,
      postId,
      subject,
      message,
      uploads,
    );
    revalidatePath("/", "layout");
    return { saved: true, ...result };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export async function toggleForumSubscription(forumId: string, connection: string) {
  try {
    const session = await requireWorkspaceConnection(connection);
    const result = await toggleForumSubscriptionLive(session, forumId);
    revalidatePath("/", "layout");
    return { saved: true, ...result };
  } catch (error) {
    return {
      error: errorMessage(
        error,
        "Subscription could not be updated. Check ILIAS before retrying.",
      ),
    };
  }
}

export async function activateForumPost(
  forumId: string,
  threadId: string,
  postId: string,
  page: number,
  connection: string,
) {
  try {
    const session = await requireWorkspaceConnection(connection);
    const result = await activateForumPostLive(session, forumId, threadId, postId, page);
    revalidatePath("/", "layout");
    return { saved: true, ...result };
  } catch (error) {
    return {
      error: errorMessage(
        error,
        "Activation could not finish. Check ILIAS before retrying.",
      ),
    };
  }
}

export async function deleteForumPost(
  forumId: string,
  threadId: string,
  postId: string,
  page: number,
  connection: string,
) {
  try {
    const session = await requireWorkspaceConnection(connection);
    const result = await deleteForumPostLive(session, forumId, threadId, postId, page);
    revalidatePath("/", "layout");
    return { saved: true, ...result };
  } catch (error) {
    return {
      error: errorMessage(
        error,
        "Deletion could not finish. Check ILIAS before retrying — the post may already be deleted.",
      ),
    };
  }
}

export async function markForumPostUnread(
  forumId: string,
  threadId: string,
  postId: string,
  page: number,
  connection: string,
) {
  try {
    const session = await requireWorkspaceConnection(connection);
    const result = await markForumPostUnreadLive(session, forumId, threadId, postId, page);
    revalidatePath("/", "layout");
    return { saved: true, ...result };
  } catch (error) {
    return {
      error: errorMessage(
        error,
        "Read-state change could not finish. Check ILIAS before retrying.",
      ),
    };
  }
}
export async function censorForumPost(
  forumId: string,
  threadId: string,
  postId: string,
  page: number,
  message: string,
  connection: string,
) {
  try {
    const session = await requireWorkspaceConnection(connection);
    const result = await censorForumPostLive(
      session,
      forumId,
      threadId,
      postId,
      page,
      message,
    );
    revalidatePath("/", "layout");
    return { saved: true, ...result };
  } catch (error) {
    return {
      error: errorMessage(
        error,
        "Censorship change could not finish. Check ILIAS before retrying.",
      ),
    };
  }
}