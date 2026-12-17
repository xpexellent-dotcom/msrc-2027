import "server-only";

import { createParticipantBackend } from "@/features/participant-accounts/backend.server";
import { getParticipantConfig } from "@/features/participant-accounts/config.server";
import { nativeTokenNeedsRefresh as participantTokenNeedsRefresh, participantCookie, participantOrigin, readParticipantJson, readParticipantSession } from "@/features/participant-accounts/security.server";
import { participantReady, verifiedClaims } from "@/features/registration/handler.server";
import { readResearchParticipantFormToken, researchParticipantFormToken } from "@/features/research-judging/participant-security.server";
import { createStaffBackend, StaffRpcMissingError } from "@/features/staff-portal/backend.server";
import { getStaffConfig } from "@/features/staff-portal/config.server";
import { readStaffToolAuthority } from "@/features/staff-portal/handler.server";
import { nativeTokenNeedsRefresh, readStaffFormToken, readStaffJson, readStaffSession, staffCookie, staffFormToken, staffHash, staffIp, staffOrigin } from "@/features/staff-portal/security.server";
import { archiveMutation, archiveObject, decodeOwnerArchive, decodeStaffArchive } from "./contract";
import { archiveEnabled, ArchiveRpcMissing, archiveServiceRpc } from "./read.server";

const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow, noarchive", "Referrer-Policy": "no-referrer" };
type Reply = (body: Record<string, unknown>, status?: number) => Response;
type Authority = {
  staff: boolean;
  formToken: string;
  readJson: (request: Request) => Promise<unknown>;
  checkToken: (value: unknown) => Promise<boolean | "limited">;
  rpc: (action: string, payload: Record<string, unknown>, operationId: string | null) => Promise<unknown>;
};

function replyWithCookie(cookie: () => string | undefined): Reply {
  return (body, status = 200) => {
    const session = cookie();
    return Response.json(body, { status, headers: { ...headers, ...(session ? { "Set-Cookie": session } : {}) } });
  };
}

function validRequest(request: Request, origin: string | null) {
  const supplied = request.headers.get("origin");
  return !!origin && !new URL(request.url).search && [null, "same-origin", "none"].includes(request.headers.get("sec-fetch-site"))
    && (supplied === null || supplied === origin) && (request.method !== "POST" || supplied === origin);
}

function failure(state: unknown, reply: Reply): Response {
  if (state === "closed") return reply({ state }, 503);
  if (state === "denied") return reply({ state }, 403);
  if (state === "invalid") return reply({ state }, 400);
  if (state === "locked" || state === "conflict") return reply({ state }, 409);
  return reply({ state: "unavailable" }, 503);
}

async function handleArchive(request: Request, authority: Authority, reply: Reply): Promise<Response> {
  if (!archiveEnabled()) return reply({ state: "closed" }, 503);
  if (request.method === "GET") {
    const raw = await authority.rpc("list", {}, null);
    if (!archiveEnabled()) return reply({ state: "closed" }, 503);
    const result = authority.staff ? decodeStaffArchive(raw) : decodeOwnerArchive(raw);
    return result ? reply({ ...result, formToken: authority.formToken }) : failure(archiveObject(raw)?.state, reply);
  }
  let raw: unknown;
  try { raw = await authority.readJson(request); } catch { return reply({ state: "invalid" }, 400); }
  const input = archiveMutation(raw, authority.staff);
  if (!input) return reply({ state: "invalid" }, 400);
  const valid = await authority.checkToken(archiveObject(raw)?.formToken);
  if (valid !== true) return valid === "limited" ? reply({ state: "limited" }, 429) : reply({ state: "invalid" }, 400);
  if (!archiveEnabled()) return reply({ state: "closed" }, 503);
  const result = archiveObject(await authority.rpc(input.action, input.payload, input.operationId));
  const success = input.action === "prepare" ? "prepared" : input.action === "publish" ? "published" : "saved";
  return result?.state === success ? reply({ state: success }) : failure(result?.state, reply);
}

export async function handleOwnerArchive(request: Request): Promise<Response> {
  let cookie: string | undefined;
  const reply = replyWithCookie(() => cookie);
  if (!archiveEnabled()) return reply({ state: "closed" }, 503);
  if (request.method !== "GET" && request.method !== "POST") return reply({ state: "invalid" }, 405);
  const readiness = getParticipantConfig();
  if (readiness.state !== "ready") return reply({ state: "closed" }, 503);
  const { config } = readiness;
  const origin = participantOrigin(config, request);
  if (!origin || !validRequest(request, origin)) return reply({ state: "invalid" }, 400);
  try {
    const backend = createParticipantBackend(config);
    const now = Date.now();
    if (!await participantReady(config, backend)) return reply({ state: "closed" }, 503);
    let session = readParticipantSession(config, request, now);
    if (!session) return reply({ state: "denied" }, 401);
    if (participantTokenNeedsRefresh(session.accessToken, now)) {
      const refreshed = await backend.refresh(session.refreshToken);
      if (!refreshed || refreshed.actorId !== session.actorId || refreshed.sessionId !== session.sessionId) {
        cookie = participantCookie(config, null, now);
        return reply({ state: "denied" }, 401);
      }
      session = { ...session, ...refreshed };
      cookie = participantCookie(config, session, now);
    }
    if (await backend.identity(session.accessToken) !== session.actorId) return reply({ state: "denied" }, 401);
    const { actorId, sessionId, accessToken } = session;
    const claims = verifiedClaims(accessToken, actorId, sessionId, now);
    if (!claims) return reply({ state: "denied" }, 401);
    return await handleArchive(request, {
      staff: false, formToken: researchParticipantFormToken(config, origin, actorId, sessionId, now), readJson: readParticipantJson,
      checkToken: async (token) => readResearchParticipantFormToken(config, token, origin, actorId, sessionId, now),
      rpc: (action, payload, operationId) => archiveServiceRpc(config, "msrc_research_archive_owner", {
        edition_key: config.editionKey, session_claims: claims, action, payload, operation_id: operationId,
      }),
    }, reply);
  } catch (error) { return reply({ state: error instanceof ArchiveRpcMissing ? "area-not-ready" : "unavailable" }, 503); }
}

export async function handleStaffArchive(request: Request): Promise<Response> {
  let cookie: string | undefined;
  const reply = replyWithCookie(() => cookie);
  if (!archiveEnabled()) return reply({ state: "closed" }, 503);
  if (request.method !== "GET" && request.method !== "POST") return reply({ state: "invalid" }, 405);
  const readiness = getStaffConfig();
  if (readiness.state !== "ready") return reply({ state: "closed" }, 503);
  const { config } = readiness;
  const origin = staffOrigin(config, request);
  if (!origin || !validRequest(request, origin)) return reply({ state: "invalid" }, 400);
  try {
    const backend = createStaffBackend(config);
    const now = Date.now();
    const status = archiveObject(await backend.rpc("msrc_staff_status"));
    if (status?.enabled !== true || status.emailDailyLimit !== config.emailDailyLimit) return reply({ state: "closed" }, 503);
    let session = readStaffSession(config, request, now);
    if (!session) return reply({ state: "denied" }, 403);
    if (nativeTokenNeedsRefresh(session.accessToken, now)) {
      const refreshed = await backend.refresh(session.refreshToken);
      if (!refreshed || refreshed.actorId !== session.actorId || refreshed.sessionId !== session.sessionId) return reply({ state: "denied" }, 403);
      session = { ...session, ...refreshed };
      cookie = staffCookie(config, session, now);
    }
    const authority = await readStaffToolAuthority(config, backend, session, now);
    if (!authority || authority.context.timing.absoluteExpiresAtMs !== session.deadline || !authority.profile.roles.some((role) => role === "scientificAdministrator" || role === "superAdmin")) {
      return reply({ state: "denied" }, 403);
    }
    const { accessToken } = session;
    return await handleArchive(request, {
      staff: true, formToken: staffFormToken(config, origin, now), readJson: readStaffJson,
      checkToken: async (token) => {
        const nonce = readStaffFormToken(config, token, origin, now), ip = staffIp(config, request);
        if (!nonce || !ip) return false;
        const claimed = archiveObject(await backend.rpc("msrc_staff_form_claim", { nonce_hash: staffHash(config, "nonce", nonce), ip_hash: staffHash(config, "ip", ip) }));
        return claimed?.state === "claimed" ? true : "limited";
      },
      rpc: (action, payload, operationId) => backend.rpc("msrc_staff_research_archive", { edition_key: config.editionKey, action, payload, operation_id: operationId }, accessToken),
    }, reply);
  } catch (error) { return reply({ state: error instanceof StaffRpcMissingError ? "area-not-ready" : "unavailable" }, 503); }
}
