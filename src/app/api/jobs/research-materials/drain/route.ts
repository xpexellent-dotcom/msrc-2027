import { getParticipantConfig } from "@/features/participant-accounts/config.server";
import { materialBucket, materialMaxBytes, materialMime, type MaterialFormat } from "@/features/research-judging/materials-contract";
import { materialScannerConfig, researchMaterialsEnabled } from "@/features/research-judging/materials-config.server";
import { scanResearchMaterial } from "@/features/research-judging/materials-scan.server";
import { materialServiceRpc } from "@/features/research-judging/materials-service.server";
import { createMaterialStorage, materialObjectPath } from "@/features/research-judging/materials-storage.server";
import { integer, record, uuid } from "@/features/research-judging/staff-contract";
import { validOutboxSecret } from "@/lib/jobs/outbox-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export async function POST(request: Request): Promise<Response> {
  const reply = (state: string, status = 200) => Response.json({ state }, { status, headers });
  if (!researchMaterialsEnabled()) return reply("closed", 404);
  if (!validOutboxSecret(request.headers.get("authorization"), process.env.RESEARCH_FINAL_MATERIALS_JOB_SECRET)) return reply("denied", 401);
  if (new URL(request.url).search) return reply("invalid", 400);
  const readiness = getParticipantConfig();
  if (readiness.state !== "ready") return reply("closed", 503);
  const { config } = readiness;
  const scanner = materialScannerConfig(config.testMode);
  if (!scanner) return reply("closed", 503);
  const rpc = materialServiceRpc(config);
  try {
    const lease = record(await rpc("msrc_research_material_scan_claim", { edition_key: config.editionKey }));
    if (lease?.state === "empty" || lease?.state === "closed") return reply(lease.state);
    if (!lease || lease.state !== "claimed" || !uuid(lease.fileId) || !uuid(lease.leaseToken) || lease.bucket !== materialBucket
      || !materialObjectPath(lease.path) || typeof lease.format !== "string" || !Object.hasOwn(materialMime, lease.format)
      || lease.mime !== materialMime[lease.format as MaterialFormat] || !lease.path.endsWith(`/${lease.fileId}.${lease.format}`)
      || !integer(lease.size, 1) || lease.size > materialMaxBytes) return reply("unavailable", 503);
    let result: Awaited<ReturnType<typeof scanResearchMaterial>> = { verdict: "retry", sha256: null };
    try {
      const bytes = await createMaterialStorage(config).read(lease.path, lease.size);
      result = await scanResearchMaterial(bytes, lease.format as MaterialFormat, scanner);
    } catch { /* A missing object or Storage failure must never produce a clean result. */ }
    if (!researchMaterialsEnabled()) return reply("closed", 503);
    const finished = record(await rpc("msrc_research_material_scan_finish", { edition_key: config.editionKey, file_id: lease.fileId,
      lease_token: lease.leaseToken, verdict: result.verdict, sha256: result.sha256 }));
    if (finished?.state === "updated") return reply(result.verdict === "clean" ? "clean" : "rejected");
    if (finished?.state === "retry" || finished?.state === "failed" || finished?.state === "conflict") return reply(finished.state);
    return reply("unavailable", 503);
  } catch { return reply("unavailable", 503); }
}
