import "server-only";
import { renderHeldAbstractDecisionPreview } from "@/lib/email/outbox.server";
import { isArabicDecisionInstructions, isDecisionInstructions } from "@/features/submissions/decision-instructions";
import { createStaffBackend, StaffRpcMissingError, type StaffBackend } from "./backend.server";
import { getStaffConfig, type StaffConfig, type StaffReadiness } from "./config.server";
import { readStaffToolAuthority } from "./handler.server";
import { nativeTokenNeedsRefresh, readStaffFormToken, readStaffJson, readStaffSession, staffCookie, staffFormToken, staffHash, staffIp, staffOrigin } from "./security.server";
import { decodeResearchPacket, decodeResearchRubric, decodeResearchScorecard, decodeResearchSettings, researchInteger, researchRecord, researchText, researchUuid, SCIENCE_ACTION_STAGES, SCIENCE_ASSIGNMENT_STATUSES, SCIENCE_PAGE_SIZE, SCIENCE_QUERY_LIMIT, SCIENCE_STAGES, type ResearchDecision, type ResearchResponse, type ScientificQueueAction, type ScientificQueueCursor, type ScientificQueuePage, type ScientificQueueStage, type ScientificReviewAssignment } from "./research-contract";
import { decodeScreeningInput, decodeScreeningReview, decodeScreeningSettings, isApprovedSimilarityPolicy, RECOMMENDED_BANDS } from "./screening-contract";
import type { RecommendedBand } from "./abstract-rubric";
import type { ScreeningStatus } from "./screening-contract";
import { decodeSubmissionWindow, explicitUtc, validWindow } from "../submissions/submission-window";
import { getParticipantConfig } from "../participant-accounts/config.server";
import { participantNotice } from "../participant-accounts/privacy.server";

const headers = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow, noarchive", "Referrer-Policy": "no-referrer" };
// Leave room for the response wrapper below the hosted function's output limit.
const BATCH_PREVIEW_BYTE_LIMIT = 4_000_000;
const states = new Set(["denied", "invalid", "conflict", "not_found", "limited", "unavailable", "closed", "settings_incomplete", "evidence_gate", "conflict_of_interest", "affiliations_required", "packet_required", "blinding_required", "review_locked", "reviews_incomplete", "already_assigned", "no_eligible_reviewers", "batch_conflict", "locked", "coi", "full", "duplicate", "area_not_ready", "screening_required", "investigation_open", "committee_review_required", "recipient_unavailable"]);
const policyDependentWrites = new Set(["save_window", "confirm_screening", "assign", "auto_assign", "request_review", "decision", "batch"]);
const outcomes = ["accept", "reject", "revise"];
async function optionalRpc(backend: StaffBackend, name: string, args: Record<string, unknown>, token: string): Promise<unknown> {
  try { return await backend.rpc(name, args, token); } catch (error) { if (error instanceof StaffRpcMissingError) return { state: "area_not_ready" }; throw error; }
}
const validDate = (value: unknown) => value === null || typeof value === "string" && Number.isFinite(Date.parse(value));
function queueCursor(finalizedAt: unknown, submissionId: unknown): ScientificQueueCursor | null {
  // Preserve Postgres microseconds for the keyset boundary.
  return typeof finalizedAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(finalizedAt)
    && !finalizedAt.startsWith("0000") && explicitUtc(finalizedAt.slice(0, 19) + "Z") && researchUuid(submissionId) ? { finalizedAt, submissionId } : null;
}

function queueQuery(params: URLSearchParams) {
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length || keys.some((key) => !["area", "stage", "query", "afterFinalizedAt", "afterSubmissionId"].includes(key))) return null;
  const requestedStage = params.get("stage") ?? "all";
  const work_stage = SCIENCE_STAGES.find((stage) => stage === requestedStage);
  const input = params.get("query") ?? "";
  if (!work_stage || !researchText(input, SCIENCE_QUERY_LIMIT) || /[\t\r\n]/.test(input)) return null;
  const search_query = input.normalize("NFKC").trim();
  if (search_query.length > SCIENCE_QUERY_LIMIT) return null;
  const finalizedAt = params.get("afterFinalizedAt"), submissionId = params.get("afterSubmissionId");
  const cursor = queueCursor(finalizedAt, submissionId);
  if ((finalizedAt !== null || submissionId !== null) && !cursor) return null;
  return { work_stage, search_query, page_size: SCIENCE_PAGE_SIZE, after_finalized_at: cursor?.finalizedAt ?? null, after_submission_id: cursor?.submissionId ?? null };
}

function decodeQueuePage(value: unknown, stage: ScientificQueueStage, firstPage: boolean): ResearchResponse | null {
  const data = researchRecord(value);
  if (data?.state !== "ready") return decodeResponse({ state: data?.state });
  const counts = researchRecord(data.stageCounts), rows = data.submissions;
  if (!counts || !Array.isArray(rows) || rows.length > SCIENCE_PAGE_SIZE || !researchInteger(data.total)) return null;
  const stageCounts = {} as ScientificQueuePage["stageCounts"];
  for (const name of SCIENCE_STAGES) {
    const count = counts[name];
    if (!researchInteger(count)) return null;
    stageCounts[name] = count;
  }
  if (stageCounts.all !== SCIENCE_STAGES.slice(1).reduce((sum, name) => sum + stageCounts[name], 0)
    || stageCounts[stage] !== data.total || rows.length > data.total
    || firstPage && rows.length !== Math.min(data.total, SCIENCE_PAGE_SIZE)) return null;

  const cursorData = researchRecord(data.nextCursor);
  const nextCursor = queueCursor(cursorData?.finalizedAt, cursorData?.submissionId);
  if ((data.nextCursor !== null && (!nextCursor || rows.length !== SCIENCE_PAGE_SIZE || rows.length >= data.total))
    || (firstPage && !!nextCursor !== (rows.length < data.total))) return null;

  const projection = decodeResponse({ state: "ready", submissions: rows });
  if (!projection?.submissions || new Set(projection.submissions.map((item) => item.id)).size !== rows.length
    || nextCursor && projection.submissions.at(-1)?.id !== nextCursor.submissionId) return null;

  const submissions: ScientificQueuePage["submissions"] = [];
  const pageCounts = { screening: 0, packet: 0, reviews: 0, decision: 0, publication: 0, closed: 0 };
  for (const [index, item] of projection.submissions.entries()) {
    const row = researchRecord(rows[index])!;
    const nextAction = row.nextAction;
    if (typeof nextAction !== "string" || !Object.hasOwn(SCIENCE_ACTION_STAGES, nextAction)) return null;
    const action = nextAction as ScientificQueueAction;
    const workStage = SCIENCE_ACTION_STAGES[action];
    pageCounts[workStage] += 1;
    if (row.workStage !== workStage || (stage !== "all" && stage !== workStage) || pageCounts[workStage] > stageCounts[workStage]) return null;
    const requiredReviews = row.requiredReviews;
    if (requiredReviews !== undefined && (!researchInteger(requiredReviews, 2) || requiredReviews > 5)) return null;
    if (action === "committee" && (requiredReviews !== 2 || item.completedCount !== 2)) return null;
    submissions.push({ ...item, workStage, nextAction: action, ...(requiredReviews === undefined ? {} : { requiredReviews }) });
  }
  return { state: "ready", submissions, stageCounts, total: data.total, nextCursor };
}

function decision(value: unknown): ResearchDecision | null { const row = researchRecord(value); return row && researchUuid(row.id) && outcomes.includes(String(row.outcome)) && researchText(row.reason) && researchText(row.instructions, 8000) && validDate(row.revisionDeadline) && researchText(row.state, 80) ? { id: row.id, outcome: row.outcome as ResearchDecision["outcome"], reason: row.reason, instructions: row.instructions, revisionDeadline: row.revisionDeadline as string | null, state: row.state } : null; }

function scienceAssignment(value: unknown): ScientificReviewAssignment | null {
  const row = researchRecord(value);
  if (!row || !researchUuid(row.reviewerId) || !(row.name === null || researchText(row.name, 1000))) return null;
  const status = SCIENCE_ASSIGNMENT_STATUSES.find((candidate) => candidate === row.status);
  if (!status || !(row.reason === null || typeof row.reason === "string")) return null;
  // Preserve historical reasons written directly in PostgreSQL, including Unicode.
  const reason = row.reason?.trim().replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, 6000) ?? null;
  return { reviewerId: row.reviewerId, name: row.name, status, reason };
}

function decodeResponse(value: unknown): ResearchResponse | null {
  const data = researchRecord(value); if (!data || typeof data.state !== "string") return null;
  const aliases: Record<string, string> = { locked: "review-locked", coi: "conflict-of-interest", full: "assignment-full", duplicate: "already-assigned", preview_required: "batch-conflict" };
  if (states.has(data.state) || data.state === "preview_required") return { state: aliases[data.state] ?? data.state.replaceAll("_", "-") };
  if (!["ready", "updated", "created", "prepared", "published", "assigned"].includes(data.state)) return null;
  const result: ResearchResponse = { state: data.state };
  if (data.window !== undefined) { const window = decodeSubmissionWindow(data.window); if (!window) return null; result.window = window; }
  if (data.screening !== undefined) { const screening = decodeScreeningReview(data.screening); if (!screening) return null; result.screening = screening; }
  if (data.screeningSettings !== undefined) { const settings = decodeScreeningSettings(data.screeningSettings); if (!settings) return null; result.screeningSettings = settings; }
  if (data.recommendedBand !== undefined) { if (!RECOMMENDED_BANDS.includes(data.recommendedBand as RecommendedBand)) return null; result.recommendedBand = data.recommendedBand as RecommendedBand; }
  if (data.version !== undefined) { if (!researchInteger(data.version)) return null; result.version = data.version; }
  if (data.studyTemplate !== undefined) { if (data.studyTemplate !== "research" && data.studyTemplate !== "case_report") return null; result.studyTemplate = data.studyTemplate; }
  if (data.reviewPolicy !== undefined) { const policy = researchRecord(data.reviewPolicy); if (!policy || typeof policy.deadline !== "string" || !validDate(policy.deadline) || !researchText(policy.ongoingPolicy, 3000) || !researchInteger(policy.requiredReviews, 1) || policy.requiredReviews > 5 || !researchText(policy.aggregationPolicy, 3000) || !researchText(policy.notApplicablePolicy, 3000)) return null; result.reviewPolicy = { deadline: policy.deadline, ongoingPolicy: policy.ongoingPolicy, requiredReviews: policy.requiredReviews, aggregationPolicy: policy.aggregationPolicy, notApplicablePolicy: policy.notApplicablePolicy }; }
  if (data.reviewSummary !== undefined) {
    const summary = researchRecord(data.reviewSummary), scoreValue = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
    if (!summary || summary.requiredReviews !== null && (!researchInteger(summary.requiredReviews, 1) || summary.requiredReviews > 5) || !researchInteger(summary.completedReviews) || summary.meanScore !== null && !scoreValue(summary.meanScore) || !Array.isArray(summary.reviews) || summary.reviews.length > 100 || summary.completedReviews !== summary.reviews.length || summary.meanScore !== null && (summary.requiredReviews === null || summary.completedReviews < Number(summary.requiredReviews))) return null;
    result.reviewSummary = { requiredReviews: summary.requiredReviews as number | null, completedReviews: summary.completedReviews, meanScore: summary.meanScore as number | null, reviews: [] };
    for (const raw of summary.reviews) {
      const review = researchRecord(raw), rubric = decodeResearchRubric(review?.rubric), scorecard = decodeResearchScorecard(review?.scorecard);
      if (!review || !rubric || !scorecard || !scorecard.recommendation || !researchUuid(review.assignmentId) || !researchInteger(review.submissionVersion, 1) || !researchInteger(review.rubricVersion, 1) || !scoreValue(review.total) || scorecard.scores.length !== rubric.length || rubric.some((criterion) => { const score = scorecard.scores.find((entry) => entry.criterionId === criterion.id); return !score || score.value < criterion.min || score.value > criterion.max; })) return null;
      result.reviewSummary.reviews.push({ assignmentId: review.assignmentId, submissionVersion: review.submissionVersion, rubricVersion: review.rubricVersion, total: review.total, scorecard: { ...scorecard, recommendation: scorecard.recommendation }, rubric });
    }
  }
  if (data.committeeReviewRequired !== undefined) {
    const summary = result.reviewSummary;
    if (typeof data.committeeReviewRequired !== "boolean" || (data.committeeReviewRequired &&
      (summary?.requiredReviews !== 2 || summary.reviews.length !== 2 || summary.reviews[0].assignmentId === summary.reviews[1].assignmentId ||
       summary.reviews[0].scorecard.recommendation === summary.reviews[1].scorecard.recommendation))) return null;
    result.committeeReviewRequired = data.committeeReviewRequired;
  }
  if (data.reviewAssignments !== undefined) {
    if (!Array.isArray(data.reviewAssignments) || data.reviewAssignments.length > 5000) return null;
    const assignments: ScientificReviewAssignment[] = [];
    const seenReviewers = new Set<string>();
    for (const value of data.reviewAssignments) {
      const assignment = scienceAssignment(value);
      if (!assignment || seenReviewers.has(assignment.reviewerId)) return null;
      seenReviewers.add(assignment.reviewerId);
      assignments.push(assignment);
    }
    result.reviewAssignments = assignments;
  }
  if (data.eligibleReviewerIds !== undefined) {
    const ids = data.eligibleReviewerIds;
    if (!Array.isArray(ids) || ids.length > 5000 || !ids.every(researchUuid) || new Set(ids).size !== ids.length) return null;
    const previousReviewers = new Set(result.reviewAssignments?.map((assignment) => assignment.reviewerId));
    if (ids.some((id) => previousReviewers.has(id))) return null;
    result.eligibleReviewerIds = ids;
  }
  if (data.settings !== undefined) {
    const settings = decodeResearchSettings(data.settings); if (!settings || !researchInteger(data.version) || typeof data.complete !== "boolean" || typeof data.enabled !== "boolean" || typeof data.evidenceReady !== "boolean") return null;
    Object.assign(result, { settings, version: data.version, complete: data.complete, enabled: data.enabled, evidenceReady: data.evidenceReady });
  }
  if (data.submissions !== undefined) {
    if (!Array.isArray(data.submissions) || data.submissions.length > 5000) return null;
    result.submissions = []; for (const raw of data.submissions) { const row = researchRecord(raw), item = row?.decision === null ? null : decision(row?.decision); if (!row || !researchUuid(row.id) || !researchText(row.reference, 160) || !researchText(row.status, 100) || !researchInteger(row.version, 1) || !researchText(row.title, 6000) || !researchInteger(row.wordCount) || typeof row.packetReady !== "boolean" || !researchInteger(row.assignedCount) || !researchInteger(row.completedCount) || row.decision !== null && !item) return null; result.submissions.push({ id: row.id, reference: row.reference, status: row.status, version: row.version, title: row.title, wordCount: row.wordCount, packetReady: row.packetReady, assignedCount: row.assignedCount, completedCount: row.completedCount, decision: item }); }
    for (const [index, raw] of data.submissions.entries()) {
      const row = researchRecord(raw)!;
      if (row.screeningStatus !== undefined) { if (!["pending", "passed", "failed_correctable", "failed_final"].includes(String(row.screeningStatus))) return null; result.submissions[index].screeningStatus = row.screeningStatus as ScreeningStatus; }
      if (row.recommendedBand !== undefined) { if (!RECOMMENDED_BANDS.includes(row.recommendedBand as RecommendedBand)) return null; result.submissions[index].recommendedBand = row.recommendedBand as RecommendedBand; }
    }
  }
  if (data.reviewers !== undefined) { if (!Array.isArray(data.reviewers) || data.reviewers.length > 5000) return null; result.reviewers = []; for (const raw of data.reviewers) { const row = researchRecord(raw); if (!row || !researchUuid(row.id) || !researchText(row.name, 500) || !Array.isArray(row.affiliations) || !row.affiliations.every((affiliation) => researchText(affiliation, 500)) || !researchInteger(row.activeAssignments)) return null; result.reviewers.push({ id: row.id, name: row.name, affiliations: row.affiliations as string[], activeAssignments: row.activeAssignments }); } }
  if (data.assignments !== undefined) {
    if (!Array.isArray(data.assignments) || data.assignments.length > 5000 || typeof data.oversight !== "boolean") return null;
    result.oversight = data.oversight; result.assignments = [];
    for (const raw of data.assignments) { const row = researchRecord(raw); if (!row || !researchUuid(row.id) || !researchText(row.reference, 160) || !researchText(row.status, 100) || !researchInteger(row.version, 1) || !researchText(row.title, 6000)) return null; result.assignments.push({ id: row.id, reference: row.reference, status: row.status, version: row.version, title: row.title }); }
    if (!Array.isArray(data.ownAffiliations) || !data.ownAffiliations.every((entry) => researchText(entry, 500))) return null; result.ownAffiliations = data.ownAffiliations as string[];
  }
  if (data.submission !== undefined) {
    const row = researchRecord(data.submission), doc = researchRecord(row?.document);
    const packet = doc ? decodeResearchPacket({ title: doc.title, body: doc.body, specialtyId: doc.specialtyId, studyTypeId: doc.studyTypeId,
      ...(Object.hasOwn(doc, "analysisComplete") ? { studyTypeOther: doc.studyTypeOther, analysisComplete: doc.analysisComplete }
        : { completionStatus: doc.completionStatus, keywords: doc.keywords }) }) : null;
    if (!row || !packet || !researchUuid(row.id) || !researchText(row.reference, 160) || !researchInteger(row.version, 1) || !researchText(row.status, 100) || !researchInteger(row.wordCount)) return null;
    result.submission = { id: row.id, reference: row.reference, version: row.version, status: row.status, wordCount: row.wordCount, document: packet };
    // This private science-detail response is separate from every reviewer/AI packet.
    if (doc?.supervisor !== undefined) {
      const supervisor = researchRecord(doc.supervisor);
      if (!supervisor || !researchText(supervisor.fullName, 500) || !researchText(supervisor.email, 500) || !researchText(supervisor.phone, 500)) return null;
      result.submission.supervisor = { fullName: supervisor.fullName, email: supervisor.email, phone: supervisor.phone };
    }
    if (!researchInteger(data.packetVersion)) return null; result.packetVersion = data.packetVersion;
  }
  if (data.packet !== undefined) { const packet = data.packet === null ? null : decodeResearchPacket(data.packet); if (data.packet !== null && !packet) return null; result.packet = packet; }
  if (data.assignment !== undefined) { const row = researchRecord(data.assignment); if (!row || !researchUuid(row.id) || !researchInteger(row.version, 1) || !researchInteger(row.submissionVersion, 1) || !researchInteger(row.rubricVersion, 1) || !researchText(row.status, 100)) return null; result.assignment = { id: row.id, version: row.version, status: row.status, submissionVersion: row.submissionVersion, rubricVersion: row.rubricVersion }; }
  if (data.rubric !== undefined) { const rubric = decodeResearchRubric(data.rubric); if (!rubric) return null; result.rubric = rubric; }
  if (data.scorecard !== undefined) { const scorecard = data.scorecard === null ? null : decodeResearchScorecard(data.scorecard); if (data.scorecard !== null && !scorecard) return null; result.scorecard = scorecard; }
  if (data.decision !== undefined) { const item = decision(data.decision); if (!item) return null; result.decision = item; }
  for (const key of ["assigned", "queued", "count"] as const) if (data[key] !== undefined) { if (!researchInteger(data[key])) return null; result[key] = data[key]; }
  if (data.batchId !== undefined) { if (!researchUuid(data.batchId)) return null; result.batchId = data.batchId; }
  if (data.emailState !== undefined) { if (data.emailState !== "draft_held") return null; result.emailState = "draft_held"; }
  if (data.decisions !== undefined) {
    if (!Array.isArray(data.decisions) || data.decisions.length > 200) return null;
    result.decisions = [];
    for (const raw of data.decisions) {
      const row = researchRecord(raw);
      if (!row || !researchUuid(row.id) || !researchText(row.reference, 160) || !outcomes.includes(String(row.outcome))
        || !isDecisionInstructions(row.instructions) || !validDate(row.revisionDeadline)) return null;
      const instructionsArabic = row.instructionsArabic ?? null;
      if (instructionsArabic !== null && !isArabicDecisionInstructions(row.instructions, instructionsArabic)) return null;
      const item = { id: row.id, reference: row.reference, outcome: row.outcome as ResearchDecision["outcome"], instructions: row.instructions,
        instructionsArabic, revisionDeadline: row.revisionDeadline as string | null };
      result.decisions.push({ ...item, emailPreview: renderHeldAbstractDecisionPreview(item) });
    }
  }
  return result;
}

/** An RPC cannot widen a different area's projection, especially the blind queue. */
function projectRpc(name: string, value: unknown): ResearchResponse | null {
  const data = researchRecord(value); if (!data) return null;
  const fields: Record<string, readonly string[]> = {
    window: ["window"], save_window: ["window"],
    settings: ["version", "settings", "complete", "enabled", "evidenceReady"], save_settings: ["version", "settings", "complete", "enabled", "evidenceReady"],
    list: ["submissions"], reviewers: ["reviewers"], queue: ["assignments", "oversight", "ownAffiliations"],
    packet: ["assignment", "packet", "rubric", "scorecard", "studyTemplate", "reviewPolicy"],
    submission: ["submission", "packet", "packetVersion", "reviewSummary", "screening", "recommendedBand", "committeeReviewRequired", "reviewAssignments", "eligibleReviewerIds"], scorecard: ["version"], auto_assign: ["count"],
    screening_settings: ["screeningSettings"], save_screening_policy: ["screeningSettings"],
    batch: ["batchId", "count", "decisions", "emailState"],
  };
  return decodeResponse(Object.fromEntries(["state", ...(fields[name] ?? [])].filter((key) => Object.hasOwn(data, key)).map((key) => [key, data[key]])));
}

export function createResearchHandler(dependencies: { readiness?: () => StaffReadiness; backend?: (config: StaffConfig) => StaffBackend; now?: () => number } = {}) {
  return async (request: Request): Promise<Response> => {
    const readiness = (dependencies.readiness ?? getStaffConfig)(); if (readiness.state !== "ready") return Response.json({ state: readiness.state }, { status: 503, headers });
    const config = readiness.config, now = (dependencies.now ?? Date.now)(), origin = staffOrigin(config, request); let rotated: string | undefined;
    const reply = (body: ResearchResponse, status = 200) => Response.json({ ...body, ...(origin ? { formToken: staffFormToken(config, origin, now) } : {}) }, { status, headers: { ...headers, ...(rotated ? { "Set-Cookie": rotated } : {}) } });
    if (!origin || ![null, "same-origin", "none"].includes(request.headers.get("sec-fetch-site")) || request.headers.get("origin") && request.headers.get("origin") !== origin || request.method === "POST" && request.headers.get("origin") !== origin) return reply({ state: "invalid" }, 400);
    if (!["GET", "POST"].includes(request.method)) return reply({ state: "invalid" }, 405);
    const backend = (dependencies.backend ?? createStaffBackend)(config);
    try {
      const status = researchRecord(await backend.rpc("msrc_staff_status")); if (status?.enabled !== true || status.emailDailyLimit !== config.emailDailyLimit) return reply({ state: "closed" }, 503);
      let session = readStaffSession(config, request, now); if (!session) return reply({ state: "denied" }, 403);
      if (nativeTokenNeedsRefresh(session.accessToken, now)) { const refreshed = await backend.refresh(session.refreshToken); if (!refreshed || refreshed.actorId !== session.actorId || refreshed.sessionId !== session.sessionId) return reply({ state: "denied" }, 403); session = { ...session, ...refreshed }; rotated = staffCookie(config, session, now); }
      const authority = await readStaffToolAuthority(config, backend, session, now);
      if (!authority || authority.context.timing.absoluteExpiresAtMs !== session.deadline) return reply({ state: "denied" }, 403);
      const roles = authority.profile.roles, science = roles.includes("scientificAdministrator"), admin = roles.includes("superAdmin"), reviewer = roles.includes("abstractReviewer");
      if (!science && !admin && !reviewer) return reply({ state: "denied" }, 403);
      const rpc = async (name: string, args: Record<string, unknown> = {}, queue?: NonNullable<ReturnType<typeof queueQuery>>) => {
        if (policyDependentWrites.has(name)) {
          const capability = researchRecord(await optionalRpc(backend, "msrc_staff_research_window", { edition_key: config.editionKey }, session.accessToken));
          if (capability?.state === "denied") return reply({ state: "denied" }, 403);
          if (capability?.state !== "ready" || researchRecord(capability.window)?.similarityPolicyVersion !== 1) return reply({ state: "area-not-ready" }, 503);
        }
        let raw = await optionalRpc(backend, "msrc_staff_research_" + name, { edition_key: config.editionKey, ...args }, session.accessToken);
        if (name === "window" || name === "save_window") {
          const data = researchRecord(raw), window = researchRecord(data?.window), participant = getParticipantConfig();
          if (data?.state === "ready" && window?.similarityPolicyVersion !== 1) return reply({ state: "area-not-ready" }, 503);
          if (window) raw = { ...data, window: { ...window,
            ...(participant.state === "ready" ? { privacyReady: window.privacyVersion === participantNotice("en", participant.config.testMode)?.version, emailReady: window.emailDailyLimit === participant.config.emailDailyLimit } : {}),
            deploymentReady: process.env.ABSTRACT_SUBMISSIONS_ENABLED === "true" && participant.state === "ready" && participant.config.editionKey === config.editionKey } };
        }
        const rawResponse = researchRecord(raw);
        if (rawResponse?.state === "ready" && (name === "screening_settings" || name === "submission")) {
          const screening = researchRecord(name === "screening_settings" ? rawResponse.screeningSettings : rawResponse.screening);
          if (screening && !Object.hasOwn(screening, "similarityPolicy")) return reply({ state: "area-not-ready" }, 503);
        }
        const decoded = queue ? decodeQueuePage(raw, queue.work_stage, queue.after_submission_id === null) : projectRpc(name, raw);
        if (!decoded) return reply({ state: "unavailable" }, 503);
        if (name === "batch") {
          if (decoded.state === "conflict") return reply({ state: "batch-conflict" }, 409);
          if (["ready", "updated", "created", "prepared", "published", "assigned"].includes(decoded.state)) {
            const expectedState = args.action === "prepare" ? "prepared" : "published";
            const ids = args.decision_ids as string[];
            if (decoded.state !== expectedState || decoded.batchId !== args.operation_id || decoded.count !== ids.length) return reply({ state: "unavailable" }, 503);
            if (decoded.state === "prepared") {
              const shown = new Set(decoded.decisions?.map((item) => item.id));
              if (decoded.decisions?.length !== ids.length || ids.some((id) => !shown.has(id))) return reply({ state: "unavailable" }, 503);
              // Older previews are also tied to a held decision template.
              decoded.emailState = "draft_held";
              if (Buffer.byteLength(JSON.stringify(decoded)) > BATCH_PREVIEW_BYTE_LIMIT) return reply({ state: "preview-too-large" }, 413);
            } else if (decoded.emailState !== "draft_held" || decoded.decisions !== undefined) return reply({ state: "unavailable" }, 503);
          }
        }
        return reply(decoded, ["ready", "updated", "created", "prepared", "published", "assigned"].includes(decoded.state) ? 200 : decoded.state === "denied" ? 403 : decoded.state === "limited" ? 429 : ["unavailable", "area-not-ready"].includes(decoded.state) ? 503 : 409);
      };
      if (request.method === "GET") {
        const query = new URL(request.url).searchParams, area = query.get("area");
        if (area === "list-page") {
          if (!science && !admin) return reply({ state: "denied" }, 403);
          const page = queueQuery(query);
          return page ? await rpc("list_page", page, page) : reply({ state: "invalid" }, 400);
        }
        if (query.size === 1 && ["window", "settings", "screening-settings", "list", "reviewers"].includes(String(area))) return science || admin ? await rpc(area!.replaceAll("-", "_")) : reply({ state: "denied" }, 403);
        if (query.size === 1 && area === "queue") return reviewer || admin ? await rpc("queue") : reply({ state: "denied" }, 403);
        if (query.size === 2 && area === "packet" && researchUuid(query.get("assignmentId"))) return reviewer || admin ? await rpc("packet", { assignment_id: query.get("assignmentId") }) : reply({ state: "denied" }, 403);
        if (query.size === 2 && area === "submission" && researchUuid(query.get("submissionId"))) return science || admin ? await rpc("submission", { submission_id: query.get("submissionId") }) : reply({ state: "denied" }, 403);
        return reply({ state: "invalid" }, 400);
      }
      let input: Record<string, unknown> | null; try { input = researchRecord(await readStaffJson(request, 131072)); } catch { return reply({ state: "invalid" }, 400); }
      const nonce = readStaffFormToken(config, input?.formToken, origin, now), ip = staffIp(config, request); if (!input || !nonce || !ip) return reply({ state: "invalid" }, 400);
      const keys = (...allowed: string[]) => Object.keys(input).every((key) => ["action", "formToken", ...allowed].includes(key));
      if (input.action === "save-window" && !admin) return reply({ state: "denied" }, 403);
      const scienceActions = ["prepare-packet", "assign", "auto-assign", "decision", "batch", "confirm-screening", "request-additional-review"], reviewerActions = ["scorecard", "review-response", "declare-affiliations"];
      if (scienceActions.includes(String(input.action)) && !science && !admin || reviewerActions.includes(String(input.action)) && !reviewer || input.action === "save-settings" && !science && !admin || input.action === "save-screening-settings" && !admin) return reply({ state: "denied" }, 403);
      const claimed = researchRecord(await backend.rpc("msrc_staff_form_claim", { nonce_hash: staffHash(config, "nonce", nonce), ip_hash: staffHash(config, "ip", ip) })); if (claimed?.state !== "claimed") return reply({ state: "limited" }, 429);
      if (input.action === "save-window") return keys("version", "opensAt", "closesAt", "enabled") && researchInteger(input.version) && typeof input.enabled === "boolean" && validWindow(input.opensAt, input.closesAt) && (!input.enabled || input.opensAt !== null) ? await rpc("save_window", { expected_version: input.version, opens_at: input.opensAt, closes_at: input.closesAt, accept_submissions: input.enabled }) : reply({ state: "invalid" }, 400);
      if (input.action === "save-settings") { const settings = decodeResearchSettings(input.settings); return settings && researchInteger(input.version) && keys("version", "settings") ? await rpc("save_settings", { expected_version: input.version, settings }) : reply({ state: "invalid" }, 400); }
      if (input.action === "save-screening-settings") {
        const settings = decodeScreeningSettings(input.settings);
        if (!settings || !keys("settings") || settings.similarityPolicy !== null && !isApprovedSimilarityPolicy(settings.similarityPolicy)) return reply({ state: "invalid" }, 400);
        return await rpc("save_screening_policy", { expected_version: settings.version, bands: settings.bands, similarity_policy: settings.similarityPolicy, oral_capacity: settings.oralCapacity });
      }
      if (input.action === "confirm-screening") { const screening = decodeScreeningInput(input.screening); return screening && keys("submissionId", "version", "sequence", "operationId", "screening") && researchUuid(input.submissionId) && researchUuid(input.operationId) && researchInteger(input.version, 1) && researchInteger(input.sequence) ? await rpc("confirm_screening", { submission_id: input.submissionId, expected_version: input.version, expected_sequence: input.sequence, operation_id: input.operationId, screening }) : reply({ state: "invalid" }, 400); }
      if (input.action === "request-additional-review") return keys("submissionId", "expectedRequired", "requiredReviews", "note", "operationId") && researchUuid(input.submissionId) && researchUuid(input.operationId) && researchInteger(input.expectedRequired, 2) && researchInteger(input.requiredReviews, 3) && input.requiredReviews <= 5 && input.requiredReviews > input.expectedRequired && researchText(input.note, 3000) && !!input.note.trim() ? await rpc("request_review", { submission_id: input.submissionId, expected_required: input.expectedRequired, required_reviews: input.requiredReviews, note: input.note, operation_id: input.operationId }) : reply({ state: "invalid" }, 400);
      if (input.action === "declare-affiliations") return keys("affiliations") && Array.isArray(input.affiliations) && input.affiliations.length > 0 && input.affiliations.length <= 100 && input.affiliations.every((entry) => researchText(entry, 500) && entry.trim()) ? await rpc("declare_affiliations", { affiliations: input.affiliations }) : reply({ state: "invalid" }, 400);
      if (input.action === "scorecard") { const scorecard = decodeResearchScorecard(input.scorecard); return keys("assignmentId", "version", "scorecard", "submit") && researchUuid(input.assignmentId) && researchInteger(input.version, 1) && scorecard && typeof input.submit === "boolean" && (!input.submit || scorecard.recommendation !== null) ? await rpc("scorecard", { assignment_id: input.assignmentId, expected_version: input.version, scorecard, submit: input.submit }) : reply({ state: "invalid" }, 400); }
      if (input.action === "review-response") return keys("assignmentId", "response", "reason") && researchUuid(input.assignmentId) && ["decline", "conflict"].includes(String(input.response)) && researchText(input.reason, 3000) && !!input.reason.trim() ? await rpc("review_response", { assignment_id: input.assignmentId, response: input.response, reason: input.reason }) : reply({ state: "invalid" }, 400);
      if (input.action === "batch") {
        if (!keys("decisionIds", "operationId", "stage", "confirmed") || input.confirmed !== true || (input.stage !== "prepare" && input.stage !== "publish")
          || !researchUuid(input.operationId) || !Array.isArray(input.decisionIds) || !input.decisionIds.length || input.decisionIds.length > 200
          || !input.decisionIds.every(researchUuid)) return reply({ state: "invalid" }, 400);
        const ids = input.decisionIds.map((id) => id.toLowerCase());
        if (new Set(ids).size !== ids.length) return reply({ state: "invalid" }, 400);
        return await rpc("batch", { decision_ids: ids, operation_id: input.operationId.toLowerCase(), action: input.stage });
      }
      if (!researchUuid(input.submissionId)) return reply({ state: "invalid" }, 400);
      if (input.action === "assign") return keys("submissionId", "reviewerId") && researchUuid(input.reviewerId) ? await rpc("assign", { submission_id: input.submissionId, reviewer_id: input.reviewerId }) : reply({ state: "invalid" }, 400);
      if (input.action === "auto-assign") return keys("submissionId") ? await rpc("auto_assign", { submission_id: input.submissionId }) : reply({ state: "invalid" }, 400);
      if (input.action === "prepare-packet") { const packet = decodeResearchPacket(input.packet); return keys("submissionId", "version", "packet", "attestation") && researchInteger(input.version, 1) && packet && input.attestation === true ? await rpc("prepare_packet", { submission_id: input.submissionId, expected_version: input.version, packet, attestation: true }) : reply({ state: "invalid" }, 400); }
      if (input.action === "decision") {
        if (!keys("submissionId", "version", "outcome", "reason", "instructions", "instructionsArabic", "revisionDeadline")
          || !researchInteger(input.version, 1) || (input.outcome !== "accept" && input.outcome !== "reject")
          || !researchText(input.reason, 3000) || !input.reason.trim() || !isDecisionInstructions(input.instructions) || !input.instructions.trim()
          || input.revisionDeadline !== null) return reply({ state: "invalid" }, 400);
        const arabic = input.instructionsArabic;
        if (arabic !== undefined && !isArabicDecisionInstructions(input.instructions, arabic)) return reply({ state: "invalid" }, 400);
        return await rpc("decision", { submission_id: input.submissionId, expected_version: input.version, outcome: input.outcome,
          reason: input.reason, instructions: input.instructions, revision_deadline: null, ...(arabic === undefined ? {} : { instructions_ar: arabic.trim() }) });
      }
      return reply({ state: "invalid" }, 400);
    } catch (error) { return reply({ state: error instanceof StaffRpcMissingError ? "area-not-ready" : "unavailable" }, 503); }
  };
}
export const handleResearchRequest = createResearchHandler();
