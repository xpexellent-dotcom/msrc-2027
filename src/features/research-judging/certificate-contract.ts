import { integer, record, text, uuid } from "./staff-contract";

export const researchCertificateRoles = ["research_presenter", "research_reviewer"] as const;
export const researchAttendanceRules = ["none_required", "one_day", "both_days"] as const;
export type ResearchCertificateRole = (typeof researchCertificateRoles)[number];
export type ResearchAttendanceRule = (typeof researchAttendanceRules)[number];
const reasons = ["not_open", "policy_required", "template_required", "verified_account_required", "presentation_required", "review_count_required", "attendance_required", "signoff_required", "signoff_stale"] as const;
const eligibility = ["blocked", "eligible", "pending", "issued", "revoked"] as const;
const statuses = ["pending", "issued", "revoked", "replaced"] as const;
const correctionStatuses = ["pending", "approved", "rejected", "issued"] as const;
const signOffStatuses = ["missing", "signed", "stale", "revoked"] as const;
const batchStatuses = ["prepared", "stale", "released"] as const;

export type ResearchCertificateReason = (typeof reasons)[number];
export type ResearchCertificateCorrection = { id: string; requestedName: string; status: (typeof correctionStatuses)[number] };
export type ResearchCertificateOwnerEntry = {
  role: ResearchCertificateRole; eligibility: (typeof eligibility)[number]; reasons: ResearchCertificateReason[];
  certificate: { id: string; status: (typeof statuses)[number] } | null;
  correction?: ResearchCertificateCorrection | null;
};
export type ResearchCertificateEntry = ResearchCertificateOwnerEntry & {
  actorId: string; recipientName: string; submissionId: string | null; expectedVersion: number | null; allocationId: string | null;
  completedReviews: number; attendanceDays: number; signOffVersion: number; signOff: (typeof signOffStatuses)[number];
};
export type ResearchCertificatePolicy = {
  role: ResearchCertificateRole; version: number; attendanceRule: ResearchAttendanceRule | null; requiredReviews: number | null;
  template: { id: string; version: number; titleEn: string; titleAr: string; signature: string; approved: boolean } | null;
};
export type ResearchCertificateBatch = {
  id: string; role: ResearchCertificateRole; state: (typeof batchStatuses)[number]; recipientIds: string[];
  policyVersion: number; templateVersion: number;
};
export type ResearchCertificateOwnerResponse = { state: string; entries?: ResearchCertificateOwnerEntry[]; formToken?: string };
export type ResearchCertificateStaffResponse = {
  state: string; ready?: boolean; policies?: ResearchCertificatePolicy[]; entries?: ResearchCertificateEntry[];
  batches?: ResearchCertificateBatch[]; formToken?: string; batchId?: string; count?: number;
};

const exact = (row: Record<string, unknown>, keys: readonly string[]) => Object.keys(row).length === keys.length && keys.every((key) => Object.hasOwn(row, key));
const oneOf = <T extends string>(value: unknown, choices: readonly T[]): value is T => typeof value === "string" && choices.includes(value as T);
const nonblank = (value: unknown, limit: number): value is string => text(value, limit) && !!value.trim();
const artworkText = (value: unknown): value is string => nonblank(value, 200) && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value);
const ownerFields = ["role", "eligibility", "reasons", "certificate"] as const;
const privateOwnerFields = (row: Record<string, unknown>) => Object.hasOwn(row, "correction") ? [...ownerFields, "correction"] : ownerFields;
const closedStates = ["closed", "denied", "invalid", "locked", "conflict", "stale", "not_found", "unavailable", "not_ready", "ineligible", "limited", "operation_conflict", "settings_incomplete", "area_not_ready", "confirmation_required", "approval_required"];

const correctedName = (value: unknown): value is string => nonblank(value, 120)
  && !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value);

function decodeOwnerEntry(row: Record<string, unknown>): ResearchCertificateOwnerEntry | null {
  if (!oneOf(row.role, researchCertificateRoles) || !oneOf(row.eligibility, eligibility)
    || !Array.isArray(row.reasons) || row.reasons.length > reasons.length || !row.reasons.every((reason) => oneOf(reason, reasons))) return null;
  const certificate = record(row.certificate);
  if (row.certificate !== null && (!certificate || !exact(certificate, ["id", "status"])
    || !uuid(certificate.id) || !oneOf(certificate.status, statuses))) return null;
  if (row.eligibility === "issued" && certificate?.status !== "issued"
    || certificate?.status === "issued" && row.eligibility !== "issued") return null;
  const correction = record(row.correction);
  if (row.correction != null && (!certificate || !correction || !exact(correction, ["id", "requestedName", "status"])
    || !uuid(correction.id) || !correctedName(correction.requestedName) || !oneOf(correction.status, correctionStatuses))) return null;
  return { role: row.role, eligibility: row.eligibility, reasons: row.reasons,
    certificate: certificate ? { id: certificate.id as string, status: certificate.status as (typeof statuses)[number] } : null,
    ...(Object.hasOwn(row, "correction") ? { correction: correction as ResearchCertificateCorrection | null } : {}) };
}

export function projectResearchCertificateOwner(value: unknown, role: ResearchCertificateRole): ResearchCertificateOwnerResponse | null {
  const row = record(value);
  if (!row) return null;
  if (oneOf(row.state, closedStates)) return { state: row.state.replaceAll("_", "-") };
  if (row.state !== "ready" || !exact(row, ["state", "entries"]) || !Array.isArray(row.entries) || row.entries.length > 1) return null;
  const entries: ResearchCertificateOwnerEntry[] = [];
  for (const raw of row.entries) {
    const entry = record(raw);
    if (!entry || !exact(entry, privateOwnerFields(entry)) || entry.role !== role) return null;
    const projected = decodeOwnerEntry(entry);
    if (!projected) return null;
    entries.push(projected);
  }
  return { state: "ready", entries };
}

function rolePolicyFields(role: unknown, rule: unknown, required: unknown, empty = false) {
  return oneOf(role, researchCertificateRoles) && (empty ? rule === null && required === null
    : oneOf(rule, researchAttendanceRules) && (role === "research_presenter" ? required === null : integer(required, 1) && required <= 1000));
}

function decodePolicy(value: unknown): ResearchCertificatePolicy | null {
  const row = record(value);
  if (!row || !exact(row, ["role", "version", "attendanceRule", "requiredReviews", "template"])
    || !integer(row.version) || !rolePolicyFields(row.role, row.attendanceRule, row.requiredReviews, row.version === 0)) return null;
  const template = record(row.template);
  if (row.template !== null && (!template || !exact(template, ["id", "version", "titleEn", "titleAr", "signature", "approved"])
    || !uuid(template.id) || !integer(template.version, 1) || !artworkText(template.titleEn) || !artworkText(template.titleAr)
    || !artworkText(template.signature) || typeof template.approved !== "boolean")) return null;
  return row as ResearchCertificatePolicy;
}

function decodeStaffEntry(value: unknown): ResearchCertificateEntry | null {
  const row = record(value);
  if (!row || !exact(row, [...privateOwnerFields(row),"actorId","recipientName","submissionId","expectedVersion","allocationId","completedReviews","attendanceDays","signOffVersion","signOff"])
    || !uuid(row.actorId) || !text(row.recipientName, 200) || row.submissionId !== null && !uuid(row.submissionId)
    || row.expectedVersion !== null && !integer(row.expectedVersion, 1) || row.allocationId !== null && !uuid(row.allocationId)
    || !integer(row.completedReviews) || !integer(row.attendanceDays) || row.attendanceDays > 2 || !integer(row.signOffVersion)
    || !oneOf(row.signOff, signOffStatuses)) return null;
  const owner = decodeOwnerEntry(row);
  return owner ? { ...owner, actorId: row.actorId, recipientName: row.recipientName, submissionId: row.submissionId,
    expectedVersion: row.expectedVersion, allocationId: row.allocationId, completedReviews: row.completedReviews,
    attendanceDays: row.attendanceDays, signOffVersion: row.signOffVersion, signOff: row.signOff } : null;
}

function recipientIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 200 && value.every(uuid) && new Set(value.map((id) => id.toLowerCase())).size === value.length;
}

export function projectResearchCertificateStaff(view: "list" | "mutation", value: unknown): ResearchCertificateStaffResponse | null {
  const row = record(value);
  if (!row) return null;
  if (oneOf(row.state, closedStates)) return { state: row.state.replaceAll("_", "-") };
  if (view === "mutation") {
    if (row.state === "prepared" || row.state === "released") {
      return uuid(row.batchId) && integer(row.count, 1) ? { state: row.state, batchId: row.batchId, count: row.count } : null;
    }
    return oneOf(row.state, ["saved", "updated", "approved", "rejected", "revoked", "recorded"]) ? { state: row.state } : null;
  }
  if (row.state !== "ready" || typeof row.ready !== "boolean" || !Array.isArray(row.policies) || row.policies.length > 2
    || !Array.isArray(row.entries) || row.entries.length > 5000 || !Array.isArray(row.batches) || row.batches.length > 5000) return null;
  const policies = row.policies.map(decodePolicy);
  const entries = row.entries.map(decodeStaffEntry);
  const batches: ResearchCertificateBatch[] = [];
  for (const raw of row.batches) {
    const batch = record(raw);
    if (!batch || !exact(batch, ["id", "role", "state", "recipientIds", "policyVersion", "templateVersion"])
      || !uuid(batch.id) || !oneOf(batch.role, researchCertificateRoles) || !oneOf(batch.state, batchStatuses)
      || !recipientIds(batch.recipientIds) || !integer(batch.policyVersion, 1) || !integer(batch.templateVersion, 1)) return null;
    batches.push(batch as ResearchCertificateBatch);
  }
  if (policies.some((policy) => !policy) || entries.some((entry) => !entry)) return null;
  return { state: "ready", ready: row.ready, policies: policies as ResearchCertificatePolicy[], entries: entries as ResearchCertificateEntry[], batches };
}

export function researchCertificateActionAllowed(action: string, admin: boolean, science: boolean) {
  if (["sign_off", "revoke_sign_off", "prepare_batch"].includes(action)) return admin || science;
  return admin && ["save_policy", "save_template", "approve_template", "release_batch", "approve_correction", "reject_correction"].includes(action);
}

export function decodeResearchCertificateCorrectionRequest(input: unknown) {
  const row = record(input), payload = record(row?.payload);
  if (!row || !exact(row, ["action", "payload", "operationId", "formToken"]) || row.action !== "request_correction"
    || !payload || !exact(payload, ["certificateId", "requestedName"]) || !uuid(payload.certificateId)
    || !correctedName(payload.requestedName) || !uuid(row.operationId)) return null;
  return { certificateId: payload.certificateId, requestedName: payload.requestedName.trim(), operationId: row.operationId, formToken: row.formToken };
}

export function validateResearchCertificatePayload(action: string, input: unknown): Record<string, unknown> | null {
  const row = record(input);
  if (!row) return null;
  if (action === "release_batch") return exact(row, ["batchId"]) && uuid(row.batchId) ? row : null;
  if (action === "approve_correction" || action === "reject_correction") return exact(row, ["correctionId", "reason"])
    && uuid(row.correctionId) && nonblank(row.reason, 500) && !/[\u0080-\u009f\p{Zl}\p{Zp}]/u.test(row.reason)
    ? { ...row, reason: row.reason.trim() } : null;
  if (!oneOf(row.role, researchCertificateRoles)) return null;
  if (action === "save_policy") return exact(row, ["role", "expectedVersion", "attendanceRule", "requiredReviews"])
    && integer(row.expectedVersion) && rolePolicyFields(row.role, row.attendanceRule, row.requiredReviews) ? row : null;
  if (action === "save_template") return exact(row, ["role", "expectedVersion", "titleEn", "titleAr", "signature"])
    && integer(row.expectedVersion) && [row.titleEn, row.titleAr, row.signature].every(artworkText) ? row : null;
  if (action === "approve_template") return exact(row, ["role", "templateId", "expectedVersion"])
    && uuid(row.templateId) && integer(row.expectedVersion, 1) ? row : null;
  if (action === "sign_off" || action === "revoke_sign_off") {
    const proof = row.role === "research_presenter"
      ? uuid(row.submissionId) && integer(row.expectedVersion, 1) && uuid(row.allocationId)
      : row.submissionId === null && row.expectedVersion === null && row.allocationId === null;
    return exact(row, ["role","actorId","expectedSignOffVersion","submissionId","expectedVersion","allocationId","evidence"])
      && uuid(row.actorId) && integer(row.expectedSignOffVersion) && proof && nonblank(row.evidence, 1000) ? row : null;
  }
  if (action === "prepare_batch") return exact(row, ["role","actorIds","policyVersion","templateVersion"])
    && recipientIds(row.actorIds) && integer(row.policyVersion, 1) && integer(row.templateVersion, 1) ? row : null;
  return null;
}
