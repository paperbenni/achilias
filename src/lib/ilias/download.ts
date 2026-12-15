import { fileDisposition, isAttachment } from "../file-disposition";
import { peekPdf } from "./pdf-stream";
import { IliasError } from "./client";
export function downloadHeaders() {
  return new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
}
export async function downloadResponse(
  response: Response,
  fallbackName: string,
  options: { inlinePdf?: boolean; inlineMedia?: boolean } = {},
) {
  const headers = downloadHeaders();
  const type =
    response.headers.get("content-type") || "application/octet-stream";
  const original = response.headers.get("content-disposition");
  if (/text\/html|application\/json/i.test(type) && !isAttachment(original)) {
    await response.body?.cancel();
    throw new IliasError(
      "ILIAS returned a sign-in or information page instead of a file. Reconnect or check the original page.",
      401,
    );
  }
  if (options.inlineMedia && /^(video|audio)\//i.test(type)) {
    // Verified media type from the user's own instance: stream inline with
    // range passthrough so embedded players can seek. Like verified PDFs,
    // the sandbox directive would break playback, so it is omitted while
    // default-src 'none' + nosniff remain.
    headers.set("Content-Security-Policy", "default-src 'none'");
    headers.set("Content-Type", type);
    headers.set(
      "Content-Disposition",
      fileDisposition(original, fallbackName, true),
    );
    for (const header of ["content-range", "content-length", "accept-ranges"]) {
      const value = response.headers.get(header);
      if (value) headers.set(header, value);
    }
    return new Response(response.body, { headers, status: response.status });
  }
  const { body, pdf } = options.inlinePdf
    ? await peekPdf(response.body)
    : { body: response.body, pdf: false };
  // CSP sandbox disables native PDF viewers. Only a verified PDF may omit it;
  // all other uploaded content stays a sandboxed attachment with nosniff.
  if (pdf) headers.set("Content-Security-Policy", "default-src 'none'");
  headers.set("Content-Type", pdf ? "application/pdf" : type);
  headers.set(
    "Content-Disposition",
    fileDisposition(
      original,
      pdf && !fallbackName.toLowerCase().endsWith(".pdf")
        ? `${fallbackName}.pdf`
        : fallbackName,
      pdf,
    ),
  );
  return new Response(body, { headers });
}
