import { liveWriteAllowed, requireLiveWrite } from "./write-policy";
import type { Session } from "./session";
import { objectUrl, upstreamUrl } from "./config";
import { fetchAuthenticatedHtml, fetchUpstream, IliasError } from "./client";
import { parseForumOverview, parseForumPostForm, parseForumThread } from "./forum-parser";
import { demoForum, demoThread } from "./forum-demo";
import type {
  ForumOrder,
  ForumOverview,
  ForumState,
} from "./forum-types";
import { emptyPage, getWorkspaceContext } from "./workspace-context";
import { validObjectId } from "./identifiers";
export function forumPageNumber(value?: string) {
  if (!value) return 0;
  if (!/^\d{1,5}$/.test(value)) throw new Error("Invalid forum page.");
  return Number(value);
}
export function forumOrder(value?: string): ForumOrder {
  if (!value || value === "conversation") return "conversation";
  if (value !== "oldest" && value !== "newest")
    throw new Error("Invalid post order.");
  return value;
}
export function forumViewUrl(
  instance: string,
  source: string,
  forumId: string,
  threadId: string | undefined,
  page: number,
  order: ForumOrder,
) {
  if (
    !validObjectId(forumId) ||
    (threadId && !validObjectId(threadId)) ||
    !Number.isInteger(page) ||
    page < 0 ||
    page > 99999
  )
    throw new Error("Invalid forum address.");
  const url = upstreamUrl(instance, source);
  if (!url.pathname.endsWith("/ilias.php"))
    throw new IliasError(
      "ILIAS did not return a forum controller page. Open the forum in ILIAS.",
    );
  for (const key of [
    "action",
    "file",
    "pos_pk",
    "mark_read",
    "draft_id",
    "anchor",
    "backurl",
    "thr_pk",
    "viewmode",
    "page",
  ])
    url.searchParams.delete(key);
  url.hash = "";
  url.searchParams.set("ref_id", forumId);
  url.searchParams.set("cmd", threadId ? "viewThread" : "showThreads");
  url.searchParams.set("page", String(page));
  if (threadId) {
    url.searchParams.set("thr_pk", threadId);
    url.searchParams.set(
      "viewmode",
      order === "conversation" ? "1" : order === "oldest" ? "2" : "3",
    );
  }
  return url.href;
}

const forumSourceTtl = 5 * 60_000;
const previewTtl = 60_000;
const previewCacheLimit = 500;
const previewConcurrency = 4;
const forumSources = new Map<string, { at: number; url: string }>();
const pendingForumSources = new Map<string, Promise<string>>();
const previews = new Map<string, { at: number; value: string | null }>();
let activePreviews = 0;
const previewQueue: (() => void)[] = [];
const sourceKey = (session: Session, forumId: string) =>
  `${session.id}\n${forumId}`;
const previewKey = (session: Session, forumId: string, threadId: string) =>
  `${session.id}\n${forumId}\n${threadId}`;

function rememberForumSource(session: Session, forumId: string, url: string) {
  const key = sourceKey(session, forumId);
  forumSources.delete(key);
  forumSources.set(key, { at: Date.now(), url });
  while (forumSources.size > 200) {
    const oldest = forumSources.keys().next().value;
    if (oldest === undefined) break;
    forumSources.delete(oldest);
  }
}

function cachedForumSource(session: Session, forumId: string) {
  const key = sourceKey(session, forumId);
  const cached = forumSources.get(key);
  if (!cached) return;
  if (Date.now() - cached.at > forumSourceTtl) {
    forumSources.delete(key);
    return;
  }
  return cached.url;
}

async function forumSource(session: Session, forumId: string) {
  const cached = cachedForumSource(session, forumId);
  if (cached) return cached;
  const key = sourceKey(session, forumId);
  const pending = pendingForumSources.get(key);
  if (pending) return pending;
  const task = (async () => {
    const overview = await fetchAuthenticatedHtml(
      session,
      objectUrl(session.instance, "frm", forumId),
    );
    rememberForumSource(session, forumId, overview.url);
    return overview.url;
  })();
  pendingForumSources.set(key, task);
  try {
    return await task;
  } finally {
    pendingForumSources.delete(key);
  }
}

function readPreview(session: Session, forumId: string, threadId: string) {
  const key = previewKey(session, forumId, threadId);
  const cached = previews.get(key);
  if (!cached) return;
  if (Date.now() - cached.at > previewTtl) {
    previews.delete(key);
    return;
  }
  return cached.value;
}

function writePreview(
  session: Session,
  forumId: string,
  threadId: string,
  value: string | null,
) {
  const key = previewKey(session, forumId, threadId);
  previews.delete(key);
  previews.set(key, { at: Date.now(), value });
  while (previews.size > previewCacheLimit) {
    const oldest = previews.keys().next().value;
    if (oldest === undefined) break;
    previews.delete(oldest);
  }
}

/** Keep upstream preview loads bounded when several cards become visible. */
async function withPreviewSlot<T>(task: () => Promise<T>) {
  if (activePreviews >= previewConcurrency)
    await new Promise<void>((resolve) => previewQueue.push(resolve));
  activePreviews++;
  try {
    return await task();
  } finally {
    activePreviews--;
    previewQueue.shift()?.();
  }
}

function previewText(text: string) {
  const value = text.trim();
  if (value.length <= 600) return value;
  const cut = value.slice(0, 600);
  const space = cut.lastIndexOf(" ");
  return `${(space > 400 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Attach previews already fetched for this session; missing ones load on demand. */
function attachForumPreviews(
  session: Session,
  forumId: string,
  forum: ForumOverview,
) {
  for (const topic of forum.topics) {
    const cached = readPreview(session, forumId, topic.id);
    if (cached !== undefined) topic.preview = cached ?? "";
  }
}

/**
 * Read the opening post of a discussion for the overview card. This is a
 * read-only upstream request; it never adds ILIAS' mark-read action.
 */
export async function getForumThreadPreview(
  session: Session,
  forumId: string,
  threadId: string,
) {
  if (!validObjectId(forumId) || !validObjectId(threadId))
    throw new IliasError("Invalid discussion.", 400);
  const cached = readPreview(session, forumId, threadId);
  if (cached !== undefined) return cached;
  const source = await forumSource(session, forumId);
  const url = new URL(
    forumViewUrl(
      session.instance,
      source,
      forumId,
      threadId,
      0,
      "conversation",
    ),
  );
  // ILIAS persists an explicit viewmode in the session. Leave the user's
  // current thread view untouched and locate the root post in the response.
  url.searchParams.delete("viewmode");
  const page = await withPreviewSlot(() =>
    fetchAuthenticatedHtml(session, url.href),
  );
  const thread = parseForumThread(page.html, page.url, threadId);
  const opening =
    thread.posts.find((post) => post.depth === 0) || thread.posts[0];
  const preview = opening?.text ? previewText(opening.text) : null;
  writePreview(session, forumId, threadId, preview);
  return preview;
}

export function clearForumPreviews(sessionId?: string) {
  for (const key of previews.keys())
    if (sessionId === undefined || key.startsWith(`${sessionId}\n`))
      previews.delete(key);
  for (const key of forumSources.keys())
    if (sessionId === undefined || key.startsWith(`${sessionId}\n`))
      forumSources.delete(key);
}

export async function fetchForum(
  session: Session,
  forumId: string,
  threadId?: string,
  page = 0,
  order: ForumOrder = "conversation",
) {
  const overview = await fetchAuthenticatedHtml(
    session,
    objectUrl(session.instance, "frm", forumId),
  );
  const forum = parseForumOverview(overview.html, overview.url, forumId);
  rememberForumSource(session, forumId, overview.url);
  if (!threadId && page === 0) {
    attachForumPreviews(session, forumId, forum);
    return { forum, thread: null, page: overview.page };
  }
  const view = await fetchAuthenticatedHtml(
    session,
    forumViewUrl(
      session.instance,
      overview.url,
      forumId,
      threadId,
      page,
      order,
    ),
  );
  const viewedForum = threadId
    ? forum
    : parseForumOverview(view.html, view.url, forumId);
  if (!threadId) attachForumPreviews(session, forumId, viewedForum);
  return {
    forum: viewedForum,
    thread: threadId ? parseForumThread(view.html, view.url, threadId) : null,
    page: view.page,
  };
}
export async function getForumState(
  forumId: string,
  threadId?: string,
  demo = false,
  page = 0,
  order: ForumOrder = "conversation",
): Promise<ForumState> {
  const { workspace, session } = await getWorkspaceContext(demo);
  workspace.page = {
    ...emptyPage(
      objectUrl(workspace.instance, "frm", forumId),
      "Discussion forum",
    ),
    authenticated: workspace.mode === "live",
  };
  if (threadId) {
    const fallback = new URL(workspace.page.sourceUrl);
    fallback.searchParams.set("target", `frm_${forumId}_${threadId}`);
    workspace.page.sourceUrl = fallback.href;
  }
  const base = {
    workspace,
    forumId,
    threadId,
    page,
    order,
    writeAllowed: demo || liveWriteAllowed(session, "frm", forumId),
  };
  if (demo) {
    const forum = demoForum();
    let thread = threadId ? demoThread(threadId) : null;
    // Topics created in this demo tab only exist client-side; the server
    // returns an empty shell that ForumView fills from session storage.
    if (threadId && !thread && /^demo-topic-\d+$/.test(threadId)) {
      thread = {
        id: threadId,
        title: "Your topic",
        posts: [],
        sourceUrl: forum.sourceUrl,
        pages: [],
        paginationDetected: false,
        limited: false,
        recognized: true,
      };
    }
    if (thread && order === "newest") thread.posts.reverse();
    workspace.page.title = thread?.title || forum.title;
    workspace.page.sourceUrl = thread?.sourceUrl || forum.sourceUrl;
    workspace.page.breadcrumbs = [
      { title: "Introduction to Computer Science", type: "crs", id: "101" },
      { title: forum.title, type: "frm", id: forumId },
      ...(thread ? [{ title: thread.title }] : []),
    ];
    return { ...base, forum, thread };
  }
  if (session?.status !== "connected")
    return { ...base, forum: null, thread: null };
  try {
    const result = await fetchForum(session, forumId, threadId, page, order);
    workspace.userName = result.page.userName || workspace.userName;
    workspace.page = { ...result.page, items: [] };
    workspace.page.title = result.thread?.title || result.forum.title;
    workspace.fetchedAt = new Date().toISOString();
    return { ...base, forum: result.forum, thread: result.thread };
  } catch (e) {
    workspace.error =
      e instanceof Error ? e.message : "Could not load this discussion.";
    return { ...base, forum: null, thread: null };
  }
}

export async function markForumThreadRead(
  session: Session,
  forumId: string,
  threadId: string,
) {
  if (!validObjectId(forumId) || !validObjectId(threadId))
    throw new IliasError("Invalid discussion.", 400);
  requireLiveWrite(session, "frm", forumId);
  // Mutations always rediscover the authorized action from a fresh ILIAS page.
  const { thread } = await fetchForum(session, forumId, threadId);
  if (!thread?.markReadUrl)
    throw new IliasError(
      "This discussion is already read, or ILIAS has not offered that action. Refresh to see its current status.",
      409,
    );
  await fetchAuthenticatedHtml(session, thread.markReadUrl);
}

export async function markForumPostRead(
  session: Session,
  forumId: string,
  threadId: string,
  postId: string,
  page = 0,
) {
  if (
    !validObjectId(forumId) ||
    !validObjectId(threadId) ||
    !validObjectId(postId) ||
    !Number.isInteger(page) ||
    page < 0 ||
    page > 99999
  )
    throw new IliasError("Invalid post.", 400);
  requireLiveWrite(session, "frm", forumId);
  // Mutations always rediscover the authorized action from a fresh ILIAS page.
  const { thread } = await fetchForum(session, forumId, threadId, page);
  const post = thread?.posts.find((post) => post.id === postId);
  if (!post?.markReadUrl)
    throw new IliasError(
      "This post is already read, or ILIAS has not offered that action. Refresh to see its current status.",
      409,
    );
  await fetchAuthenticatedHtml(session, post.markReadUrl);
}

/**
 * Toggle this forum's notification subscription through the action ILIAS
 * offers on a fresh forum page (enableForumNotification /
 * disableForumNotification, both plain GETs in ILIAS 10). Like mark-read,
 * the action is rediscovered per call and never guessed or retried; the
 * write gate runs before any upstream request.
 */
export async function toggleForumSubscription(session: Session, forumId: string) {
  if (!validObjectId(forumId)) throw new IliasError("Invalid forum.", 400);
  requireLiveWrite(session, "frm", forumId);
  // Mutations always rediscover the authorized action from a fresh ILIAS page.
  const { forum } = await fetchForum(session, forumId);
  const unsubscribeUrl = forum.unsubscribeUrl;
  const url = unsubscribeUrl ?? forum.subscribeUrl;
  if (!url)
    throw new IliasError(
      "ILIAS has not offered a subscribe or unsubscribe action for this forum. Refresh to see its current status, or open the forum in ILIAS.",
      409,
    );
  await fetchAuthenticatedHtml(session, url);
  return { subscribed: !unsubscribeUrl };
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Plain-text composer input becomes the simple HTML ILIAS stores. */
export function forumMessageHtml(text: string) {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function plainNeedle(text: string) {
  return text.replace(/\s+/g, " ").trim().slice(0, 60);
}

/**
 * Post a reply or new topic through ILIAS' own form. The form is always
 * rediscovered from a fresh editor page and only submitted when it matches
 * the strict recognition in parseForumPostForm; the write gate is checked
 * before any upstream request. The result is verified by re-reading the
 * forum — an unverified save is reported as such, never retried.
 */
export type ForumUploadFile = {
  name: string;
  type?: string;
  data: Uint8Array;
};
const MAX_ATTACHMENT_BYTES = 64 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;
function validateForumFiles(files: ForumUploadFile[]) {
  if (files.length > MAX_ATTACHMENTS)
    throw new IliasError(`Attach at most ${MAX_ATTACHMENTS} files.`, 400);
  let total = 0;
  for (const file of files) {
    const name = file.name.trim();
    if (
      !name ||
      name.length > 255 ||
      /[\/\x00-\x1f\x7f]/.test(name) ||
      file.data.byteLength === 0
    )
      throw new IliasError("One of the selected files is empty or has an unsafe name.", 400);
    total += file.data.byteLength;
    if (file.data.byteLength > MAX_ATTACHMENT_BYTES || total > MAX_ATTACHMENT_BYTES)
      throw new IliasError("Attachments are limited to 64 MiB in total.", 413);
  }
}

export async function createForumPost(
  session: Session,
  forumId: string,
  mode: "reply" | "topic",
  threadId: string | undefined,
  postId: string | undefined,
  subjectRaw: string,
  messageRaw: string,
  files: ForumUploadFile[] = [],
): Promise<{ verified: boolean }> {
  if (!validObjectId(forumId)) throw new IliasError("Invalid forum.", 400);
  if (mode === "reply" && (!threadId || !validObjectId(threadId)))
    throw new IliasError("Invalid discussion.", 400);
  if (postId && !validObjectId(postId)) throw new IliasError("Invalid post.", 400);
  const subject = subjectRaw.replace(/\s+/g, " ").trim();
  const message = messageRaw.trim();
  if (!subject || subject.length > 255)
    throw new IliasError("Give your post a subject (up to 255 characters).", 400);
  if (!message || message.length > 20_000)
    throw new IliasError("Write a message (up to 20,000 characters).", 400);
  validateForumFiles(files);
  requireLiveWrite(session, "frm", forumId);

  let editorUrl: string | undefined;
  if (mode === "topic") {
    const { forum } = await fetchForum(session, forumId);
    editorUrl = forum.createUrl;
    if (!editorUrl)
      throw new IliasError(
        "ILIAS did not offer a new-topic form for your account. Open the forum in ILIAS to check.",
        409,
      );
  } else {
    const { thread } = await fetchForum(session, forumId, threadId);
    if (!thread) throw new IliasError("This discussion could not be loaded.", 409);
    const post = postId ? thread.posts.find((candidate) => candidate.id === postId) : undefined;
    if (postId && !post)
      throw new IliasError("This post is no longer on the loaded page. Refresh and try again.", 409);
    editorUrl = post?.replyUrl || thread.replyUrl;
    if (!editorUrl)
      throw new IliasError(
        "ILIAS did not offer a reply form here (the topic may be closed). Open the discussion in ILIAS to check.",
        409,
      );
  }

  const editor = await fetchAuthenticatedHtml(session, editorUrl);
  const parsed = parseForumPostForm(editor.html, editor.url, forumId, mode, {
    threadId,
    postId,
  });
  if (!parsed)
    throw new IliasError(
      "ILIAS did not offer a recognised post form here, so nothing was posted. Use “Reply in ILIAS” instead.",
      409,
    );
  if (files.length && !parsed.fileFields.length)
    throw new IliasError(
      "ILIAS did not offer file attachments on this post form, so nothing was posted. Remove the attachment or post in ILIAS.",
      409,
    );

  const fields = new URLSearchParams();
  for (const [name, value] of parsed.fields) {
    if (name === "subject" || name === "message" || name.toLowerCase() === parsed.button) continue;
    fields.append(name, value);
  }
  fields.set("subject", subject);
  fields.set("message", forumMessageHtml(message));
  fields.append(parsed.button, parsed.buttonValue);

  const assertAttachments = (
    post: { attachments: { title: string }[] } | undefined,
  ) => {
    if (!post || !files.length) return;
    const missing = files.find(
      (file) => !post.attachments.some((a) => a.title === file.name.trim()),
    );
    if (missing)
      throw new IliasError(
        `Your post was saved, but ILIAS is not showing the attachment "${missing.name}" on it. Check the post in ILIAS before retrying.`,
        409,
      );
  };
  if (files.length) {
    const formData = new FormData();
    for (const [name, value] of fields) formData.append(name, value);
    files.forEach((file, index) => {
      formData.append(
        `userfile[${index}]`,
        new Blob([file.data as BlobPart], {
          type: file.type || "application/octet-stream",
        }),
        file.name.trim(),
      );
    });
    const { response } = await fetchUpstream(session, parsed.action, {
      multipart: formData,
      timeoutMs: 180_000,
      writeKind: "frm",
      writeId: forumId,
    });
    await response.body?.cancel().catch(() => undefined);
  } else {
    const { response } = await fetchUpstream(session, parsed.action, {
      form: fields,
      writeKind: "frm",
      writeId: forumId,
    });
    await response.body?.cancel().catch(() => undefined);
  }

  const needle = plainNeedle(message);
  if (mode === "topic") {
    const { forum } = await fetchForum(session, forumId);
    const topic = forum.topics.find((candidate) => candidate.title === subject);
    if (topic && files.length) {
      const { thread } = await fetchForum(session, forumId, topic.id);
      const opening =
        thread?.posts.find((post) => post.depth === 0) || thread?.posts[0];
      assertAttachments(opening);
    }
    return { verified: Boolean(topic) };
  }
  // The new post may land on a later page; the loaded first page is the
  // common case. A miss here is reported as unverified, not as failure.
  const { thread } = await fetchForum(session, forumId, threadId);
  const posted = thread?.posts.find(
    (post) =>
      post.title === subject ||
      post.text.replace(/\s+/g, " ").includes(needle),
  );
  assertAttachments(posted);
  return { verified: Boolean(posted) };
}
/**
 * Rediscover one post attachment for download. The attachment is located by
 * post id + index + expected title on a freshly fetched thread page, so the
 * browser never supplies an upstream URL itself; a changed attachment list
 * (different title at that index) is rejected instead of downloading the
 * wrong file.
 */
export async function getForumAttachmentDownload(
  session: Session,
  forumId: string,
  threadId: string,
  postId: string,
  index: number,
  page = 0,
  order: ForumOrder = "conversation",
  expectedTitle?: string,
) {
  if (
    !validObjectId(forumId) ||
    !validObjectId(threadId) ||
    !validObjectId(postId) ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > 999 ||
    !Number.isInteger(page) ||
    page < 0 ||
    page > 99999
  )
    throw new IliasError("Invalid attachment.", 400);
  const { thread } = await fetchForum(session, forumId, threadId, page, order);
  const post = thread?.posts.find((candidate) => candidate.id === postId);
  if (!post)
    throw new IliasError(
      "ILIAS has not offered this post on the loaded page.",
      404,
    );
  const attachment = post.attachments[index];
  if (!attachment)
    throw new IliasError(
      "ILIAS no longer offers this attachment. Refresh the discussion.",
      404,
    );
  if (expectedTitle !== undefined && attachment.title !== expectedTitle)
    throw new IliasError(
      "This post's attachments changed since it was loaded. Refresh the discussion and try again.",
      409,
    );
  return attachment;
}
function moderationFields(form: { fields: [string, string][] }) {
  const fields = new URLSearchParams();
  for (const [name, value] of form.fields) {
    if (/^cmd(?:\[|$)/i.test(name)) continue;
    fields.append(name, value);
  }
  return fields;
}

function validModerationIds(forumId: string, threadId: string, postId: string) {
  if (!validObjectId(forumId) || !validObjectId(threadId) || !validObjectId(postId))
    throw new IliasError("Invalid post.", 400);
}

/**
 * Activate a post awaiting approval through its recognised modal form.
 * Verified by re-reading the thread page: the activation form must no
 * longer be offered for this post.
 */
export async function activateForumPost(
  session: Session,
  forumId: string,
  threadId: string,
  postId: string,
  page = 0,
) {
  validModerationIds(forumId, threadId, postId);
  if (!Number.isInteger(page) || page < 0 || page > 99999)
    throw new IliasError("Invalid post page.", 400);
  requireLiveWrite(session, "frm", forumId);
  const { thread } = await fetchForum(session, forumId, threadId, page);
  const post = thread?.posts.find((candidate) => candidate.id === postId);
  if (!post?.activateForm)
    throw new IliasError(
      "ILIAS has not offered post activation for this post (it may already be activated). Refresh to see its current status.",
      409,
    );
  const { response } = await fetchUpstream(session, post.activateForm.action, {
    form: moderationFields(post.activateForm),
    writeKind: "frm",
    writeId: forumId,
  });
  await response.body?.cancel().catch(() => undefined);
  const after = await fetchForum(session, forumId, threadId, page);
  const afterPost = after.thread?.posts.find(
    (candidate) => candidate.id === postId,
  );
  if (!afterPost || afterPost.activateForm)
    throw new IliasError(
      "ILIAS has not confirmed this activation. Check the post in ILIAS before retrying.",
      409,
    );
  return { activated: true as const };
}

/**
 * Delete a post through its recognised deletion URL. The confirmation
 * dialog in Achilias replaces ILIAS' interruptive modal; the deletion
 * itself is the same GET ILIAS' modal confirm button performs. Verified
 * by re-reading: the post must be gone from the loaded thread page.
 */
export async function deleteForumPost(
  session: Session,
  forumId: string,
  threadId: string,
  postId: string,
  page = 0,
) {
  validModerationIds(forumId, threadId, postId);
  if (!Number.isInteger(page) || page < 0 || page > 99999)
    throw new IliasError("Invalid post page.", 400);
  requireLiveWrite(session, "frm", forumId);
  const { thread } = await fetchForum(session, forumId, threadId, page);
  const post = thread?.posts.find((candidate) => candidate.id === postId);
  if (!post?.deleteUrl)
    throw new IliasError(
      "ILIAS has not offered deletion for this post. Refresh to see its current status, or open the forum in ILIAS.",
      409,
    );
  await fetchAuthenticatedHtml(session, post.deleteUrl);
  const after = await fetchForum(session, forumId, threadId, page);
  if (after.thread?.posts.some((candidate) => candidate.id === postId))
    throw new IliasError(
      "ILIAS has not confirmed this deletion. Check the post in ILIAS before retrying.",
      409,
    );
  return { deleted: true as const };
}

/** Mark a read post unread via ILIAS' offered action; verified on re-read. */
export async function markForumPostUnread(
  session: Session,
  forumId: string,
  threadId: string,
  postId: string,
  page = 0,
) {
  validModerationIds(forumId, threadId, postId);
  if (!Number.isInteger(page) || page < 0 || page > 99999)
    throw new IliasError("Invalid post page.", 400);
  requireLiveWrite(session, "frm", forumId);
  const { thread } = await fetchForum(session, forumId, threadId, page);
  const post = thread?.posts.find((candidate) => candidate.id === postId);
  if (!post?.markUnreadUrl)
    throw new IliasError(
      "This post is already unread, or ILIAS has not offered that action. Refresh to see its current status.",
      409,
    );
  await fetchAuthenticatedHtml(session, post.markUnreadUrl);
  const after = await fetchForum(session, forumId, threadId, page);
  const afterPost = after.thread?.posts.find(
    (candidate) => candidate.id === postId,
  );
  if (!afterPost?.unread)
    throw new IliasError(
      "ILIAS has not confirmed this read-state change. Refresh the discussion before retrying.",
      409,
    );
  return { unread: true as const };
}
/**
 * Censor or un-censor a post through its recognised modal form. Adding
 * censorship posts the moderator comment from the form's own textarea;
 * revoking posts the form back without one. Verified by re-reading: the
 * offered form must flip (censor ↔ revoke). ILIAS may notify forum
 * watchers about censorship changes — the UI dialog says so. Never retried.
 */
export async function censorForumPost(
  session: Session,
  forumId: string,
  threadId: string,
  postId: string,
  page = 0,
  message = "",
) {
  validModerationIds(forumId, threadId, postId);
  if (!Number.isInteger(page) || page < 0 || page > 99999)
    throw new IliasError("Invalid post page.", 400);
  const comment = message.trim();
  if (comment.length > 5000)
    throw new IliasError("The censorship comment is too long.", 400);
  requireLiveWrite(session, "frm", forumId);
  const { thread } = await fetchForum(session, forumId, threadId, page);
  const post = thread?.posts.find((candidate) => candidate.id === postId);
  if (!post)
    throw new IliasError(
      "ILIAS has not offered this post on the loaded page.",
      404,
    );
  const revoke = Boolean(post.revokeCensorForm);
  const form = post.revokeCensorForm || post.censorForm;
  if (!form)
    throw new IliasError(
      "ILIAS has not offered censorship controls for this post. Refresh to see its current status, or open the forum in ILIAS.",
      409,
    );
  const fields = moderationFields(form);
  if (form.messageField) fields.set(form.messageField, comment);
  const { response } = await fetchUpstream(session, form.action, {
    form: fields,
    writeKind: "frm",
    writeId: forumId,
  });
  await response.body?.cancel().catch(() => undefined);
  const after = await fetchForum(session, forumId, threadId, page);
  const afterPost = after.thread?.posts.find(
    (candidate) => candidate.id === postId,
  );
  const flipped = revoke
    ? Boolean(afterPost?.censorForm) && !afterPost?.revokeCensorForm
    : Boolean(afterPost?.revokeCensorForm) && !afterPost?.censorForm;
  if (!flipped)
    throw new IliasError(
      "ILIAS has not confirmed this censorship change. Check the post in ILIAS before retrying.",
      409,
    );
  return { censored: !revoke };
}