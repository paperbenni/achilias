"use client";
import { usePageShortcuts } from "@/hooks/use-page-shortcuts";
import { LiveWriteNotice } from "@/components/navigation/live-write-notice";
import { Fragment, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Eye,
  EyeOff,
  ChevronRight,
  Info,
  Loader2,
  LockKeyhole,
  MessageSquare,
  Paperclip,
  Pin,
  Plus,
  Reply,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  activateForumPost,
  censorForumPost,
  createPost,
  deleteForumPost,
  markForumPostUnread as markForumPostUnreadAction,
  toggleForumSubscription,
} from "@/app/actions/forums";
import type { ForumPost } from "@/lib/ilias/forum-types";
import { RefreshButton } from "@/components/navigation/refresh-button";
import { ForumTopicPreview } from "./forum-topic-preview";
import { useBrowserStore } from "@/hooks/use-browser-store";
import { parentCrumb, workspaceCrumbs } from "@/lib/ilias/breadcrumbs";
import { cn } from "@/lib/utils";
import {
  forumHref,
  type ForumOrder,
  type ForumPageLink,
  type ForumState,
} from "@/lib/ilias/forum-types";

const emptyIds: string[] = [];
function decodeIds(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((id) => typeof id === "string")
    : emptyIds;
}
const postReadKey = (threadId: string, postId: string) =>
  `${threadId}:${postId}`;

/** Structural metadata uses one quiet chip style everywhere. */
function MetaBadge({ children }: { children: React.ReactNode }) {
  return (
    <Badge variant="outline" className="text-muted-foreground">
      {children}
    </Badge>
  );
}

/** Unread is the one state that should stand out, so it is not a chip. */
function UnreadMark({ children = "Unread" }: { children?: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
      <span className="size-1.5 rounded-full bg-primary" aria-hidden />
      {children}
    </span>
  );
}
function Pagination({
  state,
  pages,
}: {
  state: ForumState;
  pages: ForumPageLink[];
}) {
  if (!pages.length) return null;
  const { forumId, threadId, page, order, workspace } = state;
  const demo = workspace.mode === "demo";
  const visible = [...new Set([page, ...pages.map((p) => p.page)])].sort(
    (a, b) => a - b,
  );
  return (
    <nav
      aria-label={threadId ? "Post pages" : "Discussion pages"}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <span className="text-xs text-muted-foreground">Page {page + 1}</span>
      <div className="flex flex-wrap gap-1">
        {visible.map((p) => (
          <Button
            key={p}
            size="sm"
            variant={p === page ? "secondary" : "ghost"}
            asChild
          >
            <Link
              prefetch={demo}
              href={forumHref(
                forumId,
                workspace.mode === "demo",
                threadId,
                p,
                order,
              )}
              aria-current={p === page ? "page" : undefined}
              aria-label={`Page ${p + 1}`}
            >
              {p + 1}
            </Link>
          </Button>
        ))}
      </div>
    </nav>
  );
}
export function ForumView({ state }: { state: ForumState }) {
  const forumRoot = useRef<HTMLDivElement>(null);
  usePageShortcuts((event) => {
    if (event.key !== "j" && event.key !== "k") return;
    const entries = Array.from(forumRoot.current?.querySelectorAll<HTMLElement>(
      state.thread ? "article[data-post-kind]" : "[data-discussion-link]",
    ) || []);
    if (!entries.length) return;
    const current = entries.findIndex((entry) => entry.contains(document.activeElement));
    const index = current < 0 ? 0 : Math.max(0, Math.min(entries.length - 1, current + (event.key === "j" ? 1 : -1)));
    event.preventDefault();
    entries[index].focus({ preventScroll: true });
    entries[index].scrollIntoView({ block: "start", inline: "nearest" });
  });
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { forum, forumId, thread: serverThread, threadId, workspace, order } = state;
  const demo = workspace.mode === "demo";
  const parent = parentCrumb(workspaceCrumbs(workspace.page, demo));
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("all");
  const [sort, setSort] = useState("source");
  const { value: marked, update: updateMarked } = useBrowserStore(
    "achilias:demo:read-threads",
    "sessionStorage",
    decodeIds,
    emptyIds,
  );
  const { value: readPosts, update: updateReadPosts } = useBrowserStore(
    "achilias:demo:read-posts",
    "sessionStorage",
    decodeIds,
    emptyIds,
  );
  const { value: demoSubscriptions, update: updateDemoSubscriptions } =
    useBrowserStore(
      "achilias:demo:forum-subscriptions",
      "sessionStorage",
      decodeIds,
      emptyIds,
    );
  const originalPostId = serverThread && state.page === 0 &&
    (order !== "newest" || (!serverThread.paginationDetected && serverThread.pages.length <= 1))
    ? (order === "newest" ? serverThread.posts.at(-1)?.id : serverThread.posts[0]?.id)
    : undefined;
  const [moderationTarget, setModerationTarget] = useState<{
    kind: "activate" | "delete" | "censor" | "revoke";
    postId: string;
  } | null>(null);
  const [censorComment, setCensorComment] = useState("");
  const [censoredDemoPosts, setCensoredDemoPosts] = useState<string[]>([]);
  const [moderationBusy, setModerationBusy] = useState(false);
  const [deletedDemoPosts, setDeletedDemoPosts] = useState<string[]>([]);
  const [marking, setMarking] = useState(false);
  const [togglingSubscription, setTogglingSubscription] = useState(false);
  const [markingPost, setMarkingPost] = useState<string | null>(null);
  const [composer, setComposer] = useState<
    { mode: "reply" | "topic"; postId?: string } | null
  >(null);
  const [composerSubject, setComposerSubject] = useState("");
  const [composerMessage, setComposerMessage] = useState("");
  const [composerFiles, setComposerFiles] = useState<File[]>([]);
  const [posting, setPosting] = useState(false);
  const [localPosts, setLocalPosts] = useState<ForumPost[]>([]);
  // Demo topics created in this tab live in session storage; the server
  // returns an empty shell thread for them (see getForumState).
  const [demoTopic] = useState<{ title: string; posts: ForumPost[] } | null>(() => {
    if (!demo || !threadId?.startsWith("demo-topic-")) return null;
    try {
      const raw = sessionStorage.getItem(`achilias:demo-topic:${threadId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { title?: unknown; posts?: unknown };
      if (typeof parsed.title !== "string" || !Array.isArray(parsed.posts)) return null;
      return { title: parsed.title, posts: parsed.posts as ForumPost[] };
    } catch {
      return null;
    }
  });
  const [demoTopics] = useState<{ id: string; title: string; bodyText: string }[]>(() => {
    if (!demo) return [];
    try {
      const raw = sessionStorage.getItem("achilias:demo-topics");
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed)
        ? parsed.filter(
            (entry): entry is { id: string; title: string; bodyText: string } =>
              typeof entry === "object" &&
              entry !== null &&
              typeof (entry as { id?: unknown }).id === "string" &&
              typeof (entry as { title?: unknown }).title === "string",
          )
        : [];
    } catch {
      return [];
    }
  });
  const thread =
    demoTopic && serverThread
      ? { ...serverThread, title: demoTopic.title, posts: demoTopic.posts }
      : serverThread;
  if (!forum) return null;
  const selected = forum.topics.find((topic) => topic.id === threadId);
  const isMarked = demo && !!threadId && marked.includes(threadId);
  const subscribed = demo
    ? demoSubscriptions.includes(forumId)
    : !!forum.unsubscribeUrl;
  const subscriptionOffered =
    demo || !!forum.subscribeUrl || !!forum.unsubscribeUrl;
  const readPostCounts = new Map<string, number>();
  for (const key of readPosts) {
    const topicId = key.split(":")[0];
    readPostCounts.set(topicId, (readPostCounts.get(topicId) || 0) + 1);
  }
  const topics = forum.topics.map((topic) => {
    if (!demo) return topic;
    if (marked.includes(topic.id)) return { ...topic, unread: 0 };
    const readHere = readPostCounts.get(topic.id) || 0;
    if (!readHere || !topic.unread) return topic;
    return { ...topic, unread: Math.max(0, topic.unread - readHere) };
  });
  const allTopics = demo
    ? [
        ...demoTopics.map((topic) => ({
          id: topic.id,
          title: topic.title,
          author: workspace.userName || "You",
          posts: 1,
          unread: 0,
          lastActivity: "Just now",
          pinned: false,
          closed: false,
          sourceUrl: forum.sourceUrl,
          preview: topic.bodyText,
        })),
        ...topics,
      ]
    : topics;
  const unreadThreads = allTopics.filter(
    (topic) => (topic.unread || 0) > 0,
  ).length;
  const filteredTopics = allTopics.filter(
    (topic) =>
      (tab !== "unread" || (topic.unread || 0) > 0) &&
      `${topic.title} ${topic.author}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  if (sort === "title")
    filteredTopics.sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) || a.title.localeCompare(b.title),
    );
  if (sort === "activity")
    filteredTopics.sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) || (b.posts || 0) - (a.posts || 0),
    );
  const posts = [...(thread?.posts || []), ...localPosts]
    .filter((post) => !(demo && deletedDemoPosts.includes(post.id)))
    .map((post) =>
      demo && censoredDemoPosts.includes(post.id)
        ? { ...post, body: "", text: "", status: post.status || "Censored (demo)" }
        : post,
    )
    .filter((post) =>
      `${post.title} ${post.author} ${post.text}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    );
  const firstUnread =
    !isMarked &&
    posts.find(
      (post) =>
        post.unread &&
        !(threadId && readPosts.includes(postReadKey(threadId, post.id))),
    );
  async function markRead() {
    if (!thread) return;
    setMarking(true);
    try {
      if (demo) {
        if (!updateMarked((current) => [...new Set([...current, thread.id])]))
          throw new Error("Your browser could not save this change.");
      } else {
        // One HTTP write path for read state, shared with the headless smokes.
        const response = await fetch(
          `/api/forums/${forumId}/threads/${thread.id}/read`,
          {
            method: "POST",
            headers: { "x-achilias-connection": workspace.storageKey || "" },
            cache: "no-store",
          },
        );
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        if (!response.ok)
          throw new Error(body.error || "Could not update read status.");
        router.refresh();
      }
      toast.success(
        demo ? "Marked read in this demo" : "Discussion marked read in ILIAS",
      );
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not update read status.",
      );
    } finally {
      setMarking(false);
    }
  }

  async function markPostUnread(postId: string) {
    if (!thread) return;
    setMarkingPost(postId);
    try {
      if (demo) {
        const key = postReadKey(thread.id, postId);
        if (!updateReadPosts((current) => current.filter((k) => k !== key)))
          throw new Error("Your browser could not save this change.");
        toast.success("Post marked unread in this demo");
      } else {
        const result = await markForumPostUnreadAction(
          forumId,
          thread.id,
          postId,
          state.page,
          workspace.storageKey || "",
        );
        if ("error" in result && result.error) throw new Error(result.error);
        router.refresh();
        toast.success("Post marked unread in ILIAS");
      }
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not update read status.",
      );
    } finally {
      setMarkingPost(null);
    }
  }

  async function confirmModeration() {
    if (!moderationTarget || moderationBusy || !thread) return;
    const { kind, postId } = moderationTarget;
    setModerationBusy(true);
    try {
      if (demo) {
        if (kind === "delete")
          setDeletedDemoPosts((current) => [...current, postId]);
        if (kind === "censor")
          setCensoredDemoPosts((current) => [...current, postId]);
        if (kind === "revoke")
          setCensoredDemoPosts((current) =>
            current.filter((id) => id !== postId),
          );
        setModerationTarget(null);
        toast.success(
          kind === "delete"
            ? "Post removed in this demo"
            : kind === "censor"
              ? "Post censored in this demo"
              : kind === "revoke"
                ? "Censorship revoked in this demo"
                : "Post activated in this demo",
        );
        return;
      }
      if (kind === "censor" || kind === "revoke") {
        const result = await censorForumPost(
          forumId,
          thread.id,
          postId,
          state.page,
          kind === "censor" ? censorComment : "",
          workspace.storageKey || "",
        );
        if ("error" in result && result.error) throw new Error(result.error);
        setModerationTarget(null);
        toast.success(
          "censored" in result && result.censored
            ? "Post censored in ILIAS"
            : "Censorship revoked in ILIAS",
        );
        router.refresh();
        return;
      }
      const action = kind === "activate" ? activateForumPost : deleteForumPost;
      const result = await action(
        forumId,
        thread.id,
        postId,
        state.page,
        workspace.storageKey || "",
      );
      if ("error" in result && result.error) throw new Error(result.error);
      setModerationTarget(null);
      toast.success(
        kind === "activate" ? "Post activated in ILIAS" : "Post deleted in ILIAS",
      );
      router.refresh();
    } catch (caught) {
      setModerationTarget(null);
      toast.error(
        caught instanceof Error
          ? caught.message
          : "The moderation action could not finish. Check ILIAS before retrying.",
      );
    } finally {
      setModerationBusy(false);
    }
  }
  async function markPostRead(postId: string) {
    if (!thread) return;
    setMarkingPost(postId);
    try {
      if (demo) {
        const key = postReadKey(thread.id, postId);
        if (!updateReadPosts((current) => [...new Set([...current, key])]))
          throw new Error("Your browser could not save this change.");
        toast.success("Post marked read in this demo");
      } else {
        const response = await fetch(
          `/api/forums/${forumId}/threads/${thread.id}/read`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-achilias-connection": workspace.storageKey || "",
            },
            body: JSON.stringify({ postId, page: state.page }),
            cache: "no-store",
          },
        );
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        if (!response.ok)
          throw new Error(body.error || "Could not update read status.");
        router.refresh();
        toast.success("Post marked read in ILIAS");
      }
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not update read status.",
      );
    } finally {
      setMarkingPost(null);
    }
  }

  async function toggleSubscription() {
    setTogglingSubscription(true);
    try {
      if (demo) {
        if (
          !updateDemoSubscriptions((current) =>
            subscribed
              ? current.filter((id) => id !== forumId)
              : [...new Set([...current, forumId])],
          )
        )
          throw new Error("Your browser could not save this change.");
        toast.success(
          subscribed
            ? "Unsubscribed from this forum in this demo"
            : "Subscribed to this forum in this demo",
        );
      } else {
        const result = await toggleForumSubscription(
          forumId,
          workspace.storageKey || "",
        );
        if ("error" in result && result.error) throw new Error(result.error);
        const nowSubscribed =
          "subscribed" in result ? result.subscribed : !subscribed;
        toast.success(
          nowSubscribed
            ? "Subscribed to this forum in ILIAS"
            : "Unsubscribed from this forum in ILIAS",
        );
        router.refresh();
      }
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : "Subscription could not be updated.",
      );
    } finally {
      setTogglingSubscription(false);
    }
  }

  function openComposer(target: { mode: "reply" | "topic"; postId?: string }) {
    setComposer(target);
    setComposerSubject(
      target.mode === "reply" && target.postId && thread
        ? `Re: ${thread.posts.find((post) => post.id === target.postId)?.title || thread.title}`
        : "",
    );
    setComposerMessage("");
    setComposerFiles([]);
  }

  function demoBodyHtml(text: string) {
    const escape = (value: string) =>
      value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return text
      .trim()
      .split(/\n\s*\n/)
      .map((paragraph) => `<p>${escape(paragraph).replace(/\n/g, "<br>")}</p>`)
      .join("");
  }

  async function submitPost() {
    if (!composer) return;
    const subject = composerSubject.replace(/\s+/g, " ").trim();
    const message = composerMessage.trim();
    if (!subject || !message) return;
    setPosting(true);
    try {
      if (demo) {
        const parentPost = composer.postId
          ? [...(thread?.posts || []), ...localPosts].find(
              (post) => post.id === composer.postId,
            )
          : undefined;
        const post: ForumPost = {
          id: `demo-${Date.now()}`,
          title: subject,
          author: workspace.userName || "You",
          date: "Just now",
          body: demoBodyHtml(message),
          text: message.replace(/\s+/g, " "),
          depth: parentPost ? parentPost.depth + 1 : 0,
          parentId: composer.postId,
          unread: false,
          moderator: false,
          status: "",
          attachments: composerFiles.map((file) => ({
            title: file.name,
            url: "#",
          })),
          hasEmbeddedContent: false,
          sourceUrl: "#",
        };
        if (composer.mode === "topic") {
          const id = `demo-topic-${Date.now()}`;
          try {
            sessionStorage.setItem(
              `achilias:demo-topic:${id}`,
              JSON.stringify({ title: subject, posts: [post] }),
            );
            const list = JSON.parse(
              sessionStorage.getItem("achilias:demo-topics") || "[]",
            ) as unknown[];
            list.push({ id, title: subject, bodyText: post.text });
            sessionStorage.setItem("achilias:demo-topics", JSON.stringify(list));
          } catch {
            // The topic still opens for this navigation.
          }
          setComposer(null);
          router.push(forumHref(forumId, true, id));
        } else {
          setLocalPosts((current) => [...current, post]);
          setComposer(null);
          toast.success("Posted in this demo");
        }
      } else {
        const result = await createPost(
          forumId,
          composer.mode,
          composer.mode === "reply" ? threadId : undefined,
          composer.postId,
          subject,
          message,
          workspace.storageKey || "",
          composerFiles,
        );
        if ("error" in result && result.error) throw new Error(result.error);
        setComposer(null);
        toast.success(
          "verified" in result && result.verified
            ? "Posted in ILIAS"
            : "Posted in ILIAS — Achilias could not verify it on the loaded page, so check ILIAS before posting again",
        );
        router.refresh();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not post.");
    } finally {
      setPosting(false);
    }
  }

  const subscriptionButton = subscriptionOffered ? (
    <Button
      variant="outline"
      onClick={toggleSubscription}
      disabled={
        togglingSubscription ||
        marking ||
        !!markingPost ||
        pending ||
        !state.writeAllowed
      }
      aria-pressed={subscribed}
    >
      {togglingSubscription ? (
        <Loader2 data-icon="inline-start" className="animate-spin" />
      ) : subscribed ? (
        <BellOff data-icon="inline-start" />
      ) : (
        <Bell data-icon="inline-start" />
      )}
      {subscribed ? "Unsubscribe" : "Subscribe"}
    </Button>
  ) : null;
  function empty(title: string, description: string) {
    return (
      <Empty className="min-h-52 border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessageSquare />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div
      ref={forumRoot}
      className="flex min-w-0 flex-col gap-6"
      aria-busy={pending || marking || !!markingPost || togglingSubscription}
    >
      {!state.writeAllowed && (
        <LiveWriteNotice sourceUrl={workspace.page.sourceUrl} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {thread ? (
          <Button
            variant="ghost"
            className="h-auto w-fit max-w-full justify-start whitespace-normal py-2 text-left"
            asChild
          >
            <Link prefetch={demo} href={forumHref(forumId, demo)}>
              <ArrowLeft data-icon="inline-start" />
              {forum.title}
            </Link>
          </Button>
        ) : parent?.href ? (
          <Button
            variant="ghost"
            className="h-auto w-fit max-w-full justify-start whitespace-normal py-2 text-left"
            asChild
          >
            <Link prefetch={demo} href={parent.href}>
              <ArrowLeft data-icon="inline-start" />
              Back to {parent.title}
            </Link>
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div className="max-w-3xl">
          <h1 className="page-title">{thread?.title || forum.title}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {thread ? (
              <>
                <MessageSquare className="size-4" />
                <span>
                  {thread.posts.length}{" "}
                  {thread.posts.length === 1 ? "post" : "posts"} on this page
                </span>
                {selected?.closed && (
                  <MetaBadge>
                    <LockKeyhole />
                    Closed
                  </MetaBadge>
                )}
                {selected?.pinned && (
                  <MetaBadge>
                    <Pin />
                    Pinned
                  </MetaBadge>
                )}
              </>
            ) : (
              <p className="leading-relaxed">
                {forum.description ||
                  "Questions, explanations, and useful conversations from your course."}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RefreshButton iconOnly />
          {subscriptionButton}
          {thread ? (
            <>
              {thread.markReadUrl && !isMarked && (
                <Button
                  variant="outline"
                  onClick={markRead}
                  disabled={
                    marking || !!markingPost || pending || !state.writeAllowed
                  }
                >
                  {marking ? (
                    <Loader2
                      data-icon="inline-start"
                      className="animate-spin"
                    />
                  ) : (
                    <CheckCheck data-icon="inline-start" />
                  )}
                  Mark thread read
                </Button>
              )}
              {thread.replyUrl && state.writeAllowed ? (
                <>
                  <Button onClick={() => openComposer({ mode: "reply" })}>
                    <Reply data-icon="inline-start" />
                    Reply
                  </Button>
                  <Button variant="ghost" size="icon" asChild aria-label="Reply in ILIAS instead">
                    <a
                      href={demo ? workspace.instance : thread.replyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ArrowUpRight />
                    </a>
                  </Button>
                </>
              ) : thread.replyUrl ? (
                <Button asChild>
                  <a
                    href={demo ? workspace.instance : thread.replyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Reply data-icon="inline-start" />
                    Reply in ILIAS
                    <ArrowUpRight data-icon="inline-end" />
                  </a>
                </Button>
              ) : null}
            </>
          ) : forum.createUrl && state.writeAllowed ? (
            <>
              <Button onClick={() => openComposer({ mode: "topic" })}>
                <Plus data-icon="inline-start" />
                New topic
              </Button>
              <Button variant="ghost" size="icon" asChild aria-label="New topic in ILIAS instead">
                <a
                  href={demo ? workspace.instance : forum.createUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ArrowUpRight />
                </a>
              </Button>
            </>
          ) : forum.createUrl ? (
            <Button asChild>
              <a
                href={demo ? workspace.instance : forum.createUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Plus data-icon="inline-start" />
                New topic in ILIAS
                <ArrowUpRight data-icon="inline-end" />
              </a>
            </Button>
          ) : null}
        </div>
      </div>
      {workspace.page.notices.map((notice, index) => (
        <Alert key={index}>
          <Info />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ))}
      {(!forum.recognized || (thread && !thread.recognized)) && (
        <Alert>
          <Info />
          <AlertTitle>This forum layout needs the original page</AlertTitle>
          <AlertDescription>
            Achilias could not recognize the full discussion layout. Open ILIAS
            to check the available content and your permissions.
          </AlertDescription>
        </Alert>
      )}
      {thread?.limited && (
        <Alert>
          <Info />
          <AlertTitle>ILIAS is showing part of this conversation</AlertTitle>
          <AlertDescription>
            A branch was selected in the original forum. Use the original page’s
            full-thread control to restore the complete view.
          </AlertDescription>
        </Alert>
      )}
      {!thread ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <ToggleGroup
              type="single"
              value={tab}
              onValueChange={(value) => value && setTab(value)}
              variant="outline"
              spacing={0}
              aria-label="Discussion filter"
            >
              <ToggleGroupItem value="all">
                All discussions{" "}
                <Badge variant="secondary">{topics.length}</Badge>
              </ToggleGroupItem>
              <ToggleGroupItem value="unread">
                Unread <Badge variant="secondary">{unreadThreads}</Badge>
              </ToggleGroupItem>
            </ToggleGroup>
            <div className="flex flex-wrap items-center gap-3">
              <div className="w-56">
                <InputGroup>
                  <InputGroupAddon>
                    <Search />
                  </InputGroupAddon>
                  <InputGroupInput
                    aria-label="Search discussions on this page"
                    placeholder="Find a topic or author…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </InputGroup>
              </div>
              <Select value={sort} onValueChange={setSort}>
                <SelectTrigger aria-label="Sort discussions">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="source">Forum order</SelectItem>
                    <SelectItem value="title">Title A–Z</SelectItem>
                    <SelectItem value="activity">Most posts</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {query
              ? `${filteredTopics.length} matching ${filteredTopics.length === 1 ? "discussion" : "discussions"}. `
              : ""}
            Search, filters, and sorting apply to this page. Unread counts come
            from {demo ? "the example data" : "ILIAS"}.
          </p>
          {filteredTopics.length ? (
            <Card>
              <CardContent>
                <ItemGroup aria-label="Forum discussions">
                  {filteredTopics.map((topic) => (
                    <div key={topic.id} role="listitem">
                      <Item asChild>
                        <Link
                          prefetch={demo}
                          href={forumHref(forumId, demo, topic.id)}
                          data-discussion-link
                          className="scroll-mt-6 py-5"
                        >
                          <ItemMedia variant="icon">
                            <MessageSquare />
                          </ItemMedia>
                          <ItemContent className="min-w-0">
                            <ItemTitle className="flex-wrap">
                              <span className="break-words">{topic.title}</span>
                              {topic.pinned && (
                                <MetaBadge>
                                  <Pin />
                                  Pinned
                                </MetaBadge>
                              )}
                              {topic.closed && (
                                <MetaBadge>
                                  <LockKeyhole />
                                  Closed
                                </MetaBadge>
                              )}
                            </ItemTitle>
                            <ForumTopicPreview
                              key={`${topic.id}:${topic.preview === undefined ? "unknown" : topic.preview}`}
                              forumId={forumId}
                              threadId={topic.id}
                              connection={workspace.storageKey}
                              initialPreview={topic.preview}
                            />
                            <ItemDescription className="text-xs">
                              {topic.author || "Author not available"}
                              {topic.lastActivity
                                ? ` · Last post ${topic.lastActivity}`
                                : ""}
                            </ItemDescription>
                          </ItemContent>
                          <ItemActions>
                            {(topic.unread || 0) > 0 && (
                              <UnreadMark>{topic.unread} unread</UnreadMark>
                            )}
                            {topic.posts !== null && (
                              <span className="hidden text-xs text-muted-foreground sm:inline">
                                {topic.posts}{" "}
                                {topic.posts === 1 ? "post" : "posts"}
                              </span>
                            )}
                            <ChevronRight className="size-4 text-muted-foreground" />
                          </ItemActions>
                        </Link>
                      </Item>
                    </div>
                  ))}
                </ItemGroup>
              </CardContent>
            </Card>
          ) : (
            empty(
              query
                ? "No matching discussions"
                : tab === "unread"
                  ? "No unread discussions reported"
                  : "No discussions found",
              query
                ? "Try another topic or author, or clear the search."
                : tab === "unread"
                  ? "No discussions on this page have reported unread posts. Other pages may have more."
                  : "The forum may be empty, restricted, or use a different layout. Check the original page if you expected a discussion here.",
            )
          )}
          <Pagination state={state} pages={forum.pages} />
          {forum.paginationDetected && !forum.pages.length && (
            <Alert>
              <Info />
              <AlertDescription>
                ILIAS has additional page controls that Achilias could not read.
                Open the original forum to see further discussions.
              </AlertDescription>
            </Alert>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <ToggleGroup
              type="single"
              value={order}
              onValueChange={(value) => {
                if (value)
                  startTransition(() =>
                    router.push(
                      forumHref(
                        forumId,
                        demo,
                        thread.id,
                        0,
                        value as ForumOrder,
                      ),
                    ),
                  );
              }}
              variant="outline"
              spacing={0}
              aria-label="Post order"
            >
              <ToggleGroupItem value="conversation">
                Conversation
              </ToggleGroupItem>
              <ToggleGroupItem value="oldest">Oldest first</ToggleGroupItem>
              <ToggleGroupItem value="newest">Newest first</ToggleGroupItem>
            </ToggleGroup>
            <div className="w-full sm:w-64">
              <InputGroup>
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="Search posts on this page"
                  placeholder="Find words or a person…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </InputGroup>
            </div>
          </div>
          <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_240px]">
            <section
              aria-label="Discussion posts"
              className="flex min-w-0 flex-col gap-4"
            >
              {query && (
                <p role="status" className="text-xs text-muted-foreground">
                  {posts.length} matching{" "}
                  {posts.length === 1 ? "post" : "posts"} on this page. Clear
                  the search to restore the conversation.
                </p>
              )}
              {!posts.length &&
                empty(
                  query ? "No matching posts" : "No posts found",
                  query
                    ? "Try a different word or author."
                    : "Check the original thread for available content and access requirements.",
                )}
              {posts.map((post, index) => {
                const parent = thread.posts.find((p) => p.id === post.parentId);
                const unread =
                  post.unread &&
                  !isMarked &&
                  !(
                    threadId &&
                    readPosts.includes(postReadKey(threadId, post.id))
                  );
                const isOriginal = post.id === originalPostId;
                const firstReply = !isOriginal && index > 0 && posts[index - 1].id === originalPostId;
                return (
                  <Fragment key={post.id}>
                    {firstReply && order !== "newest" && (
                      <div role="separator" aria-label="Replies" className="mt-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                        <Reply className="size-4" /> Replies
                        <span className="h-px flex-1 bg-border" />
                      </div>
                    )}
                    <article
                      data-post-kind={isOriginal ? "original" : "reply"}
                      id={`post-${post.id}`}
                      tabIndex={-1}
                      aria-label={`Post by ${post.author}`}
                      className={cn(
                        "forum-post scroll-mt-6 rounded-xl outline-none target:ring-2 target:ring-ring",
                        !isOriginal && "ml-2 rounded-none border-l-2 border-border pl-3 sm:ml-6 sm:pl-4",
                        !isOriginal && order === "conversation" && post.depth > 1 && "sm:ml-10",
                      )}
                    >
                      <Card>
                        <CardHeader>
                          <div className="flex items-start gap-3">
                            <Avatar className="size-9">
                              <AvatarFallback>
                                {post.author
                                  .split(/\s+/)
                                  .slice(0, 2)
                                  .map((s) => s[0])
                                  .join("")
                                  .toUpperCase()}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <h2 className="break-words text-sm font-medium">
                                  {post.author}
                                </h2>
                                {post.moderator && (
                                  <MetaBadge>Moderator</MetaBadge>
                                )}
                                {unread && <UnreadMark />}
                              </div>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {isOriginal && (
                                  <span className="font-medium">
                                    Original post
                                  </span>
                                )}
                                {isOriginal ? " · " : ""}
                                {post.date || "Date not available"}
                              </p>
                              {parent && (
                                <a
                                  href={`#post-${parent.id}`}
                                  className="mt-1.5 flex items-center gap-1.5 text-xs text-primary underline-offset-4 hover:underline"
                                >
                                  <Reply className="size-3" />
                                  In reply to {parent.author}
                                </a>
                              )}
                            </div>
                          </div>
                          <CardAction>
                            <Button variant="ghost" size="icon-sm" asChild>
                              <a
                                href={demo ? workspace.instance : post.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="Open post in ILIAS"
                                title="Open post in ILIAS"
                              >
                                <ArrowUpRight />
                              </a>
                            </Button>
                          </CardAction>
                        </CardHeader>
                        <CardContent className="flex min-w-0 flex-col gap-4">
                          {post.status && (
                            <Alert>
                              <Info />
                              <AlertDescription>{post.status}</AlertDescription>
                            </Alert>
                          )}
                          {post.title &&
                            post.title !== thread.title &&
                            post.title.replace(/^re:\s*/i, "") !==
                              thread.title && (
                              <h3 className="text-sm font-medium">
                                {post.title}
                              </h3>
                            )}
                          <div
                            className="forum-prose"
                            dangerouslySetInnerHTML={{ __html: post.body }}
                          />
                          {post.hasEmbeddedContent && (
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              This post includes media or mathematical content.
                              Open the original post for the full content.
                            </p>
                          )}
                          {post.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {post.attachments.map((attachment, i) => (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-auto max-w-full whitespace-normal py-2 text-left"
                                  asChild
                                  key={i}
                                >
                                  <a
                                    href={
                                      demo
                                        ? workspace.instance
                                        : `/api/forums/${forumId}/threads/${threadId}/attachments?post=${post.id}&index=${i}&page=${state.page}&order=${order}${attachment.title ? `&title=${encodeURIComponent(attachment.title)}` : ""}`
                                    }
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    download
                                  >
                                    <Paperclip data-icon="inline-start" />
                                    {attachment.title}
                                  </a>
                                </Button>
                              ))}
                            </div>
                          )}
                        </CardContent>
                        <CardFooter className="flex-wrap justify-between gap-2">
                          <Button variant="link" size="sm" asChild>
                            <a href={`#post-${post.id}`}>#{post.id}</a>
                          </Button>
                          <div className="flex flex-wrap items-center gap-2">
                            {post.censorForm &&
                              !(demo && censoredDemoPosts.includes(post.id)) && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={!state.writeAllowed || moderationBusy}
                                  onClick={() => {
                                    setCensorComment("");
                                    setModerationTarget({ kind: "censor", postId: post.id });
                                  }}
                                >
                                  <EyeOff data-icon="inline-start" />
                                  Censor
                                </Button>
                              )}
                            {(post.revokeCensorForm ||
                              (demo && censoredDemoPosts.includes(post.id))) && (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={!state.writeAllowed || moderationBusy}
                                onClick={() =>
                                  setModerationTarget({ kind: "revoke", postId: post.id })
                                }
                              >
                                <Eye data-icon="inline-start" />
                                Revoke censorship
                              </Button>
                            )}
                            {post.activateForm && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!state.writeAllowed || moderationBusy}
                                onClick={() =>
                                  setModerationTarget({ kind: "activate", postId: post.id })
                                }
                              >
                                <Check data-icon="inline-start" />
                                Activate post
                              </Button>
                            )}
                            {post.markUnreadUrl && !unread && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => markPostUnread(post.id)}
                                disabled={
                                  markingPost === post.id ||
                                  marking ||
                                  pending ||
                                  !state.writeAllowed
                                }
                              >
                                {markingPost === post.id ? (
                                  <Loader2 data-icon="inline-start" className="animate-spin" />
                                ) : (
                                  <CheckCheck data-icon="inline-start" />
                                )}
                                Mark unread
                              </Button>
                            )}
                            {post.deleteUrl && (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label="Delete post"
                                title="Delete this post"
                                disabled={!state.writeAllowed || moderationBusy}
                                onClick={() =>
                                  setModerationTarget({ kind: "delete", postId: post.id })
                                }
                              >
                                <Trash2 />
                              </Button>
                            )}
                            {unread && (demo || post.markReadUrl) && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => markPostRead(post.id)}
                                disabled={
                                  markingPost === post.id ||
                                  marking ||
                                  pending ||
                                  !state.writeAllowed
                                }
                              >
                                {markingPost === post.id ? (
                                  <Loader2
                                    data-icon="inline-start"
                                    className="animate-spin"
                                  />
                                ) : (
                                  <CheckCheck data-icon="inline-start" />
                                )}
                                Mark read
                              </Button>
                            )}
                            {post.replyUrl && state.writeAllowed ? (
                              <>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() =>
                                    openComposer({ mode: "reply", postId: post.id })
                                  }
                                >
                                  <Reply data-icon="inline-start" />
                                  Reply
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  asChild
                                  aria-label="Reply in ILIAS instead"
                                >
                                  <a
                                    href={demo ? workspace.instance : post.replyUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    <ArrowUpRight />
                                  </a>
                                </Button>
                              </>
                            ) : post.replyUrl ? (
                              <Button variant="outline" size="sm" asChild>
                                <a
                                  href={demo ? workspace.instance : post.replyUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <Reply data-icon="inline-start" />
                                  Reply in ILIAS
                                  <ArrowUpRight data-icon="inline-end" />
                                </a>
                              </Button>
                            ) : null}
                          </div>
                        </CardFooter>
                      </Card>
                    </article>
                  </Fragment>
                );
              })}
              <Pagination state={state} pages={thread.pages} />
              {thread.paginationDetected && !thread.pages.length && (
                <Alert>
                  <Info />
                  <AlertDescription>
                    More posts may be available through the original thread’s
                    page controls.
                  </AlertDescription>
                </Alert>
              )}
            </section>
            <aside className="flex min-w-0 flex-col gap-4">
              <Card>
                <CardHeader>
                  <CardTitle>In this forum</CardTitle>
                  <CardDescription>
                    Discussions from the forum’s first page.
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {topics.slice(0, 5).map((topic) => (
                    <Button
                      key={topic.id}
                      variant={topic.id === thread.id ? "secondary" : "ghost"}
                      className="h-auto justify-start whitespace-normal py-2 text-left"
                      asChild
                    >
                      <Link
                        prefetch={demo}
                        href={forumHref(forumId, demo, topic.id)}
                        aria-current={
                          topic.id === thread.id ? "page" : undefined
                        }
                      >
                        {topic.pinned && <Pin data-icon="inline-start" />}
                        {topic.title}
                      </Link>
                    </Button>
                  ))}
                </CardContent>
                <CardFooter>
                  <Button variant="link" asChild>
                    <Link prefetch={demo} href={forumHref(forumId, demo)}>
                      All discussions
                      <ArrowRight data-icon="inline-end" />
                    </Link>
                  </Button>
                </CardFooter>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Posting and unread status</CardTitle>
                  <CardDescription>
                    Replies and new topics can be posted here when ILIAS
                    offers the form; subscriptions toggle here and
                    attachments upload/download through Achilias.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Unread markers reflect the loaded ILIAS page. Mark
                    individual posts read, or mark the whole thread when you’re
                    done. Page links load only when you open them.
                  </p>
                </CardContent>
              </Card>
            </aside>
          </div>
        </>
      )}
      {!thread && (
        <Alert>
          <Info />
          <AlertTitle>Actions available in ILIAS</AlertTitle>
          <AlertDescription>
            Censorship and other moderation controls appear on posts when ILIAS offers them to your account.
            Replies and new topics post here when ILIAS offers their form
            and read-only mode is off; subscriptions toggle here too.
          </AlertDescription>
        </Alert>
      )}
      <Dialog
        open={moderationTarget !== null}
        onOpenChange={(open) => {
          if (!open && !moderationBusy) setModerationTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {moderationTarget?.kind === "delete"
                ? "Delete this post?"
                : moderationTarget?.kind === "censor"
                  ? "Censor this post?"
                  : moderationTarget?.kind === "revoke"
                    ? "Revoke censorship?"
                    : "Activate this post?"}
            </DialogTitle>
            <DialogDescription>
              {moderationTarget?.kind === "delete"
                ? demo
                  ? "This removes the post (including any responses) from this demo thread locally."
                  : "This permanently deletes the post including any responses in ILIAS. This cannot be undone."
                : moderationTarget?.kind === "censor"
                  ? demo
                    ? "This hides the post behind a censorship notice in this demo."
                    : "This hides the post content behind a censorship notice in ILIAS. ILIAS may notify forum watchers."
                  : moderationTarget?.kind === "revoke"
                    ? demo
                      ? "This restores the post in this demo."
                      : "This publishes the post content again in ILIAS. ILIAS may notify forum watchers."
                    : demo
                      ? "This activates the post in this demo only."
                      : "This publishes the post in ILIAS, visible to forum readers."}
            </DialogDescription>
          </DialogHeader>
          {moderationTarget?.kind === "censor" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="censor-comment">Censorship comment</Label>
              <Textarea
                id="censor-comment"
                value={censorComment}
                onChange={(event) => setCensorComment(event.target.value)}
                rows={4}
                maxLength={5000}
                placeholder="Why is this post being censored? (shown with the notice)"
              />
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setModerationTarget(null)}
              disabled={moderationBusy}
            >
              Cancel
            </Button>
            <Button
              variant={
                moderationTarget?.kind === "delete" ||
                moderationTarget?.kind === "censor"
                  ? "destructive"
                  : "default"
              }
              onClick={confirmModeration}
              disabled={moderationBusy}
            >
              {moderationBusy ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : moderationTarget?.kind === "delete" ? (
                <Trash2 data-icon="inline-start" />
              ) : moderationTarget?.kind === "censor" ? (
                <EyeOff data-icon="inline-start" />
              ) : moderationTarget?.kind === "revoke" ? (
                <Eye data-icon="inline-start" />
              ) : (
                <Check data-icon="inline-start" />
              )}
              {moderationTarget?.kind === "delete"
                ? "Delete post"
                : moderationTarget?.kind === "censor"
                  ? "Censor post"
                  : moderationTarget?.kind === "revoke"
                    ? "Revoke censorship"
                    : "Activate post"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={composer !== null}
        onOpenChange={(open) => {
          if (!open && !posting) setComposer(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {composer?.mode === "topic" ? "New topic" : "Reply"}
            </DialogTitle>
            <DialogDescription>
              {demo
                ? "Demo: your post stays in this browser tab and is never sent to ILIAS."
                : "This posts in ILIAS as you. Posting cannot be undone from here — use ILIAS to edit or delete the post afterwards."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="forum-post-subject">Subject</Label>
              <Input
                id="forum-post-subject"
                value={composerSubject}
                onChange={(event) => setComposerSubject(event.target.value)}
                maxLength={255}
                placeholder={composer?.mode === "topic" ? "What is this about?" : "Subject"}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="forum-post-message">Message</Label>
              <Textarea
                id="forum-post-message"
                value={composerMessage}
                onChange={(event) => setComposerMessage(event.target.value)}
                rows={8}
                placeholder="Write your message… Plain text; empty lines start a new paragraph."
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="forum-post-files">Attachments</Label>
              <Input
                id="forum-post-files"
                type="file"
                multiple
                disabled={posting}
                onChange={(event) =>
                  setComposerFiles([
                    ...(event.target.files ?? []),
                  ].slice(0, 10))
                }
              />
              {composerFiles.length > 0 && (
                <ul className="flex flex-col gap-1" aria-label="Selected attachments">
                  {composerFiles.map((file, index) => (
                    <li
                      key={`${file.name}:${index}`}
                      className="flex items-center justify-between gap-2 text-sm"
                    >
                      <span className="min-w-0 truncate">{file.name}</span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${file.name}`}
                        disabled={posting}
                        onClick={() =>
                          setComposerFiles((current) =>
                            current.filter((_, i) => i !== index),
                          )
                        }
                      >
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">
                Up to 10 files (64 MiB total). They upload with your post
                when ILIAS offers attachments on this form.
              </p>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Rich formatting stays in ILIAS. If Achilias cannot verify the
              saved post or its attachments, it says so instead of posting
              twice.
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setComposer(null)}
              disabled={posting}
            >
              Cancel
            </Button>
            <Button
              onClick={submitPost}
              disabled={
                posting || !composerSubject.trim() || !composerMessage.trim()
              }
            >
              {posting ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : (
                <Reply data-icon="inline-start" />
              )}
              {composer?.mode === "topic" ? "Post topic" : "Post reply"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {firstUnread && (
        <div className="fixed right-4 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-30 sm:right-6 print:hidden">
          <Button
            variant="secondary"
            className="h-10 rounded-full border-border px-4 shadow-lg"
            asChild
          >
            <a href={`#post-${firstUnread.id}`}>
              <ArrowDown data-icon="inline-start" />
              Jump to unread
            </a>
          </Button>
        </div>
      )}
    </div>
  );
}
