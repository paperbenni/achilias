import { currentSession } from "@/lib/ilias/session";
import { objectUrl } from "@/lib/ilias/config";
import { downloadHeaders, downloadResponse } from "@/lib/ilias/download";
import { fetchUpstream, IliasError } from "@/lib/ilias/client";
import { fileSignInRequired } from "@/lib/auth-navigation";
export const runtime = "nodejs";
function examplePdf() {
  const text =
    "BT /F1 24 Tf 60 740 Td (Example PDF) Tj 0 -42 Td /F1 12 Tf (This is an example PDF from the Achilias demo.) Tj 0 -22 Td (Connect your ILIAS account to download your actual materials.) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const headers = downloadHeaders();
  const inlinePdf = new URL(request.url).searchParams.get("view") === "1";
  if (new URL(request.url).searchParams.get("demo") === "1") {
    headers.set("Content-Type", "application/pdf");
    headers.set(
      "Content-Disposition",
      'attachment; filename="achilias-example.pdf"',
    );
    return downloadResponse(
      new Response(examplePdf(), { headers }),
      "achilias-example.pdf",
      { inlinePdf },
    );
  }
  const session = await currentSession();
  if (session?.status !== "connected")
    return fileSignInRequired(
      request,
      "Connect your account to download files.",
    );
  try {
    const { response } = await fetchUpstream(
      session,
      objectUrl(session.instance, "file", id, true),
      {
        file: true,
        ...(inlinePdf && request.headers.get("range")
          ? { range: request.headers.get("range") || undefined }
          : {}),
      },
    );
    return await downloadResponse(response, `ilias-file-${id}`, {
      inlinePdf,
      inlineMedia: inlinePdf,
    });
  } catch (e) {
    if (e instanceof IliasError && e.status === 401)
      return fileSignInRequired(request, e.message);
    return Response.json(
      { error: e instanceof Error ? e.message : "Download failed." },
      { status: e instanceof IliasError ? e.status : 400, headers },
    );
  }
}
