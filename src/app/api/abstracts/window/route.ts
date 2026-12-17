import { readPublicSubmissionWindow } from "@/features/submissions/window.server";
import { researchPreviewAllowed } from "@/features/research-preview/gate";
export const dynamic = "force-dynamic";
export async function GET(request?: Request) {
  const rehearsal = researchPreviewAllowed(process.env, request?.headers.get("host") ?? null);
  const headers = new Headers({ "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", "X-Content-Type-Options": "nosniff" });
  if (rehearsal) headers.set("X-MSRC-Research-Preview", "1");
  return Response.json(rehearsal ? { state: "open", opensAt: null, closesAt: null } : await readPublicSubmissionWindow(),
    { headers });
}
