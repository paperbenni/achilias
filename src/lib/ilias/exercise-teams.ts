import {
  fetchAuthenticatedHtml,
  fetchUpstream,
  IliasError,
  readUpstreamText,
} from "./client";
import { formToParams } from "./html-forms";
import {
  loadOwnPresentation,
  postForm,
  validIds,
} from "./exercise-shared";
import {
  findTeamAutocompleteUrl,
  parseOwnTeamPage,
  parseTeamAddForm,
  parseTeamRemoveForm,
  type ParsedForm,
} from "./exercise-parser";
import { requireLiveWrite } from "./write-policy";
import type { Session } from "./session";

/** Team membership changes: create, add, remove member, delete team. */

function teamRemoveFields(form: ParsedForm, ids: string[]) {
  return formToParams(form.fields, {
    skipNames: ["id[]"],
    skipRouting: true,
    append: ids.map((id) => ["id[]", id] as const),
    command: form.command,
  });
}



async function fetchTeamChangeContext(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  const { presentation, parsed } = await loadOwnPresentation(
    session,
    exerciseId,
    unitId,
  );
  if (!presentation || !parsed)
    throw new IliasError(
      "ILIAS has not offered a submission panel for this exercise unit.",
      403,
    );
  return { presentation, parsed };
}

/**


 * Create a team for the current user through ILIAS' createTeam link.
 * When adoptable teams exist ILIAS shows an adoption form instead of
 * creating — that path is reported unsupported and nothing is created.
 * Verified by re-reading the presentation team property.
 */
export async function createOwnTeam(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  validIds(exerciseId, unitId);
  requireLiveWrite(session, "exc", exerciseId);
  const { parsed } = await fetchTeamChangeContext(
    session,
    exerciseId,
    unitId,
  );
  if (parsed.teamMembers && parsed.teamMembers.length > 0)
    throw new IliasError("You already have a team for this unit.", 409);
  if (!parsed.createTeamUrl)
    throw new IliasError(
      "ILIAS is not offering team creation here (for example, the deadline has passed). Open the unit in ILIAS to check.",
      409,
    );
  const created = await fetchAuthenticatedHtml(session, parsed.createTeamUrl);
  if (/createadoptedteam/i.test(created.html)) {
    // The second next-class segment carries the command in the rendered
    // form action; an adoption select means ILIAS created nothing yet.
    const adoptForm = /cmd=createadoptedteam/i.test(created.html);
    if (adoptForm)
      throw new IliasError(
        "ILIAS offers adopting an existing team instead of creating a new one. Use the original interface for that.",
        409,
      );
  }
  const after = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (!after.parsed.teamMembers?.length)
    throw new IliasError(
      "ILIAS has not confirmed this team creation. Check the unit in ILIAS before retrying.",
      409,
    );
  return { created: true as const };
}

/**


 * Remove one member from the current user's team via ILIAS' two-step
 * confirmation (table form → confirmation form). Verified by re-reading
 * the team page: the member must be gone. ILIAS resets the removed
 * member's submission validity — the UI warns about that.
 */
export async function removeOwnTeamMember(
  session: Session,
  exerciseId: string,
  unitId: string,
  memberId: string,
) {
  validIds(exerciseId, unitId, memberId);
  requireLiveWrite(session, "exc", exerciseId);
  const { parsed } = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (!parsed.teamUrl)
    throw new IliasError(
      "ILIAS has not offered a team page for this unit.",
      403,
    );
  const teamPage = await fetchAuthenticatedHtml(session, parsed.teamUrl);
  const team = parseOwnTeamPage(
    teamPage.html,
    teamPage.url,
    exerciseId,
    unitId,
  );
  const memberIndex = team.memberIds.indexOf(memberId);
  if (memberIndex < 0)
    throw new IliasError(
      "ILIAS has not offered this team member for removal.",
      404,
    );
  const memberName = team.members[memberIndex] || memberId;
  const confirm = parseTeamRemoveForm(
    teamPage.html,
    teamPage.url,
    exerciseId,
    unitId,
    "confirm",
  );
  if (!confirm || !confirm.memberIdsInForm.includes(memberId))
    throw new IliasError(
      "ILIAS is not offering member removal here. Open the team page in ILIAS to check.",
      409,
    );
  const confirmation = await postForm(
    session,
    confirm.form,
    teamRemoveFields(confirm.form, [memberId]),
  );
  const removal = parseTeamRemoveForm(
    confirmation.html,
    confirmation.url,
    exerciseId,
    unitId,
    "delete",
  );
  if (
    !removal ||
    removal.memberIdsInForm.length !== 1 ||
    removal.memberIdsInForm[0] !== memberId
  )
    throw new IliasError(
      "ILIAS did not offer the final removal confirmation, so nobody was removed. Check ILIAS before retrying.",
      409,
    );
  await postForm(
    session,
    removal.form,
    teamRemoveFields(removal.form, [memberId]),
  );
  const afterPage = await fetchAuthenticatedHtml(session, parsed.teamUrl);
  const afterTeam = parseOwnTeamPage(
    afterPage.html,
    afterPage.url,
    exerciseId,
    unitId,
  );
  const stillThere = afterTeam.memberIds.length
    ? afterTeam.memberIds.includes(memberId)
    : afterTeam.members.includes(memberName);
  if (stillThere)
    throw new IliasError(
      "ILIAS has not confirmed this removal. Check the team in ILIAS before retrying.",
      409,
    );
  return { removed: true as const, memberId };
}

/**


 * Delete the whole team through its recognised confirmDeleteTeam link
 * (two-step confirmation, or ILIAS' direct path for a sole member).
 * Verified by re-reading the presentation: no team members remain.
 */
export async function deleteOwnTeam(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  validIds(exerciseId, unitId);
  requireLiveWrite(session, "exc", exerciseId);
  const { parsed } = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (!parsed.deleteTeamUrl)
    throw new IliasError(
      "ILIAS is not offering team deletion here. Open the unit in ILIAS to check.",
      409,
    );
  let memberIdsBefore: string[] = [];
  if (parsed.teamUrl) {
    const teamPage = await fetchAuthenticatedHtml(session, parsed.teamUrl);
    memberIdsBefore = parseOwnTeamPage(
      teamPage.html,
      teamPage.url,
      exerciseId,
      unitId,
    ).memberIds.filter(Boolean);
  }
  const confirmation = await fetchAuthenticatedHtml(
    session,
    parsed.deleteTeamUrl,
  );
  const removal = parseTeamRemoveForm(
    confirmation.html,
    confirmation.url,
    exerciseId,
    unitId,
    "delete",
  );
  if (removal) {
    const idsKnown =
      memberIdsBefore.length > 0 &&
      memberIdsBefore.every((id) => removal.memberIdsInForm.includes(id)) &&
      removal.memberIdsInForm.every((id) => memberIdsBefore.includes(id));
    if (memberIdsBefore.length > 0 && !idsKnown)
      throw new IliasError(
        "ILIAS' team-deletion confirmation did not match the current team, so nothing was deleted. Check ILIAS before retrying.",
        409,
      );
    await postForm(
      session,
      removal.form,
      teamRemoveFields(removal.form, removal.memberIdsInForm),
    );
  }
  const after = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (after.parsed.teamMembers && after.parsed.teamMembers.length > 0)
    throw new IliasError(
      "ILIAS has not confirmed this team deletion. Check the unit in ILIAS before retrying.",
      409,
    );
  return { deleted: true as const };
}


async function fetchTeamPageForChange(
  session: Session,
  exerciseId: string,
  unitId: string,
) {
  const { parsed } = await fetchTeamChangeContext(session, exerciseId, unitId);
  if (!parsed.teamUrl)
    throw new IliasError(
      "ILIAS has not offered a team page for this unit.",
      403,
    );
  const teamPage = await fetchAuthenticatedHtml(session, parsed.teamUrl);
  return { parsed, teamPage };
}

/**


 * Search users for team membership through the team page's recognised
 * autocomplete endpoint. Read-only (no write gate); the endpoint URL is
 * rediscovered and chain-validated from the fresh team page, and only the
 * search term crosses over.
 */
export async function searchTeamMembers(
  session: Session,
  exerciseId: string,
  unitId: string,
  term: string,
) {
  validIds(exerciseId, unitId);
  const query = term.trim();
  if (query.length < 3 || query.length > 100)
    throw new IliasError("Type at least 3 characters to search members.", 400);
  const { teamPage } = await fetchTeamPageForChange(session, exerciseId, unitId);
  const autocompleteUrl = findTeamAutocompleteUrl(
    teamPage.html,
    teamPage.url,
    exerciseId,
    unitId,
  );
  if (!autocompleteUrl)
    throw new IliasError(
      "ILIAS is not offering member search here. Open the team page in ILIAS to check.",
      409,
    );
  const { response } = await fetchUpstream(session, autocompleteUrl, {
    form: new URLSearchParams({ term: query }),
    readOnlyPost: true,
    writeKind: "exc",
    writeId: exerciseId,
  });
  let json: unknown;
  try {
    json = JSON.parse(await readUpstreamText(response, 256 * 1024));
  } catch {
    throw new IliasError(
      "ILIAS returned an unexpected member-search response.",
      502,
    );
  }
  const items = (json as { items?: unknown }).items;
  if (!Array.isArray(items))
    throw new IliasError(
      "ILIAS returned an unexpected member-search response.",
      502,
    );
  const candidates: import("./exercise-types").TeamMemberCandidate[] = [];
  for (const item of items.slice(0, 25)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const login = typeof record.value === "string" ? record.value.trim() : "";
    if (!login || login.length > 100 || /[\s,]/u.test(login)) continue;
    candidates.push({
      login,
      label:
        (typeof record.label === "string" && record.label.trim()) ||
        login,
      id: typeof record.id === "number" || typeof record.id === "string" ? String(record.id) : "",
    });
  }
  return { candidates };
}

/**


 * Add one member to the current user's team through the recognised
 * autocomplete toolbar form. The login must come from a search candidate
 * the user picked; verified by the team membership growing on re-read.
 */
export async function addOwnTeamMember(
  session: Session,
  exerciseId: string,
  unitId: string,
  loginRaw: string,
) {
  validIds(exerciseId, unitId);
  const login = loginRaw.trim();
  if (!login || login.length > 100 || /[\s,]/u.test(login))
    throw new IliasError("Invalid login.", 400);
  requireLiveWrite(session, "exc", exerciseId);
  const { teamPage } = await fetchTeamPageForChange(session, exerciseId, unitId);
  const before = parseOwnTeamPage(
    teamPage.html,
    teamPage.url,
    exerciseId,
    unitId,
  );
  const form = parseTeamAddForm(
    teamPage.html,
    teamPage.url,
    exerciseId,
    unitId,
  );
  if (!form)
    throw new IliasError(
      "ILIAS is not offering member addition here. Open the team page in ILIAS to check.",
      409,
    );
  const fields = formToParams(form.fields, {
    skipNames: ["user_login"],
    set: [["user_login", login]],
    command: form.command,
  });
  await postForm(session, form, fields);
  const afterPage = await fetchTeamPageForChange(session, exerciseId, unitId);
  const after = parseOwnTeamPage(
    afterPage.teamPage.html,
    afterPage.teamPage.url,
    exerciseId,
    unitId,
  );
  const beforeIds = new Set(before.memberIds.filter(Boolean));
  const grew = after.memberIds.some(
    (id) => id && !beforeIds.has(id),
  );
  if (!grew && !(after.members.length > before.members.length))
    throw new IliasError(
      "ILIAS has not confirmed this member addition (the user may already be in the team). Check the team page in ILIAS before retrying.",
      409,
    );
  return { added: true as const, login };
}

