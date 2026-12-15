import { upstreamTransport, uploadAgent } from "./upstream-transport";
import { CookieJar } from "tough-cookie";
import { upstreamUrl } from "./config";
import {
  readSession,
  saveSession,
  withSessionLock,
  type Session,
} from "./session";
import { observeSearchForm } from "./search-form";
import { parsePage } from "./parser";
import { IliasError } from "./errors";
import {
  PayloadTooLargeError,
  readBoundedText,
} from "./bounded-read";
import { requireLiveWrite } from "./write-policy";
export { IliasError } from "./errors";
/**
 * Read one routing parameter, or null when ILIAS would see a different value
 * than we do: PHP keeps the last duplicate while URLSearchParams returns the
 * first, so repeated names must never pass the allowlist.
 */
function routingParameter(action: URL, name: string) {
  const values = action.searchParams.getAll(name);
  return values.length > 1 ? null : (values[0] || "").toLowerCase();
}
/**
 * The main-menu search form is the only form we may submit without a write
 * allowlist. ILIAS 10 (ilMainMenuSearchGUI::buildSearchLink) links to
 * baseClass=ilSearchControllerGUI&cmdClass=ilSearchGUI&cmd=remoteSearch;
 * older releases post cmd=post&fallbackCmd=remoteSearch to the bare controller.
 * Every parameter that selects the executed command is pinned, because ilCtrl
 * falls back to a different command when the requested one is not callable.
 */
function isReadOnlySearchAction(action: URL) {
  if (!/\/ilias\.php$/i.test(action.pathname)) return false;
  const baseClass = routingParameter(action, "baseClass");
  const cmdClass = routingParameter(action, "cmdClass");
  const cmd = routingParameter(action, "cmd");
  const fallbackCmd = routingParameter(action, "fallbackCmd");
  if (
    baseClass === null ||
    cmdClass === null ||
    cmd === null ||
    fallbackCmd === null
  )
    return false;
  if (baseClass !== "ilsearchcontroller" && baseClass !== "ilsearchcontrollergui")
    return false;
  if (cmdClass && cmdClass !== "ilsearchgui") return false;
  if (fallbackCmd && fallbackCmd !== "remotesearch") return false;
  return (
    cmd === "remotesearch" ||
    (cmd === "post" && fallbackCmd === "remotesearch")
  );
}
/** Hard cap for one multipart upload call (all file parts together). */
const MAX_MULTIPART_BYTES = 64 * 1024 * 1024;
function validateMultipart(formData: FormData, allowEmpty = false) {
  let total = 0;
  for (const value of formData.values()) {
    if (typeof value === "string") continue;
    const file = value as unknown as { size: number; name?: string };
    // An empty-filename part is the browser's no-file sentinel for an
    // untouched file input (PHP UPLOAD_ERR_NO_FILE); allow it through.
    if (file.name === "") continue;
    if (file.size === 0)
      throw new IliasError("One of the selected files is empty.", 400);
    total += file.size;
    if (total > MAX_MULTIPART_BYTES)
      throw new IliasError(
        "The selected files are larger than the 64 MiB upload limit.",
        413,
      );
    const name = file.name;
    if (
      !name ||
      name === "." ||
      name === ".." ||
      /[/\\\x00-\x1f\x7f]/.test(name)
    )
      throw new IliasError(
        "A selected file has an unsafe name. Choose the file again.",
        400,
      );
  }
  if (total === 0 && !allowEmpty)
    throw new IliasError("No file was selected for upload.", 400);
}
export async function fetchUpstream(
  session: Session,
  target: string,
  options: {
    file?: boolean;
    form?: URLSearchParams;
    multipart?: FormData;
    readOnlyForm?: true;
    /** POST that only reads (e.g. an autocomplete search): skips the
     * live-write gate. Callers must still validate the target strictly —
     * this never bypasses the same-instance boundary. */
    readOnlyPost?: true;
    /** Object kind for the read-only write gate (exercises by default). */
    writeKind?: "exc" | "frm";
    /** Fallback object id when the form action carries no ref_id. */
    writeId?: string;
    /** Bounded per-request timeout (multipart uploads default higher). */
    timeoutMs?: number;
    /** Allow a multipart form post whose file parts are all empty sentinels
     * (e.g. deleting an existing file without uploading a replacement). */
    allowEmptyMultipart?: boolean;
    /** Range header for media streaming (bytes=... passthrough). */
    range?: string;
  } = {},
) {
  if (options.form && options.multipart)
    throw new IliasError("Invalid upload request.", 400);
  if (options.multipart) {
    validateMultipart(options.multipart, options.allowEmptyMultipart);
    const action = upstreamUrl(session.instance, target);
    const id = action.searchParams.get("ref_id") || options.writeId || "";
    requireLiveWrite(session, options.writeKind ?? "exc", id);
  }
  if (options.form) {
    const action = upstreamUrl(session.instance, target);
    if (options.readOnlyForm) {
      if (!isReadOnlySearchAction(action))
        throw new IliasError(
          "This form action is not an ILIAS repository search.",
          403,
        );
    } else if (options.readOnlyPost) {
      // Read-only POST validated by the caller; no state changes expected.
    } else {
      const id = action.searchParams.get("ref_id") || options.writeId || "";
      requireLiveWrite(session, options.writeKind ?? "exc", id);
    }
  }
  const readOnly = Boolean(options.readOnlyForm);
  let form = options.form;
  let multipart = options.multipart;
  const timeoutMs = Math.min(
    Math.max(options.timeoutMs ?? (multipart ? 180_000 : 25_000), 1_000),
    300_000,
  );
  const jar = session.jar ? CookieJar.fromJSON(session.jar) : new CookieJar();
  const rotations: { cookie: string; url: string }[] = [];
  let url = upstreamUrl(session.instance, target);
  for (let redirect = 0; redirect < 10; redirect++) {
    let response: Response;
    try {
      response = await upstreamTransport.fetch(url, {
        redirect: "manual",
        cache: "no-store",
        method: form || multipart ? "POST" : "GET",
        ...(form
          ? { body: form.toString() }
          : multipart
            ? // Undici sets the multipart Content-Type and boundary itself.
              { body: multipart }
            : {}),
        headers: {
          Cookie: await jar.getCookieString(url.href),
          "User-Agent": "Achilias/0.1 (personal ILIAS frontend)",
          Accept: multipart
            ? "application/json"
            : options.file
              ? "*/*"
              : "text/html",
          ...(options.range ? { Range: options.range } : {}),
          ...(form || multipart
            ? {
                ...(form
                  ? {
                      "Content-Type":
                        "application/x-www-form-urlencoded",
                    }
                  : {}),
                Origin: new URL(session.instance).origin,
                Referer: url.href,
              }
            : {}),
        },
        ...(multipart
          ? ({ dispatcher: uploadAgent } as Record<string, unknown>)
          : {}),
        signal: AbortSignal.timeout(timeoutMs),
      } as RequestInit);
    } catch {
      throw new IliasError(
        readOnly
          ? "ILIAS search did not finish. Try again."
          : options.form || options.multipart
            ? "The ILIAS request did not finish. Changes may already have been saved; check ILIAS before retrying."
            : "ILIAS could not be reached. Check your connection and try again.",
      );
    }
    for (const cookie of response.headers.getSetCookie()) {
      await jar.setCookie(cookie, url.href, { ignoreError: true });
      rotations.push({ cookie, url: url.href });
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (multipart && [307, 308].includes(response.status)) {
        // A method-preserving redirect would replay the multipart POST:
        // never do that. Ordinary 301/302/303 redirects become GETs below,
        // exactly like a browser form post; staged-upload callers that
        // expect JSON treat the followed page as unconfirmed.
        await response.body?.cancel();
        throw new IliasError(
          "ILIAS interrupted the file upload instead of confirming it. The file may already have been saved; check ILIAS before retrying.",
          409,
        );
      }
      if (multipart) multipart = undefined;
      if (form && [307, 308].includes(response.status)) {
        await response.body?.cancel();
        throw new IliasError(
          readOnly
            ? "ILIAS did not return the search results. Try again."
            : "ILIAS requested a repeated POST. Achilias did not replay it. Changes may already have been saved; check the original before retrying.",
          readOnly ? 502 : 409,
        );
      }
      const location = response.headers.get("location");
      if ([301, 302, 303].includes(response.status)) form = undefined;
      await response.body?.cancel();
      if (!location)
        throw new IliasError("ILIAS returned an incomplete redirect.");
      try {
        url = upstreamUrl(session.instance, new URL(location, url).href);
      } catch {
        throw new IliasError(
          "Your ILIAS session needs a fresh university sign-in. Reconnect your account.",
          401,
        );
      }
      if (/\/(?:login|shib_login)\.php$/i.test(url.pathname))
        throw new IliasError(
          "Your ILIAS session has expired. Reconnect your account.",
          401,
        );
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new IliasError(
        response.status === 403
          ? "ILIAS has not granted access to this content."
          : `ILIAS returned an error (${response.status}).`,
        response.status === 403 ? 403 : 502,
      );
    }
    session.jar = jar.serializeSync();
    // Only persist a previously created session; tests/public probes need no disk state.
    if (session.status === "connected" && rotations.length)
      await withSessionLock(session.id, async () => {
        const current = await readSession(session.id);
        if (current?.status !== "connected") return;
        // Merge only this response's changes into the latest jar. Concurrent
        // requests must not overwrite each other's cookies or resurrect logout.
        const latest = current.jar
          ? CookieJar.fromJSON(current.jar)
          : new CookieJar();
        for (const { cookie, url } of rotations)
          await latest.setCookie(cookie, url, { ignoreError: true });
        current.jar = latest.serializeSync();
        await saveSession(current);
        session.jar = current.jar;
      });
    return { response, url: url.href };
  }
  throw new IliasError(
    "ILIAS redirected too many times. Reconnect your account.",
  );
}
export async function fetchAuthenticatedHtml(session: Session, target: string) {
  const { response, url } = await fetchUpstream(session, target);
  if (!(response.headers.get("content-type") || "").includes("text/html")) {
    await response.body?.cancel();
    throw new IliasError(
      "This object is not a content listing. Open it in ILIAS.",
    );
  }
  const html = await readUpstreamText(response);
  const page = parsePage(html, url);
  if (!page.authenticated)
    throw new IliasError(
      "Your ILIAS session has expired, or ILIAS requires an additional step. Reconnect to continue.",
      401,
    );
  observeSearchForm(session, html, url);
  if (page.iliasVersion && page.iliasVersion !== session.iliasVersion) {
    session.iliasVersion = page.iliasVersion;
    if (session.status === "connected")
      await withSessionLock(session.id, async () => {
        const current = await readSession(session.id);
        if (
          current?.status !== "connected" ||
          current.iliasVersion === page.iliasVersion
        ) return;
        current.iliasVersion = page.iliasVersion;
        await saveSession(current);
      });
  }
  return { html, url, page };
}
export async function fetchPage(session: Session, target: string) {
  return (await fetchAuthenticatedHtml(session, target)).page;
}

/** Limit decompressed text before parsing untrusted, user-selected instances. */
export async function readUpstreamText(
  response: Response,
  limit = 8 * 1024 * 1024,
) {
  try {
    return await readBoundedText(response.body, limit);
  } catch (error) {
    if (error instanceof PayloadTooLargeError)
      throw new IliasError(
        "The ILIAS page is too large to parse safely. Open the original page.",
        502,
      );
    throw error;
  }
}
