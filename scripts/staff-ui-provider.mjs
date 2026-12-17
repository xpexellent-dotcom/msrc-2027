/** BL-AUTH-01 readiness stub and ENG-079 loopback UI fixtures.
 * This is deliberately not proof of database, Auth or email enforcement. */
import http from "node:http";
import { SESSION_POLICY } from "../src/config/session-policy.ts";
import { fixtureQueuePage, scienceRows } from "../tests/staff-e2e/helpers/science-queue.ts";
import { createBlindedReviewFixture } from "../tests/staff-e2e/helpers/blinded-review.ts";
import { createDecisionReleaseFixture } from "../tests/decision-release-e2e/helpers/release-fixture.ts";
import { startDecisionReleaseParticipants } from "./decision-release-participant-provider.mjs";

// ENG-079 fixtures are loopback-only and synthetic. They exercise the real app
// handlers; they do not simulate PostgreSQL authorization or real Auth assurance.
const fixtures = new Map();
const reviewWorkflows = new Map();
const releaseWorkflows = new Map();
const releaseEnabled = process.env.DECISION_RELEASE_UI_PROVIDER_ENABLED === "true";
const consumedNonces = new Set();
const send = (response, body, status = 200) => response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body));

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1:3220");
  if (request.socket.remoteAddress !== "127.0.0.1" && request.socket.remoteAddress !== "::ffff:127.0.0.1") {
    response.writeHead(403).end(); return;
  }
  if (url.pathname === "/health") { response.writeHead(200, { "Content-Type": "application/json" }).end('{"synthetic":true}'); return; }
  let claims; try { claims = JSON.parse(Buffer.from((request.headers.authorization ?? "").replace(/^Bearer /, "").split(".")[1], "base64url").toString()); } catch { claims = {}; }
  const current = fixtures.get(claims.sub);
  if (url.pathname === "/auth/v1/user" && request.headers.apikey === "sb_publishable_staff_mock_only" && current) return send(response, { id: claims.sub, email: "synthetic-staff@example.invalid", email_confirmed_at: new Date(current.now).toISOString(), app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: new Date(current.now).toISOString() });
  if (request.method !== "POST") return send(response, {}, 404);
  let size = 0, raw = ""; for await (const chunk of request) { size += chunk.length; if (size > 65536) return send(response, {}, 413); raw += chunk; }
  let input; try { input = JSON.parse(raw); } catch { return send(response, {}, 400); }
  if (url.pathname === "/__synthetic/organizer-fixture" && request.headers.apikey === "sb_secret_staff_mock_only" && input.actorId) {
    if (input.blindedReview && !reviewWorkflows.has(input.blindedReview.key)) {
      reviewWorkflows.set(input.blindedReview.key, createBlindedReviewFixture(input.blindedReview.ids));
    }
    if (releaseEnabled && input.decisionRelease && !releaseWorkflows.has(input.decisionRelease.key)) {
      releaseWorkflows.set(input.decisionRelease.key, createDecisionReleaseFixture(input.decisionRelease));
    }
    fixtures.set(input.actorId, { ...input, actions: [] });
    return send(response, { synthetic: true });
  }
  if (url.pathname === "/__synthetic/organizer-actions" && request.headers.apikey === "sb_secret_staff_mock_only") return send(response, { actions: fixtures.get(input.actorId)?.actions ?? [] });
  if (releaseEnabled && url.pathname === "/__synthetic/decision-release-state" && request.headers.apikey === "sb_secret_staff_mock_only") {
    const workflow = releaseWorkflows.get(input.key);
    return send(response, workflow?.status() ?? {}, workflow ? 200 : 404);
  }
  if (url.pathname === "/__synthetic/organizer-dashboard" && request.headers.apikey === "sb_secret_staff_mock_only") {
    const fixture = fixtures.get(input.actorId);
    if (!fixture) return send(response, {}, 404);
    if (input.dashboard) fixture.dashboard = input.dashboard;
    fixture.dashboardState = input.state ?? "ready";
    return send(response, { synthetic: true });
  }
  if (url.pathname === "/rest/v1/rpc/msrc_staff_status" && request.headers.apikey === "sb_secret_staff_mock_only") return send(response, { enabled: true, emailDailyLimit: 40, passwordChangeEnabled: process.env.STAFF_PASSWORD_UI_PROVIDER_ENABLED === "true" });
  if (url.pathname === "/rest/v1/rpc/msrc_staff_form_claim" && request.headers.apikey === "sb_secret_staff_mock_only") {
    if (typeof input.nonce_hash !== "string" || consumedNonces.has(input.nonce_hash)) return send(response, { state: "limited" });
    consumedNonces.add(input.nonce_hash); return send(response, { state: "claimed" });
  }
  if (!current || request.headers.apikey !== "sb_publishable_staff_mock_only") return send(response, {}, 403);
  const activityAt = Date.now(), superAdmin = current.roles.includes("superAdmin");
  const context = { schemaVersion: 1, editionId: "synthetic-staff-2027", principal: { userId: claims.sub, sessionId: claims.session_id }, privileged: true, authenticationTier: superAdmin ? "super_admin" : "staff", sessionPolicySatisfied: true, reason: null, mfaValid: superAdmin, passwordValid: true, staffEmailValid: !superAdmin, emailVerified: true,
    timing: { startedAt: new Date(current.now).toISOString(), lastActivityAt: new Date(activityAt).toISOString(), absoluteExpiresAt: new Date(current.deadline).toISOString(), idleExpiresAt: new Date(activityAt + SESSION_POLICY.privilegedIdleSeconds * 1000).toISOString(), authenticatedAt: new Date(current.now).toISOString() }, policy: SESSION_POLICY, operationalAccessReady: false, privilegedAccessReady: false };
  if (["/rest/v1/rpc/msrc_session_context", "/rest/v1/rpc/msrc_session_activity"].includes(url.pathname)) return send(response, context);
  if (url.pathname === "/rest/v1/rpc/msrc_staff_profile") return send(response, { schemaVersion: 1, actorId: claims.sub, name: "Synthetic Staff", roles: current.roles, session: context });
  if (url.pathname === "/rest/v1/rpc/msrc_staff_summary") return send(response, { state: "ready", summary: {} });
  if (url.pathname === "/rest/v1/rpc/msrc_staff_audit") return send(response, { state: "ready", rows: [] });
  if (url.pathname === "/rest/v1/rpc/msrc_staff_people") {
    if (!superAdmin) return send(response, { state: "denied" });
    return send(response, { state: "ready", staff: [{ actorId: claims.sub, name: "Synthetic Staff", email: "synthetic-staff@example.invalid",
      roles: current.roles, status: "active", lastSignIn: null }], invitations: [] });
  }
  if (url.pathname === "/rest/v1/rpc/msrc_staff_participants") {
    if (!superAdmin && !current.roles.includes("registrationWorkshopAdministrator")) return send(response, { state: "denied" });
    return send(response, { state: "ready", rows: [
      { actorId: "fd000000-0000-4000-8000-000000000001", name: "Synthetic Participant", email: "participant@example.invalid",
        status: "verified", createdAt: new Date(current.now).toISOString(), identityMasked: "••••••1234" },
      { actorId: "fd000000-0000-4000-8000-000000000002", name: "Synthetic Pending Participant", email: "pending@example.invalid",
        status: "unverified", createdAt: new Date(current.now).toISOString(), identityMasked: null },
    ] });
  }
  if (url.pathname === "/rest/v1/rpc/msrc_staff_research_list_page" && current.scienceQueue) {
    const name = "msrc_staff_research_list_page";
    current.actions.push({ name, ...input });
    if (!current.roles.includes("scientificAdministrator") || input.edition_key !== "synthetic-staff-2027") return send(response, { state: "denied" });
    return send(response, fixtureQueuePage(scienceRows, input.work_stage, input.search_query, input.after_submission_id, input.page_size));
  }
  if (url.pathname.startsWith("/rest/v1/rpc/msrc_staff_research_") && current.blindedReview) {
    const name = url.pathname.slice("/rest/v1/rpc/".length);
    current.actions.push({ name, ...input });
    const reply = reviewWorkflows.get(current.blindedReview.key);
    return send(response, reply(claims.sub, current.roles, name.slice("msrc_staff_research_".length), input));
  }
  if (releaseEnabled && url.pathname.startsWith("/rest/v1/rpc/msrc_staff_research_") && current.decisionRelease) {
    if (!current.roles.some((role) => ["scientificAdministrator", "superAdmin"].includes(role))) return send(response, { state: "denied" });
    const name = url.pathname.slice("/rest/v1/rpc/".length);
    current.actions.push({ name, ...input });
    return send(response, releaseWorkflows.get(current.decisionRelease.key).staff(name.slice("msrc_staff_research_".length), input));
  }
  if (!url.pathname.startsWith("/rest/v1/rpc/msrc_staff_dashboard")) return send(response, {}, 404);
  if (current.missing) return send(response, { code: "PGRST202" }, 404);
  const name = url.pathname.slice("/rest/v1/rpc/".length);
  current.actions.push({ name, ...input });
  if (name === "msrc_staff_dashboard") {
    const state = current.dashboardState ?? "ready";
    if (state !== "ready") return send(response, { state });
    const { participantAccounts, ...dashboard } = current.dashboard;
    return send(response, { state, dashboard, ...(participantAccounts ? { participantAccounts } : {}) });
  }
  if (name === "msrc_staff_dashboard_find") return send(response, superAdmin ? { state: "ready", matches: current.matches ?? [] } : { state: "denied" });
  if (name === "msrc_staff_dashboard_audit") return send(response, superAdmin ? { state: "ready", events: current.events ?? [], hasMore: false } : { state: "denied" });
  if (name === "msrc_staff_dashboard_export") {
    if (current.exportFailures > 0) { current.exportFailures -= 1; return send(response, { state: "unavailable" }, 503); }
    if (input.export_kind === "personal" && !superAdmin) return send(response, { state: "denied" });
    if (input.export_kind === "aggregate") {
      const rows = current.dashboard.cells.map((cell) => [cell.module, cell.dimension, cell.value, cell.count]);
      return send(response, { state: "ready", columns: ["module", "dimension", "value", "count"], rows });
    }
    if (input.export_kind === "personal") return send(response, { state: "ready", columns: ["module", "reference", "status", "actorId", "name", "email"], rows: [["registrations", "SYNTHETIC-REF", "approved", claims.sub, "=Synthetic مشارك", "synthetic@example.invalid"]] });
    return send(response, { state: "ready", columns: ["module", "reference", "status"], rows: [["registrations", "=Synthetic", "approved"], ["registrations", "+formula", "approved"], ["registrations", "@formula", "approved"]] });
  }
  return send(response, {}, 404);
});
server.listen(3220, "127.0.0.1");
const participantServer = releaseEnabled ? startDecisionReleaseParticipants((actorId) => {
  for (const workflow of releaseWorkflows.values()) {
    const applicant = workflow.participant(actorId);
    if (applicant) return applicant;
  }
  return null;
}) : null;
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { server.close(); participantServer?.close(); });
