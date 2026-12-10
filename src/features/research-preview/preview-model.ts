import { ABSTRACT_SPECIALTIES, ABSTRACT_STUDY_TYPES } from "@/content/abstract-taxonomy";
import { ABSTRACT_RUBRIC } from "@/features/staff-portal/abstract-rubric";
import { emptyResearchSettings, SCIENCE_STAGES, type ResearchBatchDecision, type ResearchDecision, type ResearchPacket, type ResearchResponse, type ScientificQueueSubmission } from "@/features/staff-portal/research-contract";
import type { requestResearch } from "@/features/staff-portal/research-client";
import { APPROVED_SIMILARITY_POLICY, type ScreeningReview, type ScreeningSettings } from "@/features/staff-portal/screening-contract";
import type { AbstractWorkspaceTransport } from "@/features/submissions/abstract-workspace";
import type { AbstractDocument, AbstractResponse, AbstractSubmission } from "@/features/submissions/contracts";
import { publicWindowState, type SubmissionWindow } from "@/features/submissions/submission-window";
import { abstractDocumentIssues, abstractDraftIssues, abstractSubmissionProjection, countAbstractWords, validateAbstractDocument } from "@/features/submissions/validation";

const key = "msrc-research-rehearsal-v1";
const author = { id: "e9100000-0000-4000-8000-000000000001", name: "Synthetic Presenter",
  email: "presenter@example.invalid", institution: "Synthetic Teaching Institute", status: "year_6" };
const formToken = "research-demo-local";
const hours = 3600000;
const dates = {
  opensAt: "2026-01-01T00:00:00Z", closesAt: "2028-01-01T00:00:00Z",
};
const available = { enabled: true, similarityReady: true, participantEnabled: true, privacyReady: true, emailReady: true, retentionReady: true, deploymentReady: true };
export const sampleAbstract: AbstractDocument = {
  title: "Same-day follow-up after outpatient simulation sessions",
  specialtyId: "internal_medicine", studyTypeId: "retrospective_cohort", studyTypeOther: "", analysisComplete: true,
  authors: [{ id: author.id, name: author.name, email: author.email, affiliations: [author.institution] }],
  presentingAuthorId: author.id,
  body: {
    background: "Completion of follow-up tasks after a simulated consultation may depend on when reminders are sent.",
    objectives: "Compare completion before the next teaching session for two reminder schedules.",
    methods: "We analysed fictional attendance and task logs from a simulated teaching programme. Completion was defined before comparisons were made.",
    results: "The same-day group completed more simulated tasks than the next-day group in this illustrative dataset.",
    limitations: "Fictional records and a single simulated programme limit how the example can be interpreted.",
    conclusion: "A real evaluation should prespecify completion and report the effect estimate with uncertainty.",
  },
  supervisor: { fullName: "Synthetic Supervisor", email: "supervisor@example.invalid", phone: "+966551234567" },
  ethics: { status: "exempt", committee: "", reference: "", explanation: "Fictional dataset prepared only to rehearse the submission workflow." },
  registration: { status: "not_applicable", registry: "", number: "" },
  conflictOfInterest: "No competing interests in this synthetic example.", fundingDeclaration: "No funding in this synthetic example.",
  authorityConfirmed: true, englishConfirmed: true, integrityConfirmed: true, singlePresenterConfirmed: true, oneSubmissionConfirmed: true,
};
type DemoReview = { screening?: ScreeningReview; packet?: ResearchPacket; assigned?: number; decision?: ResearchDecision & { instructionsArabic: string | null } };
type DemoState = { submission: AbstractSubmission | null; reviews: Record<string, DemoReview>; window: Pick<SubmissionWindow, "opensAt" | "closesAt" | "version" | "enabled">;
  screeningSettings: ScreeningSettings; batches: Record<string, ResearchBatchDecision[]> };
const blank = (): DemoState => ({
  submission: null, reviews: {}, window: { ...dates, version: 1, enabled: true },
  screeningSettings: { version: 1, bands: null, oralCapacity: null, similarityPolicy: APPROVED_SIMILARITY_POLICY }, batches: {},
});
const samples: AbstractSubmission[] = [
  ["e9100000-0000-4000-8000-000000000011", "DEMO-101", "Simulation briefing before structured assessments"],
  ["e9100000-0000-4000-8000-000000000012", "DEMO-102", "Completion of simulated safety checklists"],
  ["e9100000-0000-4000-8000-000000000013", "DEMO-103", "Video instructions for a simulated discharge process"],
].map(([id, reference, title], index) => ({
  id, reference, status: index === 0 ? "submitted" : "scientific_review", version: 1,
  document: { ...sampleAbstract, title }, wordCount: countAbstractWords(sampleAbstract.body),
  finalizedAt: `2026-12-0${index + 1}T08:00:00Z`, decision: null,
}));

function read(): DemoState {
  try {
    const raw = localStorage.getItem(key);
    if (!raw || raw.length > 350000) return blank();
    const saved: DemoState = JSON.parse(raw);
    return { ...blank(), ...saved, submission: abstractSubmissionProjection(saved.submission) };
  } catch { return blank(); }
}

function write(state: DemoState) {
  localStorage.setItem(key, JSON.stringify(state));
}

function currentWindow(state: DemoState): SubmissionWindow {
  return { ...available, ...state.window, observedAt: new Date().toISOString() };
}

function abstractResponse(state: DemoState): Extract<AbstractResponse, { state: "ready" }> {
  const window = publicWindowState(currentWindow(state));
  return { state: "ready", window, profileComplete: true, presenterEligible: true, presenter: author, formToken,
    settings: { specialties: ABSTRACT_SPECIALTIES.map(({ id, en }) => ({ id, label: en })),
      studyTypes: ABSTRACT_STUDY_TYPES.map(({ id, en }) => ({ id, label: en, template: id === "case_report_series" ? "case_report" : "research" })),
      keywordCount: null, windowState: window.state === "open" ? "open" : "closed",
      opensAt: window.opensAt, closesAt: window.closesAt, correspondingAuthorPolicy: null },
    submissions: state.submission ? [state.submission] : [] };
}

export const initialDemoAbstract = abstractResponse(blank());

export const requestDemoAbstract: AbstractWorkspaceTransport = async (change) => {
  const state = read();
  const projection = abstractResponse(state);
  if (!change) return projection;
  if (projection.window?.state !== "open") return { state: "closed", window: projection.window };
  const row = state.submission;
  if (row && row.status !== "draft") return { state: "submission_used" };
  if (change.submissionId !== (row?.id ?? null) || change.expectedVersion !== (row?.version ?? 0)) return { ...projection, outcome: "conflict" };
  if (change.action === "save") {
    const document = validateAbstractDocument(change.document);
    if (!document || abstractDraftIssues(document).length) return { ...projection, outcome: "invalid" };
    state.submission = { id: row?.id ?? crypto.randomUUID(), status: "draft", version: (row?.version ?? 0) + 1,
      reference: null, document, wordCount: countAbstractWords(document.body), finalizedAt: null, decision: null };
  } else {
    if (!row || abstractDocumentIssues(row.document).length) return { ...projection, outcome: "invalid" };
    state.submission = { ...row, reference: "DEMO-001", status: "submitted", version: row.version + 1, finalizedAt: new Date().toISOString() };
  }
  write(state);
  return { ...abstractResponse(state), outcome: change.action === "save" ? "saved" : "finalized", submissionId: state.submission.id };
};

function packet(document: AbstractDocument): ResearchPacket {
  const { title, body, specialtyId, studyTypeId, studyTypeOther, analysisComplete } = document;
  return { title, body, specialtyId, studyTypeId, studyTypeOther, analysisComplete };
}

function reviewState(state: DemoState, record: AbstractSubmission): Required<Pick<DemoReview, "screening" | "assigned">> & DemoReview {
  const seed = samples.findIndex(({ id }) => record.id === id);
  const passed = seed > 0;
  return { screening: { sequence: 0, status: passed ? "passed" : "pending", current: passed, actorId: null, at: null,
    gates: passed ? [{ gate: 5, passed: true, note: "Synthetic ethics review" }, { gate: 6, passed: true, note: "Synthetic relevance review" }] : [],
    automatic: [1, 2, 3, 4, 7, 8, 9, 10].map((gate) => ({ gate, passed: true, note: "Synthetic form evidence" })),
    ethicsNote: "", investigation: false, investigationNote: "", matches: [], history: [],
    similarityScore: 22.4, similarityBand: "pass", similarityPolicy: APPROVED_SIMILARITY_POLICY, specialty: record.document.specialtyId },
    assigned: passed ? 2 : 0, ...(passed ? { packet: packet(record.document) } : {}),
    ...(seed === 2 ? { decision: { id: "e9100000-0000-4000-8000-000000000015", outcome: "accept", reason: "Synthetic committee approval.",
      instructions: "Check your My MSRC receipt for the rehearsal details.", instructionsArabic: "راجع الإيصال في حسابك للاطلاع على تفاصيل التجربة.",
      revisionDeadline: null, state: "draft" } } : {}),
    ...state.reviews[record.id] };
}

function queueRow(state: DemoState, record: AbstractSubmission): ScientificQueueSubmission {
  const { screening, packet: pinned, assigned, decision } = reviewState(state, record);
  const completed = assigned >= 2 ? 2 : 0;
  const published = decision?.state === "published";
  const nextAction = published ? "closed" : decision ? "publication" : screening.investigation ? "investigation"
    : screening.status === "pending" ? "screening" : screening.status === "failed_final" ? "decision"
      : !pinned ? "packet" : !assigned ? "assign" : completed < 2 ? "reviews" : "committee";
  const workStage = nextAction === "committee" ? "decision" : nextAction === "assign" ? "reviews" : nextAction === "investigation" ? "screening" : nextAction;
  return { id: record.id, title: record.document.title, reference: record.reference ?? "DEMO", version: record.version, wordCount: record.wordCount,
    status: published ? (decision.outcome === "accept" ? "accepted" : "rejected") : assigned ? "scientific_review" : "submitted",
    packetReady: !!pinned, assignedCount: assigned, completedCount: completed, requiredReviews: 2, screeningStatus: screening.status,
    decision: decision ?? null, workStage, nextAction };
}

const reviewerIds = ["e9100000-0000-4000-8000-000000000021", "e9100000-0000-4000-8000-000000000022"];
const reviewers = reviewerIds.map((id, index) => ({ id, name: `Synthetic Reviewer ${index + 1}`, affiliations: ["Synthetic Review Board"], activeAssignments: 0 }));
const ready: ResearchResponse = { state: "ready", formToken };

export const requestDemoResearch: typeof requestResearch = async (change, options = {}) => {
  if (options.signal?.aborted) return { state: "cancelled" };
  try {
    const state = read();
    const records = [...(state.submission?.finalizedAt ? [state.submission] : []), ...samples];
    if (!change) {
      if (options.area === "window") return { ...ready, window: currentWindow(state) };
      if (options.area === "settings") return { ...ready, version: 1, enabled: true, evidenceReady: true, complete: true,
        settings: { ...emptyResearchSettings(), opensAt: state.window.opensAt, closesAt: state.window.closesAt, reviewDeadline: new Date(Date.parse(state.window.closesAt ?? dates.closesAt) + 24 * hours).toISOString(),
          rubric: [...ABSTRACT_RUBRIC], reviewersPerAbstract: 2, blindingPolicy: "Synthetic blinded review", ongoingPolicy: "Completed research only",
          aggregationPolicy: "weighted_normalized_mean", notApplicablePolicy: "all_required" } };
      if (options.area === "screening-settings") return { ...ready, screeningSettings: state.screeningSettings };
      if (options.area === "reviewers") return { ...ready, reviewers };
      if (options.area === "list-page") {
        const query = options.query.trim().toLowerCase();
        const rows = records.map((record) => queueRow(state, record)).filter(({ title, reference }) => !query || title.toLowerCase().includes(query) || reference.toLowerCase().includes(query));
        const stageCounts = Object.fromEntries(SCIENCE_STAGES.map((stage) => [stage, rows.filter(({ workStage }) => stage === "all" || workStage === stage).length])) as NonNullable<ResearchResponse["stageCounts"]>;
        return { ...ready, submissions: rows.filter(({ workStage }) => options.stage === "all" || workStage === options.stage), total: stageCounts[options.stage], stageCounts, nextCursor: null };
      }
      if (options.area === "submission") {
        const record = records.find(({ id }) => id === options.submissionId);
        if (!record) return { state: "not-found" };
        const row = queueRow(state, record), review = reviewState(state, record);
        const cards = reviewerIds.slice(0, row.completedCount).map((assignmentId, index) => ({
          assignmentId, submissionVersion: record.version, rubricVersion: 1, total: index === 0 ? 83 : 69,
          scorecard: { scores: ABSTRACT_RUBRIC.map(({ id }) => ({ criterionId: id, value: index ? 3 : 4 })),
            comments: index ? "Synthetic concerns about follow-up completeness." : "Synthetic evidence supports presentation.",
            recommendation: index ? "reject" as const : "accept" as const }, rubric: [...ABSTRACT_RUBRIC],
        }));
        return { ...ready, submission: { id: row.id, reference: row.reference, version: row.version, status: row.status, wordCount: row.wordCount, document: packet(record.document) },
          screening: review.screening, packet: review.packet ?? null, packetVersion: record.version, decision: review.decision,
          reviewSummary: { requiredReviews: 2, completedReviews: cards.length, meanScore: cards.length ? 76 : null, reviews: cards },
          committeeReviewRequired: row.nextAction === "committee", eligibleReviewerIds: reviewerIds.slice(review.assigned),
          reviewAssignments: reviewers.slice(0, review.assigned).map(({ id, name }) => ({ reviewerId: id, name, status: "completed", reason: null })) };
      }
      return { state: "unavailable" };
    }
    if (change.action === "save-window") {
      state.window = { version: state.window.version + 1, enabled: change.enabled, opensAt: change.opensAt, closesAt: change.closesAt };
      write(state); return { ...ready, state: "updated", window: currentWindow(state) };
    }
    if (change.action === "save-screening-settings") {
      state.screeningSettings = { ...change.settings, version: state.screeningSettings.version + 1 };
      write(state); return { ...ready, state: "updated" };
    }
    if (change.action === "batch") {
      const batch = change.stage === "prepare" ? change.decisionIds.flatMap((id): ResearchBatchDecision[] => {
        const target = records.find((record) => reviewState(state, record).decision?.id === id);
        const decision = target && reviewState(state, target).decision;
        if (!target || !decision || decision.state !== "draft") return [];
        return [{ id, outcome: decision.outcome, instructions: decision.instructions, instructionsArabic: decision.instructionsArabic,
          reference: target.reference ?? "DEMO", revisionDeadline: null,
          emailPreview: { state: "ready", subject: "Synthetic abstract decision", englishText: decision.instructions, arabicText: decision.instructionsArabic ?? "" } }];
      }) : state.batches[change.operationId] ?? [];
      if (!batch.length || change.decisionIds.length !== batch.length || !change.decisionIds.every((id) => batch.some((decision) => decision.id === id))) return { state: "batch-conflict" };
      if (change.stage === "prepare") state.batches[change.operationId] = batch;
      else {
        for (const selection of batch) {
          const record = records.find((item) => reviewState(state, item).decision?.id === selection.id);
          if (!record) return { state: "batch-conflict" };
          const review = reviewState(state, record);
          if (review.decision) state.reviews[record.id] = { ...review, decision: { ...review.decision, state: "published" } };
          if (state.submission?.id === record.id) state.submission = { ...state.submission, status: selection.outcome === "accept" ? "accepted" : "rejected",
            stageUpdatedAt: new Date().toISOString(), decision: { outcome: selection.outcome, instructions: selection.instructions,
              instructionsArabic: selection.instructionsArabic, revisionDeadline: null, permittedFields: [] } };
        }
      }
      write(state);
      return { ...ready, state: change.stage === "prepare" ? "prepared" : "published", decisions: batch, count: batch.length,
        batchId: change.operationId, emailState: "draft_held" };
    }
    if (!("submissionId" in change)) return { state: "unavailable" };
    const record = records.find(({ id }) => id === change.submissionId);
    if (!record) return { state: "not-found" };
    const review = reviewState(state, record);
    if (change.action === "confirm-screening") {
      const { ethics, relevance, investigation, investigationNote } = change.screening;
      const status = ethics.passed === false || relevance.passed === false ? "failed_final"
        : ethics.passed === true && relevance.passed === true && !investigation ? "passed" : "pending";
      review.screening = { ...review.screening, sequence: review.screening.sequence + 1, current: true, status, investigation, investigationNote,
        gates: [{ gate: 5, ...ethics }, { gate: 6, ...relevance }], ethicsNote: ethics.note, at: new Date().toISOString() };
    } else if (change.action === "prepare-packet" && review.screening.status === "passed") review.packet = change.packet;
    else if ((change.action === "assign" || change.action === "auto-assign") && review.packet) review.assigned = change.action === "auto-assign" ? 2 : Math.min(2, review.assigned + 1);
    else if (change.action === "decision" && (review.assigned === 2 || review.screening.status === "failed_final")) {
      review.decision = { id: crypto.randomUUID(), outcome: change.outcome, reason: change.reason, instructions: change.instructions,
        instructionsArabic: change.instructionsArabic ?? null, revisionDeadline: null, state: "draft" };
    } else return { state: "unavailable" };
    state.reviews[record.id] = review;
    write(state);
    return { ...ready, state: change.action === "assign" || change.action === "auto-assign" ? "assigned" : "updated" };
  } catch { return { state: "unavailable" }; }
};
