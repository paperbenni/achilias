import { createHash } from "node:crypto";
import { load } from "cheerio";
import { formFields, ROUTING_FORM_KEYS } from "./html-forms";
import { cleanText as clean } from "./text";
import { upstreamLink } from "./links";
import { validObjectId } from "./identifiers";

/** Shared parser core: chain validation, form scope, delete-stage scan. */

export /** The table column holding the submission date, in English or German UIs. */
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

export type ParsedForm = {
  action: string;
  fields: [string, string][];
  command?: [string, string];
};

/** Hidden routing controls must agree with the independently verified action URL. */
export function formScopeMatches(action: string, fields: [string, string][]) {
  const query = new URL(action).searchParams;
  const routing = ROUTING_FORM_KEYS;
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

export function deleteCommandControl(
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
type StageDeleteConfig = {
  classes: string[];
  pinUnit: boolean;
  idField: string;
  confirmCommands: string[];
  deleteCommands: string[];
  confirmWant: string;
  deleteWant: string;
};


/**
 * Shared core of the three two-stage delete/confirm form recognisers
 * (own-file deletion, tutor unit deletion, team-member removal). The
 * wrappers below pin their exact class chains, commands, id fields, and
 * acceptance rule; this core only owns the form scan.
 */
export function findStageForm(
  html: string,
  source: string,
  exerciseId: string,
  unitId: string,
  stage: "confirm" | "delete",
  config: StageDeleteConfig,
  accept: (idsInForm: string[]) => boolean,
): { form: ParsedForm; memberIdsInForm: string[] } | null {
  const $ = load(html);
  const want = stage === "confirm" ? config.confirmWant : config.deleteWant;
  const actionCommands =
    stage === "confirm" ? config.confirmCommands : config.deleteCommands;
  for (const formEl of $("form").toArray()) {
    const form = $(formEl);
    const action = upstreamLink(form.attr("action") || "", source);
    if (
      !action ||
      !exerciseChainCommand(
        action,
        config.classes,
        actionCommands,
        exerciseId,
        config.pinUnit ? unitId : undefined,
      )
    )
      continue;
    const memberIdsInForm = form
      .find(`input[name='${config.idField}']`)
      .toArray()
      .map((node) => $(node).attr("value") || "")
      .filter((value) => validObjectId(value));
    if (!memberIdsInForm.length || !accept(memberIdsInForm)) continue;
    const command = deleteCommandControl($, form, want);
    if (!command) continue;
    const fields = formFields($, form).filter(
      ([name]) =>
        name !== config.idField && !/^cmd(?:\[|$)/i.test(name),
    );
    return { form: { action, fields, command }, memberIdsInForm };
  }
  return null;
}



export {
  exerciseControls,
  parseBulkDownloadForm,
  parseCreateLink,
  parseExerciseUnits,
  parseGrading,
  parseUnitDeleteForm,
  parseUnitForm,
} from "./exercise-parser-tutor";
export {
  findOwnPresentationUrl,
  findPeerReviewOverviewUrl,
  findTeamAutocompleteUrl,
  parseOwnDeleteForm,
  parseOwnPresentation,
  parseOwnSubmissionScreen,
  parseOwnTeamPage,
  parseOwnUploadForm,
  parsePeerReviewItemForm,
  parsePeerReviewOverview,
  parsePeerReviewPeers,
  parseTeamAddForm,
  parseTeamRemoveForm,
} from "./exercise-parser-learner";
export { formFields } from "./html-forms";
