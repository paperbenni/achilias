import type { Workspace } from "./types";
export type ForumPageLink = { page: number };
export type ForumTopic = {
  id: string;
  title: string;
  author: string;
  posts: number | null;
  unread: number | null;
  lastActivity: string;
  pinned: boolean;
  closed: boolean;
  sourceUrl: string;
  /** Discussion text preview. An empty string means "known to be empty". */
  preview?: string;
};
export type ForumOverview = {
  id: string;
  title: string;
  description: string;
  topics: ForumTopic[];
  sourceUrl: string;
  createUrl?: string;
  /** Forum-notification action ILIAS offers here (enableForumNotification), when recognised strictly. */
  subscribeUrl?: string;
  /** Forum-notification action ILIAS offers here (disableForumNotification), when recognised strictly. */
  unsubscribeUrl?: string;
  pages: ForumPageLink[];
  paginationDetected: boolean;
  recognized: boolean;
};
export type ForumActionForm = {
  action: string;
  fields: [string, string][];
  /** Comment textarea name for censorship forms, when rendered. */
  messageField?: string;
};
export type ForumPost = {
  id: string;
  title: string;
  author: string;
  date: string;
  body: string;
  text: string;
  depth: number;
  parentId?: string;
  unread: boolean;
  moderator: boolean;
  status: string;
  attachments: { title: string; url: string }[];
  hasEmbeddedContent: boolean;
  sourceUrl: string;
  replyUrl?: string;
  markReadUrl?: string;
  markUnreadUrl?: string;
  /** Moderator activation form offered for a post awaiting approval. */
  activateForm?: ForumActionForm;
  /** Moderator/owner deletion link offered for this post. */
  deleteUrl?: string;
  /** Censorship (modal) form offered for this post. */
  censorForm?: ForumActionForm;
  /** Revoke-censorship form offered for a censored post. */
  revokeCensorForm?: ForumActionForm;
};
export type ForumThread = {
  id: string;
  title: string;
  posts: ForumPost[];
  sourceUrl: string;
  replyUrl?: string;
  markReadUrl?: string;
  /** Forum-level (not thread-level) notification action offered on this page, when recognised strictly. */
  subscribeUrl?: string;
  unsubscribeUrl?: string;
  pages: ForumPageLink[];
  paginationDetected: boolean;
  limited: boolean;
  recognized: boolean;
};
export type ForumOrder = "conversation" | "oldest" | "newest";
export type ForumState = {
  writeAllowed: boolean;
  workspace: Workspace;
  forum: ForumOverview | null;
  thread: ForumThread | null;
  forumId: string;
  threadId?: string;
  page: number;
  order: ForumOrder;
};
export function forumHref(
  forumId: string,
  demo = false,
  threadId?: string,
  page = 0,
  order: ForumOrder = "conversation",
) {
  const params = new URLSearchParams();
  if (demo) params.set("demo", "1");
  if (page) params.set("page", String(page));
  if (threadId && order !== "conversation") params.set("order", order);
  return `/forums/${forumId}${threadId ? `/threads/${threadId}` : ""}${params.size ? `?${params}` : ""}`;
}
