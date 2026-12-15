"use server";
import { revalidatePath } from "next/cache";
import { requireWorkspaceConnection } from "@/lib/ilias/workspace-context";
import { createForumPost } from "@/lib/ilias/forum";

const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "Posting could not finish. Check ILIAS before retrying — your post may already be saved.";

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