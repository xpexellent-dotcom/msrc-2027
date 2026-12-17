import type { Role } from "@/lib/permissions/contract";

import { explicitUtc, validWindow } from "@/features/submissions/submission-window";
import { materialFileInput, materialMaxBytes, materialMime } from "./material-file";
import { onsiteAction, type JudgeMaterial, type StaffOnsiteEntry, type StaffOnsiteMaterial } from "./onsite-contract";
import { decodePresentationSession, decodeStaffPresentationSchedule, presentationScheduleAction, presentationSessionCapacityLimit, presentationSessionLabel, presentationSessionLabelFields, type PresentationFormat, type PresentationSession, type StaffPresentationSchedule } from "./presentation-schedule";
import { decodePresenterResponse, type PresenterResponse } from "./presenter-response";

export type ResearchCriterion = { id: string; label: string; min: number; max: number };
export type ResearchCategory = { id: string; label: string };
export type ResearchSettings = { rubric: ResearchCriterion[]; judgeCount: number | null; tieRule: string | null; categories: ResearchCategory[]; lockAt: string | null; supervisorDeadline: string | null; supervisorEvidence: string | null };
export type ResearchScorecard = { scores: { criterionId: string; value: number }[]; comments: string };
export type ResearchAssignment = { id: string; submissionId: string; title: string; version: number; status: string; categoryId: string; lockAt: string; rubric: ResearchCriterion[]; packet: { title: string; body: string }; scorecard: ResearchScorecard | null; approvedFiles?: JudgeMaterial[]; scoreLocked?: boolean };
type ResearchAward = {
  id: string; categoryId: string; label: string; status: string; reason: string; tieResolution: string;
  supervisorReady: boolean; basisCurrent?: boolean;
  supervisor?: null | { id?: string; name: string; affiliation: string; email: string; confirmed: boolean };
};
export type ResearchAwardReconciliation = {
  categoryId: string;
  state: "incomplete" | "incomparable" | "ready";
  basisDigest: string | null;
  entries: { submissionId: string; completed: number; required: number; total: string | null; rank: number | null; tied: boolean }[];
};
export type ResearchEntry = { id: string; version: number; reference: string; title: string; allocation: null | { id: string; format: PresentationFormat; published: boolean }; publishedAllocation?: { id: string; format: PresentationFormat } | null; categoryId: string | null; assignments: { id: string; judgeId: string; version: number; status: string; requiresReassignment?: boolean }[]; award: ResearchAward | null; judgingBasis: { assignmentId: string; judgeId: string; scorecard: ResearchScorecard; rubric: ResearchCriterion[] }[]; presenterResponse?: PresenterResponse | null; presentationSchedule?: StaffPresentationSchedule; onsite?: StaffOnsiteEntry };
export type ResearchResponse = { state: string; formToken?: string; policy?: Pick<ResearchResponse, "state" | "settings" | "version" | "enabled" | "ready">; settings?: ResearchSettings; version?: number; enabled?: boolean; ready?: boolean; entries?: ResearchEntry[]; assignments?: ResearchAssignment[]; presenterResponse?: PresenterResponse; presentationSessions?: PresentationSession[]; awardReconciliation?: ResearchAwardReconciliation[]; closeout?: { closedAt: string | null } };
export const record = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
export const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const text = (value: unknown, max = 12000): value is string => typeof value === "string" && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
export const integer = (value: unknown, min = 0): value is number => Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= 2147483647;
const exact = (row: Record<string, unknown>, keys: readonly string[]) => Object.keys(row).sort().join(",") === [...keys].sort().join(",");
const identifier = (value: unknown): value is string => text(value, 60) && /^[A-Za-z0-9_-]+$/.test(value);
const date = (value: unknown): value is string => text(value, 100) && Number.isFinite(Date.parse(value));
const awardBasisDigest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

function decodeAward(value: unknown, includeSupervisor: boolean): ResearchAward | null {
  const item = record(value);
  if (!item || !uuid(item.id) || !identifier(item.categoryId) || !text(item.label, 500) || !text(item.status, 100)
    || !text(item.reason) || !text(item.tieResolution) || typeof item.supervisorReady !== "boolean"
    || item.basisCurrent !== undefined && typeof item.basisCurrent !== "boolean") return null;
  const award: ResearchAward = {
    id: item.id, categoryId: item.categoryId, label: item.label, status: item.status,
    reason: item.reason, tieResolution: item.tieResolution, supervisorReady: item.supervisorReady,
    ...(typeof item.basisCurrent === "boolean" ? { basisCurrent: item.basisCurrent } : {}),
  };
  if (!includeSupervisor || item.supervisor === undefined) return award;
  if (item.supervisor === null) return { ...award, supervisor: null };
  const supervisor = record(item.supervisor);
  if (!supervisor || !text(supervisor.name, 500) || !text(supervisor.affiliation, 1000) || !text(supervisor.email, 254)
    || typeof supervisor.confirmed !== "boolean" || supervisor.id !== undefined && !uuid(supervisor.id)) return null;
  return { ...award, supervisor: {
    name: supervisor.name, affiliation: supervisor.affiliation, email: supervisor.email, confirmed: supervisor.confirmed,
    ...(supervisor.id === undefined ? {} : { id: supervisor.id }),
  } };
}

function decodeAwardReconciliation(value: unknown): ResearchAwardReconciliation[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const categories: ResearchAwardReconciliation[] = [];
  for (const raw of value) {
    const row = record(raw);
    if (!row || !exact(row, ["categoryId", "state", "basisDigest", "entries"]) || !identifier(row.categoryId)
      || row.state !== "incomplete" && row.state !== "incomparable" && row.state !== "ready"
      || !Array.isArray(row.entries) || row.entries.length > 5000) return null;
    const ready = row.state === "ready";
    if (ready ? !awardBasisDigest(row.basisDigest) || row.entries.length === 0 : row.basisDigest !== null) return null;
    const entries: ResearchAwardReconciliation["entries"] = [];
    for (const rawEntry of row.entries) {
      const entry = record(rawEntry);
      if (!entry || !exact(entry, ["submissionId", "completed", "required", "total", "rank", "tied"])
        || !uuid(entry.submissionId) || !integer(entry.completed) || !integer(entry.required)
        || typeof entry.tied !== "boolean") return null;
      if (ready ? !text(entry.total, 1000) || !/^-?\d+(\.\d+)?$/.test(entry.total) || !integer(entry.rank, 1)
        || entry.rank > row.entries.length || entry.required === 0 || entry.completed < entry.required
        : entry.total !== null || entry.rank !== null || entry.tied) return null;
      entries.push({ submissionId: entry.submissionId, completed: entry.completed, required: entry.required,
        total: entry.total as string | null, rank: entry.rank as number | null, tied: entry.tied });
    }
    if (new Set(entries.map((entry) => entry.submissionId)).size !== entries.length) return null;
    categories.push({ categoryId: row.categoryId, state: row.state, basisDigest: row.basisDigest as string | null, entries });
  }
  return new Set(categories.map((category) => category.categoryId)).size === categories.length ? categories : null;
}

const judgeFileKeys = ["id", "name", "size", "mime"] as const;
export function decodeJudgeMaterial(value: unknown): JudgeMaterial | null {
  const row = record(value);
  if (!row || !exact(row, judgeFileKeys) || !uuid(row.id) || typeof row.name !== "string" || typeof row.mime !== "string" || !integer(row.size, 1) || row.size > materialMaxBytes) return null;
  const format = materialFileInput(row.name, row.mime);
  return format && materialMime[format] === row.mime ? { id: row.id, name: row.name, size: row.size, mime: row.mime } : null;
}

function decodeOnsiteEntry(value: unknown, includeMaterials: boolean): StaffOnsiteEntry | null {
  const row = record(value);
  if (!row || !exact(row, ["allocationId", "format", "piVerificationVersion", "piStatus", "files"]) || !uuid(row.allocationId)
    || row.format !== "oral" && row.format !== "poster" || !integer(row.piVerificationVersion) || typeof row.piStatus !== "string"
    || !["required", "matched", "no_match", "stale", "not_required"].includes(row.piStatus) || !Array.isArray(row.files) || row.files.length > 5) return null;
  const files: StaffOnsiteMaterial[] = [];
  if (includeMaterials) for (const value of row.files) {
    const item = record(value);
    if (!item || !exact(item, [...judgeFileKeys, "shared"]) || typeof item.shared !== "boolean") return null;
    const file = decodeJudgeMaterial({ id: item.id, name: item.name, size: item.size, mime: item.mime });
    if (!file) return null;
    files.push({ ...file, shared: item.shared });
  }
  if (new Set(files.map((file) => file.id)).size !== files.length) return null;
  return { allocationId: row.allocationId, format: row.format, piVerificationVersion: row.piVerificationVersion, piStatus: row.piStatus as StaffOnsiteEntry["piStatus"], files };
}
export function decodeResearchRubric(value: unknown): ResearchCriterion[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const rows: ResearchCriterion[] = [];
  for (const raw of value) { const row = record(raw); if (!row || !exact(row, ["id", "label", "min", "max"]) || !identifier(row.id) || !text(row.label, 500) || !row.label.trim() || typeof row.min !== "number" || typeof row.max !== "number" || !Number.isFinite(row.min) || !Number.isFinite(row.max) || row.min >= row.max) return null; rows.push({ id: row.id, label: row.label, min: row.min, max: row.max }); }
  return new Set(rows.map((row) => row.id)).size === rows.length ? rows : null;
}
export function decodeResearchSettings(value: unknown): ResearchSettings | null {
  const row = record(value); if (!row || !exact(row, ["rubric", "judgeCount", "tieRule", "categories", "lockAt", "supervisorDeadline", "supervisorEvidence"])) return null;
  const rubric = decodeResearchRubric(row.rubric); if (!rubric || row.judgeCount !== null && (!integer(row.judgeCount, 1) || row.judgeCount > 100) || row.tieRule !== null && (!text(row.tieRule, 6000) || !row.tieRule.trim()) || row.lockAt !== null && !date(row.lockAt) || row.supervisorDeadline !== null && !date(row.supervisorDeadline) || row.supervisorEvidence !== null && (!text(row.supervisorEvidence, 6000) || !row.supervisorEvidence.trim()) || !Array.isArray(row.categories) || row.categories.length > 100) return null;
  const categories: ResearchCategory[] = [];
  for (const raw of row.categories) { const category = record(raw); if (!category || !exact(category, ["id", "label"]) || !identifier(category.id) || !text(category.label, 500) || !category.label.trim()) return null; categories.push({ id: category.id, label: category.label }); }
  if (new Set(categories.map((category) => category.id)).size !== categories.length) return null;
  return { rubric, categories, judgeCount: row.judgeCount as number | null, tieRule: row.tieRule as string | null, lockAt: row.lockAt as string | null, supervisorDeadline: row.supervisorDeadline as string | null, supervisorEvidence: row.supervisorEvidence as string | null };
}
export function decodeResearchScorecard(value: unknown): ResearchScorecard | null {
  const row = record(value); if (!row || !exact(row, ["scores", "comments"]) || !Array.isArray(row.scores) || row.scores.length > 100 || !text(row.comments)) return null;
  const scores: ResearchScorecard["scores"] = [];
  for (const raw of row.scores) { const score = record(raw); if (!score || !exact(score, ["criterionId", "value"]) || !identifier(score.criterionId) || typeof score.value !== "number" || !Number.isFinite(score.value)) return null; scores.push({ criterionId: score.criterionId, value: score.value }); }
  return new Set(scores.map((score) => score.criterionId)).size === scores.length ? { scores, comments: row.comments } : null;
}
function decodeAssignment(value: unknown, includeMaterials: boolean): ResearchAssignment | null {
  const row = record(value), packet = record(row?.packet); if (!row || !uuid(row.id) || !uuid(row.submissionId) || !text(row.title, 6000) || !integer(row.version, 1) || !["assigned", "draft", "completed", "conflict", "withdrawn"].includes(String(row.status)) || !identifier(row.categoryId) || !date(row.lockAt) || !packet || !exact(packet, ["title", "body"]) || !text(packet.title, 6000) || !text(packet.body, 20000)) return null;
  const rubric = decodeResearchRubric(row.rubric), scorecard = row.scorecard === null ? null : decodeResearchScorecard(row.scorecard); if (!rubric || row.scorecard !== null && !scorecard) return null;
  const assignment: ResearchAssignment = { id: row.id, submissionId: row.submissionId, title: row.title, version: row.version, status: String(row.status), categoryId: row.categoryId, lockAt: row.lockAt, rubric, packet: { title: packet.title, body: packet.body }, scorecard };
  if (Object.hasOwn(row, "scoreLocked")) {
    if (typeof row.scoreLocked !== "boolean") return null;
    assignment.scoreLocked = row.scoreLocked;
  }
  if (includeMaterials && Object.hasOwn(row, "approvedFiles")) {
    if (!Array.isArray(row.approvedFiles) || row.approvedFiles.length > 5) return null;
    const files = row.approvedFiles.map(decodeJudgeMaterial);
    if (files.some((file) => !file) || new Set(files.map((file) => file?.id)).size !== files.length) return null;
    assignment.approvedFiles = files as JudgeMaterial[];
  }
  return assignment;
}
function decodeEntry(value: unknown, includeSupervisor: boolean, includeMaterials: boolean): ResearchEntry | null {
  const row = record(value); if (!row || !uuid(row.id) || !integer(row.version, 1) || !text(row.reference, 200) || !text(row.title, 6000) || row.categoryId !== null && !identifier(row.categoryId) || !Array.isArray(row.assignments) || row.assignments.length > 100) return null;
  let allocation: ResearchEntry["allocation"] = null;
  if (row.allocation !== null) { const item = record(row.allocation); if (!item || !uuid(item.id) || !["oral", "poster"].includes(String(item.format)) || typeof item.published !== "boolean") return null; allocation = { id: item.id, format: item.format as "oral" | "poster", published: item.published }; }
  const hasPublishedAllocation = Object.hasOwn(row, "publishedAllocation");
  let publishedAllocation: ResearchEntry["publishedAllocation"] = null;
  if (hasPublishedAllocation) {
    if (row.publishedAllocation !== null) {
      const item = record(row.publishedAllocation);
      if (!item || !exact(item, ["id", "format"]) || !uuid(item.id) || item.format !== "oral" && item.format !== "poster" || !allocation) return null;
      if (allocation.published ? allocation.id !== item.id || allocation.format !== item.format : allocation.id === item.id) return null;
      publishedAllocation = { id: item.id, format: item.format };
    } else if (allocation?.published) return null;
  }
  const presenterResponse = decodePresenterResponse(row.presenterResponse);
  if (row.presenterResponse != null && (!presenterResponse || !allocation || allocation.published && allocation.id !== presenterResponse.allocationId)) return null;
  if (hasPublishedAllocation && presenterResponse && presenterResponse.allocationId !== publishedAllocation?.id) return null;
  const presentationSchedule = decodeStaffPresentationSchedule(row.presentationSchedule);
  if (Object.hasOwn(row, "presentationSchedule") && !presentationSchedule || (presentationSchedule?.draft || presentationSchedule?.published) && !allocation) return null;
  if (hasPublishedAllocation && presentationSchedule?.published && !publishedAllocation) return null;
  const draftAllocationId = presentationSchedule?.draft?.allocationId;
  if (hasPublishedAllocation && draftAllocationId && draftAllocationId !== allocation?.id && draftAllocationId !== publishedAllocation?.id) return null;
  const onsite = includeSupervisor && row.onsite != null ? decodeOnsiteEntry(row.onsite, includeMaterials) : null;
  if (includeSupervisor && row.onsite != null && (!onsite || hasPublishedAllocation && (onsite.allocationId !== publishedAllocation?.id || onsite.format !== publishedAllocation?.format))) return null;
  const award = row.award === null ? null : decodeAward(row.award, includeSupervisor);
  if (row.award !== null && !award) return null;
  const assignments: ResearchEntry["assignments"] = [];
  for (const raw of row.assignments) { const item = record(raw); if (!item || !uuid(item.id) || !uuid(item.judgeId) || !integer(item.version, 1) || !text(item.status, 100) || item.requiresReassignment !== undefined && typeof item.requiresReassignment !== "boolean") return null; assignments.push({ id: item.id, judgeId: item.judgeId, version: item.version, status: item.status, ...(typeof item.requiresReassignment === "boolean" ? { requiresReassignment: item.requiresReassignment } : {}) }); }
  const judgingBasis: ResearchEntry["judgingBasis"] = [];
  if (row.judgingBasis !== undefined) { if (!Array.isArray(row.judgingBasis) || row.judgingBasis.length > 100) return null; for (const raw of row.judgingBasis) { const item = record(raw), scorecard = decodeResearchScorecard(item?.scorecard), rubric = decodeResearchRubric(item?.rubric); if (!item || !uuid(item.assignmentId) || !uuid(item.judgeId) || !scorecard || !rubric) return null; judgingBasis.push({ assignmentId: item.assignmentId, judgeId: item.judgeId, scorecard, rubric }); } }
  return { id: row.id, version: row.version, reference: row.reference, title: row.title, categoryId: row.categoryId as string | null, allocation, assignments, award, judgingBasis,
    ...(hasPublishedAllocation ? { publishedAllocation } : {}), ...(Object.hasOwn(row, "presenterResponse") ? { presenterResponse } : {}), ...(presentationSchedule ? { presentationSchedule } : {}), ...(onsite ? { onsite } : {}) };
}
export const researchSuccess = (state: string) => ["ready", "updated", "saved", "allocated", "assigned", "prepared", "submitted", "confirmed", "published", "recorded", "reassigned", "withdrawn"].includes(state);
export function projectResearchResponse(view: string, value: unknown, includeSupervisor = false, includeMaterials = true): ResearchResponse | null {
  const row = record(value); if (!row || !text(row.state, 100)) return null;
  if (["closed", "denied", "invalid", "conflict", "not_found", "limited", "settings_incomplete", "area_not_ready", "locked", "coi", "duplicate", "already_assigned", "judging_incomplete", "supervisor_required", "unavailable", "not_ready", "accepted_required", "operation_conflict", "confirmed_required", "full", "reviews_incomplete", "confirmation_required", "overlap", "schedule_required", "allocation_required", "pi_required", "tie_resolution_required", "reconciliation_required"].includes(row.state)) return { state: row.state.replaceAll("_", "-") };
  if (!researchSuccess(row.state)) return null; const result: ResearchResponse = { state: row.state };
  if (view === "settings") { const settings = decodeResearchSettings(row.settings); if (!settings || !integer(row.version) || typeof row.enabled !== "boolean" || typeof row.ready !== "boolean") return null; Object.assign(result, { settings, version: row.version, enabled: row.enabled, ready: row.ready }); }
  if (view === "list") {
    if (includeSupervisor && Object.hasOwn(row, "closeout")) {
      const closeout = record(row.closeout);
      if (!closeout || !exact(closeout, ["closedAt"]) || closeout.closedAt !== null && !date(closeout.closedAt)) return null;
      result.closeout = { closedAt: closeout.closedAt };
    }
    if (!Array.isArray(row.entries) || row.entries.length > 5000) return null;
    const entries = row.entries.map((entry) => decodeEntry(entry, includeSupervisor, includeMaterials));
    if (entries.some((entry) => !entry)) return null;
    result.entries = entries as ResearchEntry[];
    if (Object.hasOwn(row, "presentationSessions")) {
      if (!Array.isArray(row.presentationSessions) || row.presentationSessions.length > 5000) return null;
      const sessions = row.presentationSessions.map(decodePresentationSession);
      if (sessions.some((session) => !session) || new Set(sessions.map((session) => session?.id)).size !== sessions.length) return null;
      result.presentationSessions = sessions as PresentationSession[];
    }
    if (Object.hasOwn(row, "awardReconciliation")) {
      const awardReconciliation = decodeAwardReconciliation(row.awardReconciliation);
      if (!awardReconciliation) return null;
      const listedCategories = new Map(result.entries.map((entry) => [entry.id, entry.categoryId]));
      if (awardReconciliation.some((category) => category.entries.some((entry) => listedCategories.get(entry.submissionId) !== category.categoryId))) return null;
      result.awardReconciliation = awardReconciliation;
    }
  }
  if (view === "judge_queue") { if (!Array.isArray(row.assignments) || row.assignments.length > 5000) return null; const assignments = row.assignments.map((assignment) => decodeAssignment(assignment, includeMaterials)); if (assignments.some((assignment) => !assignment)) return null; result.assignments = assignments as ResearchAssignment[]; }
  if (view === "presenter_window") {
    const presenterResponse = decodePresenterResponse(row.presenterResponse);
    if (row.state !== "updated" || !presenterResponse || presenterResponse.state === "not_open") return null;
    result.presenterResponse = presenterResponse;
  }
  return result;
}
export function researchActionAllowed(action: string, roles: readonly Role[]): boolean {
  const admin = roles.includes("superAdmin"), science = roles.includes("scientificAdministrator"), committee = roles.includes("judgingCommittee");
  if (["judge", "conflict"].includes(action)) return roles.includes("facultyJudge");
  if (onsiteAction(action) || presentationScheduleAction(action) || ["settings", "allocate", "publish_allocation", "open_presenter_rsvp", "confirm_award", "publish_award", "close_research_access"].includes(action)) return admin || science;
  return ["assign", "reassign", "prepare_award", "withdraw_award"].includes(action) && (admin || science || committee);
}
export function validateResearchPayload(action: string, value: unknown): Record<string, unknown> | null {
  const row = record(value); if (!row) return null;
  if (action === "close_research_access") return exact(row, ["reason", "confirmation"]) && row.confirmation === true && text(row.reason, 3000) && row.reason.trim()
    ? { reason: row.reason.trim(), confirmation: true } : null;
  if (action === "settings") { const settings = decodeResearchSettings(row.settings); return exact(row, ["expectedVersion", "settings"]) && integer(row.expectedVersion) && settings ? { expectedVersion: row.expectedVersion, settings } : null; }
  if (action === "save_presentation_session") {
    const fields = ["format", ...presentationSessionLabelFields, "startsAt", "endsAt", "capacity"];
    const editing = Object.hasOwn(row, "sessionId");
    if (!exact(row, editing ? [...fields, "sessionId", "expectedVersion"] : fields) || editing && (!uuid(row.sessionId) || !integer(row.expectedVersion, 1))
      || row.format !== "oral" && row.format !== "poster" || !integer(row.capacity, 1) || row.capacity > presentationSessionCapacityLimit
      || row.startsAt === null || row.endsAt === null || !validWindow(row.startsAt, row.endsAt)) return null;
    const labels = presentationSessionLabelFields.map((name) => [name, presentationSessionLabel(row[name])] as const);
    return labels.every(([, label]) => label) ? { ...row, ...Object.fromEntries(labels) } : null;
  }
  if (["judge", "conflict"].includes(action)) { if (!uuid(row.assignmentId) || !integer(row.expectedVersion, 1)) return null; if (action === "conflict") return exact(row, ["assignmentId", "expectedVersion", "reason"]) && text(row.reason, 3000) && row.reason.trim() ? row : null; const card = decodeResearchScorecard(row.scorecard); return exact(row, ["assignmentId", "expectedVersion", "scorecard", "submit"]) && card && typeof row.submit === "boolean" ? { ...row, scorecard: card } : null; }
  if (!uuid(row.submissionId) || !integer(row.expectedVersion, 1)) return null;
  const base = ["submissionId", "expectedVersion"];
  if (onsiteAction(action)) {
    if (!uuid(row.allocationId)) return null;
    if (action === "verify_oral_pi") return exact(row, [...base, "allocationId", "expectedPiVersion", "piActorId", "evidence"]) && integer(row.expectedPiVersion)
      && (row.piActorId === null || uuid(row.piActorId)) && text(row.evidence, 1000) && row.evidence.trim() ? { ...row, evidence: row.evidence.trim() } : null;
    return exact(row, [...base, "allocationId", "fileId"]) && uuid(row.fileId) ? row : null;
  }
  if (action === "allocate") return exact(row, [...base, "format"]) && ["oral", "poster"].includes(String(row.format)) ? row : null;
  if (action === "publish_allocation") return exact(row, [...base, "allocationId"]) && uuid(row.allocationId) ? row : null;
  if (action === "open_presenter_rsvp") return exact(row, [...base, "allocationId", "deadline"]) && uuid(row.allocationId) && explicitUtc(row.deadline) && row.deadline !== null ? row : null;
  if (action === "prepare_presentation_slot") return exact(row, [...base, "allocationId", "sessionId", "sessionVersion"])
    && uuid(row.allocationId) && uuid(row.sessionId) && integer(row.sessionVersion, 1) ? row : null;
  if (action === "publish_presentation_slot") return exact(row, [...base, "allocationId", "scheduleId"]) && uuid(row.allocationId) && uuid(row.scheduleId) ? row : null;
  if (action === "confirm_award") return exact(row, [...base, "awardId", "supervisorId", "validationReason"]) && uuid(row.awardId) && uuid(row.supervisorId) && text(row.validationReason, 3000) && row.validationReason.trim() ? row : null;
  if (action === "publish_award") return exact(row, [...base, "awardId"]) && uuid(row.awardId) ? row : null;
  if (action === "withdraw_award") return exact(row, [...base, "awardId", "reason"]) && uuid(row.awardId) && text(row.reason, 3000) && row.reason.trim() ? row : null;
  if (action === "assign") return exact(row, [...base, "categoryId", "judgeId"]) && identifier(row.categoryId) && uuid(row.judgeId) ? row : null;
  if (action === "reassign") return exact(row, [...base, "assignmentId", "judgeId"]) && uuid(row.assignmentId) && uuid(row.judgeId) ? row : null;
  if (action === "prepare_award") return exact(row, [...base, "categoryId", "basisDigest", "reason", "tieResolution"]) && identifier(row.categoryId) && awardBasisDigest(row.basisDigest) && text(row.reason, 6000) && row.reason.trim() && text(row.tieResolution, 6000) ? row : null;
  return null;
}

