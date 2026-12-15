"use client";

import { errorMessage } from "@/lib/error-message";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, Loader2, PenLine, Star } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { OriginalLink } from "@/components/navigation/original-link";
import { savePeerReviewAction } from "@/app/actions/exercises";
import { useBusyAction } from "@/hooks/use-busy-action";
import {
  exerciseHref,
  type PeerReviewState,
} from "@/lib/ilias/exercise-types";

export function PeerReviewView({ state }: { state: PeerReviewState }) {
  const router = useRouter();
  const demo = state.workspace.mode === "demo";
  const connection = state.workspace.storageKey || "";
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries((state.form?.fields || []).map((f) => [f.name, f.value])),
  );
  const { run, isBusy } = useBusyAction();
  const saving = isBusy("save");
  const [fileSelections, setFileSelections] = useState<Record<string, File | null>>({});
  const [deleteExisting, setDeleteExisting] = useState<Record<string, boolean>>({});
  const [savedNote, setSavedNote] = useState("");

  const peerHref = (peerId: string) =>
    `/exercises/${state.exerciseId}/units/${state.unitId}/peer-review?peer=${peerId}${demo ? "&demo=1" : ""}`;

  async function save() {
    const peerId = state.peerId;
    if (!peerId) return;
    setSavedNote("");
    await run("save", async () => {
    try {
      if (demo) {
        setSavedNote("Saved in this demo only; nothing was sent to ILIAS.");
        toast.success("Peer review saved in this demo");
        return;
      }
      const result = await savePeerReviewAction(
        state.exerciseId,
        state.unitId,
        peerId,
        values,
        connection,
        Object.entries(fileSelections).flatMap(([field, file]) =>
          file ? [{ field, file }] : [],
        ),
        Object.entries(deleteExisting)
          .filter(([, checked]) => checked)
          .map(([field]) => field),
      );
      if ("error" in result && result.error) throw new Error(result.error);
      setSavedNote("Saved and verified in ILIAS.");
      toast.success("Peer review saved in ILIAS");
      router.refresh();
    } catch (e) {
      toast.error(
        errorMessage(e, "The peer review could not be saved. Check ILIAS before retrying."),
      );
    }
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" className="h-auto w-fit px-0" asChild>
          <Link href={exerciseHref(state.exerciseId, demo, state.unitId)} prefetch={false}>
            <ArrowLeft data-icon="inline-start" />
            Back to unit
          </Link>
        </Button>
        {state.sourceUrl && (
          <OriginalLink href={state.sourceUrl} compact>
            Give feedback in ILIAS
          </OriginalLink>
        )}
      </div>
      <div>
        <h1 className="page-title">Give peer feedback</h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">
          Reviews you still owe for this unit. Saving sends your feedback to
          the recipient in ILIAS and is verified by reading it back.
        </p>
      </div>

      {state.peers.length === 0 ? (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            ILIAS is not offering peer reviews to give for this unit right
            now (for example, peer review is not enabled or the deadline has
            passed).
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-2" aria-label="Peers to review">
          {state.peers.map((peer) => (
            <Card key={peer.peerId} size="sm">
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {peer.title}
                  <Badge variant={peer.valid ? "secondary" : "outline"}>
                    {peer.valid ? "Valid feedback" : "Not complete"}
                  </Badge>
                  {state.peerId === peer.peerId && (
                    <Badge variant="outline">Selected</Badge>
                  )}
                </CardTitle>
                <CardDescription>
                  {peer.lastUpdate ? `Last update: ${peer.lastUpdate}` : "No feedback saved yet"}
                </CardDescription>
              </CardHeader>
              <CardFooter>
                <Button size="sm" variant="outline" asChild>
                  <Link href={peerHref(peer.peerId)} prefetch={false}>
                    <PenLine data-icon="inline-start" />
                    {peer.valid ? "Edit review" : "Review"}
                  </Link>
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      {state.peerId && state.unsupportedReason && (
        <Alert>
          <AlertTitle>This peer review needs ILIAS</AlertTitle>
          <AlertDescription className="flex flex-col gap-3">
            <span>{state.unsupportedReason}</span>
            {state.sourceUrl && (
              <OriginalLink href={state.sourceUrl} compact>
                Open in ILIAS
              </OriginalLink>
            )}
          </AlertDescription>
        </Alert>
      )}

      {state.peerId && state.form && (
        <Card>
          <CardHeader>
            <CardTitle>
              Review for {state.form.recipient || "selected peer"}
            </CardTitle>
            <CardDescription>
              Answer every criterion. Your feedback becomes visible to the
              recipient according to the peer-review settings in ILIAS.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {state.form.fields.map((field) => (
              <div key={field.name} className="flex flex-col gap-2">
                {field.kind === "file" ? (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`peer-${field.name}`}>
                      {field.label}
                      {field.required ? " *" : ""}
                    </Label>
                    {field.existingFiles?.length ? (
                      <ul className="flex flex-wrap gap-1.5" aria-label="Existing files">
                        {field.existingFiles.map((name) => (
                          <Badge key={name} variant="secondary">
                            {name}
                          </Badge>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No file submitted for this criterion yet.
                      </p>
                    )}
                    <Input
                      id={`peer-${field.name}`}
                      type="file"
                      className="w-full sm:max-w-sm"
                      disabled={!state.writeAllowed || saving}
                      onChange={(event) =>
                        setFileSelections((current) => ({
                          ...current,
                          [field.name]: event.target.files?.[0] ?? null,
                        }))
                      }
                    />
                    {fileSelections[field.name] && (
                      <p className="text-xs text-muted-foreground">
                        New file: {fileSelections[field.name]!.name}
                      </p>
                    )}
                    {field.deleteField && field.existingFiles?.length ? (
                      <Label className="flex items-center gap-2 text-sm font-medium">
                        <input
                          type="checkbox"
                          className="size-4 accent-primary"
                          checked={deleteExisting[field.name] === true}
                          disabled={!state.writeAllowed || saving}
                          onChange={(event) =>
                            setDeleteExisting((current) => ({
                              ...current,
                              [field.name]: event.target.checked,
                            }))
                          }
                        />
                        Delete existing file(s)
                      </Label>
                    ) : null}
                  </div>
                ) : field.kind === "checkbox" ? (
                  <Label className="flex items-center gap-2 text-sm font-medium">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={values[field.name] === "1"}
                      disabled={!state.writeAllowed || saving}
                      onChange={(event) =>
                        setValues((current) => ({
                          ...current,
                          [field.name]: event.target.checked ? "1" : "",
                        }))
                      }
                    />
                    {field.label}
                    {field.required ? " *" : ""}
                  </Label>
                ) : (
                  <>
                    <Label htmlFor={`peer-${field.name}`}>
                      {field.label}
                      {field.required ? " *" : ""}
                    </Label>
                    {field.kind === "rating" ? (
                      <div
                        role="radiogroup"
                        aria-label={field.label}
                        className="flex items-center gap-1"
                      >
                        {(field.options || []).map((option) => {
                          const level = Number(option.value);
                          const active =
                            Number(values[field.name] || 0) >= level;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={values[field.name] === option.value}
                              aria-label={`${level} of ${field.options?.length ?? level}`}
                              disabled={!state.writeAllowed || saving}
                              className="rounded-md p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              onClick={() =>
                                setValues((current) => ({
                                  ...current,
                                  [field.name]: option.value,
                                }))
                              }
                            >
                              <Star
                                aria-hidden="true"
                                className={
                                  active
                                    ? "size-5 fill-amber-400 text-amber-400"
                                    : "size-5 text-muted-foreground"
                                }
                              />
                            </button>
                          );
                        })}
                        <span className="ml-2 text-sm text-muted-foreground">
                          {values[field.name]
                            ? `${values[field.name]} / ${field.options?.length ?? ""}`
                            : "Not rated"}
                        </span>
                      </div>
                    ) : field.kind === "select" ? (
                      <Select
                        value={values[field.name] ?? ""}
                        disabled={!state.writeAllowed || saving}
                        onValueChange={(value) =>
                          setValues((current) => ({
                            ...current,
                            [field.name]: value,
                          }))
                        }
                      >
                        <SelectTrigger id={`peer-${field.name}`} className="w-full sm:max-w-xs">
                          <SelectValue placeholder="Please select" />
                        </SelectTrigger>
                        <SelectContent>
                          {(field.options || []).map((option) => (
                            <SelectItem
                              key={`${field.name}:${option.value}`}
                              value={option.value || "__empty"}
                              disabled={option.value === ""}
                            >
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Textarea
                        id={`peer-${field.name}`}
                        rows={6}
                        value={values[field.name] ?? ""}
                        disabled={!state.writeAllowed || saving}
                        onChange={(event) =>
                          setValues((current) => ({
                            ...current,
                            [field.name]: event.target.value,
                          }))
                        }
                      />
                    )}
                  </>
                )}
              </div>
            ))}
            {savedNote && (
              <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400" role="status">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                {savedNote}
              </p>
            )}
          </CardContent>
          <CardFooter className="flex-wrap justify-end gap-2">
            {!state.writeAllowed && (
              <span className="mr-auto text-xs text-muted-foreground">
                Saving is disabled by your read-only preference.
              </span>
            )}
            <Button onClick={save} disabled={!state.writeAllowed || saving}>
              {saving ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : null}
              Save peer review
            </Button>
          </CardFooter>
        </Card>
      )}
    </div>
  );
}