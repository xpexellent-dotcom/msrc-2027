import { SCIENCE_PAGE_SIZE, type ScientificQueuePage, type ScientificQueueSubmission } from "../../../src/features/staff-portal/research-contract.ts";

const blankCounts = { all: 0, screening: 0, packet: 0, reviews: 0, decision: 0, publication: 0, closed: 0 };

export const fixtureFinalizedAt = "2026-12-05T14:25:00.123456Z";
const idFor = (index: number) => "78000000-0000-4000-8000-" + String(100_000 - index).padStart(12, "0");

export const scienceRows: ScientificQueueSubmission[] = Array.from({ length: 5_013 }, (_, index) => {
  const screening = index < 13;
  const closed = index >= 26;
  const stale = index === 12;
  const workStage = screening ? "screening" : closed ? "closed" : "reviews";
  return {
    id: idFor(index),
    reference: "SYNTHETIC-" + String(index + 1).padStart(3, "0"),
    title: stale ? "Distinct synthetic immunology" : index === 5_012 ? "Older synthetic cardiology" : "Synthetic research " + (index + 1),
    version: 1,
    status: screening ? "submitted" : closed ? "withdrawn" : "scientific_review",
    wordCount: 30,
    packetReady: !screening,
    screeningStatus: stale ? "failed_final" : screening ? "pending" : "passed",
    ...(stale ? { recommendedBand: "screening_required" as const } : {}),
    assignedCount: screening ? 0 : 2,
    completedCount: 0,
    decision: stale ? { id: idFor(8_000), outcome: "reject", reason: "Synthetic stale comparison", instructions: "Synthetic draft", revisionDeadline: null, state: "draft" } : null,
    workStage,
    nextAction: workStage,
  };
});

export const publicationRows: ScientificQueueSubmission[] = scienceRows.slice(0, 14).map((row, index) => ({
  ...row,
  status: "scientific_review",
  screeningStatus: "passed",
  recommendedBand: "poster",
  packetReady: true,
  assignedCount: 2,
  completedCount: 2,
  decision: { id: idFor(6_000 + index), outcome: "accept", reason: "Synthetic committee reason", instructions: "Synthetic applicant instructions", revisionDeadline: null, state: "draft" },
  workStage: "publication",
  nextAction: "publication",
}));

export function fixtureQueuePage(rows: ScientificQueueSubmission[], stage: string, query: string, afterId?: string | null, pageSize = SCIENCE_PAGE_SIZE): ScientificQueuePage & { state: "ready" } {
  const term = query.trim().normalize("NFKC").toLowerCase();
  const matched = rows.filter(({ reference, title }) => (reference + " " + title).normalize("NFKC").toLowerCase().includes(term));
  const stageCounts = { ...blankCounts, all: matched.length };
  for (const { workStage } of matched) stageCounts[workStage]++;
  const filtered = stage === "all" ? matched : matched.filter(({ workStage }) => workStage === stage);
  const after = afterId ? filtered.filter((row) => row.id < afterId) : filtered;
  return {
    state: "ready",
    submissions: after.slice(0, pageSize),
    stageCounts,
    total: filtered.length,
    nextCursor: after.length > pageSize ? { finalizedAt: fixtureFinalizedAt, submissionId: after[pageSize - 1].id } : null,
  };
}
