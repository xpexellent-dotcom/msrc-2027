import { beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_POLICY } from "@/config/session-policy";
import { ROLES, type Role } from "@/lib/permissions/contract";
import { createStaffResearchEventHandler } from "@/features/research-judging/staff-handler.server";
import { decodeResearchSettings, projectResearchResponse, researchActionAllowed, validateResearchPayload } from "@/features/research-judging/staff-contract";
import { materialBucket, materialMime } from "@/features/research-judging/material-file";
import { openJudgeMaterial } from "@/features/research-judging/onsite-material-download.server";
import { StaffRpcMissingError, type StaffBackend } from "@/features/staff-portal/backend.server";
import { resolveStaffConfig, type StaffConfig } from "@/features/staff-portal/config.server";
import { staffCookie, staffFormToken } from "@/features/staff-portal/security.server";
const origin = "http://127.0.0.1:3219", now = Date.parse("2026-10-24T06:00:00Z"), actorId = "99000000-0000-4000-8000-000000000001", sessionId = "99000000-0000-4000-8000-000000000002", submissionId = "99000000-0000-4000-8000-000000000003";
const config = (resolveStaffConfig({ STAFF_PORTAL_ENABLED: "true", STAFF_PORTAL_TEST_MODE: "true", STAFF_AUTH_SECURITY_SECRET: "b".repeat(64), STAFF_SUPABASE_URL: "http://127.0.0.1:3220", STAFF_SUPABASE_SECRET_KEY: "sb_secret_staff_mock_only", STAFF_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_staff_mock_only", RESEND_API_KEY: "re_staff_mock_only", STAFF_EDITION_KEY: "synthetic-staff-2027", STAFF_AUTH_EMAIL_DAILY_LIMIT: "40" }) as { config: StaffConfig }).config;
const nativeClaims = { sub: actorId, session_id: sessionId, exp: now / 1000 + 3600, role: "authenticated", aal: "aal1", amr: [{ method: "password", timestamp: now / 1000 }] };
const accessToken = "synthetic." + Buffer.from(JSON.stringify(nativeClaims)).toString("base64url") + ".synthetic";
const session = { actorId, sessionId, accessToken, refreshToken: "synthetic", origin, deadline: now + 8 * 3600000, challengeId: null, factorId: null, challengeExpiresAt: null };
const empty = () => ({ rubric: [], judgeCount: null, tieRule: null, categories: [], lockAt: null, supervisorDeadline: null, supervisorEvidence: null });
const settings = () => ({ state: "ready", settings: empty(), version: 0, enabled: false, ready: false });
const rubric = [{ id: "synthetic", label: "Synthetic criterion", min: 0, max: 7 }], scorecard = { scores: [{ criterionId: "synthetic", value: 0 }], comments: "Synthetic" };
const assignment = () => ({ id: actorId, submissionId, title: "Synthetic work", version: 1, status: "assigned", categoryId: "synthetic", lockAt: "2027-01-01T00:00:00Z", rubric, packet: { title: "Synthetic work", body: "Synthetic body" }, scorecard });
const entry = { id: submissionId, version: 1, reference: "SYNTHETIC", title: "Synthetic work", allocation: null,
  categoryId: null, assignments: [], award: null };
const allocationId = "99000000-0000-4000-8000-000000000004", deadline = "2027-01-01T00:00:00Z";
const invitation = { allocationId, deadline, state: "pending", respondedAt: null };
const windowInput = { submissionId, expectedVersion: 1, allocationId, deadline };
const sessionInput = {
  format: "poster", titleEn: "Synthetic posters", titleAr: "ملصقات تجريبية", roomEn: "Room A", roomAr: "القاعة أ",
  startsAt: "2027-04-07T06:30:00.000Z", endsAt: "2027-04-07T07:30:00.000Z", capacity: 2,
};
const presentationSessionId = "99000000-0000-4000-8000-000000000005";
const scheduleId = "99000000-0000-4000-8000-000000000006";
const slotInput = { submissionId, expectedVersion: 1, allocationId };
const scheduleRpc = "msrc_staff_research_event_schedule_write";
let roles: Role[], assurance: boolean, backend: StaffBackend, data: unknown;
function persisted() { const superAdmin = roles.includes("superAdmin"); return { schemaVersion: 1, editionId: config.editionKey, principal: { userId: actorId, sessionId }, privileged: true, authenticationTier: superAdmin ? "super_admin" : "staff", sessionPolicySatisfied: assurance, reason: assurance ? null : superAdmin ? "mfa_required" : "staff_email_check_required", mfaValid: superAdmin && assurance, passwordValid: true, staffEmailValid: !superAdmin && assurance, emailVerified: true, timing: { startedAt: new Date(now).toISOString(), lastActivityAt: new Date(now).toISOString(), absoluteExpiresAt: new Date(session.deadline).toISOString(), idleExpiresAt: new Date(now + 30 * 60000).toISOString(), authenticatedAt: new Date(now).toISOString() }, policy: SESSION_POLICY, operationalAccessReady: false, privilegedAccessReady: false }; }
function request(body?: Record<string, unknown>, query = "?view=settings", extra: Record<string, string> = {}) { return new Request(origin + "/api/staff-portal/research-event" + (body ? "" : query), { method: body ? "POST" : "GET", headers: { host: "127.0.0.1:3219", cookie: staffCookie(config, session, now).split(";")[0], ...(body ? { origin, "Content-Type": "application/json" } : {}), ...extra }, body: body ? JSON.stringify({ formToken: staffFormToken(config, origin, now), operationId: sessionId, ...body }) : undefined }); }
const handle = (req: Request) => createStaffResearchEventHandler({ readiness: () => ({ state: "ready", config }), backend: () => backend, now: () => now })(req);
beforeEach(() => { vi.stubEnv("RESEARCH_JUDGING_ENABLED", "true"); roles = ["superAdmin"]; assurance = true; data = settings(); backend = { rpc: vi.fn(async (name) => { if (name === "msrc_staff_status") return { enabled: true, emailDailyLimit: 40 }; if (name === "msrc_staff_form_claim") return { state: "claimed" }; if (name === "msrc_session_context") return persisted(); if (name === "msrc_staff_profile") return { schemaVersion: 1, actorId, name: "Synthetic Staff", roles, session: persisted() }; if (name === "msrc_staff_research_event_write") return { state: "updated" }; if (data instanceof Error) throw data; return data; }), identity: vi.fn(async () => actorId), refresh: vi.fn(async () => session), logout: vi.fn() } as unknown as StaffBackend; });
function prepareNavigationReads(policy: unknown, entries: unknown = { state: "ready", entries: [entry] }) {
  const original = backend.rpc;
  backend.rpc = vi.fn(async (name, args, bearer) => {
    if (name !== "msrc_staff_research_event_read") return original(name, args, bearer);
    const value = args?.view === "settings" ? policy : entries;
    if (value instanceof Error) throw value;
    return value;
  });
}
const researchReads = () => vi.mocked(backend.rpc).mock.calls.filter(([name]) => name === "msrc_staff_research_event_read");

describe("onsite oral PI and approved material authorization", () => {
  const fileId = "99000000-0000-4000-8000-000000000009";
  const query = `?assignment=${actorId}&file=${fileId}`;
  const file = { id: fileId, name: "Synthetic poster.pdf", mime: materialMime.pdf, size: 3 };
  const available = { state: "available", fileId, name: file.name, mime: file.mime, size: file.size, bucket: materialBucket, path: `${allocationId}/${fileId}.pdf` };
  const privateRpc = "msrc_research_judge_material_read";

  it("forwards a private and versioned PI verification only from an authorized administrator", async () => {
    const action = "verify_oral_pi";
    const payload = { ...slotInput, expectedPiVersion: 0, piActorId: actorId, evidence: "  Synthetic verification reference  " };
    roles = ["judgingCommittee"];
    expect((await handle(request({ action, payload }))).status).toBe(403);
    roles = ["scientificAdministrator"];
    data = { state: "updated" };
    expect((await handle(request({ action, payload }))).status).toBe(200);
    expect(backend.rpc).toHaveBeenCalledWith("msrc_staff_research_onsite", { edition_key: config.editionKey, action, payload: { ...payload, evidence: payload.evidence.trim() }, operation_id: sessionId }, accessToken);
    expect(validateResearchPayload(action, { ...payload, piActorId: null })).toBeTruthy();
    expect(validateResearchPayload(action, { ...payload, evidence: " " })).toBeNull();
    expect(validateResearchPayload(action, { ...payload, rosterVerified: true })).toBeNull();
  });

  it("allows exact material sharing inputs and strips private staff fields from other roles", async () => {
    vi.stubEnv("RESEARCH_FINAL_MATERIALS_ENABLED", "true");
    roles = ["scientificAdministrator"];
    data = { state: "updated" };
    expect((await handle(request({ action: "share_judge_material", payload: { ...slotInput, fileId } }))).status).toBe(200);
    expect(validateResearchPayload("share_judge_material", { ...slotInput, fileId, path: available.path })).toBeNull();
    const onsite = { allocationId, format: "oral", piVerificationVersion: 1, piStatus: "matched", files: [{ ...file, shared: false }] };
    const rows = { state: "ready", entries: [{ ...entry, allocation: { id: allocationId, format: "oral", published: true }, publishedAllocation: { id: allocationId, format: "oral" }, onsite }] };
    expect(projectResearchResponse("list", rows, true)).toMatchObject({ entries: [{ onsite }] });
    expect(projectResearchResponse("list", rows, false)?.entries?.[0]).not.toHaveProperty("onsite");
    expect(projectResearchResponse("list", rows, true, false)).toMatchObject({ entries: [{ onsite: { files: [] } }] });
    expect(projectResearchResponse("list", { ...rows, entries: [{ ...rows.entries[0], onsite: { ...onsite, piActorId: actorId } }] }, true)).toBeNull();
  });

  it("projects exact approved files and the server score lock in an assigned judge queue", async () => {
    vi.stubEnv("RESEARCH_FINAL_MATERIALS_ENABLED", "true");
    roles = ["facultyJudge"];
    data = { state: "ready", assignments: [{ ...assignment(), approvedFiles: [file], scoreLocked: true, piVerificationVersion: "private" }] };
    const response = await handle(request(undefined, "?view=judge_queue"));
    const result = await response.json();
    expect(result.assignments[0]).toMatchObject({ approvedFiles: [file], scoreLocked: true });
    expect(result.assignments[0]).not.toHaveProperty("piVerificationVersion");
    expect(projectResearchResponse("judge_queue", { state: "ready", assignments: [{ ...assignment(), approvedFiles: [{ ...file, path: available.path }] }] })).toBeNull();
  });

  it("streams the private object only after two current authorization checks and returns no reusable URL", async () => {
    vi.stubEnv("RESEARCH_FINAL_MATERIALS_ENABLED", "true");
    roles = ["facultyJudge"];
    data = available;
    const openMaterial = vi.fn<typeof openJudgeMaterial>(async () => new Response("pdf").body!);
    const authorize = createStaffResearchEventHandler({ readiness: () => ({ state: "ready", config }), backend: () => backend, now: () => now, openMaterial });
    const response = await authorize(request(undefined, query));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(await response.text()).toBe("pdf");
    const calls = vi.mocked(backend.rpc).mock.calls.filter(([name]) => name === privateRpc);
    expect(calls).toEqual(Array.from({ length: 2 }, () => [privateRpc, { edition_key: config.editionKey, session_claims: nativeClaims, assignment_id: actorId, file_id: fileId }]));
    expect(openMaterial).toHaveBeenCalledOnce();
  });

  it("cancels storage bytes when the assignment changes while the download is starting", async () => {
    vi.stubEnv("RESEARCH_FINAL_MATERIALS_ENABLED", "true");
    roles = ["facultyJudge"];
    data = available;
    const cancelled = vi.fn();
    const openMaterial = vi.fn<typeof openJudgeMaterial>(async () => {
      data = { state: "not_found" };
      return new ReadableStream({ cancel: cancelled });
    });
    const authorize = createStaffResearchEventHandler({ readiness: () => ({ state: "ready", config }), backend: () => backend, now: () => now, openMaterial });
    const response = await authorize(request(undefined, query));
    expect(response.status).toBe(403);
    expect(cancelled).toHaveBeenCalledOnce();
    expect(await response.text()).not.toContain(available.path);
  });

  it("refuses initial download denials and malformed private object projections before touching Storage", async () => {
    vi.stubEnv("RESEARCH_FINAL_MATERIALS_ENABLED", "true");
    const openMaterial = vi.fn<typeof openJudgeMaterial>();
    const authorize = createStaffResearchEventHandler({ readiness: () => ({ state: "ready", config }), backend: () => backend, now: () => now, openMaterial });
    data = available;
    expect((await authorize(request(undefined, query))).status).toBe(403);
    expect(backend.rpc).not.toHaveBeenCalledWith(privateRpc, expect.anything());
    roles = ["facultyJudge"];
    expect((await authorize(request(undefined, query + "&view=judge_queue"))).status).toBe(400);
    for (const result of [{ state: "not_found" }, { ...available, path: `${allocationId}/${actorId}.pdf` }, { ...available, bucket: "other" }]) {
      data = result;
      expect((await authorize(request(undefined, query))).status).toBe(403);
    }
    expect(openMaterial).not.toHaveBeenCalled();
  });

  it("streams a large private body and rejects a body truncated after Storage opens", async () => {
    const path = available.path;
    const total = 6_000_000;
    let parts = 0;
    const source = new ReadableStream<Uint8Array>({ pull(controller) {
      if (parts++ < 6) controller.enqueue(new Uint8Array(1_000_000));
      else controller.close();
    } });
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(source, { headers: { "content-type": file.mime, "content-length": String(total) } }))
      .mockResolvedValueOnce(new Response("tiny", { headers: { "content-type": file.mime } }));
    vi.stubGlobal("fetch", transport);
    try {
      const signal = new AbortController().signal;
      const body = await openJudgeMaterial(config, { ...file, path, size: total }, signal);
      expect((await new Response(body).arrayBuffer()).byteLength).toBe(total);
      expect(transport).toHaveBeenCalledWith(`${config.supabaseUrl}/storage/v1/object/authenticated/${materialBucket}/${path}`, expect.objectContaining({ redirect: "error" }));
      const short = await openJudgeMaterial(config, { ...file, path, size: 10 }, signal);
      await expect(new Response(short).arrayBuffer()).rejects.toThrow(/truncated/);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("staff presentation scheduling contract", () => {
  it.each([
    ["save_presentation_session", sessionInput, "updated"],
    ["prepare_presentation_slot", { ...slotInput, sessionId: presentationSessionId, sessionVersion: 2 }, "prepared"],
    ["publish_presentation_slot", { ...slotInput, scheduleId }, "published"],
  ] as const)("authorizes and forwards only the exact %s mutation", async (action, payload, state) => {
    roles = ["judgingCommittee"];
    expect((await handle(request({ action, payload }))).status).toBe(403);
    expect(backend.rpc).not.toHaveBeenCalledWith(scheduleRpc, expect.anything(), accessToken);
    roles = ["scientificAdministrator"];
    data = { state, staffOnly: "internal scheduling data" };
    const response = await handle(request({ action, payload }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state, formToken: expect.any(String) });
    expect(backend.rpc).toHaveBeenCalledWith(scheduleRpc, { edition_key: config.editionKey, action, payload, operation_id: sessionId }, accessToken);
  });

  it.each([
    { capacity: 0 }, { capacity: 10_001 }, { capacity: 1.5 }, { roomAr: " " }, { titleEn: "line\nbreak" },
    { startsAt: "2027-04-07T09:30:00+03:00" }, { startsAt: "2027-02-30T06:30:00Z" }, { endsAt: sessionInput.startsAt },
    { sessionId: presentationSessionId }, { expectedVersion: 1 }, { unapproved: true },
  ])("rejects invalid session payload %# before mutation", async (change) => {
    expect((await handle(request({ action: "save_presentation_session", payload: { ...sessionInput, ...change } }))).status).toBe(400);
    expect(backend.rpc).not.toHaveBeenCalledWith(scheduleRpc, expect.anything(), accessToken);
  });

  it("validates edit versions and rejects a slot without its session version", () => {
    expect(validateResearchPayload("save_presentation_session", { ...sessionInput, sessionId: presentationSessionId, expectedVersion: 3, titleEn: "  Synthetic posters  " }))
      .toEqual({ ...sessionInput, sessionId: presentationSessionId, expectedVersion: 3 });
    expect(validateResearchPayload("prepare_presentation_slot", { ...slotInput, sessionId: presentationSessionId })).toBeNull();
  });

  it.each(["full", "overlap", "schedule_required"])("preserves the %s operator error", async (state) => {
    data = { state };
    const response = await handle(request({ action: "publish_presentation_slot", payload: { ...slotInput, scheduleId } }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ state: state.replaceAll("_", "-") });
  });

  it("shows capacity and private draft to authorized staff and strips these from judge responses", async () => {
    const draft = { id: scheduleId, allocationId, sessionId: presentationSessionId, sessionVersion: 2 };
    const allocated = { ...entry, allocation: { id: allocationId, format: "poster", published: false }, presentationSchedule: { draft, published: null } };
    const scheduled = { ...sessionInput, id: presentationSessionId, version: 2, publishedCount: 1 };
    roles = ["judgingCommittee"];
    data = { state: "ready", entries: [allocated], presentationSessions: [scheduled] };
    const response = await handle(request(undefined, "?view=list"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ presentationSessions: [scheduled], entries: [allocated] });
    expect(projectResearchResponse("list", { state: "ready", entries: [], presentationSessions: [{ ...scheduled, publishedCount: 3 }] })).toBeNull();
    roles = ["facultyJudge"];
    data = { state: "ready", assignments: [{ ...assignment(), presentationSchedule: { draft } }], presentationSessions: [scheduled] };
    const judge = await handle(request(undefined, "?view=judge_queue"));
    expect(judge.status).toBe(200);
    expect(await judge.text()).not.toMatch(/presentationSchedule|presentationSessions/);
  });

  it("projects a live allocation independently from a prepared replacement", () => {
    const replacementId = "99000000-0000-4000-8000-000000000007";
    const draft = { id: scheduleId, allocationId, sessionId: presentationSessionId, sessionVersion: 2 };
    const row = { ...entry, allocation: { id: replacementId, format: "poster", published: false }, publishedAllocation: { id: allocationId, format: "oral" },
      presenterResponse: invitation, presentationSchedule: { draft, published: null } };
    expect(projectResearchResponse("list", { state: "ready", entries: [row] })).toMatchObject({ entries: [row] });
    expect(projectResearchResponse("list", { state: "ready", entries: [{ ...row, publishedAllocation: { id: replacementId, format: "poster" } }] })).toBeNull();
  });
});

describe("research judging navigation settings", () => {
  it.each(["superAdmin", "scientificAdministrator", "judgingCommittee"] as const)("bundles separately authorized list and policy for %s", async (role) => {
    roles = [role];
    prepareNavigationReads({ ...settings(), privateField: "PRIVATE POLICY" },
      { state: "ready", entries: [{ ...entry, supervisorEmail: "PRIVATE ENTRY" }], policy: { hidden: "PRIVATE RAW POLICY" } });
    const response = await handle(request(undefined, "?view=list&settings=1"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const result = await response.json();
    expect(result).toMatchObject({ state: "ready", entries: [{ id: submissionId, title: entry.title }], policy: settings(), formToken: expect.any(String) });
    expect(result).not.toHaveProperty("settings");
    expect(result.policy).not.toHaveProperty("formToken");
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    expect(researchReads()).toEqual(["list", "settings"].map((view) => ["msrc_staff_research_event_read", { edition_key: config.editionKey, view }, accessToken]));
  });

  it("rejects bundled staff settings in judges' own workspaces", async () => {
    roles = ["facultyJudge"];
    data = { state: "ready", assignments: [assignment()] };
    expect((await handle(request(undefined, "?view=list&settings=1"))).status).toBe(403);
    expect((await handle(request(undefined, "?view=judge_queue&settings=1"))).status).toBe(400);
    expect(researchReads()).toHaveLength(0);
    const response = await handle(request(undefined, "?view=judge_queue"));
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty("policy");
  });

  it.each([["denied", { state: "denied" }], ["area-not-ready", new StaffRpcMissingError()], ["unavailable", new Error("Synthetic settings error")]] as const)(
    "preserves the list if the separately authorized policy is %s", async (state, policy) => {
      prepareNavigationReads(policy);
      const response = await handle(request(undefined, "?view=list&settings=1"));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toMatchObject({ state: "ready", entries: [{ id: submissionId }] });
      expect(body.policy).toEqual({ state });
    });

  it("preserves standalone settings and avoids reading policy after a denied list", async () => {
    prepareNavigationReads(settings(), { state: "denied" });
    const denied = await handle(request(undefined, "?view=list&settings=1"));
    expect(denied.status).toBe(403);
    expect(researchReads().map(([, args]) => args?.view)).toEqual(["list"]);
    const standalone = await handle(request());
    expect(standalone.status).toBe(200);
    const body = await standalone.json();
    expect(body).toMatchObject(settings());
    expect(body).not.toHaveProperty("policy");
  });
});

describe("ENG-078 research event staff boundary", () => {
  it("preserves permitted abstract titles through staff allocation and judge packets", () => {
    const title = Array.from({ length: 20 }, () => "x".repeat(200)).join(" ");
    const entry = { id: submissionId, version: 1, reference: "SYNTHETIC", title, allocation: null, categoryId: null, assignments: [], award: null };
    expect(projectResearchResponse("list", { state: "ready", entries: [entry] })?.entries?.[0].title).toBe(title);
    const row = { ...assignment(), title, packet: { ...assignment().packet, title } };
    expect(projectResearchResponse("judge_queue", { state: "ready", assignments: [row] })?.assignments?.[0].packet.title).toBe(title);
    expect(projectResearchResponse("judge_queue", { state: "ready", assignments: [{ ...row, packet: { ...row.packet, title: "x".repeat(6001) } }] })).toBeNull();
  });
  it("denies before any provider access by default", async () => { vi.stubEnv("RESEARCH_JUDGING_ENABLED", "false"); expect((await handle(request())).status).toBe(503); expect(backend.rpc).not.toHaveBeenCalled(); });
  it.each(ROLES)("restricts settings for %s", async (role) => { roles = [role]; expect((await handle(request({ action: "settings", payload: { expectedVersion: 0, settings: empty() } }))).status).toBe(["superAdmin", "scientificAdministrator"].includes(role) ? 200 : 403); });
  it.each(ROLES)("requires faculty judge role for %s scoring", async (role) => { roles = [role]; expect((await handle(request({ action: "judge", payload: { assignmentId: actorId, expectedVersion: 1, scorecard, submit: true } }))).status).toBe(role === "facultyJudge" ? 200 : 403); });
  it("preserves independent settings with no criteria, categories, count or tie defaults", () => { expect(decodeResearchSettings(empty())).toEqual(empty()); expect(decodeResearchSettings({ ...empty(), enabled: true })).toBeNull(); expect(decodeResearchSettings({ ...empty(), rubric: [rubric[0], rubric[0]] })).toBeNull(); expect(decodeResearchSettings({ ...empty(), rubric: [{ ...rubric[0], max: 0 }] })).toBeNull(); expect(decodeResearchSettings({ ...empty(), judgeCount: 0 })).toBeNull(); });
  it("requires the reconciled basis for selection and the exact supervisor receipt for approval", () => {
    const prep = { submissionId, expectedVersion: 1, categoryId: "synthetic", reason: "Synthetic", tieResolution: "" };
    expect(validateResearchPayload("prepare_award", prep)).toBeNull();
    expect(validateResearchPayload("prepare_award", { ...prep, basisDigest: "a".repeat(64) })).not.toBeNull();
    expect(validateResearchPayload("prepare_award", { ...prep, basisDigest: "forged" })).toBeNull();
    const approve = { submissionId, expectedVersion: 1, awardId: actorId, validationReason: "Synthetic validation" };
    expect(validateResearchPayload("confirm_award", approve)).toBeNull();
    expect(validateResearchPayload("confirm_award", { ...approve, supervisorId: allocationId })).not.toBeNull();
    expect(validateResearchPayload("confirm_award", { ...approve, supervisorId: allocationId, verified: true })).toBeNull();
    expect(validateResearchPayload("publish_allocation", { submissionId, expectedVersion: 1 })).toBeNull();
  });
  it("projects exact score totals and rejects reconciliation for an entry outside the staff list", () => {
    const entries = [{ ...entry, categoryId: "synthetic" }];
    const score = { submissionId, completed: 2, required: 2, total: "4.20000000000000001", rank: 1, tied: false };
    const category = { categoryId: "synthetic", state: "ready", basisDigest: "a".repeat(64), entries: [score] };
    const body = { state: "ready", entries, awardReconciliation: [category] };
    expect(projectResearchResponse("list", body)).toMatchObject({ awardReconciliation: [category] });
    expect(projectResearchResponse("list", { ...body, entries: [] })).toBeNull();
    expect(projectResearchResponse("list", { ...body, awardReconciliation: [{ ...category, entries: [{ ...score, total: 4.2 }] }] })).toBeNull();
    expect(projectResearchResponse("list", { ...body, awardReconciliation: [{ ...category, state: "incomplete", basisDigest: null }] })).toBeNull();
    expect(projectResearchResponse("judge_queue", { ...body, assignments: [] })).not.toHaveProperty("awardReconciliation");
  });
  it("separates committee preparation from confirmation and grants no scoring to oversight", () => { expect(researchActionAllowed("prepare_award", ["judgingCommittee"])).toBe(true); expect(researchActionAllowed("confirm_award", ["judgingCommittee"])).toBe(false); expect(researchActionAllowed("judge", ["superAdmin"])).toBe(false); });
  it.each(ROLES)("restricts correcting an unconfirmed selection for %s", async (role) => {
    roles = [role]; const payload = { submissionId, expectedVersion: 1, awardId: actorId, reason: "Synthetic selection correction" };
    expect((await handle(request({ action: "withdraw_award", payload }))).status).toBe(["superAdmin", "scientificAdministrator", "judgingCommittee"].includes(role) ? 200 : 403);
    expect(validateResearchPayload("withdraw_award", { ...payload, reason: "" })).toBeNull();
    expect(validateResearchPayload("withdraw_award", { ...payload, awardId: "forged" })).toBeNull();
  });
  it("enforces the same settings and award input limits as the database", () => {
    expect(decodeResearchSettings({ ...empty(), rubric: [{ ...rubric[0], id: "a".repeat(61) }] })).toBeNull();
    expect(decodeResearchSettings({ ...empty(), tieRule: "a".repeat(6001) })).toBeNull();
    expect(decodeResearchSettings({ ...empty(), supervisorEvidence: "a".repeat(6001) })).toBeNull();
    expect(validateResearchPayload("prepare_award", { submissionId, expectedVersion: 1, categoryId: "synthetic", reason: "a".repeat(6001), tieResolution: "Synthetic" })).toBeNull();
  });
  it("keeps winner supervisor details private to scientific administrators and Super Admins", async () => {
    const supervisor = { id: allocationId, name: "PRIVATE", affiliation: "PRIVATE", email: "private@example.invalid", confirmed: true };
    data = { state: "ready", entries: [{ ...entry, categoryId: "synthetic", award: { id: actorId, categoryId: "synthetic", label: "Synthetic category", status: "winner_pending_supervisor", reason: "Synthetic", tieResolution: "Synthetic", supervisorReady: true, basisCurrent: false, supervisor } }] };
    roles = ["judgingCommittee"];
    const response = await handle(request(undefined, "?view=list"));
    expect(response.status).toBe(200);
    expect((await response.json()).entries[0].award).not.toHaveProperty("supervisor");
    roles = ["scientificAdministrator"];
    const staff = await handle(request(undefined, "?view=list"));
    expect(await staff.json()).toMatchObject({ entries: [{ award: { basisCurrent: false, supervisor } }] });
  });
  it("projects judge packets independently without pre-event cards or identities", async () => { roles = ["facultyJudge"]; data = { state: "ready", assignments: [{ ...assignment(), reviewerScores: "PRIVATE REVIEW", authorEmail: "PRIVATE EMAIL" }], reviewBasis: "PRIVATE REVIEW" }; const response = await handle(request(undefined, "?view=judge_queue")); expect(response.status).toBe(200); const body = await response.json(); expect(JSON.stringify(body)).not.toContain("PRIVATE"); expect(body.assignments[0].scorecard.scores[0].value).toBe(0); });
  it("rejects identifying additions nested in the scientific judge packet", () => { expect(projectResearchResponse("judge_queue", { state: "ready", assignments: [{ ...assignment(), packet: { ...assignment().packet, author: "PRIVATE" } }] })).toBeNull(); });
  it("handles pending database migration without signing staff out", async () => { data = new StaffRpcMissingError(); const response = await handle(request()); expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ state: "area-not-ready" }); expect(backend.logout).not.toHaveBeenCalled(); });
  it("denies failed assurance, foreign origins and missing CSRF", async () => { assurance = false; expect((await handle(request())).status).toBe(403); assurance = true; expect((await handle(request({ action: "settings", payload: { expectedVersion: 0, settings: empty() }, formToken: "" }))).status).toBe(400); expect((await handle(request({ action: "settings", payload: {} }, "", { origin: "https://foreign.invalid" }))).status).toBe(400); });
  it("forwards only native session bearer and validated allocation payload", async () => { roles = ["scientificAdministrator"]; const payload = { submissionId, expectedVersion: 1, format: "poster" }; expect((await handle(request({ action: "allocate", payload }))).status).toBe(200); expect(backend.rpc).toHaveBeenCalledWith("msrc_staff_research_event_write", { edition_key: config.editionKey, action: "allocate", payload, operation_id: sessionId }, accessToken); });
  it("opens an RSVP deadline for the exact published allocation with the native staff bearer", async () => {
    roles = ["scientificAdministrator"];
    data = { state: "updated", presenterResponse: invitation };
    const response = await handle(request({ action: "open_presenter_rsvp", payload: windowInput }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ state: "updated", presenterResponse: invitation });
    expect(backend.rpc).toHaveBeenCalledWith("msrc_staff_research_event_presenter_window", { edition_key: config.editionKey,
      submission_id: submissionId, allocation_id: allocationId, expected_version: 1, response_deadline: deadline, operation_id: sessionId }, accessToken);
  });
  it("denies opening to the judging committee and rejects invalid deadlines or extra fields", async () => {
    roles = ["judgingCommittee"];
    expect((await handle(request({ action: "open_presenter_rsvp", payload: windowInput }))).status).toBe(403);
    roles = ["scientificAdministrator"];
    for (const payload of [{ ...windowInput, deadline: "2027-02-30T00:00:00Z" }, { ...windowInput, deadline: "2027-01-01T00:00" }, { ...windowInput, registrationId: actorId }]) {
      expect((await handle(request({ action: "open_presenter_rsvp", payload }))).status).toBe(400);
    }
    expect(backend.rpc).not.toHaveBeenCalledWith("msrc_staff_research_event_presenter_window", expect.anything(), accessToken);
  });
  it("rejects a mutation receipt for a different allocation and omits RSVP from judge packets", async () => {
    data = { state: "updated", presenterResponse: { ...invitation, allocationId: actorId } };
    expect((await handle(request({ action: "open_presenter_rsvp", payload: windowInput }))).status).toBe(503);
    roles = ["facultyJudge"];
    data = { state: "ready", assignments: [{ ...assignment(), presenterResponse: invitation }], presenterResponse: invitation };
    const response = await handle(request(undefined, "?view=judge_queue"));
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain("presenterResponse");
  });
  it("keeps private responses uncached and removes supervisor details from staff list projection", async () => { data = { state: "ready", entries: [{ id: submissionId, version: 1, reference: "SYNTHETIC", title: "Synthetic work", allocation: null, categoryId: null, assignments: [], award: null, supervisorEmail: "PRIVATE" }] }; const response = await handle(request(undefined, "?view=list")); expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store"); expect(response.headers.get("referrer-policy")).toBe("no-referrer"); expect(await response.text()).not.toContain("PRIVATE"); });
});
