import { load } from "cheerio";
import {
  fetchAuthenticatedHtml,
  fetchUpstream,
  IliasError,
  readUpstreamText,
} from "./client";
import { objectUrl } from "./config";
import {
  loadOwnPresentation,
  postForm,
  validIds,
} from "./exercise-shared";
import {
  parsePeerReviewItemForm,
  parsePeerReviewPeers,
  type ParsedForm,
} from "./exercise-parser";
import {
  getWorkspaceContext,
  loaderPage,
} from "./workspace-context";
import { liveWriteAllowed, requireLiveWrite } from "./write-policy";
import type { Session } from "./session";

/** Peer-review giving: panel discovery, item form, save (incl. ratings). */

type PeerReviewDiscovery = {
  panel: { html: string; url: string };
  sourceUrl: string;
  peers: import("./exercise-parser-learner").PeerReviewPeerItem[];
};

/**


 * Rediscover the give-feedback panel from the assignment presentation.
 * The panel URL (editPeerReview) is only ever taken from the validated
 * presentation link; peer edit links are then taken from the fresh panel.
 */
async function discoverPeerReviewPanel(
  session: Session,
  exerciseId: string,
  unitId: string,
): Promise<PeerReviewDiscovery | null> {
  const { presentation, parsed } = await loadOwnPresentation(
    session,
    exerciseId,
    unitId,
  );
  if (!presentation || !parsed) return null;
  const giveUrl = parsed.peerReview?.giveUrl;
  if (!giveUrl) return null;
  const panel = await fetchAuthenticatedHtml(session, giveUrl);
  return {
    panel,
    sourceUrl: panel.url,
    peers: parsePeerReviewPeers(panel.html, panel.url, exerciseId, unitId),
  };
}



async function getPeerReviewGiving(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  validIds(exerciseId, unitId);
  const discovery = await discoverPeerReviewPanel(session, exerciseId, unitId);
  if (!discovery)
    return { peers: [] as import("./exercise-types").PeerReviewPeer[], sourceUrl: undefined as string | undefined };
  return {
    sourceUrl: discovery.sourceUrl,
    peers: discovery.peers.map((peer) => ({
      peerId: peer.peerId,
      title: peer.title,
      valid: peer.valid,
      lastUpdate: peer.lastUpdate,
    })),
  };
}



async function fetchPeerReviewItem(
  session: Session,
  exerciseId: string,
  unitId: string,
  peerId: string,
) {
  const discovery = await discoverPeerReviewPanel(session, exerciseId, unitId);
  const peer = discovery?.peers.find((candidate) => candidate.peerId === peerId);
  if (!discovery || !peer)
    throw new IliasError(
      "ILIAS has not offered a peer review for this recipient. Refresh the peer-review page.",
      404,
    );
  const page = await fetchAuthenticatedHtml(session, peer.editUrl);
  return parsePeerReviewItemForm(
    page.html,
    page.url,
    exerciseId,
    unitId,
    peerId,
  );
}



async function getPeerReviewItemForm(
  session: Session,
  exerciseId: string,
  unitId: string,
  peerId: string,
) {
  validIds(exerciseId, unitId, peerId);
  return fetchPeerReviewItem(session, exerciseId, unitId, peerId);
}



function peerReviewSubmittedFields(
  form: ParsedForm,
  fields: import("./exercise-types").PeerReviewField[],
  values: Record<string, string>,
) {
  const known = new Map(fields.map((field) => [field.name, field]));
  for (const key of Object.keys(values))
    if (!known.has(key))
      throw new IliasError("Unknown peer-review field.", 400);
  const params = new URLSearchParams();
  for (const [name, value] of form.fields) {
    if (known.has(name) || /^cmd(?:\[|$)/i.test(name)) continue;
    params.append(name, value);
  }
  for (const field of fields) {
    const submitted = values[field.name] ?? field.value;
    if (submitted.length > 20000)
      throw new IliasError("A peer-review answer is too long.", 400);
    if (field.kind === "select") {
      if (!field.options?.some((option) => option.value === submitted))
        throw new IliasError("Invalid selection for a peer-review criterion.", 400);
      params.set(field.name, submitted);
    } else if (field.kind === "checkbox") {
      if (submitted === "1") params.set(field.name, "1");
      else if (submitted !== "")
        throw new IliasError("Invalid checkbox value.", 400);
    } else if (field.kind === "file") {
      // File criteria travel as multipart parts (phase 2 in savePeerReview).
    } else if (field.kind === "rating") {
      // Ratings save via per-criterion AJAX (phase 1 in savePeerReview);
      // the form POST itself ignores them in ILIAS.
      if (
        submitted !== "" &&
        !field.options?.some((option) => option.value === submitted)
      )
        throw new IliasError("Invalid rating value.", 400);
    } else params.set(field.name, submitted);
  }
  if (form.command) params.append(form.command[0], form.command[1]);
  return params;
}

/**


 * Save one peer review through the recognised criteria form. Rating and
 * file criteria fail closed before anything is posted (ratings save via
 * per-criterion AJAX in ILIAS, files via upload inputs — neither is
 * guessed here). Verified by re-reading the item form and comparing every
 * criterion value; never retried.
 */
const MAX_PEER_REVIEW_UPLOAD_BYTES = 64 * 1024 * 1024;



type PeerReviewFileUpload = {
  field: string;
  name: string;
  type?: string;
  data: Uint8Array;
};



export async function savePeerReview(
  session: Session,
  exerciseId: string,
  unitId: string,
  peerId: string,
  values: Record<string, string>,
  files: PeerReviewFileUpload[] = [],
  deletions: string[] = [],
) {
  validIds(exerciseId, unitId, peerId);
  requireLiveWrite(session, "exc", exerciseId);
  const parsed = await fetchPeerReviewItem(session, exerciseId, unitId, peerId);
  if (!parsed.supported || !parsed.form)
    throw new IliasError(parsed.reason || "Unsupported peer-review form.", 409);
  const fields = peerReviewSubmittedFields(parsed.form, parsed.fields, values);
  const savedRatings: string[] = [];
  for (const field of parsed.fields) {
    if (field.kind !== "rating" || !field.critId || !parsed.ratingAjaxUrl)
      continue;
    const submitted = values[field.name] ?? field.value;
    if (!submitted || submitted === field.value) continue;
    try {
      const ajaxFields = new URLSearchParams({
        peer_id: peerId,
        crit_id: field.critId,
        value: submitted,
      });
      const { response } = await fetchUpstream(session, parsed.ratingAjaxUrl, {
        form: ajaxFields,
        writeKind: "exc",
        writeId: exerciseId,
      });
      await response.body?.cancel().catch(() => undefined);
      savedRatings.push(field.label);
    } catch {
      throw new IliasError(
        `The rating for "${field.label}" could not be saved, so your peer review was not submitted.` +
          (savedRatings.length
            ? ` Ratings already saved remain saved: ${savedRatings.join(", ")}.`
            : "") +
          " Check ILIAS before retrying.",
        409,
      );
    }
  }
  const fileFields = parsed.fields.filter((field) => field.kind === "file");
  const fileByField = new Map<string, PeerReviewFileUpload>();
  let totalFileBytes = 0;
  for (const upload of files) {
    const known = fileFields.find((field) => field.name === upload.field);
    if (!known)
      throw new IliasError("Unknown peer-review file field.", 400);
    const name = upload.name.trim();
    if (
      !name ||
      name.length > 255 ||
      /[\\/\x00-\x1f\x7f]/.test(name) ||
      upload.data.byteLength === 0
    )
      throw new IliasError("One of the selected files is empty or has an unsafe name.", 400);
    totalFileBytes += upload.data.byteLength;
    if (totalFileBytes > MAX_PEER_REVIEW_UPLOAD_BYTES)
      throw new IliasError("Peer-review attachments are limited to 64 MiB in total.", 413);
    fileByField.set(upload.field, upload);
  }
  for (const fieldName of deletions) {
    const known = fileFields.find(
      (field) => field.name === fieldName && field.deleteField,
    );
    if (!known)
      throw new IliasError("Unknown peer-review file deletion.", 400);
  }
  if (fileFields.length) {
    const formData = new FormData();
    for (const [name, value] of fields) formData.append(name, value);
    for (const field of fileFields) {
      const upload = fileByField.get(field.name);
      if (upload)
        formData.append(
          field.name,
          new Blob([upload.data as BlobPart], {
            type: upload.type || "application/octet-stream",
          }),
          upload.name.trim(),
        );
      else formData.append(field.name, new File([], ""));
      if (field.deleteField && deletions.includes(field.name))
        formData.append(field.deleteField, "1");
    }
    const { response } = await fetchUpstream(session, parsed.form.action, {
      multipart: formData,
      allowEmptyMultipart: true,
      timeoutMs: 180_000,
      writeKind: "exc",
      writeId: exerciseId,
    });
    const html = await readUpstreamText(response);
    const $ = load(html);
    if (
      $('.ilFormAlert, .alert-danger, .ilFailureMessage, [aria-invalid="true"]')
        .length
    )
      throw new IliasError(
        "ILIAS did not accept this peer review. Check the original form for validation details.",
        422,
      );
  } else {
    await postForm(session, parsed.form, fields);
  }
  const after = await fetchPeerReviewItem(session, exerciseId, unitId, peerId);
  const matches = (current: string, submitted: string) =>
    current === submitted;
  const verified =
    after.supported &&
    parsed.fields.every((field) => {
      const now = after.fields.find((candidate) => candidate.name === field.name);
      if (!now) return false;
      const rawSubmitted = values[field.name] !== undefined ? values[field.name] : field.value;
      const submitted =
        field.kind === "rating" && rawSubmitted === ""
          ? field.value
          : field.kind === "checkbox"
            ? rawSubmitted === "1"
              ? "1"
              : ""
            : rawSubmitted;
      if (field.kind === "file") {
        const upload = fileByField.get(field.name);
        const expectedExisting = [
          ...(deletions.includes(field.name) ? [] : (field.existingFiles || [])),
          ...(upload ? [upload.name.trim()] : []),
        ].sort();
        const actualExisting = [...(now.existingFiles || [])].sort();
        return (
          actualExisting.length === expectedExisting.length &&
          actualExisting.every((name, i) => name === expectedExisting[i])
        );
      }
      return matches(now.value, submitted);
    });
  if (!verified)
    throw new IliasError(
      "ILIAS has not confirmed this saved peer review. Check the peer review in ILIAS before retrying.",
      409,
    );
  return { saved: true as const };
}



export async function getPeerReviewState(
  exerciseId: string,
  unitId: string,
  peerId: string | undefined,
  demo = false,
): Promise<import("./exercise-types").PeerReviewState> {
  const { workspace, session } = await getWorkspaceContext(demo);
  loaderPage(
    workspace,
    objectUrl(workspace.instance, "exc", exerciseId),
    "Peer review",
  );
  const base: import("./exercise-types").PeerReviewState = {
    workspace,
    exerciseId,
    unitId,
    peers: [],
    form: null,
    writeAllowed: demo || liveWriteAllowed(session, "exc", exerciseId),
  };
  if (demo) {
    const { demoPeerReviewData } = await import("./exercise-demo");
    return { ...base, ...demoPeerReviewData(peerId) };
  }
  if (session?.status !== "connected") return base;
  try {
    const giving = await getPeerReviewGiving(session, exerciseId, unitId);
    const withPeers = { ...base, peers: giving.peers, sourceUrl: giving.sourceUrl };
    if (!peerId) return withPeers;
    const item = await getPeerReviewItemForm(session, exerciseId, unitId, peerId);
    return {
      ...withPeers,
      peerId,
      form: item.supported
        ? { fields: item.fields, recipient: item.recipient }
        : null,
      unsupportedReason: item.supported ? undefined : item.reason,
    };
  } catch (e) {
    workspace.error =
      e instanceof Error ? e.message : "Could not load peer reviews.";
    return base;
  }
}


