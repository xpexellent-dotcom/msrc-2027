import { beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_POLICY } from "@/config/session-policy";
import { ROLES, type Role } from "@/lib/permissions/contract";
import { createResearchHandler } from "@/features/staff-portal/research-handler.server";
import { StaffRpcMissingError, type StaffBackend, type NativeStaffSession } from "@/features/staff-portal/backend.server";
import { resolveStaffConfig, type StaffConfig } from "@/features/staff-portal/config.server";
import { staffCookie, staffFormToken } from "@/features/staff-portal/security.server";
import { decodeResearchPacket, decodeResearchScorecard, decodeResearchSettings, emptyResearchSettings } from "@/features/staff-portal/research-contract";
import { PUBLISHED_WINDOW } from "@/features/submissions/submission-window";

const origin = "http://127.0.0.1:3219", now = Date.parse("2026-10-23T06:00:00Z");
const actorId = "79000000-0000-4000-8000-000000000001", sessionId = "79000000-0000-4000-8000-000000000002", itemId = "79000000-0000-4000-8000-000000000003";
const config = (resolveStaffConfig({ STAFF_PORTAL_ENABLED: "true", STAFF_PORTAL_TEST_MODE: "true", STAFF_AUTH_SECURITY_SECRET: "b".repeat(64), STAFF_SUPABASE_URL: "http://127.0.0.1:3220", STAFF_SUPABASE_SECRET_KEY: "sb_secret_staff_mock_only", STAFF_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_staff_mock_only", RESEND_API_KEY: "re_staff_mock_only", STAFF_EDITION_KEY: "synthetic-staff-2027", STAFF_AUTH_EMAIL_DAILY_LIMIT: "40" }) as { config: StaffConfig }).config;
const claims = { sub: actorId, session_id: sessionId, role: "authenticated", aal: "aal2", exp: now / 1000 + 3600, iat: now / 1000, amr: [{ method: "password", timestamp: now / 1000 }, { method: "totp", timestamp: now / 1000 }] };
const accessToken = "header." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".signature";
const native: NativeStaffSession = { actorId, sessionId, accessToken, refreshToken: "synthetic-refresh" };
const packet = { title: "Synthetic ongoing study", specialtyId: "synthetic", studyTypeId: "synthetic-study", analysisComplete: true, studyTypeOther: "", body: { background: "Background text.", objectives: "Aim.", methods: "Methods.", results: "Recruitment ongoing.", limitations: "Synthetic limitations.", conclusion: "Implications." } };
const rubric = [{ id: "synthetic-criterion", label: "Synthetic criterion", weight: 1, min: 0, max: 10 }];
const card = { scores: [{ criterionId: "synthetic-criterion", value: 5 }], comments: "Synthetic comment", recommendation: "revise" };
const approvedSimilarityPolicy = { at50: "manual", at75: "reject", sameEditionCorpus: "finalized", includeEarlierAccepted: false, comparisonPrecision: "raw" };
let roles: Role[], policySatisfied: boolean, backend: StaffBackend, replies: Record<string, unknown>;
function persisted() { const superAdmin = roles.includes("superAdmin"); return { schemaVersion: 1, editionId: config.editionKey, principal: { userId: actorId, sessionId }, privileged: true, authenticationTier: superAdmin ? "super_admin" : "staff", sessionPolicySatisfied: policySatisfied, reason: policySatisfied ? null : superAdmin ? "mfa_required" : "staff_email_check_required", mfaValid: superAdmin && policySatisfied, passwordValid: true, staffEmailValid: !superAdmin && policySatisfied, emailVerified: true, timing: { startedAt: new Date(now).toISOString(), lastActivityAt: new Date(now).toISOString(), absoluteExpiresAt: new Date(now + 8 * 3600000).toISOString(), idleExpiresAt: new Date(now + 30 * 60000).toISOString(), authenticatedAt: new Date(now).toISOString() }, policy: SESSION_POLICY, operationalAccessReady: false, privilegedAccessReady: false }; }
function request(body?: Record<string, unknown>, query = "?area=settings", signedIn = true, extraHeaders: Record<string, string> = {}) { return new Request(origin + "/api/staff-portal/research" + query, { method: body ? "POST" : "GET", headers: { host: "127.0.0.1:3219", ...(signedIn ? { cookie: staffCookie(config, { ...native, origin, deadline: now + 8 * 3600000, challengeId: null, factorId: null, challengeExpiresAt: null }, now).split(";")[0] } : {}), ...(body ? { origin, "Content-Type": "application/json" } : {}), ...extraHeaders }, body: body ? JSON.stringify({ formToken: staffFormToken(config, origin, now), ...body }) : undefined }); }
const handle = (input: Request) => createResearchHandler({ readiness: () => ({ state: "ready", config }), backend: () => backend, now: () => now })(input);
beforeEach(() => {
  roles = ["scientificAdministrator"]; policySatisfied = true;
  replies = { msrc_staff_research_settings: { state: "ready", version: 0, settings: emptyResearchSettings(), complete: false, enabled: false, evidenceReady: false }, msrc_staff_research_save_settings: { state: "ready", version: 1, settings: emptyResearchSettings(), complete: false, enabled: false, evidenceReady: false }, msrc_staff_research_list: { state: "ready", submissions: [] }, msrc_staff_research_reviewers: { state: "ready", reviewers: [] }, msrc_staff_research_queue: { state: "ready", oversight: false, assignments: [], ownAffiliations: [] }, msrc_staff_research_packet: { state: "ready", assignment: { id: itemId, version: 1, status: "assigned", submissionVersion: 1, rubricVersion: 1 }, packet, rubric, scorecard: null, studyTemplate: "research" }, msrc_staff_research_scorecard: { state: "updated", version: 2 }, msrc_staff_research_prepare_packet: { state: "prepared" }, msrc_staff_research_assign: { state: "assigned", assignmentId: itemId }, msrc_staff_research_auto_assign: { state: "assigned", count: 1 }, msrc_staff_research_decision: { state: "prepared", decisionId: itemId }, msrc_staff_research_declare_affiliations: { state: "updated" }, msrc_staff_research_review_response: { state: "updated" }, msrc_staff_research_batch: { state: "published", batchId: itemId, count: 1, emailState: "draft_held" } };
  replies.msrc_staff_research_window = { state: "ready", window: { similarityPolicyVersion: 1 } };
  backend = { rpc: vi.fn(async (name) => { if (name === "msrc_staff_status") return { enabled: true, emailDailyLimit: 40 }; if (name === "msrc_staff_form_claim") return { state: "claimed" }; if (name === "msrc_session_context") return persisted(); if (name === "msrc_staff_profile") return { schemaVersion: 1, actorId, name: "Synthetic Scientist", roles, session: persisted() }; const result = replies[name]; if (result instanceof Error) throw result; return result ?? null; }), identity: vi.fn(async () => actorId), refresh: vi.fn(async () => native), logout: vi.fn(async () => true) } as unknown as StaffBackend;
});

describe("ABS/REV staff boundary", () => {
  const listPageRpc = "msrc_staff_research_list_page";
  const listPageRow = { id: itemId, reference: "SYN-1", status: "submitted", version: 1, title: packet.title, wordCount: 8, packetReady: false, assignedCount: 0, completedCount: 0, decision: null, workStage: "screening", nextAction: "investigation", screeningStatus: "pending" };
  const listPageCounts = { all: 3, screening: 1, packet: 0, reviews: 2, decision: 0, publication: 0, closed: 0 };
  const listPageReply = { state: "ready", submissions: [listPageRow], stageCounts: listPageCounts, total: 1, nextCursor: null };
  const listPageQuery = "?area=list-page&stage=screening";

  const firstPeer = "79000000-0000-4000-8000-000000000004", replacementPeer = "79000000-0000-4000-8000-000000000005";
  const privateAssignments = [{ reviewerId: firstPeer, name: "Synthetic Recused Reviewer", status: "conflict", reason: "Synthetic conflict notice" }];
  const splitReviewSummary = {
    requiredReviews: 2, completedReviews: 2, meanScore: 50,
    reviews: [
      { assignmentId: itemId, submissionVersion: 1, rubricVersion: 1, total: 50, scorecard: { ...card, recommendation: "accept" }, rubric },
      { assignmentId: sessionId, submissionVersion: 1, rubricVersion: 1, total: 50, scorecard: { ...card, recommendation: "reject" }, rubric },
    ],
  };
  const scienceDetailQuery = `?area=submission&submissionId=${itemId}`;

  it("projects conflict history, replacements and split routing only to authorized scientific detail", async () => {
    replies.msrc_staff_research_submission = { state: "ready", reviewAssignments: [{ ...privateAssignments[0], id: itemId, reviewerEmail: "private@example.invalid", scorecard: "PRIVATE PEER CARD" }], eligibleReviewerIds: [replacementPeer], committeeReviewRequired: true, reviewSummary: splitReviewSummary };
    const result = await handle(request(undefined, scienceDetailQuery));
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body).toMatchObject({ state: "ready", reviewAssignments: privateAssignments, eligibleReviewerIds: [replacementPeer], committeeReviewRequired: true, reviewSummary: splitReviewSummary });
    expect(body.reviewAssignments).toEqual(privateAssignments);
    expect(JSON.stringify(body)).not.toMatch(/private@example|PRIVATE PEER CARD/);
    roles = ["abstractReviewer"];
    expect((await handle(request(undefined, scienceDetailQuery))).status).toBe(403);
  });

  it.each(["packet", "queue"])("never exposes scientific assignment or split-review evidence to a reviewer's %s", async (area) => {
    roles = ["abstractReviewer"];
    const rpc = `msrc_staff_research_${area}`;
    replies[rpc] = { ...replies[rpc] as object, reviewAssignments: privateAssignments, eligibleReviewerIds: [replacementPeer], committeeReviewRequired: true, reviewSummary: splitReviewSummary };
    const result = await handle(request(undefined, `?area=${area}${area === "packet" ? `&assignmentId=${itemId}` : ""}`));
    expect(result.status).toBe(200);
    expect(await result.text()).not.toMatch(/reviewAssignments|eligibleReviewerIds|committeeReviewRequired|reviewSummary|Synthetic Recused Reviewer|Synthetic conflict notice/);
  });

  it.each([
    { reviewSummary: { ...splitReviewSummary, requiredReviews: 3, meanScore: null } },
    { reviewSummary: { ...splitReviewSummary, completedReviews: 1, meanScore: null, reviews: splitReviewSummary.reviews.slice(0, 1) } },
    { reviewSummary: { ...splitReviewSummary, reviews: splitReviewSummary.reviews.map((entry) => ({ ...entry, scorecard: { ...card, recommendation: "accept" } })) } },
    { reviewAssignments: [...privateAssignments, ...privateAssignments] },
    { eligibleReviewerIds: [firstPeer] },
  ])("rejects inconsistent private review routing %j", async (patch) => {
    replies.msrc_staff_research_submission = { state: "ready", reviewAssignments: privateAssignments, eligibleReviewerIds: [replacementPeer], committeeReviewRequired: true, reviewSummary: splitReviewSummary, ...patch };
    expect((await handle(request(undefined, scienceDetailQuery))).status).toBe(503);
  });

  it("shows split reviews in Decision while retaining the separate provisional band", async () => {
    replies[listPageRpc] = {
      state: "ready", submissions: [{ ...listPageRow, status: "scientific_review", packetReady: true, assignedCount: 2, completedCount: 2, requiredReviews: 2, workStage: "decision", nextAction: "committee", screeningStatus: "passed", recommendedBand: "additional_review", reviewAssignments: privateAssignments, eligibleReviewerIds: [replacementPeer] }],
      stageCounts: { all: 1, screening: 0, packet: 0, reviews: 0, decision: 1, publication: 0, closed: 0 }, total: 1, nextCursor: null,
    };
    const response = await handle(request(undefined, "?area=list-page&stage=decision"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ submissions: [{ workStage: "decision", nextAction: "committee", requiredReviews: 2, completedCount: 2, recommendedBand: "additional_review" }] });
    expect(body.submissions[0]).not.toHaveProperty("reviewAssignments");
    expect(body.submissions[0]).not.toHaveProperty("eligibleReviewerIds");
  });

  it("surfaces committee routing when a stale page attempts to request another review", async () => {
    replies.msrc_staff_research_request_review = { state: "committee_review_required" };
    const response = await handle(request({ action: "request-additional-review", submissionId: itemId, expectedRequired: 2, requiredReviews: 3, note: "Synthetic separately recorded request", operationId: actorId }));
    expect(response.status).toBe(409);
    expect((await response.json()).state).toBe("committee-review-required");
  });

  it("scopes the paged queue to the server edition and projects only the queue fields", async () => {
    replies[listPageRpc] = { ...listPageReply, submissions: [{ ...listPageRow, supervisor: "PRIVATE CONTACT" }], reviewSummary: "PRIVATE SCORECARD", stageCounts: { ...listPageCounts, otherEdition: "PRIVATE COUNT" } };
    const response = await handle(request(undefined, listPageQuery + "&query=" + encodeURIComponent("  ＳＹＮ-1%_  ")));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    const body = await response.json();
    expect(body).toMatchObject(listPageReply);
    expect(body.formToken).toEqual(expect.any(String));
    expect(JSON.stringify(body)).not.toContain("PRIVATE");
    expect(backend.rpc).toHaveBeenCalledWith(listPageRpc, { edition_key: config.editionKey, work_stage: "screening", search_query: "SYN-1%_", page_size: 12, after_finalized_at: null, after_submission_id: null }, accessToken);
  });

  it("preserves the exact timestamp and ID of the page boundary", async () => {
    const timestamp = "2026-10-23T01:00:00.123456Z";
    replies[listPageRpc] = listPageReply;
    const response = await handle(request(undefined, listPageQuery + `&afterFinalizedAt=${encodeURIComponent(timestamp)}&afterSubmissionId=${actorId}`));
    expect(response.status).toBe(200);
    expect(backend.rpc).toHaveBeenCalledWith(listPageRpc, expect.objectContaining({ after_finalized_at: timestamp, after_submission_id: actorId }), accessToken);
  });

  it.each(["&edition=other", "&area=list-page", "&stage=all", "&query=x&query=y", "&query=%00", "&query=" + "x".repeat(161), "&afterSubmissionId=" + itemId, "&afterFinalizedAt=not-a-timestamp&afterSubmissionId=" + itemId, "&afterFinalizedAt=2026-10-23T01:00:00&afterSubmissionId=" + itemId, "&afterFinalizedAt=2026-02-30T12:00:00Z&afterSubmissionId=" + itemId])("rejects invalid page parameters %s before loading the queue", async (suffix) => {
    expect((await handle(request(undefined, listPageQuery + suffix))).status).toBe(400);
    expect(backend.rpc).not.toHaveBeenCalledWith(listPageRpc, expect.anything(), expect.anything());
  });

  it.each(ROLES)("authorizes the paged queue independently from blinded review for %s", async (role) => {
    roles = [role];
    replies[listPageRpc] = listPageReply;
    const authorized = role === "superAdmin" || role === "scientificAdministrator";
    expect((await handle(request(undefined, listPageQuery))).status).toBe(authorized ? 200 : 403);
    if (!authorized) expect(backend.rpc).not.toHaveBeenCalledWith(listPageRpc, expect.anything(), expect.anything());
  });

  it.each([
    { total: 3 },
    { stageCounts: { ...listPageCounts, all: 4 } },
    { submissions: [{ ...listPageRow, workStage: "publication" }] },
    { submissions: [{ ...listPageRow, workStage: "reviews", nextAction: "assign" }] },
    { nextCursor: { finalizedAt: "2026-10-23T06:00:00Z", submissionId: itemId } },
    { submissions: Array.from({ length: 13 }, () => listPageRow) },
  ])("rejects inconsistent queue projections %j", async (patch) => {
    replies[listPageRpc] = { ...listPageReply, ...patch };
    const response = await handle(request(undefined, listPageQuery));
    expect(response.status).toBe(503);
    expect((await response.json()).state).toBe("unavailable");
  });

  it("preserves the session and never falls back to a full list if the paged queue is unavailable", async () => {
    replies[listPageRpc] = new StaffRpcMissingError();
    const response = await handle(request(undefined, listPageQuery));
    expect(response.status).toBe(503);
    expect((await response.json()).state).toBe("area-not-ready");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(backend.rpc).not.toHaveBeenCalledWith("msrc_staff_research_list", expect.anything(), expect.anything());
    expect(backend.logout).not.toHaveBeenCalled();
  });

  it.each([
    ["save_window", { action: "save-window", version: 3, ...PUBLISHED_WINDOW, enabled: true }],
    ["decision", { action: "decision", submissionId: itemId, version: 1, outcome: "reject", reason: "Synthetic rationale", instructions: "Synthetic instructions", revisionDeadline: null }],
    ["batch", { action: "batch", decisionIds: [itemId], operationId: actorId, stage: "publish", confirmed: true }],
  ] as const)("does not call the legacy %s writer during an app-first rollout", async (rpc, payload) => {
    roles = ["superAdmin"];
    replies.msrc_staff_research_window = { state: "ready", window: { similarityReady: true } };
    const response = await handle(request(payload));
    expect(response.status).toBe(503);
    expect((await response.json()).state).toBe("area-not-ready");
    expect(backend.rpc).not.toHaveBeenCalledWith(`msrc_staff_research_${rpc}`, expect.anything(), expect.anything());
  });
  it.each(ROLES)("restricts submission-window saves to Super Admin for %s", async role => {
    roles = [role]; replies.msrc_staff_research_save_window = { state: "conflict" };
    const response = await handle(request({ action: "save-window", version: 3, ...PUBLISHED_WINDOW, enabled: true }));
    expect(response.status).toBe(role === "superAdmin" ? 409 : 403);
    if (role !== "superAdmin") expect(backend.rpc).not.toHaveBeenCalledWith("msrc_staff_research_save_window", expect.anything(), expect.anything());
  });
  it.each([{ opensAt: "2026-11-23T00:00:00", closesAt: PUBLISHED_WINDOW.closesAt }, { opensAt: PUBLISHED_WINDOW.closesAt, closesAt: PUBLISHED_WINDOW.opensAt }, { opensAt: PUBLISHED_WINDOW.opensAt, closesAt: PUBLISHED_WINDOW.opensAt }, { opensAt: null, closesAt: null }])("validates window dates on server %j", async dates => {
    roles = ["superAdmin"];
    expect((await handle(request({ action: "save-window", version: 0, ...dates, enabled: true }))).status).toBe(400);
  });
  it("uses optional RPC fallback for a missing window migration without losing the session", async () => {
    replies.msrc_staff_research_window = new StaffRpcMissingError();
    const response = await handle(request(undefined, "?area=window"));
    expect(response.status).toBe(503); expect((await response.json()).state).toBe("area-not-ready"); expect(response.headers.has("set-cookie")).toBe(false);
  });
  it("projects saved readiness and derives closed server deployment gates", async () => {
    vi.stubEnv("ABSTRACT_SUBMISSIONS_ENABLED", "false");
    replies.msrc_staff_research_window = { state: "ready", window: { similarityPolicyVersion: 1, version: 1, ...PUBLISHED_WINDOW, enabled: false, evidenceReady: false, similarityReady: false, participantEnabled: false, privacyReady: false, emailReady: false, retentionReady: false, observedAt: new Date(now).toISOString(), secret: "canary" } };
    const response = await handle(request(undefined, "?area=window")), data = await response.json();
    expect(response.status).toBe(200); expect(data.window.deploymentReady).toBe(false); expect(JSON.stringify(data)).not.toContain("canary");
  });
  it("preserves DB-valid private supervisor contacts throughout the scientific detail projection", async () => {
    const supervisor = { fullName: "S".repeat(500), email: "s".repeat(484) + "@example.invalid", phone: "+966551234567" };
    replies.msrc_staff_research_submission = { state: "ready", submission: { id: itemId, reference: "SYN-1", version: 1, status: "submitted", wordCount: 8, document: { ...packet, supervisor } }, packet, packetVersion: 1 };
    const response = await handle(request(undefined, `?area=submission&submissionId=${itemId}`));
    expect(response.status).toBe(200); const body = await response.json();
    expect(body.submission.supervisor).toEqual(supervisor); expect(body.submission.document).not.toHaveProperty("supervisor"); expect(body.packet).not.toHaveProperty("supervisor");
    replies.msrc_staff_research_submission = { state: "ready", submission: { id: itemId, reference: "SYN-1", version: 1, status: "submitted", wordCount: 8, document: { ...packet, supervisor: { ...supervisor, fullName: "S".repeat(501) } } }, packet, packetVersion: 1 };
    expect((await handle(request(undefined, `?area=submission&submissionId=${itemId}`))).status).toBe(503);
  });
  it.each(ROLES)("restricts settings and scientific mutations independently for %s", async (role) => {
    roles = [role]; expect((await handle(request())).status).toBe(["scientificAdministrator", "superAdmin"].includes(role) ? 200 : 403);
    expect((await handle(request({ action: "save-settings", version: 0, settings: emptyResearchSettings() }))).status).toBe(["scientificAdministrator", "superAdmin"].includes(role) ? 200 : 403);
    expect((await handle(request({ action: "auto-assign", submissionId: itemId }))).status).toBe(["scientificAdministrator", "superAdmin"].includes(role) ? 200 : 403);
  });
  it.each(ROLES)("restricts review writes to abstractReviewer for %s", async (role) => {
    roles = [role]; expect((await handle(request(undefined, "?area=queue"))).status).toBe(["abstractReviewer", "superAdmin"].includes(role) ? 200 : 403);
    expect((await handle(request({ action: "scorecard", assignmentId: itemId, version: 1, scorecard: card, submit: true }))).status).toBe(role === "abstractReviewer" ? 200 : 403);
  });
  it.each(["scientificAdministrator", "superAdmin", "abstractReviewer"] as const)("rejects missing session assurance for %s", async (role) => { roles = [role]; policySatisfied = false; expect((await handle(request())).status).toBe(403); });
  it("keeps the configuration gate before backend reads", async () => { const result = await createResearchHandler({ readiness: () => ({ state: "closed" }), backend: () => backend })(request()); expect(result.status).toBe(503); expect(backend.rpc).not.toHaveBeenCalled(); });
  it("rejects absent native session, identity mismatch and cross-origin posts", async () => { expect((await handle(request(undefined, "?area=settings", false))).status).toBe(403); expect((await handle(request({ action: "auto-assign", submissionId: itemId }, "", true, { origin: "https://evil.invalid" }))).status).toBe(400); vi.mocked(backend.identity).mockResolvedValue(null); expect((await handle(request())).status).toBe(403); });
  it("requires form-token and nonce claim before mutation", async () => { expect((await handle(request({ action: "auto-assign", submissionId: itemId, formToken: "" }))).status).toBe(400); vi.mocked(backend.rpc).mockImplementation(async (name) => name === "msrc_staff_status" ? { enabled: true, emailDailyLimit: 40 } : name === "msrc_session_context" ? persisted() : name === "msrc_staff_profile" ? { schemaVersion: 1, actorId, name: "Synthetic", roles, session: persisted() } : { state: "limited" }); expect((await handle(request({ action: "auto-assign", submissionId: itemId }))).status).toBe(429); });
  it.each(["", "?area=unknown", "?area=settings&area=settings", "?area=settings&extra=1", "?area=packet&assignmentId=bad"])("rejects malformed query %s", async (query) => { expect((await handle(request(undefined, query))).status).toBe(400); });
  it("missing migration preserves staff session and cookies", async () => { replies.msrc_staff_research_settings = new StaffRpcMissingError(); const result = await handle(request()); expect(result.status).toBe(503); expect((await result.json()).state).toBe("area-not-ready"); expect(result.headers.get("set-cookie")).toBeNull(); expect(backend.logout).not.toHaveBeenCalled(); });
  it("fails closed on identity-bearing packet extras", async () => { roles = ["abstractReviewer"]; replies.msrc_staff_research_packet = { ...(replies.msrc_staff_research_packet as object), packet: { ...packet, authors: [{ name: "PRIVATE" }] } }; const response = await handle(request(undefined, `?area=packet&assignmentId=${itemId}`)); expect(response.status).toBe(503); expect(await response.text()).not.toContain("PRIVATE"); });
  it("accepts the database reference bound and fails closed above it", async () => { const row = { id: itemId, reference: "S".repeat(160), status: "submitted", version: 1, title: packet.title, wordCount: 8, packetReady: false, assignedCount: 0, completedCount: 0, decision: null }; replies.msrc_staff_research_list = { state: "ready", submissions: [row] }; expect((await handle(request(undefined, "?area=list"))).status).toBe(200); replies.msrc_staff_research_list = { state: "ready", submissions: [{ ...row, reference: "S".repeat(161) }] }; expect((await handle(request(undefined, "?area=list"))).status).toBe(503); });
  it("never widens a reviewer response with another area's score or identity projection", async () => { roles = ["abstractReviewer"]; replies.msrc_staff_research_packet = { ...(replies.msrc_staff_research_packet as object), reviewers: [{ id: actorId, name: "OTHER PRIVATE REVIEWER", affiliations: [], activeAssignments: 1 }], reviewSummary: { requiredReviews: 1, completedReviews: 1, meanScore: 50, reviews: [{ assignmentId: itemId, submissionVersion: 1, rubricVersion: 1, total: 50, rubric, scorecard: { ...card, comments: "OTHER PRIVATE CARD" } }] } }; const response = await handle(request(undefined, `?area=packet&assignmentId=${itemId}`)); expect(response.status).toBe(200); expect(await response.text()).not.toContain("PRIVATE"); });
  it("projects only completed scientific cards and preserves a genuine zero score", async () => { replies.msrc_staff_research_submission = { state: "ready", submission: { id: itemId, reference: "SYN-1", version: 1, status: "scientific_review", wordCount: 8, document: packet }, packet, packetVersion: 1, reviewSummary: { requiredReviews: 1, completedReviews: 1, meanScore: 0, reviews: [{ assignmentId: itemId, submissionVersion: 1, rubricVersion: 1, total: 0, scorecard: { ...card, scores: [{ criterionId: "synthetic-criterion", value: 0 }] }, rubric, reviewerName: "PRIVATE" }] } }; const response = await handle(request(undefined, `?area=submission&submissionId=${itemId}`)); const body = await response.json(); expect(response.status).toBe(200); expect(body.reviewSummary).toMatchObject({ requiredReviews: 1, completedReviews: 1, meanScore: 0 }); expect(JSON.stringify(body)).not.toContain("PRIVATE"); });
  it("refuses malformed science aggregates instead of displaying a false quorum", async () => { replies.msrc_staff_research_submission = { state: "ready", reviewSummary: { requiredReviews: 2, completedReviews: 2, meanScore: 50, reviews: [] } }; expect((await handle(request(undefined, `?area=submission&submissionId=${itemId}`))).status).toBe(503); });
  it("keeps supervisor contact in private science detail while stripping unrelated identity and evidence", async () => { replies.msrc_staff_research_submission = { state: "ready", submission: { id: itemId, reference: "SYN-1", version: 1, status: "submitted", wordCount: 8, document: { ...packet, authors: [{ name: "PRIVATE" }], ethicsExplanation: "CONFIDENTIAL", supervisor: { fullName: "Synthetic Supervisor", email: "supervisor@example.invalid", phone: "+966551234567", extra: "FORBIDDEN" } } }, packet: null, packetVersion: 0 }; const response = await handle(request(undefined, `?area=submission&submissionId=${itemId}`)); expect(response.status).toBe(200); const json = await response.json(); expect(json.submission.document).toEqual(packet); expect(json.submission.supervisor).toEqual({ fullName: "Synthetic Supervisor", email: "supervisor@example.invalid", phone: "+966551234567" }); expect(JSON.stringify(json)).not.toMatch(/PRIVATE|CONFIDENTIAL|FORBIDDEN/); });
  it("requires explicit packet attestation and never forwards identity", async () => { expect((await handle(request({ action: "prepare-packet", submissionId: itemId, version: 1, packet, attestation: false }))).status).toBe(400); expect((await handle(request({ action: "prepare-packet", submissionId: itemId, version: 1, packet: { ...packet, authors: [] }, attestation: true }))).status).toBe(400); expect((await handle(request({ action: "prepare-packet", submissionId: itemId, version: 1, packet, attestation: true }))).status).toBe(200); expect(backend.rpc).toHaveBeenCalledWith("msrc_staff_research_prepare_packet", { edition_key: config.editionKey, submission_id: itemId, expected_version: 1, packet, attestation: true }, accessToken); });
  it.each([["coi", "conflict-of-interest"], ["locked", "review-locked"], ["duplicate", "already-assigned"], ["full", "assignment-full"], ["area_not_ready", "area-not-ready"]])("maps actual SQL state %s", async (state, expected) => { replies.msrc_staff_research_auto_assign = { state }; const response = await handle(request({ action: "auto-assign", submissionId: itemId })); expect(response.status).toBe(state === "area_not_ready" ? 503 : 409); expect((await response.json()).state).toBe(expected); });
  it("supports actual assigned and scorecard-version responses", async () => { expect((await handle(request({ action: "assign", submissionId: itemId, reviewerId: actorId }))).status).toBe(200); roles = ["abstractReviewer"]; const response = await handle(request({ action: "scorecard", assignmentId: itemId, version: 1, scorecard: { ...card, scores: [] }, submit: false })); expect(response.status).toBe(200); expect((await response.json()).version).toBe(2); expect(backend.rpc).toHaveBeenCalledWith("msrc_staff_research_scorecard", expect.objectContaining({ expected_version: 1, submit: false }), accessToken); });
  it("saves an unfinished draft without inventing a recommendation but refuses final submission", async () => { roles = ["abstractReviewer"]; const scorecard = { scores: [], comments: "Unfinished draft comment", recommendation: null }; expect((await handle(request({ action: "scorecard", assignmentId: itemId, version: 1, scorecard, submit: false }))).status).toBe(200); expect((await handle(request({ action: "scorecard", assignmentId: itemId, version: 1, scorecard, submit: true }))).status).toBe(400); });
  it("requires explicit outcomes, revision deadline and bounded English instructions", async () => { for (const patch of [{ outcome: "" }, { instructions: "" }, { instructions: "x".repeat(4001) }, { revisionDeadline: null }]) expect((await handle(request({ action: "decision", submissionId: itemId, version: 1, outcome: "revise", reason: "Reason", instructions: "Revise title/body/keywords only.", revisionDeadline: "2027-01-01T00:00:00Z", ...patch }))).status).toBe(400); });
  it("uses an immutable batch preview operation and explicit publication", async () => { const body = { action: "batch", decisionIds: [itemId], operationId: actorId, stage: "publish", confirmed: true }; expect((await handle(request({ ...body, confirmed: false }))).status).toBe(400); expect((await handle(request({ ...body, decisionIds: [itemId, itemId] }))).status).toBe(400); replies.msrc_staff_research_batch = { state: "published", batchId: actorId, count: 1, emailState: "draft_held" }; const response = await handle(request(body)); expect((await response.json()).emailState).toBe("draft_held"); expect(backend.rpc).toHaveBeenCalledWith("msrc_staff_research_batch", { edition_key: config.editionKey, decision_ids: [itemId], operation_id: actorId, action: "publish" }, accessToken); });
  it("enforces the database's 200-decision transport batch bound before the RPC", async () => { const decisionIds = Array.from({ length: 201 }, (_, index) => `e7900000-0000-4000-8000-${String(index).padStart(12, "0")}`); const body = { action: "batch", decisionIds, operationId: actorId, stage: "prepare", confirmed: true }; expect((await handle(request(body))).status).toBe(400); expect(backend.rpc).not.toHaveBeenCalledWith("msrc_staff_research_batch", expect.anything(), expect.anything()); replies.msrc_staff_research_batch = { state: "prepared", batchId: actorId, count: 200, decisions: decisionIds.slice(0, 200).map((id, index) => ({ id, reference: `SYN-${index}`, outcome: "reject", instructions: "Synthetic instructions", revisionDeadline: null })) }; expect((await handle(request({ ...body, decisionIds: decisionIds.slice(0, 200) }))).status).toBe(200); });

  const arabicInstructions = "راجع حسابك للاطّلاع على الخطوات التالية.";
  const previewInput = { action: "batch", decisionIds: [itemId], operationId: actorId, stage: "prepare", confirmed: true };
  const previewRow = { id: itemId, reference: "SYN-RELEASE", outcome: "accept", instructions: "Sign in and check the next steps.", instructionsArabic: arabicInstructions, revisionDeadline: null };
  function preview(overrides: Record<string, unknown> = {}) {
    replies.msrc_staff_research_batch = { state: "prepared", batchId: actorId, count: 1, decisions: [previewRow], emailState: "draft_held", ...overrides };
    return handle(request(previewInput));
  }

  it("uses the stored pair for the exact decision preview and excludes confidential fields", async () => {
    const result = await preview({ decisions: [{ ...previewRow, recipient: "private@example.invalid", reason: "Private committee reason", emailPreview: { state: "forged" } }] });
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body).toMatchObject({ batchId: actorId, count: 1, emailState: "draft_held", decisions: [{ ...previewRow, emailPreview: { state: "ready" } }] });
    const email = body.decisions[0].emailPreview;
    expect(email.subject).toContain(previewRow.reference);
    expect(email.englishText).toContain(previewRow.instructions);
    expect(email.arabicText).toContain(arabicInstructions);
    expect(Object.keys(email).sort()).toEqual(["arabicText", "englishText", "state", "subject"]);
    expect(JSON.stringify(body)).not.toMatch(/private@example|Private committee reason|forged/);
  });

  it("shows that a legacy English-only decision needs translation", async () => {
    const result = await preview({ decisions: [{ ...previewRow, instructionsArabic: null }] });
    expect((await result.json()).decisions[0].emailPreview).toEqual({ state: "translation-required" });
  });

  it("gives an actionable response when a valid selection exceeds the hosted preview size", async () => {
    const decisionIds = Array.from({ length: 200 }, (_, index) => `e7900000-0000-4000-8000-${String(index).padStart(12, "0")}`);
    const instructions = "a".repeat(4000), instructionsArabic = "ب".repeat(4000);
    replies.msrc_staff_research_batch = { state: "prepared", batchId: actorId, count: 200,
      decisions: decisionIds.map((id, index) => ({ ...previewRow, id, reference: `SYN-${index}`, instructions, instructionsArabic })) };
    const result = await handle(request({ ...previewInput, decisionIds }));
    expect(result.status).toBe(413);
    expect(await result.json()).toMatchObject({ state: "preview-too-large" });
  });

  it.each([{ batchId: sessionId }, { count: 2 }, { decisions: [] }, { decisions: [{ ...previewRow, id: sessionId }] }, { emailState: "sent" }])("refuses mismatched or non-held preview data %j", async (patch) => {
    expect((await preview(patch)).status).toBe(503);
  });

  it("keeps the changed-recipient response generic and the draft unpublished", async () => {
    const result = await preview({ state: "recipient_unavailable", recipient: "private@example.invalid" });
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ state: "recipient-unavailable" });
  });

  it("stores human-entered Arabic with the decision and rejects a repeated English or malformed translation", async () => {
    const body = { action: "decision", submissionId: itemId, version: 1, outcome: "accept", reason: "Committee rationale", instructions: previewRow.instructions, revisionDeadline: null };
    for (const invalid of ["   ", body.instructions, "٥", "ب".repeat(4001)]) {
      expect((await handle(request({ ...body, instructionsArabic: invalid }))).status).toBe(400);
    }
    expect((await handle(request({ ...body, instructionsArabic: ` ${arabicInstructions} ` }))).status).toBe(200);
    expect(backend.rpc).toHaveBeenCalledWith("msrc_staff_research_decision", expect.objectContaining({ instructions: previewRow.instructions, instructions_ar: arabicInstructions }), accessToken);
  });

  it.each(ROLES)("restricts screening and settings independently for %s", async (role) => {
    roles = [role];
    replies.msrc_staff_research_confirm_screening = { state: "updated" };
    replies.msrc_staff_research_request_review = { state: "updated" };
    replies.msrc_staff_research_save_screening_policy = { state: "ready", screeningSettings: { version: 1, bands: null, similarityPolicy: null, oralCapacity: null } };
    const screening = { ethics: { passed: true, note: "Confirmed" }, relevance: { passed: true, note: "Relevant" }, similarityDecision: null, similarityReviewKey: null, similarityNote: "Reviewed", note: "", investigation: false, investigationNote: "" };
    const result = await handle(request({ action: "confirm-screening", submissionId: itemId, version: 1, sequence: 0, operationId: actorId, screening }));
    expect(result.status).toBe(["scientificAdministrator", "superAdmin"].includes(role) ? 200 : 403);
    const additional = await handle(request({ action: "request-additional-review", submissionId: itemId, expectedRequired: 2, requiredReviews: 3, note: "Synthetic borderline disagreement", operationId: actorId }));
    expect(additional.status).toBe(["scientificAdministrator", "superAdmin"].includes(role) ? 200 : 403);
    const settings = await handle(request({ action: "save-screening-settings", settings: { version: 0, bands: null, similarityPolicy: null, oralCapacity: null } }));
    expect(settings.status).toBe(role === "superAdmin" ? 200 : 403);
    if (role === "superAdmin") expect(backend.rpc).toHaveBeenCalledWith("msrc_staff_research_save_screening_policy", { edition_key: config.editionKey, expected_version: 0, bands: null, similarity_policy: null, oral_capacity: null }, accessToken);
  });
  it("keeps a new screening RPC that is missing area-not-ready with no logout", async () => {
    replies.msrc_staff_research_screening_settings = new StaffRpcMissingError();
    const response = await handle(request(undefined, "?area=screening-settings"));
    expect(response.status).toBe(503); expect((await response.json()).state).toBe("area-not-ready");
    expect(backend.logout).not.toHaveBeenCalled(); expect(response.headers.get("set-cookie")).toBeNull();
  });
  it("rejects legacy single-cutoff settings before the RPC", async () => {
    roles = ["superAdmin"];
    const response = await handle(request({ action: "save-screening-settings", settings: { version: 0, bands: null, similarityThreshold: 30, oralCapacity: null } }));
    expect(response.status).toBe(400);
    expect(backend.rpc).not.toHaveBeenCalledWith("msrc_staff_research_save_screening_policy", expect.anything(), expect.anything());
  });
  it("saves the exact approved similarity policy for a Super Admin", async () => {
    roles = ["superAdmin"];
    const settings = { version: 0, bands: null, similarityPolicy: approvedSimilarityPolicy, oralCapacity: null };
    replies.msrc_staff_research_save_screening_policy = { state: "ready", screeningSettings: { ...settings, version: 1 } };
    const response = await handle(request({ action: "save-screening-settings", settings }));
    expect(response.status).toBe(200);
    expect((await response.json()).screeningSettings.similarityPolicy).toEqual(approvedSimilarityPolicy);
    expect(backend.rpc).toHaveBeenCalledWith("msrc_staff_research_save_screening_policy", { edition_key: config.editionKey, expected_version: 0, bands: null, similarity_policy: approvedSimilarityPolicy, oral_capacity: null }, accessToken);
  });
  it.each([{ at50: "pass" }, { at75: "manual" }, { sameEditionCorpus: "all" }, { includeEarlierAccepted: true }, { comparisonPrecision: 2 }])("rejects unsupported similarity policy %o before saving", async (variation) => {
    roles = ["superAdmin"];
    const settings = { version: 0, bands: null, similarityPolicy: { ...approvedSimilarityPolicy, ...variation }, oralCapacity: null };
    const response = await handle(request({ action: "save-screening-settings", settings }));
    expect(response.status).toBe(400);
    expect((await response.json()).state).toBe("invalid");
    expect(backend.rpc).not.toHaveBeenCalledWith("msrc_staff_research_save_screening_policy", expect.anything(), expect.anything());
  });
  it("preserves a historically saved structured policy in the authorized settings read", async () => {
    const oldPolicy = { ...approvedSimilarityPolicy, sameEditionCorpus: "all", comparisonPrecision: 2 };
    replies.msrc_staff_research_screening_settings = { state: "ready", screeningSettings: { version: 1, bands: null, similarityPolicy: oldPolicy, oralCapacity: null } };
    const response = await handle(request(undefined, "?area=screening-settings"));
    expect(response.status).toBe(200);
    expect((await response.json()).screeningSettings.similarityPolicy).toEqual(oldPolicy);
  });
  it("does not widen a blind reviewer packet with screening or settings", async () => {
    roles = ["abstractReviewer"];
    replies.msrc_staff_research_packet = { ...(replies.msrc_staff_research_packet as object), screening: { note: "CONFIDENTIAL" }, screeningSettings: { bands: "PRIVATE" }, recommendedBand: "reject" };
    const response = await handle(request(undefined, "?area=packet&assignmentId=" + itemId));
    expect(response.status).toBe(200); expect(JSON.stringify(await response.json())).not.toMatch(/CONFIDENTIAL|PRIVATE|screening|recommendedBand/);
  });
  it("projects audited screening without forwarding source evidence or unknown fields", async () => {
    const gates = Array.from({ length: 7 }, (_, i) => ({ gate: i + 1, passed: true, note: "Synthetic confirmation", sourceDocument: "CONFIDENTIAL" }));
    replies.msrc_staff_research_submission = { state: "ready", submission: { id: itemId, reference: "SYN-ABS-0001", status: "submitted", version: 1, wordCount: 30, document: packet }, packet: null, packetVersion: 0,
      screening: { sequence: 1, status: "passed", investigation: false, investigationNote: "", ethicsNote: "Confirmed", actorId, at: "2026-10-31T06:00:00Z", gates, automatic: gates.slice(0, 5), similarityPolicy: null, similarityScore: null, similarityBand: "pending", similarityDecision: null, similarityReviewKey: null, matches: [], current: true, specialty: "internal_medicine", history: [{ sequence: 1, status: "passed", investigation: false, actorId, at: "2026-10-31T06:00:00Z", note: "Synthetic", gates, evidence: "CONFIDENTIAL" }], evidence: "CONFIDENTIAL" }, recommendedBand: "reviews_incomplete" };
    const response = await handle(request(undefined, "?area=submission&submissionId=" + itemId));
    expect(response.status).toBe(200); const json = await response.json();
    expect(json.screening.history[0].actorId).toBe(actorId); expect(json.screening.gates).toHaveLength(7);
    expect(JSON.stringify(json)).not.toContain("CONFIDENTIAL");
  });
  it.each([{ externalReference: "" }, { similarityDecision: true }, { investigation: true }, { failureDisposition: "final" }, { actorId: "forged" }, { ethics: { passed: true, note: "", evidence: "PRIVATE" } }])("refuses incomplete or widened screening input %j", async (patch) => {
    const screening = { ethics: { passed: true, note: "Confirmed" }, relevance: { passed: true, note: "Relevant" }, similarityDecision: null, similarityReviewKey: null, similarityNote: "Reviewed", note: "", investigation: false, investigationNote: "", ...patch };
    const response = await handle(request({ action: "confirm-screening", submissionId: itemId, version: 1, sequence: 0, operationId: actorId, screening }));
    expect(response.status).toBe(400);
    expect(backend.rpc).not.toHaveBeenCalledWith("msrc_staff_research_confirm_screening", expect.anything(), expect.anything());
  });
  it("keeps private responses uncached", async () => { const response = await handle(request()); expect(response.headers.get("cache-control")).toContain("no-store"); expect(response.headers.get("referrer-policy")).toBe("no-referrer"); });
});
describe("scientific configuration and blind allowlists", () => {
  it("preserves permitted titles with long words through packets", () => {
    const title = Array.from({ length: 20 }, () => "x".repeat(200)).join(" ");
    expect(decodeResearchPacket({ ...packet, title })?.title).toBe(title);
    expect(decodeResearchPacket({ ...packet, title: "x".repeat(6001) })).toBeNull();
  });
  it("projects legacy packets without rewriting immutable source data", () => {
    const legacy = { title: "Historical finalized study", body: { background: "Background", aim: "Historical aim", methods: "Methods", results: "Results", conclusion: "Conclusion" }, specialtyId: "legacy-specialty", studyTypeId: "legacy-study", completionStatus: "completed", keywords: ["legacy"] };
    const original = structuredClone(legacy), projected = decodeResearchPacket(legacy);
    expect(projected).toMatchObject({ body: { objectives: "Historical aim", limitations: "" }, analysisComplete: false, studyTypeOther: "" });
    expect(projected).not.toHaveProperty("keywords"); expect(projected).not.toHaveProperty("completionStatus"); expect(legacy).toEqual(original);
  });
  it("excludes supervisor and ethics data from sanitized packets", () => {
    expect(decodeResearchPacket({ ...packet, supervisor: { fullName: "Private", email: "private@example.invalid", phone: "+966551234567" } })).toBeNull();
    expect(decodeResearchPacket({ ...packet, ethics: { status: "approved", reference: "Private" } })).toBeNull();
    expect(decodeResearchPacket(packet)).toEqual(packet);
  });
  it("has no invented dates, specialties, reviewer counts or rubric", () => { const settings = emptyResearchSettings(); expect(decodeResearchSettings(settings)).toEqual(settings); expect(settings.rubric).toEqual([]); expect(settings.reviewersPerAbstract).toBeNull(); expect(settings.opensAt).toBeNull(); });
  it.each([{ enabled: true }, { reviewersPerAbstract: 0 }, { reviewersPerAbstract: 6 }, { keywordCount: -1 }, { opensAt: "not-a-date" }, { rubric: [{ ...rubric[0], weight: 0 }] }, { rubric: [rubric[0], rubric[0]] }])("rejects malformed settings %j", (change) => { expect(decodeResearchSettings({ ...emptyResearchSettings(), ...change })).toBeNull(); });
  it("rejects nested identity fields and duplicate criterion scores", () => { expect(decodeResearchPacket({ ...packet, body: { ...packet.body, authorName: "PRIVATE" } })).toBeNull(); expect(decodeResearchScorecard({ ...card, scores: [card.scores[0], card.scores[0]] })).toBeNull(); expect(decodeResearchScorecard({ ...card, supervisor: "invalid" })).toBeNull(); });
});
