import "server-only";
import { createStaffBackend, StaffRpcMissingError, type StaffBackend } from "@/features/staff-portal/backend.server";
import { getStaffConfig, type StaffConfig, type StaffReadiness } from "@/features/staff-portal/config.server";
import { readStaffToolAuthority } from "@/features/staff-portal/handler.server";
import { verifiedStaffRegistrationClaims } from "@/features/staff-portal/registration-contract.server";
import { nativeTokenNeedsRefresh, readStaffFormToken, readStaffJson, readStaffSession, staffCookie, staffFormToken, staffHash, staffIp, staffOrigin } from "@/features/staff-portal/security.server";
import { decodeResearchCertificateCorrectionRequest, projectResearchCertificateOwner, projectResearchCertificateStaff, researchCertificateActionAllowed, validateResearchCertificatePayload } from "@/features/research-judging/certificate-contract";
import { certificateObject, certificateUuid, decodeCertificateStaffPayload, decodeCertificateStaffResponse } from "@/lib/certificates/contracts";
import { certificatePdfResponse, certificatePrivateHeaders } from "./participant-handler.server";
import { generatePendingCertificates } from "./generation.server";

export function createCertificateStaffHandler(dependencies: { readiness?: () => StaffReadiness;
  backend?: (config: StaffConfig) => StaffBackend; now?: () => number; generate?: typeof generatePendingCertificates; research?: boolean } = {}) {
  return async (request: Request): Promise<Response> => {
    const readiness = (dependencies.readiness ?? getStaffConfig)();
    if (readiness.state !== "ready") return Response.json({ state: readiness.state }, { status: 503, headers: certificatePrivateHeaders });
    const config = readiness.config, now = (dependencies.now ?? Date.now)(), origin = staffOrigin(config, request); let rotated: string | undefined;
    const responseHeaders = (): Record<string, string> => ({ ...certificatePrivateHeaders, ...(rotated ? { "Set-Cookie": rotated } : {}) });
    const reply = (body: Record<string, unknown>, status = 200) => Response.json({ ...body, ...(origin ? { formToken: staffFormToken(config, origin, now) } : {}) }, {
      status, headers: responseHeaders(),
    });
    if (!origin || ![null, "same-origin", "none"].includes(request.headers.get("sec-fetch-site"))
      || request.headers.get("origin") && request.headers.get("origin") !== origin || request.method === "POST" && request.headers.get("origin") !== origin) return reply({ state: "invalid" }, 400);
    if (!["GET", "POST"].includes(request.method)) return reply({ state: "invalid" }, 405);
    const query = new URL(request.url).searchParams;
    const owner = query.get("view") === "me", certificateId = query.get("certificateId");
    if (query.size && (!dependencies.research || request.method !== "GET" || query.size !== 1 || !owner && !certificateUuid(certificateId))) return reply({ state: "invalid" }, 400);
    if (dependencies.research && process.env.CERTIFICATES_ENABLED !== "true") return reply({ state: "closed" }, 503);
    const backend = (dependencies.backend ?? createStaffBackend)(config);
    try {
      const status = certificateObject(await backend.rpc("msrc_staff_status"));
      if (status?.enabled !== true || status.emailDailyLimit !== config.emailDailyLimit) return reply({ state: "closed" }, 503);
      let session = readStaffSession(config, request, now); if (!session) return reply({ state: "denied" }, 403);
      if (nativeTokenNeedsRefresh(session.accessToken, now)) {
        const refreshed = await backend.refresh(session.refreshToken);
        if (!refreshed || refreshed.actorId !== session.actorId || refreshed.sessionId !== session.sessionId) return reply({ state: "denied" }, 403);
        session = { ...session, ...refreshed }; rotated = staffCookie(config, session, now);
      }
      const authority = await readStaffToolAuthority(config, backend, session, now);
      if (!authority || authority.context.timing.absoluteExpiresAtMs !== session.deadline) return reply({ state: "denied" }, 403);
      const roles = authority.profile.roles;
      const claim = async (token: unknown) => {
        const nonce = readStaffFormToken(config, token, origin, now), ip = staffIp(config, request);
        if (!nonce || !ip) return reply({ state: "invalid" }, 400);
        const rate = certificateObject(await backend.rpc("msrc_staff_form_claim", { nonce_hash: staffHash(config, "nonce", nonce), ip_hash: staffHash(config, "ip", ip) }));
        return rate?.state === "claimed" ? null : reply({ state: "limited" }, 429);
      };
      const generate = () => (dependencies.generate ?? generatePendingCertificates)({ databaseUrl: config.supabaseUrl, databaseKey: config.secretKey }).catch(() => undefined);
      if (dependencies.research) {
        const args = { edition_key: config.editionKey };
        const deliver = (result: Record<string, unknown> | null) => {
          const state = result?.state;
          return result ? reply(result, state === "denied" ? 403 : state === "limited" ? 429
            : ["closed", "area-not-ready", "unavailable"].includes(String(state)) ? 503
              : ["ready", "saved", "updated", "approved", "rejected", "revoked", "recorded", "prepared", "released"].includes(String(state)) ? 200 : 409)
            : reply({ state: "unavailable" }, 503);
        };
        if (owner || certificateId) {
          if (!roles.includes("abstractReviewer")) return reply({ state: "denied" }, 403);
          if (certificateId) {
            const claims = verifiedStaffRegistrationClaims(session, now);
            if (!claims) return reply({ state: "denied" }, 403);
            return certificatePdfResponse(await backend.rpc("msrc_research_certificate_download", {
              ...args, session_claims: claims, certificate_id: certificateId,
            }), responseHeaders());
          }
          return deliver(projectResearchCertificateOwner(await backend.rpc("msrc_staff_research_certificate_me", args, session.accessToken), "research_reviewer"));
        }
        const admin = roles.includes("superAdmin"), science = roles.includes("scientificAdministrator");
        const reviewer = roles.includes("abstractReviewer");
        if (!admin && !science && (request.method === "GET" || !reviewer)) return reply({ state: "denied" }, 403);
        const researchRpc = (action: string, payload: Record<string, unknown>, operationId: string | null) => backend.rpc("msrc_staff_research_certificates", {
          ...args, action, payload, operation_id: operationId,
        }, session.accessToken);
        if (request.method === "GET") return deliver(projectResearchCertificateStaff("list", await researchRpc("list", {}, null)));
        let raw: Record<string, unknown> | null;
        try { raw = certificateObject(await readStaffJson(request, 131072)); } catch { return reply({ state: "invalid" }, 400); }
        if (!raw || Object.keys(raw).sort().join(",") !== "action,formToken,operationId,payload" || typeof raw.action !== "string" || !certificateUuid(raw.operationId)) return reply({ state: "invalid" }, 400);
        if (raw.action === "request_correction") {
          if (!reviewer) return reply({ state: "denied" }, 403);
          const correction = decodeResearchCertificateCorrectionRequest(raw);
          if (!correction) return reply({ state: "invalid" }, 400);
          const refused = await claim(correction.formToken);
          if (refused) return refused;
          return deliver(projectResearchCertificateStaff("mutation", await backend.rpc("msrc_staff_research_certificate_request", {
            ...args, certificate_id: correction.certificateId, requested_name: correction.requestedName, operation_id: correction.operationId,
          }, session.accessToken)));
        }
        if (!researchCertificateActionAllowed(raw.action, admin, science)) return reply({ state: "denied" }, 403);
        const payload = validateResearchCertificatePayload(raw.action, raw.payload);
        if (!payload) return reply({ state: "invalid" }, 400);
        const refused = await claim(raw.formToken);
        if (refused) return refused;
        const isCorrection = raw.action === "approve_correction" || raw.action === "reject_correction";
        const result = projectResearchCertificateStaff("mutation", isCorrection
          ? await backend.rpc("msrc_staff_research_certificate_correction", {
            ...args, action: raw.action, correction_id: payload.correctionId, reason: payload.reason, operation_id: raw.operationId,
          }, session.accessToken)
          : await researchRpc(raw.action, payload, raw.operationId));
        if (result?.state === "released" || raw.action === "approve_correction" && result?.state === "approved") await generate();
        return deliver(result);
      }
      if (!roles.includes("superAdmin") && !roles.includes("registrationWorkshopAdministrator")) return reply({ state: "denied" }, 403);
      if (request.method === "POST") {
        let raw: unknown; try { raw = await readStaffJson(request, 131072); } catch { return reply({ state: "invalid" }, 400); }
        const input = decodeCertificateStaffPayload(raw), nonce = readStaffFormToken(config, certificateObject(raw)?.formToken, origin, now), ip = staffIp(config, request);
        if (!input || !nonce || !ip) return reply({ state: "invalid" }, 400);
        if (["settings", "saveTemplate", "approveTemplate", "release", "approveCorrection"].includes(input.action) && !roles.includes("superAdmin")) return reply({ state: "denied" }, 403);
        if (input.action === "settings" && (input.settings?.enabled || input.settings?.surveysEnabled)) return reply({ state: "enable_not_allowed" }, 409);
        if (input.action === "release" && process.env.CERTIFICATES_ENABLED !== "true") return reply({ state: "closed" }, 503);
        const rate = certificateObject(await backend.rpc("msrc_staff_form_claim", { nonce_hash: staffHash(config, "nonce", nonce), ip_hash: staffHash(config, "ip", ip) }));
        if (rate?.state !== "claimed") return reply({ state: "limited" }, 429);
        const result = certificateObject(await backend.rpc("msrc_staff_certificates_manage", { edition_key: config.editionKey, input }, session.accessToken));
        if (!["saved", "released", "revoked", "reissued", "updated", "approved", "rejected"].includes(String(result?.state))) {
          const state = typeof result?.state === "string" ? result.state : "unavailable";
          return reply({ state }, state === "denied" ? 403 : state === "closed" ? 503 : 409);
        }
        if (["released", "reissued"].includes(String(result?.state))) {
          // Release is committed first; an interrupted renderer leaves durable pending jobs.
          await generate();
        }
      }
      const current = decodeCertificateStaffResponse(await backend.rpc("msrc_staff_certificates_read", { edition_key: config.editionKey }, session.accessToken));
      return current ? reply(current, current.state === "ready" ? 200 : current.state === "denied" ? 403 : 503) : reply({ state: "unavailable" }, 503);
    } catch (error) { return reply({ state: error instanceof StaffRpcMissingError ? "area-not-ready" : "unavailable" }, 503); }
  };
}
export const handleCertificateStaff = createCertificateStaffHandler();
export const handleResearchCertificateStaff = createCertificateStaffHandler({ research: true });
