import { upstreamTransport } from "./upstream-transport";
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
export async function fetchUpstream(
  session: Session,
  target: string,
  options: {
    file?: boolean;
    form?: URLSearchParams;
    readOnlyForm?: true;
    /** Object kind for the read-only write gate (exercises by default). */
    writeKind?: "exc" | "frm";
    /** Fallback object id when the form action carries no ref_id. */
    writeId?: string;
  } = {},
) {
  if (options.form) {
    const action = upstreamUrl(session.instance, target);
    if (options.readOnlyForm) {
      if (!isReadOnlySearchAction(action))
        throw new IliasError(
          "This form action is not an ILIAS repository search.",
          403,
        );
    } else {
      const id = action.searchParams.get("ref_id") || options.writeId || "";
      requireLiveWrite(session, options.writeKind ?? "exc", id);
    }
  }
  const readOnly = Boolean(options.readOnlyForm);
  let form = options.form;
  const jar = session.jar ? CookieJar.fromJSON(session.jar) : new CookieJar();
  const rotations: { cookie: string; url: string }[] = [];
  let url = upstreamUrl(session.instance, target);
  for (let redirect = 0; redirect < 10; redirect++) {
    let response: Response;
    try {
      response = await upstreamTransport.fetch(url, {
        redirect: "manual",
        cache: "no-store",
        method: form ? "POST" : "GET",
        ...(form ? { body: form.toString() } : {}),
        headers: {
          Cookie: await jar.getCookieString(url.href),
          "User-Agent": "Achilias/0.1 (personal ILIAS frontend)",
          Accept: options.file ? "*/*" : "text/html",
          ...(form
            ? {
                "Content-Type": "application/x-www-form-urlencoded",
                Origin: new URL(session.instance).origin,
                Referer: url.href,
              }
            : {}),
        },
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      throw new IliasError(
        readOnly
          ? "ILIAS search did not finish. Try again."
          : options.form
            ? "The ILIAS request did not finish. Changes may already have been saved; check ILIAS before retrying."
            : "ILIAS could not be reached. Check your connection and try again.",
      );
    }
    for (const cookie of response.headers.getSetCookie()) {
      await jar.setCookie(cookie, url.href, { ignoreError: true });
      rotations.push({ cookie, url: url.href });
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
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
