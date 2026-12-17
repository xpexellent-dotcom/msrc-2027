import { randomUUID } from "node:crypto";
import { ABSTRACT_RUBRIC, abstractWeightedTotal } from "../../../src/features/staff-portal/abstract-rubric.ts";
import { emptyResearchSettings, type ResearchDecision, type ResearchReviewSummary, type ScientificQueueSubmission } from "../../../src/features/staff-portal/research-contract.ts";
import type { ScreeningReview } from "../../../src/features/staff-portal/screening-contract.ts";
import { abstractDocument, abstractSettings, abstractSubmission } from "../../fixtures/abstracts.ts";
import { fixtureQueuePage } from "../../staff-e2e/helpers/science-queue.ts";

export const releaseCases = [
  { id: "f1000000-0000-4000-8000-000000000001", title: "Synthetic study of follow-up visits", reference: "SYNTHETIC-RELEASE-101", outcome: "accept",
    instructions: "Follow the presentation instructions in your participant account.", instructionsArabic: "اتبع تعليمات العرض في حساب المشارك." },
  { id: "f1000000-0000-4000-8000-000000000002", title: "Synthetic study of continuity of care", reference: "SYNTHETIC-RELEASE-102", outcome: "reject",
    instructions: "Visit your participant account to review the outcome for this abstract.", instructionsArabic: "راجع نتيجة هذا الملخص في حساب المشارك." },
] as const;
export const draftReason = "Confidential committee deliberation canary from the synthetic review.";
export const reviewComment = "Blinded reviewer comment for synthetic verification only.";
export const finalizedAt = "2026-10-22T10:00:00.000Z";
export const reviewedAt = "2026-10-25T10:00:00.000Z";
export const publishedAt = "2026-11-02T14:00:00.000Z";
export const releaseOpenAt = "2026-10-20T00:00:00.000Z";
export const releaseCloseAt = "2026-11-01T00:00:00.000Z";

export type ReleaseApplicant = { actorId: string; sessionId: string; now: number; deadline: number };
export type ReleaseSeed = { key: string; owners: [ReleaseApplicant, ReleaseApplicant]; observer: ReleaseApplicant };
type FixtureDecision = ResearchDecision & { instructionsArabic: string | null };

const similarityPolicy = { at50: "manual", at75: "reject", sameEditionCorpus: "finalized", includeEarlierAccepted: false, comparisonPrecision: "raw" } as const;
const gates = Array.from({ length: 7 }, (_, index) => ({ gate: index + 1, passed: true, note: "Synthetic screening passed." }));
const screening: ScreeningReview = {
  sequence: 1, status: "passed", investigation: false, investigationNote: "", actorId: null, at: null,
  gates, automatic: gates.slice(0, 5), ethicsNote: "Synthetic ethics verified.", similarityPolicy,
  similarityScore: 17, similarityBand: "pass", similarityDecision: null, similarityReviewKey: null,
  matches: [], current: true, specialty: abstractDocument.specialtyId, history: [],
};
const rubric = [...ABSTRACT_RUBRIC];
const settings = { ...emptyResearchSettings(), rubric, reviewersPerAbstract: 2 };
const scores = rubric.map(({ id }) => ({ criterionId: id, value: 3 }));
const reviewSummary: ResearchReviewSummary = {
  requiredReviews: 2, completedReviews: 2, meanScore: abstractWeightedTotal(scores),
  reviews: (["accept", "reject"] as const).map((recommendation) => ({
    assignmentId: randomUUID(), submissionVersion: 1, rubricVersion: 1, total: abstractWeightedTotal(scores)!,
    scorecard: { scores, comments: reviewComment, recommendation }, rubric,
  })),
};

function sameIds(expected: readonly string[], actual: unknown): boolean {
  return Array.isArray(actual) && actual.length === expected.length && new Set(actual).size === expected.length
    && expected.every((id) => actual.includes(id));
}

/** One synthetic cohort shared by both loopback app origins. All durable proof lives in the SQL suite. */
export function createDecisionReleaseFixture(seed: ReleaseSeed) {
  const records = releaseCases.map((record, index) => ({
    ...record, owner: seed.owners[index].actorId, decision: null as FixtureDecision | null, published: false,
  }));
  const operations = new Map<string, { ids: string[]; published: boolean }>();
  const held: { reference: string; outcome: string; instructions: string; instructionsArabic: string | null }[] = [];

  function participant(actorId: string) {
    const actor = [...seed.owners, seed.observer].find((entry) => entry.actorId === actorId);
    if (!actor) return null;
    const record = records.find((entry) => entry.owner === actorId);
    const published = record?.published ? record.decision : null;
    const profile = { id: actorId, name: "Synthetic Applicant " + actorId.slice(-4), email: `applicant-${actorId.slice(-6)}@example.invalid`, institution: "Synthetic Institute", status: "year_6" };
    return {
      ...actor, profile,
      receipt: {
        state: "ready",
        settings: { ...abstractSettings, windowState: "closed", opensAt: releaseOpenAt, closesAt: releaseCloseAt },
        submissions: record ? [{ ...abstractSubmission, id: record.id, document: { ...abstractDocument, title: record.title }, reference: record.reference,
          status: published ? published.outcome === "accept" ? "accepted" : "rejected" : "scientific_review",
          finalizedAt, stageUpdatedAt: published ? publishedAt : reviewedAt,
          decision: published ? { outcome: published.outcome, instructions: published.instructions, instructionsArabic: published.instructionsArabic, revisionDeadline: null, permittedFields: [] } : null,
        }] : [],
        presenter: profile,
      },
    };
  }

  function staff(method: string, input: Record<string, unknown>) {
    if (input.edition_key !== "synthetic-staff-2027") return { state: "denied" };
    const record = records.find(({ id }) => id === input.submission_id);
    switch (method) {
      case "window": return { state: "ready", window: {
        similarityPolicyVersion: 1, version: 1, enabled: false, opensAt: releaseOpenAt, closesAt: releaseCloseAt, similarityReady: true,
        participantEnabled: true, privacyReady: true, emailReady: true, retentionReady: true, deploymentReady: false, observedAt: new Date().toISOString(),
      } };
      case "settings": return { state: "ready", settings, version: 1, complete: true, enabled: true, evidenceReady: false };
      case "screening_settings": return { state: "ready", screeningSettings: { version: 1, similarityPolicy, oralCapacity: null, bands: { oralMin: 85, posterMin: 60, borderlineMin: 55, acceptanceMin: 55 } } };
      case "reviewers": return { state: "ready", reviewers: [] };
      case "list_page": {
        const rows = records.map((entry): ScientificQueueSubmission => {
          const workStage = entry.published ? "closed" : entry.decision ? "publication" : "decision";
          return {
            id: entry.id, reference: entry.reference, title: entry.title, version: 1, wordCount: abstractSubmission.wordCount,
            status: entry.published ? entry.decision?.outcome === "accept" ? "accepted" : "rejected" : "scientific_review",
            packetReady: true, assignedCount: 2, requiredReviews: 2, completedCount: 2, decision: entry.decision,
            screeningStatus: "passed", recommendedBand: "borderline", workStage, nextAction: workStage === "decision" ? "committee" : workStage,
          };
        });
        return fixtureQueuePage(rows, String(input.work_stage), String(input.search_query));
      }
      case "submission": {
        if (!record) return { state: "denied" };
        const { specialtyId, studyTypeId, studyTypeOther, analysisComplete, body, supervisor } = abstractDocument;
        const packet = { title: record.title, specialtyId, studyTypeId, studyTypeOther, analysisComplete, body };
        const status = record.published ? record.decision?.outcome === "accept" ? "accepted" : "rejected" : "scientific_review";
        return {
          state: "ready",
          submission: { id: record.id, reference: record.reference, status, version: 1, wordCount: abstractSubmission.wordCount, document: { ...packet, supervisor } },
          packet, packetVersion: 1, reviewSummary, reviewAssignments: [], eligibleReviewerIds: [], committeeReviewRequired: !record.published,
          recommendedBand: "borderline", screening,
        };
      }
      case "decision": {
        if (!record || record.published || input.expected_version !== 1 || !["accept", "reject"].includes(String(input.outcome))
          || typeof input.reason !== "string" || typeof input.instructions !== "string") return { state: "invalid" };
        record.decision = {
          id: randomUUID(), outcome: input.outcome as "accept" | "reject", reason: input.reason, instructions: input.instructions,
          instructionsArabic: typeof input.instructions_ar === "string" ? input.instructions_ar : null, revisionDeadline: null, state: "draft",
        };
        return { state: "prepared", decisionId: record.decision.id };
      }
      case "batch": {
        if (typeof input.operation_id !== "string" || !Array.isArray(input.decision_ids) || !input.decision_ids.length) return { state: "invalid" };
        const operationId = input.operation_id;
        const ids: string[] = input.decision_ids;
        const previous = operations.get(operationId);
        if (previous && !sameIds(previous.ids, ids)) return { state: "batch_conflict" };
        if (input.action === "publish" && !previous) return { state: "preview_required" };
        const success = { state: "published", batchId: operationId, count: ids.length, emailState: "draft_held" };
        if (input.action === "publish" && previous?.published) return success;
        const selected = records.filter((entry) => entry.decision?.state === "draft" && ids.includes(entry.decision.id));
        if (selected.length !== ids.length) return { state: "batch_conflict" };
        if (input.action === "prepare") {
          operations.set(operationId, { ids, published: false });
          const decisions = selected.map(({ reference, decision }) => ({ id: decision!.id, reference, outcome: decision!.outcome,
            instructions: decision!.instructions, instructionsArabic: decision!.instructionsArabic, revisionDeadline: null }));
          return { state: "prepared", batchId: operationId, count: decisions.length, decisions, emailState: "draft_held" };
        }
        for (const selectedRecord of selected) {
          selectedRecord.published = true;
          const decision = selectedRecord.decision!;
          decision.state = "published";
          held.push({ reference: selectedRecord.reference, outcome: decision.outcome, instructions: decision.instructions, instructionsArabic: decision.instructionsArabic });
        }
        operations.set(operationId, { ids, published: true });
        return success;
      }
      default: return { state: "denied" };
    }
  }
  return { staff, participant, status: () => ({ held }) };
}
