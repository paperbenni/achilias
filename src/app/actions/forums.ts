"use server";
import { revalidatePath } from "next/cache";
import { requireWorkspaceConnection } from "@/lib/ilias/workspace-context";
import {
  createForumPost,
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
) {
  try {
    const session = await requireWorkspaceConnection(connection);
    const result = await createForumPost(
      session,
      forumId,
      mode,
      threadId,
      postId,
      subject,
      message,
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
