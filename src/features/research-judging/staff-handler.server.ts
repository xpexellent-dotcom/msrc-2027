import "server-only";
import { createStaffBackend, StaffRpcMissingError, type StaffBackend } from "@/features/staff-portal/backend.server";
import { getStaffConfig, type StaffConfig, type StaffReadiness } from "@/features/staff-portal/config.server";
import { readStaffToolAuthority } from "@/features/staff-portal/handler.server";
import { verifiedStaffRegistrationClaims } from "@/features/staff-portal/registration-contract.server";
import { nativeTokenNeedsRefresh, readStaffFormToken, readStaffJson, readStaffSession, staffCookie, staffFormToken, staffHash, staffIp, staffOrigin } from "@/features/staff-portal/security.server";
import { researchMaterialsEnabled } from "./materials-config.server";
import { onsiteAction } from "./onsite-contract";
import { authorizeJudgeDownload, judgeMaterialDisposition, openJudgeMaterial } from "./onsite-material-download.server";
import { presentationScheduleAction } from "./presentation-schedule";
import { projectResearchResponse, record, researchActionAllowed, researchSuccess, text, uuid, validateResearchPayload, type ResearchResponse } from "./staff-contract";
export { projectResearchResponse, decodeResearchSettings } from "./staff-contract";
const privateHeaders = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow, noarchive", "Referrer-Policy": "no-referrer" };
export function createStaffResearchEventHandler(dependencies: { readiness?: () => StaffReadiness; backend?: (config: StaffConfig) => StaffBackend; now?: () => number; openMaterial?: typeof openJudgeMaterial } = {}) {
  return async (request: Request): Promise<Response> => {
    if (process.env.RESEARCH_JUDGING_ENABLED !== "true") return Response.json({ state: "closed" }, { status: 503, headers: privateHeaders });
    const readiness = (dependencies.readiness ?? getStaffConfig)(); if (readiness.state !== "ready") return Response.json({ state: readiness.state }, { status: 503, headers: privateHeaders });
    const config = readiness.config, now = (dependencies.now ?? Date.now)(), origin = staffOrigin(config, request); let rotated: string | undefined;
    const reply = (body: ResearchResponse, status = 200) => Response.json({ ...body, ...(origin ? { formToken: staffFormToken(config, origin, now) } : {}) }, { status, headers: { ...privateHeaders, ...(rotated ? { "Set-Cookie": rotated } : {}) } });
    if (!origin || ![null, "same-origin", "none"].includes(request.headers.get("sec-fetch-site")) || request.headers.get("origin") && request.headers.get("origin") !== origin || request.method === "POST" && request.headers.get("origin") !== origin) return reply({ state: "invalid" }, 400);
    if (!["GET", "POST"].includes(request.method)) return reply({ state: "invalid" }, 405);
    const backend = (dependencies.backend ?? createStaffBackend)(config);
    try {
      const status = record(await backend.rpc("msrc_staff_status")); if (status?.enabled !== true || status.emailDailyLimit !== config.emailDailyLimit) return reply({ state: "closed" }, 503);
      let session = readStaffSession(config, request, now); if (!session) return reply({ state: "denied" }, 403);
      if (nativeTokenNeedsRefresh(session.accessToken, now)) { const fresh = await backend.refresh(session.refreshToken); if (!fresh || fresh.actorId !== session.actorId || fresh.sessionId !== session.sessionId) return reply({ state: "denied" }, 403); session = { ...session, ...fresh }; rotated = staffCookie(config, session, now); }
      const authority = await readStaffToolAuthority(config, backend, session, now); if (!authority || authority.context.timing.absoluteExpiresAtMs !== session.deadline) return reply({ state: "denied" }, 403);
      const roles = authority.profile.roles, admin = roles.includes("superAdmin"), science = roles.includes("scientificAdministrator"), committee = roles.includes("judgingCommittee"), judge = roles.includes("facultyJudge"), query = new URL(request.url).searchParams;
      const read = async (view: string, name: string, args: Record<string, unknown>): Promise<ResearchResponse> => {
        if (process.env.RESEARCH_JUDGING_ENABLED !== "true" || (dependencies.readiness ?? getStaffConfig)().state !== "ready") return { state: "closed" };
        return projectResearchResponse(view, await backend.rpc(name, { edition_key: config.editionKey, ...args }, session.accessToken), admin || science,
          researchMaterialsEnabled() && (view !== "judge_queue" || judge)) ?? { state: "unavailable" };
      };
      const deliver = (value: ResearchResponse) => reply(value, researchSuccess(value.state) ? 200 : value.state === "denied" ? 403 : value.state === "limited" ? 429 : ["closed", "unavailable", "area-not-ready"].includes(value.state) ? 503 : 409);
      if (request.method === "GET") {
        if (query.has("assignment") || query.has("file")) {
          const assignment = query.get("assignment"), file = query.get("file");
          if (query.size !== 2 || !uuid(assignment) || !uuid(file)) return reply({ state: "invalid" }, 400);
          if (!judge) return reply({ state: "denied" }, 403);
          if (!researchMaterialsEnabled() || (dependencies.readiness ?? getStaffConfig)().state !== "ready") return reply({ state: "closed" }, 503);
          const claims = verifiedStaffRegistrationClaims(session, now);
          if (!claims) return reply({ state: "denied" }, 403);
          const args = { edition_key: config.editionKey, session_claims: claims, assignment_id: assignment.toLowerCase(), file_id: file.toLowerCase() };
          const authorize = async () => authorizeJudgeDownload(await backend.rpc("msrc_research_judge_material_read", args), args.file_id);
          const approved = await authorize();
          if (!approved) return reply({ state: "denied" }, 403);
          const stream = await (dependencies.openMaterial ?? openJudgeMaterial)(config, approved, request.signal);
          try {
            const current = researchMaterialsEnabled() && (dependencies.readiness ?? getStaffConfig)().state === "ready" ? await authorize() : null;
            if (!current || current.path !== approved.path || current.name !== approved.name || current.size !== approved.size || current.mime !== approved.mime) {
              await stream.cancel().catch(() => undefined);
              return reply({ state: "denied" }, 403);
            }
            return new Response(stream, { headers: { ...privateHeaders, "Content-Type": approved.mime, "Content-Length": String(approved.size),
              "Content-Disposition": judgeMaterialDisposition(approved), "Content-Security-Policy": "sandbox; default-src 'none'", ...(rotated ? { "Set-Cookie": rotated } : {}) } });
          } catch (error) {
            await stream.cancel().catch(() => undefined);
            throw error;
          }
        }
        const view = query.get("view"), withSettings = query.get("settings") === "1";
        if (!view || !["settings", "list", "judge_queue"].includes(view)
          || query.has("settings") && (!withSettings || view !== "list") || query.size !== 1 + Number(withSettings)) return reply({ state: "invalid" }, 400);
        if (!(view === "judge_queue" ? judge || admin : admin || science || committee)) return reply({ state: "denied" }, 403);
        const value = await read(view, "msrc_staff_research_event_read", { view });
        if (!withSettings || !researchSuccess(value.state)) return deliver(value);
        const policy = await read("settings", "msrc_staff_research_event_read", { view: "settings" })
          .catch((error: unknown) => ({ state: error instanceof StaffRpcMissingError ? "area-not-ready" : "unavailable" }));
        return deliver({ ...value, policy });
      }
      let input: Record<string, unknown> | null = null; try { input = record(await readStaffJson(request, 131072)); } catch { return reply({ state: "invalid" }, 400); }
      if (!input || query.size || Object.keys(input).sort().join(",") !== ["action", "formToken", "operationId", "payload"].sort().join(",") || !text(input.action, 50) || !uuid(input.operationId)) return reply({ state: "invalid" }, 400);
      if (!researchActionAllowed(input.action, roles)) return reply({ state: "denied" }, 403);
      if (input.action === "share_judge_material" && !researchMaterialsEnabled()) return reply({ state: "closed" }, 503);
      const payload = validateResearchPayload(input.action, input.payload), nonce = readStaffFormToken(config, input.formToken, origin, now), ip = staffIp(config, request); if (!payload || !nonce || !ip) return reply({ state: "invalid" }, 400);
      if (record(await backend.rpc("msrc_staff_form_claim", { nonce_hash: staffHash(config, "nonce", nonce), ip_hash: staffHash(config, "ip", ip) }))?.state !== "claimed") return reply({ state: "limited" }, 429);
      if (input.action === "open_presenter_rsvp") {
        const result = await read("presenter_window", "msrc_staff_research_event_presenter_window", { submission_id: payload.submissionId,
          expected_version: payload.expectedVersion, allocation_id: payload.allocationId, response_deadline: payload.deadline, operation_id: input.operationId });
        return deliver(result.state === "updated" && result.presenterResponse?.allocationId !== String(payload.allocationId).toLowerCase() ? { state: "unavailable" } : result);
      }
      const mutation = onsiteAction(input.action) ? "msrc_staff_research_onsite"
        : presentationScheduleAction(input.action) ? "msrc_staff_research_event_schedule_write"
          : input.action === "close_research_access" ? "msrc_staff_research_access_closeout" : "msrc_staff_research_event_write";
      return deliver(await read("mutation", mutation, { action: input.action, payload, operation_id: input.operationId }));
    } catch (error) { return reply({ state: error instanceof StaffRpcMissingError ? "area-not-ready" : "unavailable" }, 503); }
  };
}
export const handleStaffResearchEvent = createStaffResearchEventHandler();
