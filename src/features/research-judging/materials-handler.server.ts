import "server-only";

import { explicitUtc } from "@/features/submissions/submission-window";
import { createParticipantBackend } from "@/features/participant-accounts/backend.server";
import { getParticipantConfig } from "@/features/participant-accounts/config.server";
import { nativeTokenNeedsRefresh, participantCookie, participantOrigin, readParticipantJson, readParticipantSession } from "@/features/participant-accounts/security.server";
import { participantReady, verifiedClaims } from "@/features/registration/handler.server";
import { createStaffBackend, StaffRpcMissingError } from "@/features/staff-portal/backend.server";
import { getStaffConfig } from "@/features/staff-portal/config.server";
import { readStaffToolAuthority } from "@/features/staff-portal/handler.server";
import { nativeTokenNeedsRefresh as staffTokenNeedsRefresh, readStaffFormToken, readStaffJson, readStaffSession, staffCookie, staffFormToken, staffHash, staffIp, staffOrigin } from "@/features/staff-portal/security.server";
import { materialActionPayload, materialBucket, materialFileInput, projectMaterialArea } from "./materials-contract";
import { materialScannerConfig, researchMaterialsEnabled } from "./materials-config.server";
import { materialServiceRpc } from "./materials-service.server";
import { createMaterialStorage, materialObjectPath, type MaterialStorage } from "./materials-storage.server";
import { ResearchParticipantRpcMissingError } from "./participant-backend.server";
import { readResearchParticipantFormToken, researchParticipantFormToken } from "./participant-security.server";
import { integer, record, uuid } from "./staff-contract";

const privateHeaders = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow, noarchive", "Referrer-Policy": "no-referrer" };
type Reply = (body: Record<string, unknown>, status?: number) => Response;
type Authority = {
  staff: boolean;
  testMode: boolean;
  formToken: string;
  checkForm: (value: unknown) => Promise<boolean | "limited">;
  readJson: (request: Request) => Promise<unknown>;
  rpc: (action: string, payload: Record<string, unknown>, operationId?: string) => Promise<unknown>;
  storage: () => MaterialStorage;
};

function requestTarget(request: Request, origin: string | null) {
  const query = new URL(request.url).searchParams;
  const source = request.headers.get("origin");
  const fileId = query.get("file");
  if (!origin || ![null, "none", "same-origin"].includes(request.headers.get("sec-fetch-site")) || source && source !== origin
    || request.method === "POST" && (source !== origin || query.size) || query.size && (query.size !== 1 || !uuid(fileId))) return null;
  return { fileId: fileId?.toLowerCase() ?? null };
}

function privateObject(result: Record<string, unknown>, fileId: string) {
  return result.bucket === materialBucket && materialObjectPath(result.path) && result.path.split("/")[1]?.split(".")[0] === fileId ? result.path : null;
}

function failure(reply: Reply, state: unknown) {
  if (state === "denied" || state === "not_found") return reply({ state: "denied" }, 403);
  if (state === "closed") return reply({ state }, 503);
  if (state === "limited") return reply({ state }, 429);
  if (typeof state === "string" && ["conflict", "expired", "locked", "invalid", "upload_missing", "file_unavailable"].includes(state)) return reply({ state }, 409);
  return reply({ state: "unavailable" }, 503);
}

async function handleAuthorized(request: Request, authority: Authority, fileId: string | null, reply: Reply) {
  if (!researchMaterialsEnabled()) return reply({ state: "closed" }, 503);
  if (request.method === "GET") {
    const raw = await authority.rpc(fileId ? "file_read" : "list", fileId ? { fileId } : {});
    const result = record(raw);
    if (fileId) {
      if (!result || result.state !== "available") return failure(reply, result?.state);
      const path = privateObject(result, fileId);
      if (!path || result.fileId !== fileId || !materialFileInput(result.name)) return reply({ state: "unavailable" }, 503);
      const url = await authority.storage().sign(path, false);
      const response = reply({}, 303);
      response.headers.set("Location", url);
      return response;
    }
    if (result?.state !== "ready") return failure(reply, result?.state);
    const list = projectMaterialArea(raw, authority.staff);
    return list ? reply({ ...list, uploadsEnabled: list.uploadsEnabled && Boolean(materialScannerConfig(authority.testMode)), formToken: authority.formToken })
      : reply({ state: "unavailable" }, 503);
  }
  if (!materialScannerConfig(authority.testMode)) return reply({ state: "closed" }, 503);
  let body: Record<string, unknown> | null;
  try { body = record(await authority.readJson(request)); } catch { return reply({ state: "invalid" }, 400); }
  if (!body || Object.keys(body).sort().join(",") !== "action,formToken,operationId,payload" || !uuid(body.operationId) || typeof body.action !== "string") return reply({ state: "invalid" }, 400);
  const payload = materialActionPayload(body.action, body.payload, authority.staff);
  if (!payload) return reply({ state: "invalid" }, 400);
  const form = await authority.checkForm(body.formToken);
  if (form !== true) return reply({ state: form === "limited" ? "limited" : "invalid" }, form === "limited" ? 429 : 400);
  if (!researchMaterialsEnabled()) return reply({ state: "closed" }, 503);
  const result = record(await authority.rpc(body.action, payload, body.operationId));
  if (!result) return failure(reply, null);
  if (body.action === "reserve" && result.state === "reserved") {
    const path = uuid(result.fileId) ? privateObject(result, result.fileId) : null;
    const extension = materialFileInput(payload.name, payload.mime);
    if (!path || !extension || path !== `${String(payload.requestId).toLowerCase()}/${String(result.fileId)}.${extension}` || result.version !== Number(payload.expectedVersion) + 1) return reply({ state: "unavailable" }, 503);
    const uploadUrl = await authority.storage().sign(path, true);
    return reply({ state: "reserved", fileId: result.fileId, version: result.version, uploadUrl });
  }
  if (body.action === "finalize" && result.state === "submitted") {
    if (typeof result.fileId !== "string" || result.fileId !== String(payload.fileId).toLowerCase() || !integer(result.version, 1)
      || result.version !== payload.expectedVersion || !result.finalizedAt || !explicitUtc(result.finalizedAt)) return reply({ state: "unavailable" }, 503);
    return reply({ state: "submitted", fileId: result.fileId, version: result.version, finalizedAt: result.finalizedAt });
  }
  if (body.action === "prepare_request" && result.state === "prepared" || body.action === "publish_request" && result.state === "published") return reply({ state: result.state, formToken: authority.formToken });
  return failure(reply, result.state);
}

export async function handleParticipantMaterials(request: Request): Promise<Response> {
  let cookie: string | undefined;
  const reply: Reply = (body, status = 200) => Response.json(body, { status, headers: { ...privateHeaders, ...(cookie ? { "Set-Cookie": cookie } : {}) } });
  if (!researchMaterialsEnabled()) return reply({ state: "closed" }, 503);
  if (request.method !== "GET" && request.method !== "POST") return reply({ state: "invalid" }, 405);
  const readiness = getParticipantConfig();
  if (readiness.state !== "ready") return reply({ state: "closed" }, 503);
  const { config } = readiness;
  const origin = participantOrigin(config, request);
  const target = requestTarget(request, origin);
  if (!target || !origin) return reply({ state: "invalid" }, 400);
  try {
    const backend = createParticipantBackend(config);
    if (!await participantReady(config, backend)) return reply({ state: "closed" }, 503);
    const now = Date.now();
    let session = readParticipantSession(config, request, now);
    if (!session) return reply({ state: "denied" }, 401);
    if (nativeTokenNeedsRefresh(session.accessToken, now)) {
      const fresh = await backend.refresh(session.refreshToken);
      if (!fresh || fresh.actorId !== session.actorId || fresh.sessionId !== session.sessionId) {
        cookie = participantCookie(config, null, now);
        return reply({ state: "denied" }, 401);
      }
      session = { ...session, ...fresh };
      cookie = participantCookie(config, session, now);
    }
    if (await backend.identity(session.accessToken) !== session.actorId) return reply({ state: "denied" }, 401);
    const claims = verifiedClaims(session.accessToken, session.actorId, session.sessionId, now);
    if (!claims) return reply({ state: "denied" }, 401);
    const { actorId, sessionId } = session;
    const rpc = materialServiceRpc(config);
    return await handleAuthorized(request, {
      staff: false, testMode: config.testMode, formToken: researchParticipantFormToken(config, origin, actorId, sessionId, now),
      checkForm: async (formToken) => readResearchParticipantFormToken(config, formToken, origin, actorId, sessionId, now), readJson: readParticipantJson,
      rpc: (action, payload, operationId) => rpc("msrc_research_materials", { edition_key: config.editionKey, session_claims: claims, action, payload, operation_id: operationId ?? null }),
      storage: () => createMaterialStorage(config),
    }, target.fileId, reply);
  } catch (error) { return reply({ state: error instanceof ResearchParticipantRpcMissingError ? "area-not-ready" : "unavailable" }, 503); }
}

export async function handleStaffMaterials(request: Request): Promise<Response> {
  let cookie: string | undefined;
  const reply: Reply = (body, status = 200) => Response.json(body, { status, headers: { ...privateHeaders, ...(cookie ? { "Set-Cookie": cookie } : {}) } });
  if (!researchMaterialsEnabled()) return reply({ state: "closed" }, 503);
  if (request.method !== "GET" && request.method !== "POST") return reply({ state: "invalid" }, 405);
  const readiness = getStaffConfig();
  if (readiness.state !== "ready") return reply({ state: "closed" }, 503);
  const { config } = readiness;
  const origin = staffOrigin(config, request);
  const target = requestTarget(request, origin);
  if (!target || !origin) return reply({ state: "invalid" }, 400);
  try {
    const backend = createStaffBackend(config);
    const status = record(await backend.rpc("msrc_staff_status"));
    if (status?.enabled !== true || status.emailDailyLimit !== config.emailDailyLimit) return reply({ state: "closed" }, 503);
    const now = Date.now();
    let session = readStaffSession(config, request, now);
    if (!session) return reply({ state: "denied" }, 403);
    if (staffTokenNeedsRefresh(session.accessToken, now)) {
      const fresh = await backend.refresh(session.refreshToken);
      if (!fresh || fresh.actorId !== session.actorId || fresh.sessionId !== session.sessionId) return reply({ state: "denied" }, 403);
      session = { ...session, ...fresh };
      cookie = staffCookie(config, session, now);
    }
    const authority = await readStaffToolAuthority(config, backend, session, now);
    if (!authority || authority.context.timing.absoluteExpiresAtMs !== session.deadline
      || !authority.profile.roles.some((role) => role === "scientificAdministrator" || role === "superAdmin")) return reply({ state: "denied" }, 403);
    const { accessToken } = session;
    return await handleAuthorized(request, {
      staff: true, testMode: config.testMode, formToken: staffFormToken(config, origin, now), readJson: readStaffJson,
      checkForm: async (formToken) => {
        const nonce = readStaffFormToken(config, formToken, origin, now);
        const ip = staffIp(config, request);
        if (!nonce || !ip) return false;
        const claimed = record(await backend.rpc("msrc_staff_form_claim", { nonce_hash: staffHash(config, "nonce", nonce), ip_hash: staffHash(config, "ip", ip) }));
        return claimed?.state === "claimed" ? true : "limited";
      },
      rpc: (action, payload, operationId) => backend.rpc("msrc_staff_research_materials", { edition_key: config.editionKey, action, payload, operation_id: operationId ?? null }, accessToken),
      storage: () => createMaterialStorage(config),
    }, target.fileId, reply);
  } catch (error) { return reply({ state: error instanceof StaffRpcMissingError ? "area-not-ready" : "unavailable" }, 503); }
}
