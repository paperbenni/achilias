"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { AlertTriangle, Archive, CheckCircle2, FileUp, Loader2, Search, Trash2, UserPlus, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { OriginalLink } from "@/components/navigation/original-link";
import { SubmissionDownload } from "./submission-download";
import {
  addOwnTeamMemberAction,
  createOwnTeamAction,
  deleteOwnTeamAction,
  removeOwnTeamMemberAction,
} from "@/app/actions/exercises";
import type {
  OwnSubmission,
  OwnSubmissionFile,
  OwnSubmissionOutcome,
  TeamMemberCandidate,
} from "@/lib/ilias/exercise-types";
const MAX_FILE_BYTES = 64 * 1024 * 1024;
function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024)
    return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MiB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${bytes} B`;
}
export function OwnSubmissionPanel({
  exerciseId,
  unitId,
  demo,
  connection,
  writeAllowed,
  panel,
  deadline,
}: {
  exerciseId: string;
  unitId: string;
  demo: boolean;
  connection: string;
  writeAllowed: boolean;
  panel: OwnSubmission;
  deadline?: string;
}) {
  const [files, setFiles] = useState<OwnSubmissionFile[]>(panel.files);
  const [maxFiles, setMaxFiles] = useState(panel.maxFiles);
  const [selected, setSelected] = useState<File[]>([]);
  const [outcomes, setOutcomes] = useState<OwnSubmissionOutcome[]>([]);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const [zipFile, setZipFile] = useState<File | null>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const [deleteTarget, setDeleteTarget] = useState<OwnSubmissionFile | null>(null);
  const router = useRouter();
  const [team, setTeam] = useState(panel.team);
  const [teamTarget, setTeamTarget] = useState<{
    kind: "create" | "remove" | "deleteTeam" | "add";
    memberId?: string;
    memberName?: string;
    login?: string;
  } | null>(null);
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamQuery, setTeamQuery] = useState("");
  const [candidates, setCandidates] = useState<TeamMemberCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Reset local upload state when the server panel prop is refreshed.
  const [prevPanel, setPrevPanel] = useState(panel);
  if (panel !== prevPanel) {
    setPrevPanel(panel);
    setFiles(panel.files);
    setMaxFiles(panel.maxFiles);
    setTeam(panel.team);
  }
  const perFileLimit = Math.min(
    panel.maxFileSize ?? MAX_FILE_BYTES,
    MAX_FILE_BYTES,
  );
  const remaining = maxFiles ?? Number.POSITIVE_INFINITY;
  async function uploadDemo() {
    const added: OwnSubmissionFile[] = selected.map((file, index) => ({
      id: `demo-${Date.now()}-${index}`,
      title: file.name,
      date: "Demo submission",
      late: false,
      owner: "",
    }));
    setFiles((current) => [...current, ...added]);
    setOutcomes(
      selected.map((file) => ({
        name: file.name,
        status: "confirmed" as const,
        message: "Added to this demo only; nothing was sent to ILIAS.",
      })),
    );
    toast.success("Demo files added locally");
  }
  async function uploadLive() {
    const results: OwnSubmissionOutcome[] = [];
    for (const file of selected) {
      if (file.size === 0) {
        results.push({
          name: file.name,
          status: "failed",
          message: "This file is empty.",
        });
        continue;
      }
      if (file.size > perFileLimit) {
        results.push({
          name: file.name,
          status: "failed",
          message: `This file is larger than the ${formatSize(perFileLimit)} limit.`,
        });
        continue;
      }
      const body = new FormData();
      body.append("files", file);
      let response: Response;
      try {
        response = await fetch(
          `/api/exercises/${exerciseId}/units/${unitId}/own-submissions`,
          {
            method: "POST",
            headers: { "x-achilias-connection": connection },
            body,
            cache: "no-store",
          },
        );
      } catch {
        results.push({
          name: file.name,
          status: "unverified",
          message:
            "The upload did not finish. The file may already have been saved; check ILIAS before retrying.",
        });
        break;
      }
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        files?: OwnSubmissionFile[];
        maxFiles?: number;
        outcomes?: OwnSubmissionOutcome[];
        panel?: OwnSubmission;
      } | null;
      if (!response.ok || !data?.outcomes?.length) {
        results.push({
          name: file.name,
          status: "failed",
          message: data?.error || "ILIAS did not accept this file.",
        });
        if ([401, 403].includes(response.status)) break;
        continue;
      }
      results.push(...data.outcomes);
      if (data.panel) {
        setFiles(
          data.panel.files.map((file) => ({
            id: file.id,
            title: file.title,
            date: file.date,
            late: file.late,
            owner: file.owner,
          })),
        );
        setMaxFiles(data.panel.maxFiles);
      }
      const outcome = data.outcomes[0];
      if (
        outcome &&
        (outcome.status === "unconfirmed" || outcome.status === "unverified")
      )
        break;
    }
    setOutcomes(results);
    if (results.some((outcome) => outcome.status === "confirmed"))
      toast.success("Files submitted to ILIAS");
    else if (results.length)
      toast.error("Some files were not submitted. See details below.");
  }
  async function searchMembers() {
    const query = teamQuery.trim();
    if (query.length < 3 || searching) return;
    setSearching(true);
    try {
      if (demo) {
        const all: TeamMemberCandidate[] = [
          { login: "lea.fischer", label: "Fischer, Lea [lea.fischer]", id: "9004" },
          { login: "jonas.becker", label: "Becker, Jonas [jonas.becker]", id: "9003" },
        ];
        setCandidates(
          all.filter((c) =>
            `${c.label} ${c.login}`.toLowerCase().includes(query.toLowerCase()),
          ),
        );
        return;
      }
      const response = await fetch(
        `/api/exercises/${exerciseId}/units/${unitId}/team-search`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-achilias-connection": connection,
          },
          body: JSON.stringify({ query }),
          cache: "no-store",
        },
      );
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        candidates?: TeamMemberCandidate[];
      } | null;
      if (!response.ok || !data?.candidates)
        throw new Error(data?.error || "Member search failed.");
      setCandidates(data.candidates);
    } catch (caught) {
      setCandidates([]);
      toast.error(
        caught instanceof Error ? caught.message : "Member search failed.",
      );
    } finally {
      setSearching(false);
    }
  }
  async function confirmTeamChange() {
    if (!teamTarget || teamBusy) return;
    const target = teamTarget;
    setTeamBusy(true);
    try {
      if (demo) {
        if (target.kind === "create") {
          setTeam((current) =>
            current
              ? {
                  ...current,
                  members: ["You (demo)"],
                  memberIds: ["demo-self"],
                  canCreateTeam: false,
                }
              : current,
          );
          toast.success("Team created in this demo");
        } else if (target.kind === "remove" && target.memberId) {
          setTeam((current) =>
            current
              ? {
                  ...current,
                  members: current.members.filter(
                    (_, index) => current.memberIds?.[index] !== target.memberId,
                  ),
                  memberIds: current.memberIds?.filter(
                    (id) => id !== target.memberId,
                  ),
                }
              : current,
          );
          toast.success("Member removed in this demo");
        } else if (target.kind === "add" && target.login) {
          const login = target.login;
          const display = candidates.find((c) => c.login === login)?.label.replace(/\s*\[[^\]]*\]\s*$/, "") || login;
          setTeam((current) =>
            current
              ? {
                  ...current,
                  members: [...current.members, display],
                  memberIds: [...(current.memberIds || []), "demo-added"],
                }
              : current,
          );
          toast.success("Member added in this demo");
        } else if (target.kind === "deleteTeam") {
          setTeam((current) =>
            current
              ? { ...current, members: [], memberIds: [], canDeleteTeam: false }
              : current,
          );
          toast.success("Team deleted in this demo");
        }
        setTeamTarget(null);
        return;
      }
      const connectionKey = connection;
      const result =
        target.kind === "add" && target.login
          ? await addOwnTeamMemberAction(
              exerciseId,
              unitId,
              target.login,
              connectionKey,
            )
          : target.kind === "create"
            ? await createOwnTeamAction(exerciseId, unitId, connectionKey)
          : target.kind === "remove" && target.memberId
            ? await removeOwnTeamMemberAction(
                exerciseId,
                unitId,
                target.memberId,
                connectionKey,
              )
            : await deleteOwnTeamAction(exerciseId, unitId, connectionKey);
      if ("error" in result && result.error) throw new Error(result.error);
      setTeamTarget(null);
      toast.success(
        target.kind === "add"
          ? "Member added in ILIAS"
          : target.kind === "create"
            ? "Team created in ILIAS"
          : target.kind === "remove"
            ? "Member removed in ILIAS"
            : "Team deleted in ILIAS",
      );
      router.refresh();
    } catch (caught) {
      setTeamTarget(null);
      toast.error(
        caught instanceof Error
          ? caught.message
          : "The team change could not finish. Check ILIAS before retrying.",
      );
    } finally {
      setTeamBusy(false);
    }
  }
  async function confirmDelete() {
    const target = deleteTarget;
    if (!target || deleting) return;
    setDeleting(true);
    try {
      if (demo) {
        setFiles((current) => current.filter((file) => file.id !== target.id));
        setMaxFiles((current) =>
          current === undefined ? current : current + 1,
        );
        setDeleteTarget(null);
        toast.success("Removed from this demo submission");
        return;
      }
      const response = await fetch(
        `/api/exercises/${exerciseId}/units/${unitId}/own-submissions`,
        {
          method: "DELETE",
          headers: {
            "content-type": "application/json",
            "x-achilias-connection": connection,
          },
          body: JSON.stringify({ delivered: target.id }),
          cache: "no-store",
        },
      );
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        deleted?: boolean;
        panel?: OwnSubmission;
      } | null;
      if (!response.ok || !data?.deleted)
        throw new Error(data?.error || "ILIAS did not delete this file.");
      if (data.panel) {
        setFiles(data.panel.files);
        setMaxFiles(data.panel.maxFiles);
      } else {
        setFiles((current) =>
          current.filter((file) => file.id !== target.id),
        );
      }
      setDeleteTarget(null);
      toast.success("File deleted in ILIAS");
    } catch (caught) {
      setDeleteTarget(null);
      toast.error(
        caught instanceof Error
          ? caught.message
          : "The file could not be deleted. Check ILIAS before retrying.",
      );
    } finally {
      setDeleting(false);
    }
  }
  function onZipUpload() {
    if (!zipFile || pending) return;
    setError("");
    setOutcomes([]);
    startTransition(async () => {
      try {
        if (demo) {
          setFiles((current) => [
            ...current,
            {
              id: `demo-zip-${Date.now()}`,
              title: zipFile.name,
              date: "Demo submission",
              late: false,
              owner: "",
            },
          ]);
          setOutcomes([
            {
              name: zipFile.name,
              status: "confirmed",
              message: "Demo only: the archive was not sent to ILIAS.",
            },
          ]);
          toast.success("Demo ZIP added locally");
          return;
        }
        const body = new FormData();
        body.append("files", zipFile);
        body.append("zip", "1");
        const response = await fetch(
          `/api/exercises/${exerciseId}/units/${unitId}/own-submissions`,
          {
            method: "POST",
            headers: { "x-achilias-connection": connection },
            body,
            cache: "no-store",
          },
        );
        const data = (await response.json().catch(() => null)) as {
          error?: string;
          outcomes?: OwnSubmissionOutcome[];
          panel?: OwnSubmission;
        } | null;
        if (!response.ok || !data?.outcomes?.length)
          throw new Error(data?.error || "ILIAS did not accept this archive.");
        setOutcomes(data.outcomes);
        if (data.panel) {
          setFiles(data.panel.files);
          setMaxFiles(data.panel.maxFiles);
        }
        if (data.outcomes.some((o) => o.status === "confirmed"))
          toast.success("ZIP uploaded to ILIAS");
        else toast.error("The ZIP upload was not confirmed. See details below.");
      } catch (caught) {
        setError(
          caught instanceof Error ? caught.message : "The ZIP upload could not finish.",
        );
      } finally {
        setZipFile(null);
        if (zipInputRef.current) zipInputRef.current.value = "";
      }
    });
  }
  function onUpload() {
    if (!selected.length || pending) return;
    setError("");
    setOutcomes([]);
    startTransition(async () => {
      try {
        if (demo) await uploadDemo();
        else await uploadLive();
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : "The upload could not finish.",
        );
      } finally {
        setSelected([]);
        if (inputRef.current) inputRef.current.value = "";
      }
    });
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your submission</CardTitle>
        <CardDescription>
          Files you have handed in for this unit.
          {deadline ? ` Deadline: ${deadline}.` : ""}
          {panel.lateWarning
            ? " ILIAS warns that the deadline has passed; late submissions may still be accepted."
            : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {panel.lateWarning && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Late submission</AlertTitle>
            <AlertDescription>
              ILIAS shows an extended-deadline warning for this unit.
            </AlertDescription>
          </Alert>
        )}
        {files.length ? (
          <ItemGroup aria-label="Your submitted files">
            {files.map((file) => (
              <Item key={`${file.id || "title"}:${file.title}:${file.date}`} variant="outline" className="flex-wrap">
                <ItemMedia variant="icon">
                  <FileUp />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle className="max-w-full line-clamp-none break-all">
                    {file.title}
                  </ItemTitle>
                  <ItemDescription>
                    {file.date || "Date not shown by ILIAS"}
                    {file.owner ? ` · ${file.owner}` : ""}
                  </ItemDescription>
                  {file.late && (
                    <div className="flex flex-wrap gap-2">
                      <Badge variant="outline">Late / Verspätet</Badge>
                    </div>
                  )}
                </ItemContent>
                {file.id && (
                  <ItemActions>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete ${file.title}`}
                      title="Delete this submitted file"
                      disabled={!writeAllowed || deleting}
                      onClick={() => setDeleteTarget(file)}
                    >
                      <Trash2 />
                    </Button>
                    <SubmissionDownload
                      href={
                        demo
                          ? "/api/files/301?demo=1"
                          : `/api/exercises/${exerciseId}/units/${unitId}/own-submissions?delivered=${file.id}`
                      }
                      name={file.title}
                    />
                  </ItemActions>
                )}
              </Item>
            ))}
          </ItemGroup>
        ) : (
          <p className="text-sm text-muted-foreground">
            No files submitted yet.
          </p>
        )}
        {team && (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Your team</h3>
            {team.members.length ? (
              <ul className="flex flex-col gap-1" aria-label="Team members">
                {team.members.map((member, index) => {
                  const memberId = team.memberIds?.[index] || "";
                  return (
                    <li
                      key={`${member}:${index}`}
                      className="flex items-center justify-between gap-2 text-sm"
                    >
                      <span className="min-w-0 truncate">{member}</span>
                      {memberId && team.members.length > 1 && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${member} from the team`}
                          title="Remove from team"
                          disabled={!writeAllowed || teamBusy}
                          onClick={() =>
                            setTeamTarget({ kind: "remove", memberId, memberName: member })
                          }
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                You are not in a team for this unit yet.
              </p>
            )}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={teamQuery}
                  onChange={(event) => setTeamQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void searchMembers();
                    }
                  }}
                  placeholder="Search a course member by name or login…"
                  aria-label="Search team member"
                  className="w-full sm:max-w-xs"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={teamQuery.trim().length < 3 || searching}
                  onClick={() => void searchMembers()}
                >
                  {searching ? (
                    <Loader2 data-icon="inline-start" className="animate-spin" />
                  ) : (
                    <Search data-icon="inline-start" />
                  )}
                  Search
                </Button>
              </div>
              {candidates.length > 0 && (
                <ul className="flex flex-col gap-1" aria-label="Member search results">
                  {candidates.map((candidate) => (
                    <li key={candidate.login}>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-auto max-w-full justify-start whitespace-normal py-1.5 text-left"
                        disabled={!writeAllowed || teamBusy}
                        onClick={() =>
                          setTeamTarget({
                            kind: "add",
                            login: candidate.login,
                            memberName: candidate.label,
                          })
                        }
                      >
                        <UserPlus data-icon="inline-start" />
                        {candidate.label}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {!team.members.length && team.canCreateTeam && (
                <Button
                  size="sm"
                  disabled={!writeAllowed || teamBusy}
                  onClick={() => setTeamTarget({ kind: "create" })}
                >
                  <UserPlus data-icon="inline-start" />
                  Create team
                </Button>
              )}
              {team.canDeleteTeam && team.members.length > 0 && (
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={!writeAllowed || teamBusy}
                  onClick={() => setTeamTarget({ kind: "deleteTeam" })}
                >
                  <Trash2 data-icon="inline-start" />
                  Delete team
                </Button>
              )}
              <OriginalLink href={team.sourceUrl} compact>
                Manage team in ILIAS
              </OriginalLink>
            </div>
          </div>
        )}
        {panel.peerReview && (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Peer review</h3>
            <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-3">
              {panel.peerReview.given && (
                <div>
                  <dt className="text-xs text-muted-foreground">Given feedback</dt>
                  <dd className="text-sm">{panel.peerReview.given}</dd>
                </div>
              )}
              {panel.peerReview.received && (
                <div>
                  <dt className="text-xs text-muted-foreground">Received feedback</dt>
                  <dd className="text-sm">{panel.peerReview.received}</dd>
                </div>
              )}
              {panel.peerReview.deadline && (
                <div>
                  <dt className="text-xs text-muted-foreground">Feedback deadline</dt>
                  <dd className="text-sm">{panel.peerReview.deadline}</dd>
                </div>
              )}
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" asChild>
                <Link
                  href={`/exercises/${exerciseId}/units/${unitId}/peer-review${demo ? "?demo=1" : ""}`}
                  prefetch={false}
                >
                  Review your peers
                </Link>
              </Button>
              {panel.peerReview.giveUrl && (
                <OriginalLink href={panel.peerReview.giveUrl} compact>
                  Give feedback in ILIAS
                </OriginalLink>
              )}
            </div>
          </div>
        )}
        {panel.canUpload ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              onUpload();
            }}
          >
            <label htmlFor="own-submission-files" className="text-sm font-medium">
              Add files
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Input
                ref={inputRef}
                id="own-submission-files"
                type="file"
                multiple
                className="w-full sm:max-w-sm"
                disabled={
                  pending || !writeAllowed || remaining <= 0
                }
                onChange={(event) =>
                  setSelected([...(event.target.files ?? [])])
                }
              />
              <Button
                type="submit"
                disabled={
                  pending ||
                  !writeAllowed ||
                  !selected.length ||
                  remaining <= 0
                }
              >
                {pending ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : (
                  <FileUp data-icon="inline-start" />
                )}
                {selected.length > 1
                  ? `Upload ${selected.length} files`
                  : "Upload file"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {Number.isFinite(remaining)
                ? `Up to ${remaining} more file${remaining === 1 ? "" : "s"}`
                : "Several files"}
              {`, up to ${formatSize(perFileLimit)} each. Files are uploaded one at a time and confirmed in ILIAS.`}
              {!writeAllowed &&
                " Live uploads are disabled by your read-only preference."}
            </p>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">
            ILIAS is not offering a file upload for this unit right now (for
            example, no team is assigned or the deadline has passed). You can
            still review the files listed above.
          </p>
        )}
        {panel.canUploadZip && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              onZipUpload();
            }}
          >
            <span className="text-sm font-medium">Upload ZIP archive</span>
            <div className="flex flex-wrap items-center gap-3">
              <Input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                className="w-full sm:max-w-sm"
                aria-label="ZIP archive file"
                disabled={pending || !writeAllowed}
                onChange={(event) =>
                  setZipFile(event.target.files?.[0] ?? null)
                }
              />
              <Button
                type="submit"
                variant="outline"
                disabled={pending || !writeAllowed || !zipFile}
              >
                {pending ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : (
                  <Archive data-icon="inline-start" />
                )}
                Upload ZIP
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              ILIAS extracts the archive into separate submitted files. One
              archive at a time; extraction is confirmed by re-reading your
              submission list.
              {!writeAllowed &&
                " Live uploads are disabled by your read-only preference."}
            </p>
          </form>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {outcomes.length > 0 && (
          <ul aria-label="Upload results" className="flex flex-col gap-2">
            {outcomes.map((outcome, index) => (
              <li
                key={`${outcome.name}:${index}`}
                className="flex items-start gap-2 text-sm"
              >
                {outcome.status === "confirmed" ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                )}
                <span>
                  <span className="font-medium">{outcome.name}</span>:{" "}
                  {outcome.message}
                </span>
              </li>
            ))}
          </ul>
        )}
        <Dialog
          open={deleteTarget !== null}
          onOpenChange={(open) => {
            if (!open && !deleting) setDeleteTarget(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete this submitted file?</DialogTitle>
              <DialogDescription>
                {deleteTarget?.title}
                {demo
                  ? " This removes it from this demo submission only; nothing is sent to ILIAS."
                  : " This removes the file from your submission in ILIAS. You can upload it again afterwards if the submission window is still open."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={confirmDelete}
                disabled={deleting}
              >
                {deleting ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : (
                  <Trash2 data-icon="inline-start" />
                )}
                Delete file
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog
          open={teamTarget !== null}
          onOpenChange={(open) => {
            if (!open && !teamBusy) setTeamTarget(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {teamTarget?.kind === "add"
                  ? `Add ${teamTarget.memberName || "member"}?`
                  : teamTarget?.kind === "create"
                    ? "Create a team?"
                  : teamTarget?.kind === "remove"
                    ? `Remove ${teamTarget.memberName || "member"}?`
                    : "Delete this team?"}
              </DialogTitle>
              <DialogDescription>
                {teamTarget?.kind === "add"
                  ? demo
                    ? "This adds the member to this demo team locally."
                    : `This adds ${teamTarget.login} to your team in ILIAS.`
                  : teamTarget?.kind === "create"
                    ? demo
                      ? "This creates a team with you in this demo only."
                    : "This creates a team for this unit with you as its first member in ILIAS."
                  : teamTarget?.kind === "remove"
                    ? demo
                      ? "This removes the member from this demo team locally."
                      : "This removes the member in ILIAS. Their submission no longer counts for this team."
                    : demo
                      ? "This deletes the team in this demo only."
                      : "This deletes the whole team in ILIAS. The team's submission stops counting for this unit."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setTeamTarget(null)}
                disabled={teamBusy}
              >
                Cancel
              </Button>
              <Button
                variant={
                  teamTarget?.kind === "create" || teamTarget?.kind === "add"
                    ? "default"
                    : "destructive"
                }
                onClick={confirmTeamChange}
                disabled={teamBusy}
              >
                {teamBusy ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : teamTarget?.kind === "create" || teamTarget?.kind === "add" ? (
                  <UserPlus data-icon="inline-start" />
                ) : (
                  <Trash2 data-icon="inline-start" />
                )}
                {teamTarget?.kind === "add"
                  ? "Add member"
                  : teamTarget?.kind === "create"
                    ? "Create team"
                  : teamTarget?.kind === "remove"
                    ? "Remove member"
                    : "Delete team"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
      <CardFooter>
        <OriginalLink href={panel.sourceUrl}>
          Open your submission in ILIAS
        </OriginalLink>
      </CardFooter>
    </Card>
  );
}