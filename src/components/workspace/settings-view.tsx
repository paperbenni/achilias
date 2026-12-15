"use client";

import { ArrowUpRight, Check, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import { HtmlBasedBadge, ParsedHtmlNotice } from "@/components/navigation/parsed-html-notice";
import { dashboardUrl, loginUrl } from "@/lib/ilias/config";
import type { Workspace } from "@/lib/ilias/types";
import {
  ILIAS_REFERENCE_MAJOR,
  iliasCompatibility,
} from "@/lib/ilias/compatibility";

import { OriginalLink } from "@/components/navigation/original-link";
import { ReadOnlyPreference } from "./read-only-preference";
import { InstallCard } from "@/components/pwa/install-card";

export function SettingsView({
  data,
  onConnect,
  onClearHistory,
}: {
  data: Workspace;
  onConnect: () => void;
  onClearHistory: () => void;
}) {
  const demo = data.mode === "demo";
  const version = data.page.iliasVersion || data.iliasVersion;
  const compatibility = iliasCompatibility(version);
  return (
    <>
      <div>
        <h1 className="page-title">Features & connection</h1>
      </div>
      <ReadOnlyPreference data={data} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Your ILIAS account</CardTitle>
            <CardDescription>{data.instanceName}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <p className="break-all font-mono text-xs text-muted-foreground">
              {data.instance}
            </p>
            <Badge className="w-fit" variant="secondary">
              {data.mode === "live"
                ? "Signed in"
                : demo
                  ? "Demo · no account signed in"
                  : "Not signed in"}
            </Badge>
            <div className="space-y-2 text-sm leading-relaxed">
              <p>
                ILIAS version: {data.mode === "live"
                  ? version || "Unknown"
                  : "No live server connected"}
              </p>
              <p className="text-muted-foreground">
                Development reference: ILIAS {ILIAS_REFERENCE_MAJOR}. Version
                detection reads the standard ILIAS footer. Matching this version
                does not guarantee compatibility with your instance or theme.
              </p>
              {data.mode === "live" && compatibility === "unknown" && (
                <p className="text-muted-foreground">
                  No version has been detected in the pages loaded so far.
                  Compatibility could not be determined.
                </p>
              )}
              {data.mode === "live" && compatibility === "unverified" && (
                <p>
                  This server version is outside the development reference.
                  Some features may fail or miss content.
                </p>
              )}
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Sign-in credentials are used once and never stored. Achilias keeps
              only your ILIAS session, encrypted on the server. Sessions expire
              here after 12 hours or earlier if ILIAS ends them.
            </p>
            <ParsedHtmlNotice
              feature="connection"
              sourceUrl={loginUrl(data.instance)}
            />
          </CardContent>
          <CardFooter>
            <Button onClick={onConnect}>
              <ShieldCheck data-icon="inline-start" />
              {data.mode === "live" ? "Sign in again" : "Sign in"}
            </Button>
          </CardFooter>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Bookmarks on this browser</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Bookmarks and recently opened materials stay in this browser. They
              don’t change your ILIAS favorites or learning progress. They are
              separate for each connection and for the demo.
            </p>
          </CardContent>
          <CardFooter>
            <Button
              variant="outline"
              onClick={() => {
                onClearHistory();
                toast.success("Bookmarks and recent history cleared");
              }}
            >
              Clear bookmarks & history
            </Button>
          </CardFooter>
        </Card>
      </div>
      <InstallCard />
      <Card>
        <CardHeader>
          <CardTitle>Feature support</CardTitle>
          <CardDescription>
            Features marked “HTML-based” read ILIAS pages and may break or miss
            details after ILIAS or theme updates. Use their original-page
            buttons to check the source.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col divide-y">
            {[
              {
                title: "Courses & groups",
                description:
                  "Browse the items exposed on your dashboard and open their content.",
                supported: true,
                htmlBased: true,
              },
              {
                title: "Folders & categories",
                description:
                  "Navigate nested materials and read plain-text course information.",
                supported: true,
                htmlBased: true,
              },
              {
                title: "Files",
                description:
                  "Open PDFs in the browser, play video and audio files natively, and download other files through your ILIAS session.",
                supported: true,
                htmlBased: false,
              },
              {
                title: "Search & bookmarks",
                description:
                  "Filter this page, recently opened content, and bookmarks instantly. Search all your courses through ILIAS's repository search, with each result's course path shown.",
                supported: true,
                htmlBased: true,
              },
              {
                title: "Exercises and tutor review",
                description:
                  "Browse Übungseinheiten and Abgaben, download submissions, assess individuals or teams, keep private tutor notes, send learner feedback, and create or edit file-submission units with fixed deadlines.",
                supported: true,
                htmlBased: true,
              },
              {
                title: "Advanced exercise workflows",
                description:
                  "Feedback attachments and relative or individual deadlines use ILIAS. Creating a team, adding members via user search, removing members, and deleting your team are native when ILIAS offers them. Team memberships and peer-review status are listed natively for learners and tutors. Learner file and ZIP uploads, deleting your own submitted files, and tutor unit deletion are native when ILIAS offers the recognised forms.",
                supported: false,
                htmlBased: true,
              },
              {
                title: "Tests, surveys & activity objects",
                description:
                  "Native reader for tests, surveys, sessions, polls, bookings, media casts, and course work: information, status, and contents here. Starting attempts, answering, voting, and booking stay deliberately in ILIAS.",
                supported: true,
                htmlBased: true,
              },
              {
                title: "Forum reading",
                description:
                  "Browse discussions, read formatted replies, navigate pages, and mark a thread read.",
                supported: true,
                htmlBased: true,
              },
              {
                title: "Forum posting & moderation",
                description:
                  "Replies and new topics post here when ILIAS offers a recognised post form and read-only mode is off; the saved post is verified by re-reading the thread. Subscriptions toggle here, and attachment downloads stream through your session. Post activation, deletion, mark-unread, and censorship are native when ILIAS offers them to your account. Attachment uploads ride along with native posts when ILIAS offers them.",
                supported: true,
                htmlBased: true,
              },
              {
                title: "Learning modules, wikis, blogs & glossaries",
                description:
                  "Contents and pages are read natively, including learning-module pages and wiki/blog entries, with the original page beside them. Editing stays in ILIAS.",
                supported: true,
                htmlBased: true,
              },
              {
                title: "Calendar, mail & results",
                description:
                  "Your agenda, inbox list, and graded objects across your courses in one place. Creating appointments, sending mail, and changing marks stays in ILIAS.",
                supported: true,
                htmlBased: true,
              },
              {
                title: "Administration",
                description:
                  "Use the original ILIAS interface. Administration is never reproduced here.",
                supported: false,
                htmlBased: false,
              },
              {
                title: "Rich content, pagination & custom plugins",
                description:
                  "Plain-text content is shown. Layouts, embedded media, additional pages, and custom tools may require ILIAS.",
                supported: false,
                htmlBased: false,
              },
            ].map(({ title, description, supported, htmlBased }) => (
              <div key={String(title)} className="flex items-start gap-4 py-4">
                <span className="mt-0.5 text-primary">
                  {supported ? (
                    <Check className="size-4" />
                  ) : (
                    <ArrowUpRight className="size-4" />
                  )}
                </span>
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{title}</p>
                    {htmlBased && <HtmlBasedBadge />}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                    {description}
                  </p>
                  {htmlBased && (
                    <div className="mt-3">
                      <OriginalLink href={dashboardUrl(data.instance)} compact>
                        Open ILIAS
                      </OriginalLink>
                    </div>
                  )}
                </div>
                <Badge variant={supported ? "secondary" : "outline"}>
                  {supported ? "Available" : "In ILIAS"}
                </Badge>
              </div>
            ))}
          </div>
        </CardContent>
        <CardFooter>
          <OriginalLink href={data.instance} />
        </CardFooter>
      </Card>
    </>
  );
}
