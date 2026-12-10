import http from "node:http";
import { SESSION_POLICY } from "../src/config/session-policy.ts";
import { releaseCloseAt, releaseOpenAt } from "../tests/decision-release-e2e/helpers/release-fixture.ts";

const secret = "sb_secret_participant_mock_only";
const publishable = "sb_publishable_participant_mock_only";
const edition = "synthetic-participants-2027";
const send = (response, data, status = 200) => response.writeHead(status, {
  "Content-Type": "application/json", "Cache-Control": "no-store",
}).end(JSON.stringify(data));

/** Shares receipts with the staff provider. All requests and identities are disposable and loopback-only. */
export function startDecisionReleaseParticipants(findApplicant) {
  if (process.env.VERCEL || process.env.VERCEL_ENV || process.env.DECISION_RELEASE_UI_PROVIDER_ENABLED !== "true") throw new Error("Decision release fixture must run in the local verification configuration");
  const server = http.createServer(async (request, response) => {
    if (!["127.0.0.1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress)) return send(response, {}, 403);
    const path = new URL(request.url ?? "/", "http://127.0.0.1:3218").pathname;
    if (path === "/health") return send(response, { synthetic: true });
    let claims;
    try { claims = JSON.parse(Buffer.from((request.headers.authorization ?? "").split(".")[1], "base64url").toString()); }
    catch { claims = {}; }
    const apiKey = request.headers.apikey;
    const applicant = findApplicant(claims.sub);
    const signed = apiKey === publishable && applicant?.sessionId === claims.session_id && claims.exp * 1000 > Date.now();
    if (request.method === "GET" && path === "/auth/v1/user") {
      if (!signed || !applicant) return send(response, {}, 401);
      return send(response, { id: applicant.actorId, aud: "authenticated", role: "authenticated", email: applicant.profile.email,
        email_confirmed_at: "2026-10-16T00:00:00.000Z", app_metadata: { provider: "email", providers: ["email"] }, user_metadata: {}, created_at: "2026-10-16T00:00:00.000Z" });
    }
    if (request.method !== "POST" || ![secret, publishable].includes(apiKey)) return send(response, {}, 404);
    let raw = "";
    for await (const chunk of request) { raw += chunk; if (Buffer.byteLength(raw) > 65_536) return send(response, {}, 413); }
    let args;
    try { args = JSON.parse(raw); } catch { return send(response, {}, 400); }
    if (apiKey === secret && path === "/rest/v1/rpc/msrc_participant_status") return send(response, { enabled: true, ageEnforcementReady: true, retentionEnforcementReady: true,
      cleanupEnabled: true, privacyVersion: "synthetic-privacy-ci-v1", emailDailyLimit: 40 });
    if (apiKey === secret && path === "/rest/v1/rpc/msrc_abstracts_status" && args.edition_key === edition) return send(response, {
      enabled: true, documentVersion: 2, settingsComplete: true,
      window: { similarityPolicyVersion: 1, version: 1, enabled: false, opensAt: releaseOpenAt, closesAt: releaseCloseAt,
        evidenceReady: true, similarityReady: true, participantEnabled: true, privacyReady: true, emailReady: true, retentionReady: true, observedAt: new Date().toISOString() },
    });
    if (signed && applicant) {
      const session = { schemaVersion: 1, editionId: edition, principal: { userId: applicant.actorId, sessionId: applicant.sessionId },
        privileged: false, authenticationTier: "participant", sessionPolicySatisfied: true, reason: null, mfaValid: false, passwordValid: true, staffEmailValid: false, emailVerified: true,
        timing: { startedAt: new Date(applicant.now).toISOString(), lastActivityAt: new Date().toISOString(), absoluteExpiresAt: new Date(applicant.deadline).toISOString(),
          idleExpiresAt: null, authenticatedAt: new Date(applicant.now).toISOString() }, policy: SESSION_POLICY, operationalAccessReady: false, privilegedAccessReady: false };
      if (path === "/rest/v1/rpc/msrc_participant_account_details") return send(response, { email: applicant.profile.email, createdAt: "2026-10-16T00:00:00.000Z" });
      if (args.edition_key !== edition) return send(response, {}, 403);
      if (path === "/rest/v1/rpc/msrc_session_context") return send(response, session);
      if (path === "/rest/v1/rpc/msrc_participant_profile") return send(response, { schemaVersion: 1, accountState: "verified", name: applicant.profile.name, operationalAccessReady: false, session });
    }
    const owner = findApplicant(args.session_claims?.sub);
    if (apiKey === secret && args.edition_key === edition && owner && owner.sessionId === args.session_claims.session_id) {
      if (path === "/rest/v1/rpc/msrc_participant_profile_complete") return send(response, { state: "ready", complete: true });
      if (["/rest/v1/rpc/msrc_abstracts_me_with_progress", "/rest/v1/rpc/msrc_abstracts_me"].includes(path)) return send(response, owner.receipt);
    }
    return send(response, {}, 404);
  });
  return server.listen(3218, "127.0.0.1");
}
