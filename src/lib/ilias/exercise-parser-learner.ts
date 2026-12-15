import { load } from "cheerio";
import { formFields } from "./html-forms";
import { cleanText as clean } from "./text";
import { literalCallArguments } from "./script-config";
import { upstreamLink } from "./links";
import { validObjectId } from "./identifiers";
import {
  deleteCommandControl,
  exerciseChainCommand,
  findStageForm,
  formScopeMatches,
  type ParsedForm,
} from "./exercise-parser";
import type {
  OwnPeerReviewStatus,
  OwnSubmissionFile,
  PeerReviewRow,
} from "./exercise-types";

/** Learner-side exercise parsers: presentation, submission, team, peer review. */

const OWN_SUBMISSION_CLASSES = [
  "ilAssignmentPresentationGUI",
  "ilExSubmissionGUI",
  "ilExSubmissionFileGUI",
];

const UPLOAD_HANDLER_CLASS = "ilRepoStandardUploadHandlerGUI";

function ownLinks(
  $: ReturnType<typeof load>,
  source: string,
  selector: string,
) {
  return $(selector)
    .toArray()
    .flatMap((node) => {
      const url = upstreamLink(
        $(node).attr("href") || $(node).attr("data-action") || "",
        source,
      );
      return url ? [url] : [];
    });
}

export function findOwnPresentationUrl(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
) {
  const $ = load(html);
  return ownLinks($, source, "a[href]").find((url) =>
    exerciseChainCommand(
      url,
      ["ilAssignmentPresentationGUI"],
      [""],
      exerciseId,
      unitId,
    ),
  );
}

type ParsedOwnPresentation = {
  submissionUrl?: string;
  teamUrl?: string;
  createTeamUrl?: string;
  deleteTeamUrl?: string;
  peerReview: OwnPeerReviewStatus | null;
  /** Team members from the presentation property; [] when ILIAS says the
   * learner has no team yet, null when no team property was offered. */
  teamMembers: string[] | null;
  submittedTitles: string[] | null;
};

/** The assignment panel offers the submission screen link only when the
 * learner may view it (a team is required for team units). Without a link,
 * the Submitted Files property still names the returned files. */
export function parseOwnPresentation(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
): ParsedOwnPresentation {
  const $ = load(html);
  const submissionUrl = ownLinks($, source, "a[href]").find((url) =>
    exerciseChainCommand(
      url,
      OWN_SUBMISSION_CLASSES,
      ["submissionscreen"],
      exerciseId,
      unitId,
    ),
  );
  const teamUrl = ownLinks($, source, "a[href]").find((url) =>
    exerciseChainCommand(
      url,
      TEAM_CLASSES,
      ["submissionscreenteam"],
      exerciseId,
      unitId,
    ),
  );
  let teamMembers: string[] | null = null;
  $(".il-item-property-name").each((_, node) => {
    if (teamMembers !== null) return;
    if (!/team[-\s]?members|teammitglieder/i.test(clean($(node).text())))
      return;
    const value = $(node).siblings(".il-item-property-value");
    const text = clean(value.text());
    if (/no team yet|not.*team|keinem team|kein team/i.test(text)) {
      teamMembers = [];
      return;
    }
    const firstSegment =
      value.html()?.split(/<br\s*\/?>/i)[0] ?? "";
    const names = clean(firstSegment.replace(/<[^>]+>/g, " "))
      .replace(/\s*(manage team|team verwalten|delete team|team löschen|team log).*$/i, "")
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean);
    teamMembers = names.slice(0, 100);
  });
  const createTeamUrl = ownLinks($, source, "a[href]").find((url) =>
    exerciseChainCommand(url, TEAM_CLASSES, ["createteam"], exerciseId, unitId),
  );
  const deleteTeamUrl = ownLinks($, source, "a[href]").find((url) =>
    exerciseChainCommand(
      url,
      TEAM_CLASSES,
      ["confirmdeleteteam"],
      exerciseId,
      unitId,
    ),
  );
  const giveUrl = ownLinks($, source, "a[href], a[data-action]").find(
    (url) =>
      exerciseChainCommand(
        url,
        PEER_REVIEW_CHAIN,
        ["editpeerreview"],
        exerciseId,
        unitId,
      ),
  );
  const peerProperty = (pattern: RegExp) => {
    let found: string | undefined;
    $(".il-item-property-name").each((_, node) => {
      if (found !== undefined) return;
      if (!pattern.test(clean($(node).text()))) return;
      found =
        clean($(node).siblings(".il-item-property-value").text()).slice(0, 300) ||
        undefined;
    });
    return found;
  };
  const peerGiven = peerProperty(/given feedback|gegebenes feedback/i);
  const peerReceived = peerProperty(/received feedbacks?|erhaltenes feedback/i);
  const peerDeadline = peerProperty(
    /feedback deadline|feedback geben bis/i,
  );
  const peerReview: OwnPeerReviewStatus | null =
    peerGiven || peerReceived || peerDeadline || giveUrl
      ? {
          ...(peerGiven ? { given: peerGiven } : {}),
          ...(peerReceived ? { received: peerReceived } : {}),
          ...(peerDeadline ? { deadline: peerDeadline } : {}),
          ...(giveUrl ? { giveUrl } : {}),
        }
      : null;
  let submittedTitles: string[] | null = null;
  $(".il-item-property-name").each((_, node) => {
    if (submittedTitles !== null) return;
    if (!/submitted files|abgegebene dateien/i.test(clean($(node).text())))
      return;
    const value = $(node).siblings(".il-item-property-value");
    const text = clean(value.text());
    if (!text || /not submitted any files|noch keine datei abgegeben/i.test(text)) {
      submittedTitles = [];
      return;
    }
    submittedTitles = value
      .html()
      ?.split(/<br\s*\/?>/i)
      .map((part) => clean(load(part).text()))
      .filter(Boolean) || text.split(/\s{2,}/).filter(Boolean);
  });
  return {
    submissionUrl,
    teamUrl,
    createTeamUrl,
    deleteTeamUrl,
    teamMembers,
    peerReview,
    submittedTitles,
  };
}

type ParsedOwnSubmissionScreen = {
  recognized: boolean;
  files: OwnSubmissionFile[];
  uploadFormUrl?: string;
  zipFormUrl?: string;
  lateWarning: boolean;
};

/** submissionScreen: delivered-files table (tpl.delivered_file_row) plus the
 * Add file toolbar link. Download links are kept only when their delivered
 * id matches the row checkbox exactly. */
export function parseOwnSubmissionScreen(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
): ParsedOwnSubmissionScreen {
  const $ = load(html);
  const uploadFormUrl = ownLinks(
    $,
    source,
    "a[href], button[data-action]",
  ).find((url) =>
    exerciseChainCommand(
      url,
      OWN_SUBMISSION_CLASSES,
      ["uploadform"],
      exerciseId,
      unitId,
    ),
  );
  const zipFormUrl = ownLinks(
    $,
    source,
    "a[href], button[data-action]",
  ).find((url) =>
    exerciseChainCommand(
      url,
      OWN_SUBMISSION_CLASSES,
      ["uploadzipform"],
      exerciseId,
      unitId,
    ),
  );
  const headers = $("table thead tr")
    .first()
    .children("th, td")
    .toArray()
    .map((th) => clean($(th).text()).toLowerCase());
  const column = (pattern: RegExp) => headers.findIndex((h) => pattern.test(h));
  const titleColumn = column(/file|datei/);
  const dateColumn = column(/date|datum/);
  const ownerColumn = column(/uploaded by|hochgeladen|owner|von/);
  const lateColumn = column(/late|verspät/);
  const files: ParsedOwnSubmissionScreen["files"] = [];
  $('input[name="delivered[]"]').each((_, node) => {
    const id = $(node).attr("value") || "";
    if (!validObjectId(id)) return;
    const row = $(node).closest("tr");
    const cells = row.children("td");
    const label =
      clean(row.find(`label[for="deli_${id}"]`).text()) ||
      clean(row.find("label").first().text());
    const cellText = (index: number) =>
      index >= 0 ? clean(cells.eq(index).text()) : "";
    const title =
      (titleColumn >= 0 ? cellText(titleColumn) : "") || label;
    if (!title) return;
    const lateCell = lateColumn >= 0 ? cells.eq(lateColumn) : null;
    const late =
      !lateCell || !lateCell.length
        ? null
        : lateCell.find(".warning").length > 0 ||
            /^(yes|ja)\b/i.test(cellText(lateColumn))
          ? true
          : /^(no|nein)\b/i.test(cellText(lateColumn))
            ? false
            : null;
    const rowDownloadUrl = row
      .find("a[href]")
      .toArray()
      .flatMap((a) => {
        const url = upstreamLink($(a).attr("href") || "", source);
        return url ? [url] : [];
      })
      .find((url) => {
        if (
          !exerciseChainCommand(
            url,
            OWN_SUBMISSION_CLASSES,
            ["download"],
            exerciseId,
            unitId,
          )
        )
          return false;
        const delivered = new URL(url).searchParams.getAll("delivered");
        return delivered.length === 1 && delivered[0] === id;
      });
    files.push({
      id,
      title,
      date: dateColumn >= 0 ? cellText(dateColumn) : "",
      late,
      owner: ownerColumn >= 0 ? cellText(ownerColumn) : "",
      downloadUrl: rowDownloadUrl,
    });
  });
  const lateWarning = $(".warning")
    .toArray()
    .some(
      (node) =>
        !$(node).closest("tr").find('input[name="delivered[]"]').length &&
        /late|verspät/i.test(clean($(node).text())),
    );
  const tableTitle = $("h1, h2, h3, .ilTableTitle")
    .toArray()
    .some((node) =>
      /submitted files|abgegebene dateien/i.test(clean($(node).text())),
    );
  return {
    recognized: files.length > 0 || !!uploadFormUrl || !!zipFormUrl || tableTitle,
    files,
    uploadFormUrl,
    zipFormUrl,
    lateWarning,
  };
}

type ParsedOwnUploadForm = {
  form: ParsedForm;
  deliverField: string;
  uploadUrl: string;
  maxFiles: number;
  maxFileSize: number;
};

const MAX_SANE_FILE_SIZE = 512 * 1024 * 1024;

/** uploadForm: the addUpload form plus the literal Dropzone init arguments
 * (upload URL, identifier parameter, limits, disabled/chunked switches). */
export function parseOwnUploadForm(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
  variant: "file" | "zip" = "file",
): ParsedOwnUploadForm | null {
  const expectedIdentifier = variant === "zip" ? "mep_id" : "filename";
  const $ = load(html);
  const initCalls = $("script")
    .toArray()
    .flatMap((script) =>
      literalCallArguments($(script).text(), [
        "il",
        "UI",
        "Input",
        "File",
        "init",
      ]),
    );
  const deliverName = (name: string) =>
    /^props\[deliver\]\[[^\]]+\](\[\])?$/.test(name);
  for (const form of $("form").toArray()) {
    const $form = $(form);
    const action = upstreamLink($form.attr("action") || "", source);
    if (
      !action ||
      !exerciseChainCommand(
        action,
        OWN_SUBMISSION_CLASSES,
        ["addupload"],
        exerciseId,
        unitId,
      )
    )
      continue;
    // The ZIP form is the same addUpload form with zip=1 pinned by ILIAS
    // (setParameterByClass in getZipUploadForm); require it for the ZIP
    // variant and its absence for the plain file variant.
    const zipParam = new URL(action).searchParams.get("zip");
    if (variant === "zip" ? zipParam !== "1" : zipParam === "1") continue;
    const candidates = $form
      .find('input[type="hidden"]')
      .toArray()
      .filter((node) => {
        const input = $(node);
        const name = input.attr("name") || "";
        return (
          deliverName(name) &&
          !input.is(":disabled") &&
          !input.closest("fieldset[disabled]").length
        );
      })
      .map((node) => $(node).attr("name")!);
    if (!candidates.length) {
      // The dynamic input lives in the preview <template>; some parsers keep
      // template contents apart from the form subtree, so retry there.
      for (const template of $form.find("template").toArray()) {
        const inner = load(`<form>${$(template).html() || ""}</form>`);
        const found = inner("input[type=hidden]")
          .toArray()
          .map((node) => inner(node).attr("name") || "")
          .find(
            (name) =>
              deliverName(name) && !inner(`input[name="${name}"]`).is(":disabled"),
          );
        if (found) candidates.push(found);
      }
    }
    if (!candidates.length) continue;
    const fields = formFields($, $form);
    if (!formScopeMatches(action, fields)) continue;
    for (const args of initCalls) {
      const [uploadHref, , identifier, , maxFiles, maxFileSize, , disabled, , chunked] =
        [
          args[1],
          args[2],
          args[3],
          args[4],
          args[5],
          args[6],
          args[7],
          args[8],
          args[9],
          args[10],
        ];
      if (
        typeof uploadHref !== "string" ||
        identifier !== expectedIdentifier ||
        disabled !== false ||
        chunked !== false ||
        typeof maxFiles !== "number" ||
        !Number.isInteger(maxFiles) ||
        maxFiles < 1 ||
        maxFiles > 10_000 ||
        typeof maxFileSize !== "number" ||
        !Number.isInteger(maxFileSize) ||
        maxFileSize < 1 ||
        maxFileSize > MAX_SANE_FILE_SIZE
      )
        continue;
      const uploadUrl = upstreamLink(uploadHref, source);
      if (
        !uploadUrl ||
        !exerciseChainCommand(
          uploadUrl,
          [UPLOAD_HANDLER_CLASS],
          ["upload"],
          exerciseId,
          unitId,
          true,
        )
      )
        continue;
      return {
        form: { action, fields },
        deliverField: candidates[0],
        uploadUrl,
        maxFiles,
        maxFileSize,
      };
    }
  }
  return null;
}

export function parseOwnDeleteForm(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
  deliveredId: string,
  stage: "confirm" | "delete",
): ParsedForm | null {
  return (
    findStageForm(html, source, exerciseId, unitId, stage, {
      classes: OWN_SUBMISSION_CLASSES,
      pinUnit: true,
      idField: "delivered[]",
      confirmCommands: ["submissionscreen", "confirmdeletedelivered"],
      deleteCommands: ["confirmdeletedelivered", "submissionscreen", ""],
      confirmWant: "confirmdeletedelivered",
      deleteWant: "deletedelivered",
    }, (ids) => ids.includes(deliveredId))?.form ?? null
  );
}

type ParsedOwnTeamPage = {
  recognized: boolean;
  members: string[];
  /** Aligned with members; user id from the row checkbox, or "" without one. */
  memberIds: string[];
};


const TEAM_CLASSES = [
  "ilAssignmentPresentationGUI",
  "ilExSubmissionGUI",
  "ilExSubmissionTeamGUI",
];


/** The learner's team page (submissionScreenTeam): the assignment team's
 * member table. Member names come from the name cell of each row, without
 * access-warning text. Join/leave/create actions on this page are never
 * followed — they stay in ILIAS. */
export function parseOwnTeamPage(
  html: string,
  url: string,
  exerciseId: string,
  unitId: string,
): ParsedOwnTeamPage {
  if (
    !exerciseChainCommand(url, TEAM_CLASSES, ["submissionscreenteam"], exerciseId, unitId)
  )
    return { recognized: false, members: [], memberIds: [] };
  const $ = load(html);
  const members: string[] = [];
  const memberIds: string[] = [];
  $("table tbody tr, table > tr").each((_, row) => {
    const cells = $(row).children("td");
    if (!cells.length) return;
    const nameCell = cells.length > 1 ? cells.eq(1) : cells.eq(0);
    const clone = nameCell.clone();
    clone.find(".smallred, [class*='access'], .warning").remove();
    const name = clean(clone.text()).slice(0, 300);
    if (name && !members.includes(name)) {
      members.push(name);
      memberIds.push(
        $(row).find('input[name="id[]"]').first().attr("value") || "",
      );
    }
  });
  const recognized =
    members.length > 0 ||
    /team/i.test(clean($("h1, h2, .ilTableTitle").first().text()));
  return {
    recognized,
    members: members.slice(0, 100),
    memberIds: memberIds.slice(0, 100),
  };
}

const PEER_REVIEW_CHAIN = [
  "ilAssignmentPresentationGUI",
  "ilExSubmissionGUI",
  "ilExPeerReviewGUI",
];


/** Tutor peer-review overview link from the assignment (editor) table. */
export function findPeerReviewOverviewUrl(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
): string | undefined {
  const $ = load(html);
  return ownLinks($, source, "a[href]").find(
    (url) =>
      exerciseChainCommand(
        url,
        ["ilExAssignmentEditorGUI", "ilExPeerReviewGUI"],
        ["showpeerreviewoverview"],
        exerciseId,
        unitId,
      ) ||
      exerciseChainCommand(
        url,
        ["ilExerciseManagementGUI", "ilExPeerReviewGUI"],
        ["showpeerreviewoverview"],
        exerciseId,
        unitId,
      ),
  );
}


/** Peer-review overview table: recipient | giver | status ("valid" or empty). */
export function parsePeerReviewOverview(
  html: string,
  url: string,
  exerciseId: string,
  unitId: string,
): { recognized: boolean; rows: PeerReviewRow[] } {
  const chained =
    exerciseChainCommand(
      url,
      ["ilExAssignmentEditorGUI", "ilExPeerReviewGUI"],
      ["showpeerreviewoverview"],
      exerciseId,
      unitId,
    ) ||
    exerciseChainCommand(
      url,
      ["ilExerciseManagementGUI", "ilExPeerReviewGUI"],
      ["showpeerreviewoverview"],
      exerciseId,
      unitId,
    );
  if (!chained) return { recognized: false, rows: [] };
  const $ = load(html);
  const rows: PeerReviewRow[] = [];
  $("table tbody tr").each((_, row) => {
    const cells = $(row).children("td");
    if (cells.length < 3) return;
    const recipient = clean(cells.eq(0).text()).slice(0, 300);
    const giver = clean(cells.eq(1).text()).slice(0, 300);
    if (!recipient || !giver) return;
    const status = clean(cells.eq(2).text());
    rows.push({
      recipient,
      giver,
      valid: /^(valid|gültig)$/i.test(status),
    });
  });
  return { recognized: rows.length > 0, rows: rows.slice(0, 500) };
}

export type PeerReviewPeerItem = {
  peerId: string;
  title: string;
  valid: boolean | null;
  lastUpdate: string;
  editUrl: string;
};


/**
 * The give-feedback panel (editPeerReview): one item per assigned peer with
 * an Edit link. Peers are only accepted from validated editPeerReviewItem
 * links for this unit.
 */
export function parsePeerReviewPeers(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
): PeerReviewPeerItem[] {
  const $ = load(html);
  const peers: PeerReviewPeerItem[] = [];
  const seen = new Set<string>();
  $(".il-item").each((_, el) => {
    const row = $(el);
    const link = row
      .find("a[href]")
      .toArray()
      .flatMap((a) => {
        const url = upstreamLink($(a).attr("href") || "", source);
        return url ? [url] : [];
      })
      .find(
        (url) =>
          exerciseChainCommand(
            url,
            PEER_REVIEW_CHAIN,
            ["editpeerreviewitem"],
            exerciseId,
            unitId,
          ),
      );
    if (!link) return;
    const peerId = new URL(link).searchParams.get("peer_id") || "";
    if (!validObjectId(peerId) || seen.has(peerId)) return;
    seen.add(peerId);
    const properties = new Map<string, string>();
    row.find(".il-item-property-name").each((_, node) => {
      properties.set(
        clean($(node).text()).toLowerCase(),
        clean($(node).next(".il-item-property-value").text()),
      );
    });
    const validText = [...properties.entries()].find(([name]) =>
      /valid|gültig/i.test(name),
    )?.[1];
    const lastUpdate =
      [...properties.entries()].find(([name]) =>
        /last update|zuletzt|aktualisiert/i.test(name),
      )?.[1] || "";
    peers.push({
      peerId,
      title: clean(row.find(".il-item-title").first().text()).slice(0, 300),
      valid: validText
        ? /^(yes|ja|valid|gültig)$/i.test(validText)
          ? true
          : /^(no|nein)$/i.test(validText)
            ? false
            : null
        : null,
      lastUpdate: lastUpdate.slice(0, 200),
      editUrl: link,
    });
  });
  return peers.slice(0, 100);
}


type ParsedPeerReviewItemForm = {
  supported: boolean;
  reason?: string;
  form: ParsedForm | null;
  fields: import("./exercise-types").PeerReviewField[];
  recipient?: string;
  /** Validated updateCritAjax endpoint from the page's setAjax init. */
  ratingAjaxUrl?: string;
};


/**
 * Strict recognition of the per-peer criteria form (updatePeerReview).
 * Text, select, and checkbox criteria are supported; rating widgets
 * (saved per-criterion via AJAX in ILIAS), file criteria, and any other
 * editable control make the form unsupported — submission then fails
 * closed with the ILIAS handoff instead of guessing.
 */
export function parsePeerReviewItemForm(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
  peerId: string,
): ParsedPeerReviewItemForm {
  const unsupported = (reason: string): ParsedPeerReviewItemForm => ({
    supported: false,
    reason,
    form: null,
    fields: [],
  });
  const $ = load(html);
  for (const formEl of $("form").toArray()) {
    const form = $(formEl);
    const action = upstreamLink(form.attr("action") || "", source);
    if (
      !action ||
      !exerciseChainCommand(
        action,
        PEER_REVIEW_CHAIN,
        ["updatepeerreview"],
        exerciseId,
        unitId,
      )
    )
      continue;
    if (new URL(action).searchParams.get("peer_id") !== peerId) continue;
    const command = deleteCommandControl($, form, "updatepeerreview");
    if (!command) continue;
    // File criteria are supported (multipart); unknown file inputs fail
    // closed in the group loop below via badControl.
    const scopeFields = formFields($, form);
    if (!formScopeMatches(action, scopeFields)) continue;
    const fields: import("./exercise-types").PeerReviewField[] = [];
    let recipient: string | undefined;
    let badControl = false;
    form.find(".form-group").each((_, group) => {
      const row = $(group);
      const label =
        clean(row.find(".control-label, label").first().text()) || "Criterion";
      const widget = row.find(".crit_widget").first();
      if (widget.length) {
        const critId = widget.attr("data-crit-id") || "";
        const optionValues = [
          ...new Set(
            [...(row.html() || "").matchAll(/saveCrit\([^,]*,\s*\d+,\s*'[^']*',\s*(\d+)\s*\)/g)].map(
              (match) => match[1],
            ),
          ),
        ].sort((a, b) => Number(a) - Number(b));
        const stars = widget.find("ul.il-rating-stars").first();
        const onCount = stars.find(
          'img.ilRatingIcon[src*="icon_rate_on"]',
        ).length;
        if (!critId || !optionValues.length || !stars.length) {
          badControl = true;
          return;
        }
        fields.push({
          name: `prccc_rating_${critId}`,
          label,
          kind: "rating",
          value: onCount ? String(onCount) : "",
          options: optionValues.map((value) => ({ value, label: value })),
          critId,
        });
        return;
      }
      const fileInput = row.find("input[type='file'][name]").first();
      if (fileInput.length) {
        const fileName = fileInput.attr("name") || "";
        if (!/^prccc_file_\d+$/.test(fileName)) {
          badControl = true;
          return;
        }
        const existingFiles = (
          row.find(".subtitle").first().html() || ""
        )
          .split(/<br\s*\/?>/i)
          .map((part) => clean(part.replace(/<[^>]+>/g, " ")))
          .filter(Boolean)
          .slice(0, 20);
        const deleteField = row
          .find(`input[type='checkbox'][name="${fileName}_delete"]`)
          .first()
          .attr("name");
        fields.push({
          name: fileName,
          label,
          kind: "file",
          value: existingFiles.join(", "),
          existingFiles,
          ...(deleteField ? { deleteField } : {}),
        });
        return;
      }
      const textarea = row.find("textarea[name]").first();
      const select = row.find("select[name]").first();
      const checkbox = row.find("input[type='checkbox'][name]").first();
      const textInput = row.find("input[type='text'][name]").first();
      const control = textarea.length
        ? textarea
        : select.length
          ? select
          : checkbox.length
            ? checkbox
            : textInput;
      if (!control.length) {
        if (!recipient && /recipient|empfänger/i.test(label))
          recipient =
            clean(row.find(".form-control-static, .ilFormValue, div").last().text()).slice(0, 300) ||
            undefined;
        return;
      }
      const name = control.attr("name") || "";
      if (!/^prccc_(text|bool)_\d+$/.test(name)) {
        badControl = true;
        return;
      }
      if (textarea.length)
        fields.push({
          name,
          label,
          kind: "text",
          value: String(textarea.val() || "").slice(0, 20000),
          required: textarea.is("[required]"),
        });
      else if (select.length) {
        const options = select
          .find("option")
          .toArray()
          .map((node) => ({
            value: $(node).attr("value") ?? clean($(node).text()),
            label: clean($(node).text()),
          }));
        fields.push({
          name,
          label,
          kind: "select",
          value: String(select.val() || ""),
          options,
          required: select.is("[required]"),
        });
      } else if (checkbox.length)
        fields.push({
          name,
          label,
          kind: "checkbox",
          value: checkbox.is(":checked") ? "1" : "",
          required: checkbox.is("[required]"),
        });
      else
        fields.push({
          name,
          label,
          kind: "text",
          value: String(textInput.val() || "").slice(0, 20000),
          required: textInput.is("[required]"),
        });
    });
    // Any editable control outside the criteria groups fails closed.
    const known = new Set(fields.map((field) => field.name));
    for (const field of fields)
      if (field.deleteField) known.add(field.deleteField);
    const stray = form
      .find(
        "textarea[name], select[name], input[type='text'][name], input[type='checkbox'][name], input[type='radio'][name], input[type='file'][name]",
      )
      .toArray()
      .some((node) => {
        const name = $(node).attr("name") || "";
        return !known.has(name) && !$(node).is(":disabled");
      });
    if (badControl || stray)
      return unsupported(
        "This peer review form includes criteria types Achilias cannot submit safely yet. Give feedback in ILIAS.",
      );
    if (!fields.length) continue;
    let ratingAjaxUrl: string | undefined;
    if (fields.some((field) => field.kind === "rating")) {
      const ajaxCalls = $("script")
        .toArray()
        .flatMap((script) =>
          literalCallArguments($(script).text(), ["il", "ExcPeerReview", "setAjax"]),
        );
      const candidate = ajaxCalls
        .map((args) => (typeof args[0] === "string" ? args[0] : ""))
        .flatMap((href) => {
          const resolved = href ? upstreamLink(href, source) : undefined;
          return resolved ? [resolved] : [];
        })
        .find((candidateUrl) =>
          exerciseChainCommand(
            candidateUrl,
            ["ilExPeerReviewGUI"],
            ["updatecritajax"],
            exerciseId,
            unitId,
            true,
          ),
        );
      if (!candidate)
        return unsupported(
          "This peer review includes rating criteria but ILIAS did not offer a recognised rating endpoint. Give feedback in ILIAS.",
        );
      ratingAjaxUrl = candidate;
    }
    return {
      supported: true,
      form: { action, fields: scopeFields, command },
      fields,
      recipient,
      ratingAjaxUrl,
    };
  }
  return unsupported(
    "ILIAS did not offer a recognised peer-review form here. Give feedback in ILIAS.",
  );
}

type ParsedTeamRemoveForm = {
  form: ParsedForm;
  /** Every id[] value rendered in the form (one member, or all for delete-team). */
  memberIdsInForm: string[];
};


/**
 * Recognise one stage of team-member removal: the team table form
 * (cmd[confirmRemoveTeamMember] with id[] checkboxes) or the confirmation
 * form (cmd[removeTeamMember] with hidden id[] items). Also used for
 * whole-team deletion, where the confirmation carries every member id.
 */
export function parseTeamRemoveForm(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
  stage: "confirm" | "delete",
): ParsedTeamRemoveForm | null {
  return findStageForm(html, source, exerciseId, unitId, stage, {
    classes: TEAM_CLASSES,
    pinUnit: true,
    idField: "id[]",
    confirmCommands: ["submissionscreenteam", "confirmremoveteammember"],
    deleteCommands: [
      "confirmremoveteammember",
      "removeteammember",
      "submissionscreenteam",
      "",
    ],
    confirmWant: "confirmremoveteammember",
    deleteWant: "removeteammember",
  }, (ids) => ids.length > 0);
}

const TEAM_AUTOCOMPLETE_CLASSES = [...TEAM_CLASSES, "ilRepositorySearchGUI"];


/**
 * Find the toolbar autocomplete endpoint rendered on the team page
 * (data-source attribute or JS init string), validated to this unit's
 * repository-search chain.
 */
export function findTeamAutocompleteUrl(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
): string | undefined {
  const $ = load(html);
  const candidates: string[] = [];
  $("[data-source]").each((_, el) => {
    const value = $(el).attr("data-source") || "";
    if (value.toLowerCase().includes("douserautocomplete")) candidates.push(value);
  });
  $("script").each((_, el) => {
    for (const match of $(el).text().matchAll(/['"]([^'"]*douserautocomplete[^'"]*)['"]/gi))
      candidates.push(match[1]);
  });
  for (const candidate of candidates) {
    const url = upstreamLink(candidate, source);
    if (
      url &&
      exerciseChainCommand(
        url,
        ["ilRepositorySearchGUI"],
        ["douserautocomplete"],
        exerciseId,
        unitId,
        true,
      )
    )
      return url;
  }
  return undefined;
}


/**
 * Recognise the team page's add-member toolbar form (user_login input +
 * addUserFromAutoComplete submit) on the repository-search controller
 * chain for this unit.
 */
export function parseTeamAddForm(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
): ParsedForm | null {
  const $ = load(html);
  for (const formEl of $("form").toArray()) {
    const form = $(formEl);
    if (!form.find("input[name='user_login']").length) continue;
    const action = upstreamLink(form.attr("action") || "", source);
    if (
      !action ||
      !exerciseChainCommand(
        action,
        TEAM_AUTOCOMPLETE_CLASSES,
        ["", "submissionscreenteam", "adduserfromautocomplete"],
        exerciseId,
        unitId,
      )
    )
      continue;
    const command = deleteCommandControl($, form, "adduserfromautocomplete");
    if (!command) continue;
    return { action, fields: formFields($, form), command };
  }
  return null;
}
