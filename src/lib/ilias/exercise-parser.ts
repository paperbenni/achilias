import { createHash } from "node:crypto";
import { load } from "cheerio";
import { formFields } from "./html-forms";
export { formFields } from "./html-forms";
import {
  literalCallArguments,
  scriptStringProperties,
} from "./script-config";
import { cleanText as clean } from "./text";
import { upstreamLink } from "./links";
import { validObjectId } from "./identifiers";
import { sanitizeIliasHtml } from "./html";
import type {
  AssessmentStatus,
  ExerciseUnit,
  OwnPeerReviewStatus,
  OwnSubmissionFile,
  PeerReviewRow,
  Submission,
  UnitSettings,
} from "./exercise-types";
export type { OwnPeerReviewStatus, PeerReviewRow };

/** The table column holding the submission date, in English or German UIs. */
const submissionDateColumn =
  /submission.*date|abgabe|abgegeben|eingereicht|date.*submission/;

export function exerciseVersion(value: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex")
    .slice(0, 24);
}
export function exerciseCommand(
  url: string,
  classes: string[],
  commands: string[],
  exerciseId: string,
  unitId?: string,
  memberId?: string,
) {
  const u = new URL(url);
  const routing = [
    "ref_id",
    "ass_id",
    "member_id",
    "cmdClass",
    "cmd",
    "cmdNode",
    "baseClass",
  ];
  const seen = new Set<string>();
  for (const key of u.searchParams.keys()) {
    const base = key.toLowerCase().replace(/[ .]/g, "_").replace(/\[.*$/, "");
    if (!routing.some((name) => name.toLowerCase() === base)) continue;
    if (seen.has(base) || key.includes("[") || /[\x00-\x1f]/.test(key))
      return false;
    seen.add(base);
  }
  return (
    u.pathname.endsWith("/ilias.php") &&
    u.searchParams.get("ref_id") === exerciseId &&
    classes.includes((u.searchParams.get("cmdClass") || "").toLowerCase()) &&
    commands.includes((u.searchParams.get("cmd") || "").toLowerCase()) &&
    (!unitId || u.searchParams.get("ass_id") === unitId) &&
    (!memberId || u.searchParams.get("member_id") === memberId)
  );
}
export function exerciseControls(
  html: string,
  source: string,
  exerciseId: string,
) {
  const $ = load(html);
  const links = $(
    "#ilTab a[href], .il-tabs a[href], #ilSubTab a[href], .ilToolbar a[href], .ilToolbar button[data-action]",
  )
    .toArray()
    .flatMap((node) => {
      const url = upstreamLink(
        $(node).attr("href") || $(node).attr("data-action") || "",
        source,
      );
      return url ? [url] : [];
    });
  const editorUrl = links.find((url) =>
    exerciseCommand(
      url,
      ["ilexassignmenteditorgui"],
      ["listassignments"],
      exerciseId,
    ),
  );
  const membersUrl = links.find((url) =>
    exerciseCommand(url, ["ilexercisemanagementgui"], ["members"], exerciseId),
  );
  return { editorUrl, membersUrl };
}
export function parseExerciseUnits(
  html: string,
  source: string,
  exerciseId: string,
): ExerciseUnit[] {
  const $ = load(html);
  const units = new Map<string, ExerciseUnit>();
  $('table[id*="excass"] tbody tr, table[id*="excass"] > tr').each((_, row) => {
    const cells = $(row).children("td");
    const id = $(row).find('input[name="id[]"]').val();
    if (typeof id !== "string" || !validObjectId(id)) return;
    const editUrl = $(row)
      .find("a[href]")
      .toArray()
      .map((a) => upstreamLink($(a).attr("href")!, source))
      .find(
        (url) =>
          url &&
          exerciseCommand(
            url,
            ["ilexassignmenteditorgui"],
            ["editassignment"],
            exerciseId,
            id,
          ),
      );
    if (!editUrl || cells.length < 9) return;
    units.set(id, {
      id,
      title: clean(cells.eq(1).text()),
      type: clean(cells.eq(2).text()),
      start: clean(cells.eq(4).text()),
      deadline: clean(cells.eq(5).text()),
      mandatory: clean(cells.eq(6).text()),
      instructions: sanitizeIliasHtml(cells.eq(8).html() || "", source),
      sourceUrl: editUrl,
      editUrl,
    });
  });
  $(".il-item").each((_, row) => {
    const link = $(row).find(".il-item-title a[href]").first();
    const url = upstreamLink(link.attr("href") || "", source);
    const id = url && new URL(url).searchParams.get("ass_id");
    if (
      !url ||
      !id ||
      !validObjectId(id) ||
      new URL(url).searchParams.get("ref_id") !== exerciseId ||
      units.has(id)
    )
      return;
    const properties = $(row)
      .find(".il-item-property-name")
      .toArray()
      .map((name) => ({
        name: clean($(name).text()),
        value: clean($(name).siblings(".il-item-property-value").text()),
      }));
    const property = (pattern: RegExp) =>
      properties.find((p) => pattern.test(p.name))?.value || "";
    units.set(id, {
      id,
      title: clean(link.text()),
      type: property(/type|typ|art/i),
      start: "",
      deadline: property(/deadline|abgabe|termin|frist/i),
      mandatory: property(/requirement|pflicht|verpflicht/i),
      instructions: "",
      sourceUrl: url,
    });
  });
  $('select[name="ass_id"] option').each((_, option) => {
    const id = $(option).attr("value") || "";
    if (validObjectId(id) && !units.has(id))
      units.set(id, {
        id,
        title: clean($(option).text()),
        type: "",
        start: "",
        deadline: "",
        mandatory: "",
        instructions: "",
        sourceUrl: source,
      });
  });
  // A single-unit exercise has no unit selector. Its authorized grading form
  // still identifies the current unit, even when the learner overview hides it.
  const gradingTable = $('table[id*="exc_mem"]').first();
  const gradingAction = upstreamLink(
    gradingTable.closest("form").attr("action") || "",
    source,
  );
  if (
    gradingAction &&
    exerciseCommand(
      gradingAction,
      ["ilexercisemanagementgui", "ilparticipantsperassignmenttablegui"],
      ["savestatusall"],
      exerciseId,
    )
  ) {
    const id = new URL(gradingAction).searchParams.get("ass_id") || "";
    if (validObjectId(id) && !units.has(id))
      units.set(id, {
        id,
        title: `Exercise unit ${id}`,
        type: "",
        start: "",
        deadline: "",
        mandatory: "",
        instructions: "",
        sourceUrl: source,
      });
  }
  return [...units.values()];
}
export type ParsedForm = {
  action: string;
  fields: [string, string][];
  command?: [string, string];
};
/** Hidden routing controls must agree with the independently verified action URL. */
export function formScopeMatches(action: string, fields: [string, string][]) {
  const query = new URL(action).searchParams;
  const routing = new Set([
    "ref_id",
    "ass_id",
    "member_id",
    "part_id",
    "cmdclass",
    "cmdnode",
    "baseclass",
  ]);
  const seen = new Set<string>();
  for (const [name, value] of fields) {
    const key = name.toLowerCase().replace(/[ .]/g, "_").replace(/\[.*$/, "");
    if (!routing.has(key)) continue;
    const queryKey = [...query.keys()].find((k) => k.toLowerCase() === key);
    if (
      name.includes("[") ||
      /[\x00-\x1f]/.test(name) ||
      seen.has(key) ||
      !queryKey ||
      query.get(queryKey) !== value
    )
      return false;
    seen.add(key);
  }
  return true;
}
export function parseGrading(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
) {
  const $ = load(html);
  const table = $('table[id*="exc_mem"]').first();
  const form = table.closest("form");
  const action = upstreamLink(form.attr("action") || "", source);
  const fields = form.length ? formFields($, form) : [];
  const command = form
    .find('button[name="cmd[saveStatusAll]"], input[name="cmd[saveStatusAll]"]')
    .filter(
      (_, node) =>
        !$(node).is(":disabled") &&
        !$(node).closest("fieldset[disabled]").length,
    )
    .first();
  const allowed =
    action &&
    command.length > 0 &&
    formScopeMatches(action, fields) &&
    exerciseCommand(
      action,
      ["ilexercisemanagementgui", "ilparticipantsperassignmenttablegui"],
      ["savestatusall", "", "members"],
      exerciseId,
      unitId,
    );
  const headers = table
    .find("thead tr")
    .first()
    .children("th, td")
    .toArray()
    .map((th) => clean($(th).text()).toLowerCase());
  const column = (pattern: RegExp) =>
    headers.findIndex((label) => pattern.test(label));
  // Standard ILIAS roundtrip modals keep their URLs in JSON initialization code,
  // outside the table; they are not always present on the trigger button.
  const modalFeedbackUrls = $("script")
    .filter((_, script) => !$(script).closest("table, .ilc_Paragraph").length)
    .toArray()
    .flatMap((script) =>
      scriptStringProperties($(script).text(), "ajaxRenderUrl"),
    )
    .flatMap((href) => {
      const url = upstreamLink(href, source);
      return url ? [url] : [];
    });
  const submissions: Submission[] = [];
  table.find("tbody tr").each((_, row) => {
    const r = $(row);
    const id = r.find('input[name="listed_part_ids[]"]').attr("value") || "";
    if (!validObjectId(id)) return;
    const cells = r.children("td");
    const cellText = (pattern: RegExp) => {
      const index = column(pattern);
      return index >= 0 ? clean(cells.eq(index).text()) : "";
    };
    const team = headers.some((h) => /^team(?:$|\s)/i.test(h));
    let name =
      cellText(/^(name|team|teilnehm|participant)/) || `Participant ${id}`;
    // Team rows render one member per line/block in the name (or dedicated
    // team-members) cell; the trailing "(teamId)" info follows them.
    let members: string[] | undefined;
    if (team) {
      const membersColumn = column(
        /^team[-\s]?members|teammitglieder|^(members|mitglieder)$/i,
      );
      const nameColumn = column(/^(name|team|teilnehm|participant)/);
      const sourceColumn =
        membersColumn >= 0 && membersColumn !== nameColumn
          ? membersColumn
          : nameColumn;
      if (sourceColumn >= 0) {
        const cell = cells.eq(sourceColumn).clone();
        cell.find("a, button, svg, input, .smallred").remove();
        const parts = (cell.html() || "")
          .split(/<br\s*\/?>|<\/div\s*>/i)
          .map((part) =>
            clean(part.replace(/<[^>]+>/g, " "))
              .replace(/\s*\(\d+\)\s*$/, "")
              .trim(),
          )
          .filter(
            (part, index, all) =>
              !!part &&
              !/^\(\d+\)$/.test(part) &&
              all.indexOf(part) === index,
          );
        if (parts.length)
          members = parts.slice(0, 50);
      }
      if (members?.length) name = members.join(", ");
    }
    const statusControl = r.find(`select[name="status[${id}]"]`);
    const status = statusControl.val();
    const mark = r.find(`input[name="mark[${id}]"]`);
    const notice = r.find(`input[name="notice[${id}]"]`);
    // Never accept links from a participant's free-text feedback as action controls.
    const actions = cells.last();
    const actionLinks = actions
      .find("a[href], button[data-action]")
      .toArray()
      .flatMap((a) => {
        const url = upstreamLink(
          $(a).attr("href") || $(a).attr("data-action") || "",
          source,
        );
        return url ? [url] : [];
      });
    const downloadUrl = actionLinks.find((url) =>
      exerciseCommand(
        url,
        ["ilexsubmissionfilegui"],
        ["downloadreturned"],
        exerciseId,
        unitId,
        id,
      ),
    );
    const feedbackUrl = [...actionLinks, ...modalFeedbackUrls].find((url) =>
      exerciseCommand(
        url,
        ["ilexercisesubmissionfeedbackgui"],
        ["showfeedbackform"],
        exerciseId,
        unitId,
        id,
      ),
    );
    const rowFeedback = r.find(`[id="excasscomm_${unitId}_${id}_snip"]`);
    const entry: Submission = {
      id,
      name,
      login: cellText(/^login|benutzername/),
      team,
      submitted:
        column(submissionDateColumn) < 0
          ? null
          : cellText(submissionDateColumn),
      late:
        column(submissionDateColumn) < 0
          ? null
          : cells
              .eq(column(submissionDateColumn))
              .find(".warning").length > 0,
      status: ["notgraded", "passed", "failed"].includes(String(status))
        ? (status as AssessmentStatus)
        : null,
      mark:
        mark.length &&
        !mark.is(":disabled") &&
        !mark.closest("fieldset[disabled]").length
          ? String(mark.val() || "")
          : null,
      notice:
        notice.length &&
        !notice.is(":disabled") &&
        !notice.closest("fieldset[disabled]").length
          ? String(notice.val() || "")
          : null,
      feedback: rowFeedback.length ? clean(rowFeedback.text()) : null,
      ...(members?.length ? { members } : {}),
      downloadUrl,
      feedbackUrl,
      originalUrl: source,
      canAssess:
        !!allowed &&
        ["notgraded", "passed", "failed"].includes(String(status)) &&
        statusControl.length > 0 &&
        !statusControl.is(":disabled") &&
        !statusControl.closest("fieldset[disabled]").length,
      version: "",
    };
    entry.version = exerciseVersion([
      entry.id,
      entry.name,
      entry.status,
      entry.mark,
      entry.notice,
    ]);
    submissions.push(entry);
  });
  const possibleRows = table
    .find("tbody tr")
    .filter((_, row) => $(row).children("td").length >= 3).length;
  return {
    submissions,
    recognized:
      table.length > 0 && (submissions.length > 0 || possibleRows === 0),
    hasMore:
      table
        .closest(".ilTableOuter")
        .find(".ilTableNav, .il-viewcontrol-pagination").length > 0 ||
      $('[name*="exc_mem_trows"]').length > 0 ||
      possibleRows > submissions.length,
    form: allowed
      ? {
          action: action!,
          fields,
          command: command.length
            ? (["cmd[saveStatusAll]", command.attr("value") || "1"] as [
                string,
                string,
              ])
            : undefined,
        }
      : null,
  };
}
export function parseUnitForm(
  html: string,
  source: string,
  exerciseId: string,
  creating = false,
  expectedUnitId?: string,
) {
  const $ = load(html);
  const form = $('input[name="title"]')
    .closest("form")
    .filter(
      (_, node) => $(node).find('textarea[name="instruction"]').length > 0,
    )
    .first();
  const action = upstreamLink(form.attr("action") || "", source);
  const fields = form.length ? formFields($, form) : [];
  const commandName = creating ? "saveAssignment" : "updateAssignment";
  const submit = form.find(`[name="cmd[${commandName}]"]`).first();
  if (
    !action ||
    !exerciseCommand(
      action,
      ["ilexassignmenteditorgui"],
      ["", "editassignment", "addassignment", commandName.toLowerCase()],
      exerciseId,
      creating ? undefined : expectedUnitId,
    ) ||
    !formScopeMatches(action, fields) ||
    submit.is(":disabled") ||
    !submit.length
  )
    return null;
  const values = new URLSearchParams(fields);
  const deadlineMode = values.get("deadline_mode") || "unsupported";
  const instruction = String(form.find('[name="instruction"]').val() || "");
  const settings: UnitSettings = {
    title: values.get("title") || "",
    instruction,
    instructionText: load(
      instruction.replace(/<\/(?:p|div|li)>|<br\s*\/?>/gi, "\n"),
    )
      .text()
      .trim(),
    start: values.get("start_time") || "",
    deadlineMode,
    deadline: values.get("deadline") || "",
    lateDeadline: values.get("deadline2") || "",
    mandatory: values.has("mandatory"),
    version: "",
    canEdit: ["-1", "0"].includes(deadlineMode),
  };
  const disabledSchedule =
    form.find('[name="deadline_mode"]:disabled, [name="deadline"]:disabled')
      .length > 0;
  const protectedSettings =
    !form.find('input[name="mandatory"]').length ||
    form.find(
      '[name="mandatory"]:disabled, [name="title"]:disabled, [name="instruction"]:disabled',
    ).length > 0;
  if (
    disabledSchedule ||
    protectedSettings ||
    !["-1", "0"].includes(deadlineMode)
  ) {
    settings.canEdit = false;
    settings.limitation =
      "Relative or individual deadlines and locked or protected settings need the original ILIAS editor. Existing settings are kept without simplifying them.";
  }
  settings.version = exerciseVersion(settings);
  return {
    settings,
    form: {
      action,
      fields,
      command: [submit.attr("name")!, submit.attr("value") || "1"] as [
        string,
        string,
      ],
    },
  };
}
export function parseCreateLink(
  html: string,
  source: string,
  exerciseId: string,
) {
  const $ = load(html);
  const form = $('select[name="type"] option[value="1"]').closest("form");
  const action = upstreamLink(form.attr("action") || "", source);
  if (
    !action ||
    !exerciseCommand(
      action,
      ["ilexassignmenteditorgui"],
      ["addassignment", "listassignments", ""],
      exerciseId,
    )
  )
    return undefined;
  const url = new URL(action);
  url.searchParams.set("cmd", "addAssignment");
  url.searchParams.set("type", "1");
  return url.href;
}

const OWN_SUBMISSION_CLASSES = [
  "ilAssignmentPresentationGUI",
  "ilExSubmissionGUI",
  "ilExSubmissionFileGUI",
];
const UPLOAD_HANDLER_CLASS = "ilRepoStandardUploadHandlerGUI";
/**
 * Chain-aware variant of exerciseCommand for the learner submission flow.
 * ILIAS 10 encodes a controller chain as one cmdClass (the last class) plus
 * an opaque cmdNode CID path (ilCtrl::getTargetUrl), so multi-class chains
 * are pinned by last class + a present cmdNode. The repeated-cmdClass
 * encoding is also accepted and then compared exactly. With endsWith, the
 * given classes are a suffix (the upload handler URL). Duplicate routing
 * parameters, bracketed names and control characters are rejected either way.
 */
export function exerciseChainCommand(
  url: string,
  classes: string[],
  commands: string[],
  exerciseId: string,
  unitId?: string,
  endsWith = false,
) {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const singles = ["ref_id", "ass_id", "member_id", "cmd", "baseclass", "cmdnode"];
  const seenSingles = new Set<string>();
  for (const key of u.searchParams.keys()) {
    const base = key.toLowerCase().replace(/[ .]/g, "_").replace(/\[.*$/, "");
    if (base === "cmdclass") {
      if (key.includes("[") || /[\x00-\x1f]/.test(key)) return false;
      continue;
    }
    if (!singles.includes(base)) continue;
    if (seenSingles.has(base) || key.includes("[") || /[\x00-\x1f]/.test(key))
      return false;
    seenSingles.add(base);
  }
  if (!u.pathname.endsWith("/ilias.php")) return false;
  if (u.searchParams.get("ref_id") !== exerciseId) return false;
  if (unitId && u.searchParams.get("ass_id") !== unitId) return false;
  if (!commands.includes((u.searchParams.get("cmd") || "").toLowerCase()))
    return false;
  const chain = u.searchParams
    .getAll("cmdClass")
    .map((value) => value.trim().toLowerCase());
  if (
    chain.length === 0 ||
    chain.some((value) => !/^[a-z0-9_\\]+$/.test(value))
  )
    return false;
  const want = classes.map((value) => value.toLowerCase());
  if (chain.length > 1) {
    const expected = endsWith ? chain.slice(-want.length) : chain;
    return (
      expected.length === want.length &&
      expected.every((value, index) => value === want[index])
    );
  }
  if (chain[0] !== want[want.length - 1]) return false;
  if (!endsWith && want.length > 1) {
    const node = u.searchParams.get("cmdNode") || "";
    if (!/^[A-Za-z0-9:_-]+$/.test(node)) return false;
  }
  return true;
}
function ownLinks(
  $: ReturnType<typeof load>,
  html: string,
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
  void html;
}
export function findOwnPresentationUrl(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
) {
  const $ = load(html);
  return ownLinks($, html, source, "a[href]").find((url) =>
    exerciseChainCommand(
      url,
      ["ilAssignmentPresentationGUI"],
      [""],
      exerciseId,
      unitId,
    ),
  );
}
export type ParsedOwnPresentation = {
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
  const submissionUrl = ownLinks($, html, source, "a[href]").find((url) =>
    exerciseChainCommand(
      url,
      OWN_SUBMISSION_CLASSES,
      ["submissionscreen"],
      exerciseId,
      unitId,
    ),
  );
  const teamUrl = ownLinks($, html, source, "a[href]").find((url) =>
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
  const createTeamUrl = ownLinks($, html, source, "a[href]").find((url) =>
    exerciseChainCommand(url, TEAM_CLASSES, ["createteam"], exerciseId, unitId),
  );
  const deleteTeamUrl = ownLinks($, html, source, "a[href]").find((url) =>
    exerciseChainCommand(
      url,
      TEAM_CLASSES,
      ["confirmdeleteteam"],
      exerciseId,
      unitId,
    ),
  );
  const giveUrl = ownLinks($, html, source, "a[href], a[data-action]").find(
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
export type ParsedOwnSubmissionScreen = {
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
    html,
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
    html,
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
export type ParsedOwnUploadForm = {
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
function deleteCommandControl(
  $: ReturnType<typeof load>,
  form: ReturnType<ReturnType<typeof load>>,
  want: string,
): [string, string] | undefined {
  let found: [string, string] | undefined;
  form
    .find("input[type='submit'], button[type='submit'], button:not([type])")
    .each((_, node) => {
      if (found) return;
      const name = $(node).attr("name") || "";
      const value =
        $(node).attr("value") ?? clean($(node).text());
      const lowered = name.toLowerCase();
      if (
        lowered === `cmd[${want}]` ||
        lowered === want ||
        (lowered === "cmd" && value.toLowerCase() === want)
      )
        found = [name, value];
    });
  return found;
}

/**
 * Recognise one stage of ILIAS' two-step delivered-file deletion:
 * the submission-screen table form (stage "confirm", multi-command
 * cmd[confirmDeleteDelivered]) or the confirmation form (stage "delete",
 * cmd[deleteDelivered]). The form must belong to this exercise/unit chain,
 * carry the exact delivered id, and offer exactly the expected submit
 * control. Successful fields are returned without routing or delivered
 * entries — the caller re-adds the single intended id.
 */
export function parseOwnDeleteForm(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
  deliveredId: string,
  stage: "confirm" | "delete",
): ParsedForm | null {
  const $ = load(html);
  const want =
    stage === "confirm" ? "confirmdeletedelivered" : "deletedelivered";
  const actionCommands =
    stage === "confirm"
      ? ["submissionscreen", "confirmdeletedelivered"]
      : ["confirmdeletedelivered", "submissionscreen", ""];
  for (const formEl of $("form").toArray()) {
    const form = $(formEl);
    const action = upstreamLink(form.attr("action") || "", source);
    if (
      !action ||
      !exerciseChainCommand(
        action,
        OWN_SUBMISSION_CLASSES,
        actionCommands,
        exerciseId,
        unitId,
      )
    )
      continue;
    const hasDelivered = form
      .find("input[name='delivered[]']")
      .toArray()
      .some((node) => $(node).attr("value") === deliveredId);
    if (!hasDelivered) continue;
    const command = deleteCommandControl($, form, want);
    if (!command) continue;
    const fields = formFields($, form).filter(
      ([name]) =>
        name !== "delivered[]" && !/^cmd(?:\[|$)/i.test(name),
    );
    return { action, fields, command };
  }
  return null;
}
const UNIT_DELETE_CLASSES = [
  "ilExerciseManagementGUI",
  "ilExAssignmentEditorGUI",
];

/**
 * Recognise one stage of ILIAS' tutor unit deletion: the assignment-list
 * table form (stage "confirm", multi-command cmd[confirmAssignmentsDeletion]
 * with id[] checkboxes) or the confirmation form (stage "delete",
 * cmd[deleteAssignments] with hidden id[] items). The form must belong to
 * this exercise's editor chain and carry the exact unit id; ass_id is
 * deliberately unpinned because ILIAS clears it for the confirmation.
 */
export function parseUnitDeleteForm(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
  stage: "confirm" | "delete",
): ParsedForm | null {
  const $ = load(html);
  const want =
    stage === "confirm" ? "confirmassignmentsdeletion" : "deleteassignments";
  const actionCommands =
    stage === "confirm"
      ? ["listassignments", "confirmassignmentsdeletion"]
      : ["confirmassignmentsdeletion", "listassignments", ""];
  for (const formEl of $("form").toArray()) {
    const form = $(formEl);
    const action = upstreamLink(form.attr("action") || "", source);
    if (
      !action ||
      !exerciseChainCommand(
        action,
        UNIT_DELETE_CLASSES,
        actionCommands,
        exerciseId,
      )
    )
      continue;
    const hasUnit = form
      .find("input[name='id[]']")
      .toArray()
      .some((node) => $(node).attr("value") === unitId);
    if (!hasUnit) continue;
    const command = deleteCommandControl($, form, want);
    if (!command) continue;
    const fields = formFields($, form).filter(
      ([name]) =>
        name !== "id[]" && !/^cmd(?:\[|$)/i.test(name),
    );
    return { action, fields, command };
  }
  return null;
}
export type ParsedOwnTeamPage = {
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
  source: string,
  exerciseId: string,
  url: string,
  unitId: string,
): ParsedOwnTeamPage {
  void source;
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
export { TEAM_CLASSES as OWN_TEAM_CLASSES };
/**
 * Recognise the members-page toolbar form offering
 * cmd[downloadSubmissions] (“Download All Submissions”) for one unit.
 * Only the form's hidden fields are kept — the request must never carry
 * assessment edits that happen to share the page.
 */
export function parseBulkDownloadForm(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
): ParsedForm | null {
  const $ = load(html);
  for (const formEl of $("form").toArray()) {
    const form = $(formEl);
    const action = upstreamLink(form.attr("action") || "", source);
    if (
      !action ||
      !exerciseCommand(
        action,
        ["ilexercisemanagementgui"],
        ["members", "downloadsubmissions", "savestatusall", ""],
        exerciseId,
        unitId,
      )
    )
      continue;
    const command = deleteCommandControl($, form, "downloadsubmissions");
    if (!command) continue;
    const hiddenNames = new Set(
      form
        .find("input[type='hidden']")
        .toArray()
        .flatMap((node) => {
          const input = $(node);
          const name = input.attr("name") || "";
          return name && !input.is(":disabled") ? [name] : [];
        }),
    );
    const fields = formFields($, form).filter(([name]) =>
      hiddenNames.has(name),
    );
    return { action, fields, command };
  }
  return null;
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
  return ownLinks($, html, source, "a[href]").find(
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
  source: string,
  exerciseId: string,
  unitId: string,
  url: string,
): { recognized: boolean; rows: PeerReviewRow[] } {
  void source;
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

export type ParsedPeerReviewItemForm = {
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
export type ParsedTeamRemoveForm = {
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
  const $ = load(html);
  const want =
    stage === "confirm" ? "confirmremoveteammember" : "removeteammember";
  const actionCommands =
    stage === "confirm"
      ? ["submissionscreenteam", "confirmremoveteammember"]
      : ["confirmremoveteammember", "removeteammember", "submissionscreenteam", ""];
  for (const formEl of $("form").toArray()) {
    const form = $(formEl);
    const action = upstreamLink(form.attr("action") || "", source);
    if (
      !action ||
      !exerciseChainCommand(action, TEAM_CLASSES, actionCommands, exerciseId, unitId)
    )
      continue;
    const memberIdsInForm = form
      .find("input[name='id[]']")
      .toArray()
      .map((node) => $(node).attr("value") || "")
      .filter((value) => validObjectId(value));
    if (!memberIdsInForm.length) continue;
    const command = deleteCommandControl($, form, want);
    if (!command) continue;
    const fields = formFields($, form).filter(
      ([name]) => name !== "id[]" && !/^cmd(?:\[|$)/i.test(name),
    );
    return { form: { action, fields, command }, memberIdsInForm };
  }
  return null;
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