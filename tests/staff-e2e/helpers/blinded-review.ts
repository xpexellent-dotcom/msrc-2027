import { ABSTRACT_RUBRIC, abstractWeightedTotal } from "../../../src/features/staff-portal/abstract-rubric.ts";
import {
  emptyResearchSettings,
  type ResearchDecision,
  type ResearchPacket,
  type ResearchReviewer,
  type ResearchReviewSummary,
  type ResearchScorecard,
  type ScientificQueueSubmission,
} from "../../../src/features/staff-portal/research-contract.ts";
import type { ScreeningReview } from "../../../src/features/staff-portal/screening-contract.ts";
import type { Role } from "../../../src/lib/permissions/contract.ts";
import { fixtureQueuePage } from "./science-queue.ts";

export const reviewSubmissionId = "79000000-0000-4000-8000-000000000001";
export const reviewReference = "SYN-BLINDED-0001";
export const reviewPacket: ResearchPacket = {
  title: "Synthetic blinded result",
  body: {
    background: "Synthetic background.",
    objectives: "Describe a synthetic finding.",
    methods: "Synthetic analysis.",
    results: "Synthetic analysis returned 42 observations.",
    limitations: "Synthetic data volume.",
    conclusion: "Synthetic finding for review verification.",
  },
  specialtyId: "internal_medicine",
  studyTypeId: "cross_sectional",
  studyTypeOther: "",
  analysisComplete: true,
};
export const reviewPrivateIdentity = {
  fullName: "Synthetic private supervisor",
  email: "supervisor-private@example.invalid",
  phone: "+966550000001",
};
export const reviewPeople = {
  first: "Synthetic first reviewer",
  recused: "Synthetic recusing reviewer",
  replacement: "Synthetic replacement reviewer",
  affiliationConflict: "Synthetic affiliation conflict",
};
type ReviewerIds = Record<keyof typeof reviewPeople, string>;
type Assignment = {
  id: string;
  reviewerId: string;
  version: number;
  status: "assigned" | "draft" | "completed" | "declined" | "conflict" | "withdrawn";
  reason: string | null;
  scorecard: ResearchScorecard | null;
};
const rubric = [...ABSTRACT_RUBRIC];
const decisionId = "79000000-0000-4000-8000-000000000002";
const reviewDeadline = "2027-01-01T00:00:00Z";
const similarityPolicy = { at50: "manual", at75: "reject", sameEditionCorpus: "finalized", includeEarlierAccepted: false, comparisonPrecision: "raw" } as const;
const settings = { ...emptyResearchSettings(), rubric, reviewDeadline, reviewersPerAbstract: 2, aggregationPolicy: "weighted_normalized_mean", notApplicablePolicy: "all_required", ongoingPolicy: "Completed research only." };
const passedGates = Array.from({ length: 7 }, (_, index) => ({ gate: index + 1, passed: true, note: "Synthetic eligibility checked." }));
const screening: ScreeningReview = {
  sequence: 1,
  status: "passed",
  investigation: false,
  investigationNote: "",
  actorId: null,
  at: null,
  gates: passedGates,
  automatic: passedGates.slice(0, 5),
  ethicsNote: "Synthetic ethics checked.",
  similarityPolicy,
  similarityScore: 21,
  similarityBand: "pass",
  similarityDecision: null,
  similarityReviewKey: null,
  matches: [],
  current: true,
  specialty: reviewPacket.specialtyId,
  history: [],
};

/** Script synthetic provider state for browser journeys through the real app boundary. */
export function createBlindedReviewFixture(ids: ReviewerIds) {
  const roster: ResearchReviewer[] = Object.entries(reviewPeople).map(([key, name]) => ({
    id: ids[key as keyof ReviewerIds], name, affiliations: [key === "affiliationConflict" ? "Synthetic applicant institute" : "Synthetic other institute"], activeAssignments: 0,
  }));
  const assignments: Assignment[] = [];
  let decision: (ResearchDecision & { instructionsArabic?: string | null }) | null = null;
  let batchOperationId: unknown;

  const active = () => assignments.filter(({ status }) => ["assigned", "draft", "completed"].includes(status));
  const eligible = () => roster.filter(({ id }) => id !== ids.affiliationConflict && !assignments.some(({ reviewerId }) => reviewerId === id));
  function summary(): ResearchReviewSummary {
    const reviews = active().flatMap(({ id, status, scorecard }) => status === "completed" && scorecard?.recommendation ? [{
      assignmentId: id,
      submissionVersion: 1,
      rubricVersion: 1,
      total: abstractWeightedTotal(scorecard.scores)!,
      scorecard: { ...scorecard, recommendation: scorecard.recommendation },
      rubric,
    }] : []);
    return {
      requiredReviews: 2,
      completedReviews: reviews.length,
      meanScore: reviews.length === 2 ? reviews.reduce((sum, review) => sum + review.total, 0) / reviews.length : null,
      reviews,
    };
  }
  function assign(reviewerId: string) {
    const id = `79000000-0000-4000-8000-${String(100 + assignments.length).padStart(12, "0")}`;
    assignments.push({ id, reviewerId, status: "assigned", reason: null, scorecard: null, version: 1 });
    return id;
  }
  return (actor: string, roles: Role[], method: string, input: Record<string, unknown>) => {
    if (input.edition_key !== "synthetic-staff-2027") return { state: "denied" };
    const isReviewer = roles.includes("abstractReviewer");
    const manages = roles.includes("scientificAdministrator") || roles.includes("superAdmin");
    if (!(["queue", "packet", "scorecard", "review_response"].includes(method) ? isReviewer : manages)) return { state: "denied" };
    const assignment = assignments.find(({ id, reviewerId }) => id === input.assignment_id && reviewerId === actor);
    const ownAssignments = assignments.filter(({ reviewerId }) => reviewerId === actor);
    const reviewSummary = summary();
    const committeeReviewRequired = decision?.state !== "published" && reviewSummary.completedReviews === 2
      && reviewSummary.reviews[0].scorecard.recommendation !== reviewSummary.reviews[1].scorecard.recommendation;
    const reviewAssignments = assignments.map(({ reviewerId, status, reason }) => ({
      reviewerId, status, reason, name: roster.find((entry) => entry.id === reviewerId)?.name ?? null,
    }));
    const recommendedBand = reviewSummary.completedReviews < 2 ? "reviews_incomplete" : "borderline";
    const workStage = decision?.state === "published" ? "closed" : decision ? "publication" : committeeReviewRequired ? "decision" : "reviews";
    const nextAction = committeeReviewRequired && !decision ? "committee" : workStage === "reviews" && active().length < 2 ? "assign" : workStage;
    const status = decision?.state === "published" ? "rejected" : assignments.length ? "scientific_review" : "submitted";
    const row: ScientificQueueSubmission = {
      id: reviewSubmissionId, reference: reviewReference, title: reviewPacket.title, status, version: 1, wordCount: 30,
      packetReady: true, assignedCount: active().length, completedCount: reviewSummary.completedReviews,
      decision, screeningStatus: "passed", recommendedBand, workStage, nextAction, requiredReviews: 2,
    };

    switch (method) {
      case "window": return { state: "ready", window: {
        similarityPolicyVersion: 1, version: 1, enabled: false, opensAt: null, closesAt: null, similarityReady: true,
        participantEnabled: false, privacyReady: false, emailReady: false, retentionReady: false, deploymentReady: false, observedAt: new Date().toISOString(),
      } };
      case "settings": return { state: "ready", settings, version: 1, complete: true, enabled: false, evidenceReady: false };
      case "screening_settings": return { state: "ready", screeningSettings: { version: 1, similarityPolicy, oralCapacity: null, bands: { oralMin: 85, posterMin: 60, borderlineMin: 55, acceptanceMin: 55 } } };
      case "reviewers": return { state: "ready", reviewers: roster };
      case "list_page": return fixtureQueuePage([row], String(input.work_stage), String(input.search_query));
      case "submission": return input.submission_id === reviewSubmissionId ? {
        state: "ready",
        submission: { id: row.id, reference: row.reference, status, version: 1, wordCount: 30, document: { ...reviewPacket, supervisor: reviewPrivateIdentity } },
        packet: reviewPacket, packetVersion: 1, reviewSummary, reviewAssignments, committeeReviewRequired, recommendedBand, screening,
        eligibleReviewerIds: eligible().map(({ id }) => id),
      } : { state: "denied" };
      case "assign":
        if (input.submission_id !== reviewSubmissionId || typeof input.reviewer_id !== "string") return { state: "invalid" };
        if (active().length >= 2) return { state: "full" };
        if (!eligible().some(({ id }) => id === input.reviewer_id)) return { state: "coi" };
        return { state: "assigned", id: assign(input.reviewer_id) };
      case "auto_assign": {
        const chosen = eligible().slice(0, 2 - active().length);
        if (!chosen.length) return { state: "no_eligible_reviewers" };
        for (const { id } of chosen) assign(id);
        return { state: "assigned", count: chosen.length };
      }
      case "queue": return { state: "ready", oversight: false, ownAffiliations: roster.find(({ id }) => id === actor)?.affiliations ?? [],
        assignments: ownAssignments.map(({ id, status, version }) => ({ id, version, status, reference: reviewReference, title: reviewPacket.title })),
        // Synthetic over-return canaries exercise the API's per-area projection.
        reviewAssignments, reviewSummary, committeeReviewRequired, eligibleReviewerIds: [], privateSupervisor: reviewPrivateIdentity,
      };
      case "packet":
        return assignment && ["assigned", "draft", "completed"].includes(assignment.status) ? {
          state: "ready", packet: reviewPacket, rubric, scorecard: assignment.scorecard,
          assignment: { id: assignment.id, version: assignment.version, status: assignment.status, submissionVersion: 1, rubricVersion: 1 },
          studyTemplate: "research", reviewPolicy: { deadline: reviewDeadline, ongoingPolicy: settings.ongoingPolicy, requiredReviews: 2, aggregationPolicy: settings.aggregationPolicy, notApplicablePolicy: settings.notApplicablePolicy },
          reviewAssignments, reviewSummary, committeeReviewRequired, eligibleReviewerIds: [], privateSupervisor: reviewPrivateIdentity,
        } : { state: "denied" };
      case "scorecard":
        if (!assignment) return { state: "denied" };
        if (!active().includes(assignment)) return { state: "locked" };
        if (assignment.version !== input.expected_version) return { state: "conflict" };
        assignment.scorecard = input.scorecard as ResearchScorecard;
        assignment.status = input.submit ? "completed" : "draft";
        assignment.version++;
        return { state: "updated", version: assignment.version };
      case "review_response":
        if (!assignment) return { state: "denied" };
        assignment.status = input.response === "decline" ? "declined" : "conflict";
        assignment.reason = String(input.reason);
        assignment.version++;
        return { state: "updated" };
      case "request_review": return { state: committeeReviewRequired ? "committee_review_required" : "invalid" };
      case "decision":
        if (reviewSummary.completedReviews !== 2) return { state: "reviews_incomplete" };
        decision = {
          id: decisionId, outcome: input.outcome as ResearchDecision["outcome"], reason: String(input.reason),
          instructions: String(input.instructions), instructionsArabic: typeof input.instructions_ar === "string" ? input.instructions_ar : null,
          revisionDeadline: null, state: "draft",
        };
        return { state: "prepared" };
      case "batch":
        if (!decision || !Array.isArray(input.decision_ids) || input.decision_ids.length !== 1 || input.decision_ids[0] !== decisionId) return { state: "batch_conflict" };
        if (input.action === "prepare") {
          batchOperationId = input.operation_id;
          const { outcome, instructions, instructionsArabic, revisionDeadline } = decision;
          return { state: "prepared", batchId: batchOperationId, count: 1, emailState: "draft_held", decisions: [{ id: decisionId, reference: reviewReference, outcome, instructions, instructionsArabic, revisionDeadline }] };
        }
        if (batchOperationId !== input.operation_id) return { state: "batch_conflict" };
        decision.state = "published";
        return { state: "published", batchId: batchOperationId, count: 1, emailState: "draft_held" };
      default: return { state: "denied" };
    }
  };
}
