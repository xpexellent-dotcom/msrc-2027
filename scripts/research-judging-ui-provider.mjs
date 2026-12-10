/** ENG-078: loopback synthetic UI transport. Never database, Auth or permission proof. */
import http from "node:http";
import { randomUUID } from "node:crypto";
import { SESSION_POLICY } from "../src/config/session-policy.ts";
import { ownerResearchArchive, publicResearchArchive, seedResearchArchive, staffResearchArchive } from "./research-archive-ui-fixture.mjs";
import { awardReconciliation, createAwardFixture, participantAward, saveAwardSupervisor, staffAward, staffAwardWrite } from "./research-awards-ui-fixture.mjs";
import { claimResearchCertificates, createResearchCertificateFixture, finishResearchCertificate, ownerResearchCertificates, researchCertificateDownload, staffResearchCertificates } from "./research-certificates-ui-fixture.mjs";
import { closeResearchFixture, createResearchCloseoutFixture, reviewerCloseoutFixture } from "./research-closeout-ui-fixture.mjs";
import { claimFixtureScan, createMaterialsFixture, finishFixtureScan, fixtureScanStatus, participantMaterialsFixture, releaseFixtureScan, staffMaterialsFixture } from "./research-materials-ui-fixture.mjs";
import { handleMaterialsTransport } from "./research-materials-ui-storage.mjs";
import { createOnsiteFixture, onsiteAssignmentWrite, onsiteJudgeQueue, onsiteJudgingBasis, onsiteMaterialRead, onsiteStaffFixture, onsiteStaffProjection } from "./research-onsite-ui-fixture.mjs";
if (process.env.VERCEL || process.env.VERCEL_ENV) throw new Error("Synthetic provider is loopback-only");
const fixtures = new Map();
const presenterScenarios = new Map();
const archiveScenarios = new Map();
const send = (response, body, status = 200) => response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body));

function presenterScenario(fixture) {
  return presenterScenarios.get(fixture?.presenterScenario?.key);
}

function responseStatus(scenario, entry) {
  const allocation = scenario.publishedAllocations.get(entry.id);
  if (!allocation) return null;
  const allocationId = allocation.id;
  const deadline = scenario.windows.get(allocationId) ?? null;
  const receipt = scenario.receipts.get(allocationId);
  const now = scenario.now ?? Date.now();
  return { allocationId, deadline, state: receipt?.state ?? (!deadline ? "not_open" : now >= Date.parse(deadline) ? "expired" : "pending"), respondedAt: receipt?.respondedAt ?? null };
}

function participantEntries(scenario, fixture) {
  const entry = scenario.entries.find((row) => row.id === fixture.presenterScenario.ownerSubmissionId);
  if (!entry) return [];
  return [{ id: entry.id, reference: entry.reference, title: entry.title,
    presentationFormat: scenario.publishedAllocations.get(entry.id)?.format ?? null,
    ...(scenario.awards ? participantAward(scenario, entry) : { award: null, supervisorRequest: null }), presenterResponse: responseStatus(scenario, entry),
    ...(scenario.program ? { presentationSchedule: publishedSchedule(scenario, entry) } : {}),
  }];
}

function publishedSchedule(scenario, entry) {
  const publication = scenario.program?.publications.get(entry.id);
  return publication?.allocationId === scenario.publishedAllocations.get(entry.id)?.id ? publication?.schedule ?? null : null;
}

function staffSchedule(scenario, entry) {
  const draft = scenario.program.drafts.get(entry.id) ?? null;
  const published = publishedSchedule(scenario, entry);
  return { draft, published };
}

function sessionOccupancy(program, sessionId, excludeSubmissionId = null) {
  return [...program.publications.entries()].filter(([submissionId, { schedule }]) => submissionId !== excludeSubmissionId && schedule.sessionId === sessionId).length;
}

function sameRoom(left, right) {
  const normalized = (value) => value.trim().replace(/\s+/gu, " ").toLowerCase();
  return normalized(left.roomEn) === normalized(right.roomEn) || normalized(left.roomAr) === normalized(right.roomAr);
}

function savePresentationSession(program, payload) {
  const { sessionId, expectedVersion, format, titleEn, titleAr, roomEn, roomAr, startsAt, endsAt, capacity } = payload;
  const previous = program.sessions.get(sessionId);
  if (sessionId && (!previous || expectedVersion !== previous.version)) return { state: "conflict" };
  if (previous && sessionOccupancy(program, sessionId)) return { state: "locked" };
  const session = { id: previous?.id ?? randomUUID(), version: (previous?.version ?? 0) + 1, format, titleEn, titleAr, roomEn, roomAr, startsAt, endsAt, capacity };
  if ([...program.sessions.values()].some((other) => other.id !== session.id && sameRoom(session, other)
      && Date.parse(startsAt) < Date.parse(other.endsAt) && Date.parse(other.startsAt) < Date.parse(endsAt))) return { state: "overlap" };
  program.sessions.set(session.id, session);
  return { state: "updated" };
}

function writePresentationSchedule(scenario, { action, payload, operation_id: operationId }) {
  const program = scenario.program;
  const operation = program.operations.get(operationId);
  const fingerprint = JSON.stringify([action, payload]);
  if (operation) return operation.fingerprint === fingerprint ? operation.result : { state: "conflict" };
  const result = applyPresentationSchedule(scenario, action, payload);
  if (["updated", "prepared", "published"].includes(result.state)) program.operations.set(operationId, { fingerprint, result });
  return result;
}

function applyPresentationSchedule(scenario, action, payload) {
  const program = scenario.program;
  if (action === "save_presentation_session") return savePresentationSession(program, payload);
  const entry = scenario.entries.find((row) => row.id === payload.submissionId);
  if (!entry) return { state: "denied" };
  const active = scenario.publishedAllocations.get(entry.id);
  const allocation = [entry.allocation, active].find((item) => item?.id === payload.allocationId);
  if (payload.expectedVersion !== entry.version || !allocation) return { state: "conflict" };
  if (action === "prepare_presentation_slot") {
    const session = program.sessions.get(payload.sessionId);
    if (!session || session.version !== payload.sessionVersion || session.format !== allocation.format) return { state: "conflict" };
    program.drafts.set(entry.id, { id: randomUUID(), allocationId: allocation.id, sessionId: session.id, sessionVersion: session.version });
    return { state: "prepared" };
  }
  if (action !== "publish_presentation_slot") return { state: "invalid" };
  const draft = program.drafts.get(entry.id);
  const session = program.sessions.get(draft?.sessionId);
  if (!draft || draft.id !== payload.scheduleId || draft.allocationId !== payload.allocationId || !session || draft.sessionVersion !== session.version) return { state: "conflict" };
  if (sessionOccupancy(program, session.id, entry.id) >= session.capacity) return { state: "full" };
  const { titleEn, titleAr, roomEn, roomAr, startsAt, endsAt } = session;
  program.publications.set(entry.id, { allocationId: draft.allocationId, schedule: { id: draft.id, sessionId: session.id, titleEn, titleAr, roomEn, roomAr, startsAt, endsAt } });
  program.drafts.delete(entry.id);
  allocation.published = true;
  scenario.publishedAllocations.set(entry.id, allocation);
  return { state: "published" };
}

function openPresenterResponse(scenario, input) {
  const entry = scenario.entries.find((row) => row.id === input.submission_id);
  if (!entry || scenario.publishedAllocations.get(entry.id)?.id !== input.allocation_id || entry.version !== input.expected_version) return { state: "conflict" };
  const deadline = Date.parse(input.response_deadline), now = scenario.now ?? Date.now();
  if (!Number.isFinite(deadline) || now >= deadline) return { state: "invalid" };
  if (scenario.windows.has(input.allocation_id)) return { state: "locked" };
  scenario.windows.set(input.allocation_id, new Date(deadline).toISOString());
  return { state: "updated", presenterResponse: responseStatus(scenario, entry) };
}

function savePresenterResponse(scenario, fixture, input) {
  const entry = scenario.entries.find((row) => row.id === fixture.presenterScenario.ownerSubmissionId && scenario.publishedAllocations.get(row.id)?.id === input.allocation_id);
  if (!entry) return { state: "denied" };
  const status = responseStatus(scenario, entry);
  const receipt = scenario.receipts.get(input.allocation_id);
  if (receipt?.operationId === input.operation_id) return { state: receipt.response === input.response ? "saved" : "conflict", presenterResponse: status };
  if (status.state === "expired") return { state: "expired" };
  if (status.state !== "pending") return { state: "locked" };
  const updated = { operationId: input.operation_id, response: input.response, state: input.response === "confirm" ? "confirmed" : "declined",
    respondedAt: new Date(scenario.now ?? Date.now()).toISOString() };
  scenario.receipts.set(input.allocation_id, updated);
  return { state: "saved", presenterResponse: responseStatus(scenario, entry) };
}

const server = http.createServer(async (request, response) => {
  if (!["127.0.0.1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress)) return send(response, {}, 403);
  const url = new URL(request.url ?? "/", "http://127.0.0.1:3220");
  const path = url.pathname;
  if (path === "/health") return send(response, { synthetic: true });
  if (await handleMaterialsTransport(url, request, response, send)) return;
  let claims; try { claims = JSON.parse(Buffer.from((request.headers.authorization ?? "").replace(/^Bearer /, "").split(".")[1], "base64url").toString()); } catch { claims = {}; }
  const current = fixtures.get(claims.sub);
  if (path === "/auth/v1/user" && current && ["sb_publishable_staff_mock_only", "sb_publishable_participant_mock_only"].includes(request.headers.apikey)) return send(response, { id: claims.sub, email: "synthetic@example.invalid", email_confirmed_at: new Date(current.now).toISOString(), app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: new Date(current.now).toISOString() });
  if (request.method !== "POST") return send(response, {}, 404);
  let size = 0, raw = ""; for await (const chunk of request) { size += chunk.length; if (size > 300000) return send(response, {}, 413); raw += chunk; }
  let input; try { input = JSON.parse(raw); } catch { return send(response, {}, 400); }
  const service = ["sb_secret_staff_mock_only", "sb_secret_participant_mock_only"].includes(request.headers.apikey);
  if (path === "/__synthetic/fixture" && service && input.actorId) {
    if (input.archiveScenario?.award && request.headers.apikey === "sb_secret_staff_mock_only" && !archiveScenarios.has(input.archiveScenario.key)) {
      archiveScenarios.set(input.archiveScenario.key, seedResearchArchive(input.archiveScenario));
    }
    if (input.presenterScenario && request.headers.apikey === "sb_secret_staff_mock_only" && !presenterScenario(input)) {
      const entries = input.entries ?? [];
      const publishedAllocations = new Map();
      for (const entry of entries) {
        const allocation = entry.publishedAllocation ?? (entry.allocation?.published ? entry.allocation : null);
        if (allocation) publishedAllocations.set(entry.id, allocation);
      }
      const program = input.presenterScenario.withSchedule ? { sessions: new Map(), drafts: new Map(), publications: new Map(), operations: new Map() } : null;
      const materials = input.presenterScenario.withMaterials ? createMaterialsFixture() : null;
      const onsite = input.presenterScenario.onsite || input.presenterScenario.withAwards ? createOnsiteFixture(input.presenterScenario.onsite ?? { files: [] }, input.settings, publishedAllocations) : null;
      const awards = input.presenterScenario.withAwards ? createAwardFixture(input.settings) : null;
      const closeout = input.presenterScenario.closeout ? createResearchCloseoutFixture(input.presenterScenario.closeout) : null;
      const certificates = input.presenterScenario.certificates ? createResearchCertificateFixture(input.presenterScenario.certificates) : null;
      presenterScenarios.set(input.presenterScenario.key, { entries, publishedAllocations, program, materials, onsite, awards, closeout, certificates, windows: new Map(), receipts: new Map(), now: null });
    }
    fixtures.set(input.actorId, { ...input, actions: [] });
    return send(response, { synthetic: true });
  }
  if (path === "/__synthetic/actions" && service) return send(response, { actions: fixtures.get(input.actorId)?.actions ?? [] });
  if (path === "/__synthetic/presenter-clock" && request.headers.apikey === "sb_secret_staff_mock_only") {
    const scenario = presenterScenarios.get(input.key), time = Date.parse(input.time);
    if (!scenario || !Number.isFinite(time)) return send(response, {}, 404);
    scenario.now = time;
    return send(response, { synthetic: true });
  }
  if (path === "/__synthetic/material-scan-ready" && request.headers.apikey === "sb_secret_staff_mock_only") {
    const ready = releaseFixtureScan(presenterScenarios.get(input.key), input.fileId);
    return send(response, ready ?? {}, ready ? 200 : 409);
  }
  if (path === "/__synthetic/material-scan-status" && request.headers.apikey === "sb_secret_staff_mock_only") {
    const state = fixtureScanStatus(presenterScenarios.get(input.key), input.fileId);
    return send(response, state ?? {}, state ? 200 : 404);
  }
  if (path === "/rest/v1/rpc/msrc_staff_status" && service) return send(response, { enabled: true, emailDailyLimit: 40 });
  if (path === "/rest/v1/rpc/msrc_staff_form_claim" && service) return send(response, { state: "claimed" });
  if (path === "/rest/v1/rpc/msrc_participant_status" && service) return send(response, { enabled: true, ageEnforcementReady: true, retentionEnforcementReady: true, cleanupEnabled: true, privacyVersion: "synthetic-privacy-ci-v1", emailDailyLimit: 40 });
  if (path === "/rest/v1/rpc/msrc_research_event_status" && service) return send(response, { enabled: true });
  if (path === "/rest/v1/rpc/msrc_research_archive_public" && request.headers.apikey === "sb_secret_participant_mock_only" && input.edition_key === "synthetic-participants-2027") {
    return send(response, publicResearchArchive(archiveScenarios.values()));
  }
  if (path === "/rest/v1/rpc/msrc_certificates_status" && service) return send(response, { enabled: true });
  if (path === "/rest/v1/rpc/msrc_certificates_generation_claim" && service) return send(response, claimResearchCertificates(presenterScenarios.values(), input));
  if (path === "/rest/v1/rpc/msrc_certificates_generation_finish" && service) return send(response, finishResearchCertificate(presenterScenarios.values(), input));
  if (path === "/rest/v1/rpc/msrc_research_certificate_download" && service) {
    const person = fixtures.get(input.session_claims?.sub);
    const scenario = presenterScenario(person);
    if (!scenario?.certificates || person.sessionId !== input.session_claims.session_id) return send(response, { state: "not_found" });
    const presenter = request.headers.apikey === "sb_secret_participant_mock_only";
    const role = presenter ? "research_presenter" : "research_reviewer";
    if (input.edition_key !== (presenter ? "synthetic-participants-2027" : "synthetic-staff-2027")
      || (presenter ? person.roles.length !== 0 : !person.roles.includes("abstractReviewer"))) return send(response, { state: "not_found" });
    return send(response, researchCertificateDownload(scenario.certificates, person.actorId, role, input.certificate_id));
  }
  if (path === "/rest/v1/rpc/msrc_research_judge_material_read" && request.headers.apikey === "sb_secret_staff_mock_only") {
    const judge = fixtures.get(input.session_claims?.sub);
    const scenario = presenterScenario(judge);
    if (!scenario?.onsite || scenario.closeout?.closedAt || !judge.roles.includes("facultyJudge") || input.edition_key !== "synthetic-staff-2027" || input.session_claims.session_id !== judge.sessionId) return send(response, { state: "denied" });
    return send(response, onsiteMaterialRead(scenario, judge.actorId, input.assignment_id, input.file_id));
  }
  if (request.headers.apikey === "sb_secret_participant_mock_only" && input.edition_key === "synthetic-participants-2027") {
    if (path === "/rest/v1/rpc/msrc_research_material_scan_claim") return send(response, claimFixtureScan(presenterScenarios.values()));
    if (path === "/rest/v1/rpc/msrc_research_material_scan_finish") return send(response, finishFixtureScan(presenterScenarios.values(), input));
  }
  const participant = service && fixtures.get(input.session_claims?.sub);
  if (participant) {
    if (participant.missing) return send(response, { code: "PGRST202" }, 404);
    const scenario = presenterScenario(participant);
    if (path === "/rest/v1/rpc/msrc_research_archive_owner" && request.headers.apikey === "sb_secret_participant_mock_only") {
      if (input.edition_key !== "synthetic-participants-2027" || participant.sessionId !== input.session_claims.session_id || participant.roles.length) return send(response, { state: "denied" });
      return send(response, ownerResearchArchive(archiveScenarios.get(participant.archiveScenario?.key), participant, input));
    }
    if (path === "/rest/v1/rpc/msrc_research_certificate_me" && request.headers.apikey === "sb_secret_participant_mock_only") {
      if (input.edition_key !== "synthetic-participants-2027" || participant.roles.length || participant.sessionId !== input.session_claims.session_id) return send(response, { state: "denied" });
      return send(response, scenario?.certificates ? ownerResearchCertificates(scenario.certificates, participant.actorId, "research_presenter") : { state: "ready", entries: [] });
    }
    if (path === "/rest/v1/rpc/msrc_research_materials" && scenario?.materials && request.headers.apikey === "sb_secret_participant_mock_only") {
      if (input.edition_key !== "synthetic-participants-2027" || input.session_claims.session_id !== participant.sessionId) return send(response, { state: "denied" });
      participant.actions.push(input);
      return send(response, participantMaterialsFixture(scenario, participant, input));
    }
    if (path === "/rest/v1/rpc/msrc_research_event_me") return send(response, { state: "ready", entries: scenario ? participantEntries(scenario, participant) : participant.entries ?? [] });
    if (path === "/rest/v1/rpc/msrc_research_event_presenter_response" && scenario && request.headers.apikey === "sb_secret_participant_mock_only") {
      if (input.edition_key !== "synthetic-participants-2027" || input.session_claims.session_id !== participant.sessionId) return send(response, { state: "denied" });
      participant.actions.push(input);
      return send(response, savePresenterResponse(scenario, participant, input));
    }
    if (path === "/rest/v1/rpc/msrc_research_event_supervisor") {
      participant.actions.push(input);
      if (scenario?.awards && request.headers.apikey === "sb_secret_participant_mock_only") {
        if (input.edition_key !== "synthetic-participants-2027" || input.session_claims.session_id !== participant.sessionId) return send(response, { state: "denied" });
        return send(response, saveAwardSupervisor(scenario, participant, input));
      }
      for (const entry of participant.entries ?? []) if (entry.supervisorRequest?.awardId === input.award_id) entry.supervisorRequest.details = input.details;
      return send(response, { state: "saved" });
    }
    if (path === "/rest/v1/rpc/msrc_participant_form_claim") return send(response, { state: "claimed" });
  }
  if (current && request.headers.apikey === "sb_publishable_participant_mock_only") {
    const participantContext = { schemaVersion: 1, editionId: "synthetic-participants-2027", principal: { userId: claims.sub, sessionId: claims.session_id }, privileged: false, authenticationTier: "participant", sessionPolicySatisfied: true, reason: null, mfaValid: false, passwordValid: true, staffEmailValid: false, emailVerified: true, timing: { startedAt: new Date(current.now).toISOString(), lastActivityAt: new Date(current.now).toISOString(), absoluteExpiresAt: new Date(current.deadline).toISOString(), idleExpiresAt: null, authenticatedAt: new Date(current.now).toISOString() }, policy: SESSION_POLICY, operationalAccessReady: false, privilegedAccessReady: false };
    if (path === "/rest/v1/rpc/msrc_session_context") return send(response, participantContext);
    if (path === "/rest/v1/rpc/msrc_participant_profile") return send(response, { schemaVersion: 1, name: "Synthetic Participant", accountState: "verified", operationalAccessReady: false, session: participantContext });
  }
  if (!current || request.headers.apikey !== "sb_publishable_staff_mock_only") return send(response, {}, 403);
  const activityAt = Date.now(), superAdmin = current.roles.includes("superAdmin");
  const context = { schemaVersion: 1, editionId: "synthetic-staff-2027", principal: { userId: claims.sub, sessionId: claims.session_id }, privileged: true, authenticationTier: superAdmin ? "super_admin" : "staff", sessionPolicySatisfied: true, reason: null, mfaValid: superAdmin, passwordValid: true, staffEmailValid: !superAdmin, emailVerified: true, timing: { startedAt: new Date(current.now).toISOString(), lastActivityAt: new Date(activityAt).toISOString(), absoluteExpiresAt: new Date(current.deadline).toISOString(), idleExpiresAt: new Date(activityAt + SESSION_POLICY.privilegedIdleSeconds * 1000).toISOString(), authenticatedAt: new Date(current.now).toISOString() }, policy: SESSION_POLICY, operationalAccessReady: false, privilegedAccessReady: false };
  if (["/rest/v1/rpc/msrc_session_context", "/rest/v1/rpc/msrc_session_activity"].includes(path)) return send(response, context);
  if (path === "/rest/v1/rpc/msrc_staff_profile") return send(response, { schemaVersion: 1, actorId: claims.sub, name: current.name ?? "Synthetic Staff", roles: current.roles, session: context });
  const scenario = presenterScenario(current);
  if (path === "/rest/v1/rpc/msrc_staff_research_archive") {
    if (input.edition_key !== "synthetic-staff-2027") return send(response, { state: "denied" });
    return send(response, staffResearchArchive(archiveScenarios.get(current.archiveScenario?.key), current, input));
  }
  if (path === "/rest/v1/rpc/msrc_staff_research_certificates" && scenario?.certificates) {
    if (input.edition_key !== "synthetic-staff-2027") return send(response, { state: "denied" });
    current.actions.push(input);
    return send(response, staffResearchCertificates(scenario.certificates, current, input));
  }
  if (path === "/rest/v1/rpc/msrc_staff_research_certificate_me" && current.roles.includes("abstractReviewer")) {
    if (input.edition_key !== "synthetic-staff-2027") return send(response, { state: "denied" });
    return send(response, scenario?.certificates ? ownerResearchCertificates(scenario.certificates, current.actorId, "research_reviewer") : { state: "ready", entries: [] });
  }
  if (scenario?.closeout && path === "/rest/v1/rpc/msrc_staff_research_access_closeout") {
    current.actions.push(input);
    return send(response, closeResearchFixture(scenario, current, input));
  }
  if (scenario?.closeout && path.startsWith("/rest/v1/rpc/msrc_staff_research_")) {
    const action = path.slice("/rest/v1/rpc/msrc_staff_research_".length);
    if (["queue", "packet", "scorecard", "review_response"].includes(action)) return send(response, reviewerCloseoutFixture(scenario, current, action, input));
  }
  if (path === "/rest/v1/rpc/msrc_staff_research_materials" && presenterScenario(current)?.materials) {
    current.actions.push(input);
    return send(response, staffMaterialsFixture(presenterScenario(current), current, input));
  }
  if (path === "/rest/v1/rpc/msrc_staff_research_event_read") {
    if (current.missing) return send(response, { code: "PGRST202" }, 404);
    if (input.view === "settings") {
      const enabled = Boolean(scenario);
      return send(response, { state: "ready", settings: scenario?.awards?.settings ?? current.settings, version: current.settingsVersion ?? Number(enabled), enabled, ready: enabled });
    }
    if (input.view === "list") {
      if (!scenario) return send(response, { state: "ready", entries: current.entries ?? [],
        ...(current.awardReconciliation ? { awardReconciliation: current.awardReconciliation } : {}),
      });
      const entries = scenario.entries.map((entry) => {
        const allocation = scenario.publishedAllocations.get(entry.id);
        const publishedAllocation = allocation ? { id: allocation.id, format: allocation.format } : null;
        return { ...entry, presenterResponse: responseStatus(scenario, entry),
          ...(scenario.program ? { publishedAllocation, presentationSchedule: staffSchedule(scenario, entry) } : {}),
          ...(scenario.onsite ? { publishedAllocation, judgingBasis: onsiteJudgingBasis(scenario, entry),
            ...(current.roles.some((role) => role === "scientificAdministrator" || role === "superAdmin") ? { onsite: onsiteStaffProjection(scenario, entry) } : {}),
          } : {}),
          ...(scenario.awards ? { award: staffAward(scenario, entry, current) } : {}),
        };
      });
      const presentationSessions = scenario.program ? [...scenario.program.sessions.values()].map((session) => ({ ...session, publishedCount: sessionOccupancy(scenario.program, session.id) })) : null;
      return send(response, { state: "ready", entries, ...(presentationSessions ? { presentationSessions } : {}),
        ...(scenario.awards ? { awardReconciliation: awardReconciliation(scenario) } : {}),
        ...(scenario.closeout && current.roles.some((role) => role === "scientificAdministrator" || role === "superAdmin") ? { closeout: { closedAt: scenario.closeout.closedAt } } : {}),
      });
    }
    if (scenario?.closeout?.closedAt) return send(response, { state: "closed" });
    // Deliberate poison fields verify the server projection does not serialize reviewer data.
    const assignments = scenario?.onsite ? onsiteJudgeQueue(scenario, current.actorId) : current.assignments ?? [];
    return send(response, { state: "ready", assignments, reviewerScores: "SYNTHETIC PRIVATE PRE-EVENT SCORE", reviewerComments: "SYNTHETIC PRIVATE REVIEWER NOTE" });
  }
  if (path === "/rest/v1/rpc/msrc_staff_research_onsite" && presenterScenario(current)?.onsite) {
    current.actions.push(input);
    return send(response, onsiteStaffFixture(presenterScenario(current), current, input));
  }
  if (path === "/rest/v1/rpc/msrc_staff_research_event_presenter_window" && presenterScenario(current)) {
    current.actions.push({ action: "open_presenter_rsvp", payload: { submissionId: input.submission_id, expectedVersion: input.expected_version, allocationId: input.allocation_id, deadline: input.response_deadline } });
    return send(response, openPresenterResponse(presenterScenario(current), input));
  }
  if (path === "/rest/v1/rpc/msrc_staff_research_event_schedule_write" && presenterScenario(current)?.program) {
    if (!current.roles.some((role) => role === "superAdmin" || role === "scientificAdministrator")) return send(response, { state: "denied" });
    current.actions.push(input);
    return send(response, writePresentationSchedule(presenterScenario(current), input));
  }
  if (path === "/rest/v1/rpc/msrc_staff_research_event_write") {
    current.actions.push(input);
    const p = input.payload, entry = (scenario?.entries ?? current.entries)?.find((row) => row.id === p.submissionId);
    if (scenario?.closeout?.closedAt && ["judge", "conflict"].includes(input.action)) return send(response, { state: "closed" });
    if (scenario?.onsite && ["assign", "reassign", "judge", "conflict"].includes(input.action)) return send(response, onsiteAssignmentWrite(scenario, current, input, fixtures));
    if (scenario?.awards && ["prepare_award", "confirm_award", "publish_award", "withdraw_award"].includes(input.action)) return send(response, staffAwardWrite(scenario, current, input));
    if (input.action === "settings") { current.settings = p.settings; current.settingsVersion = (current.settingsVersion ?? 0) + 1; }
    if (input.action === "allocate" && entry) { entry.allocation = { id: randomUUID(), format: p.format, published: false }; if (!scenario) entry.version++; }
    if (input.action === "publish_allocation" && entry) {
      if (scenario?.program?.sessions.size) return send(response, { state: "schedule_required" });
      entry.allocation.published = true;
      if (scenario) scenario.publishedAllocations.set(entry.id, entry.allocation);
      else entry.version++;
    }
    if (input.action === "assign" && entry) { entry.categoryId = p.categoryId; entry.assignments.push({ id: randomUUID(), judgeId: p.judgeId, version: 1, status: "assigned" }); entry.version++; }
    if (input.action === "withdraw_award" && entry) { entry.award = null; entry.version++; }
    if (input.action === "reassign" && entry) { const old = entry.assignments.find((row) => row.id === p.assignmentId); if (old) old.status = "withdrawn"; entry.assignments.push({ id: randomUUID(), judgeId: p.judgeId, version: 1, status: "assigned" }); entry.version++; }
    if (input.action === "judge") current.assignments = current.assignments.map((row) => row.id === p.assignmentId ? { ...row, scorecard: p.scorecard, version: row.version + 1, status: p.submit ? "completed" : "assigned" } : row);
    if (input.action === "conflict") current.assignments = current.assignments.filter((row) => row.id !== p.assignmentId);
    if (input.action === "prepare_award" && entry) { entry.award = { id: randomUUID(), categoryId: p.categoryId, label: current.settings.categories.find((row) => row.id === p.categoryId)?.label, status: "winner_pending_supervisor", reason: p.reason, tieResolution: p.tieResolution, supervisorReady: false }; entry.version++; }
    if (input.action === "confirm_award" && entry) { if (!entry.award.supervisorReady) return send(response, { state: "supervisor_required" }); entry.award.status = "confirmed"; entry.version++; }
    if (input.action === "publish_award" && entry) { entry.award.status = "published"; entry.version++; }
    return send(response, { state: "updated" });
  }
  return send(response, {}, 404);
});
server.listen(3220, "127.0.0.1");
const participantServer = http.createServer(server.listeners("request")[0]); participantServer.listen(3218, "127.0.0.1");
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { server.close(); participantServer.close(); });
