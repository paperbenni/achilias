import { load } from "cheerio";
import {
  fetchAuthenticatedHtml,
  fetchUpstream,
  IliasError,
  readUpstreamText,
} from "./client";
import { objectUrl, upstreamUrl } from "./config";
import { allValidObjectIds } from "./identifiers";
import { formToParams } from "./html-forms";
import type { Session } from "./session";
import {
  exerciseCommand,
  exerciseControls,
  findOwnPresentationUrl,
  formScopeMatches,
  parseOwnPresentation,
  type ParsedForm,
} from "./exercise-parser";

/** Shared exercise helpers: form posting, root/presentation discovery. */

export function validIds(...ids: string[]) {
  if (!allValidObjectIds(...ids))
    throw new IliasError("Invalid exercise address.", 400);
}

export function scopedUnitUrl(
  instance: string,
  source: string,
  exerciseId: string,
  unitId: string,
) {
  const url = upstreamUrl(instance, source);
  if (
    !exerciseCommand(
      url.href,
      ["ilexercisemanagementgui"],
      ["members"],
      exerciseId,
    )
  )
    throw new IliasError("The exercise did not offer a submissions page.", 403);
  for (const key of [
    "member_id",
    "part_id",
    "action",
    "file",
    "delivered",
    "cmdMode",
  ])
    url.searchParams.delete(key);
  url.searchParams.set("ass_id", unitId);
  return url.href;
}

export function submitFields(form: ParsedForm) {
  return formToParams(form.fields, { command: form.command });
}

export async function postForm(
  session: Session,
  form: ParsedForm,
  fields: URLSearchParams,
) {
  if (!formScopeMatches(form.action, [...fields]))
    throw new IliasError(
      "The ILIAS form contains conflicting routing fields. Use the original editor.",
      409,
    );
  const { response, url } = await fetchUpstream(session, form.action, {
    form: fields,
  });
  const html = await readUpstreamText(response);
  const $ = load(html);
  if (
    $('.ilFormAlert, .alert-danger, .ilFailureMessage, [aria-invalid="true"]')
      .length
  )
    throw new IliasError(
      "ILIAS did not accept these changes. Check the original form for validation details.",
      422,
    );
  return { html, url };
}

export async function fetchExerciseRoot(session: Session, exerciseId: string) {
  const root = await fetchAuthenticatedHtml(
    session,
    objectUrl(session.instance, "exc", exerciseId),
  );
  return { root, controls: exerciseControls(root.html, root.url, exerciseId) };
}

/** Root -> assignment presentation -> parsed presentation properties. */

export async function loadOwnPresentation(
  session: Session,
  exerciseId: string,
  unitId: string,
  rootPage?: { html: string; url: string },
) {
  const root = rootPage ?? (await fetchExerciseRoot(session, exerciseId)).root;
  const presentationUrl = findOwnPresentationUrl(
    root.html,
    root.url,
    exerciseId,
    unitId,
  );
  if (!presentationUrl) return { root, presentation: null, parsed: null };
  const presentation = await fetchAuthenticatedHtml(session, presentationUrl);
  return {
    root,
    presentation,
    parsed: parseOwnPresentation(
      presentation.html,
      presentation.url,
      exerciseId,
      unitId,
    ),
  };
}


export const MAX_OWN_UPLOAD_BYTES = 64 * 1024 * 1024;

