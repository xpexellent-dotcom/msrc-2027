/** Research-role certificate state for the synthetic event browser suite. */
import { randomBytes, randomUUID } from "node:crypto";

const roles = ["research_presenter", "research_reviewer"];

export function createResearchCertificateFixture(entries) {
  const policies = new Map(roles.map((role) => [role, { role, version: 0, attendanceRule: null, requiredReviews: null, template: null }]));
  return { entries: entries.map((entry) => ({ ...entry, signOffVersion: 0, signOff: "missing", certificate: null })), policies, batches: new Map(), operations: new Map() };
}

function evidenceReasons(fixture, entry) {
  const policy = fixture.policies.get(entry.role);
  const reasons = [];
  if (!policy?.version) reasons.push("policy_required");
  if (policy?.attendanceRule === "one_day" && entry.attendanceDays < 1 || policy?.attendanceRule === "both_days" && entry.attendanceDays < 2) reasons.push("attendance_required");
  if (entry.role === "research_reviewer" && entry.completedReviews < (policy?.requiredReviews ?? 1)) reasons.push("review_count_required");
  return reasons;
}

function signOffState(fixture, entry) {
  return entry.signOff === "signed" && entry.signOffPolicyVersion !== fixture.policies.get(entry.role).version ? "stale" : entry.signOff;
}

function eligibility(fixture, entry) {
  const reasons = evidenceReasons(fixture, entry);
  const signOff = signOffState(fixture, entry);
  if (signOff === "stale") reasons.push("signoff_stale");
  else if (signOff !== "signed") reasons.push("signoff_required");
  if (!fixture.policies.get(entry.role).template?.approved) reasons.push("template_required");
  return { eligibility: entry.certificate?.status ?? (reasons.length ? "blocked" : "eligible"), reasons };
}

function receipt(entry) {
  return entry.certificate ? { id: entry.certificate.id, status: entry.certificate.status } : null;
}

function staffEntry(fixture, entry) {
  const { role, actorId, recipientName, submissionId, expectedVersion, allocationId, completedReviews, attendanceDays, signOffVersion } = entry;
  return { role, actorId, recipientName, submissionId, expectedVersion, allocationId, completedReviews, attendanceDays, signOffVersion,
    signOff: signOffState(fixture, entry), ...eligibility(fixture, entry), certificate: receipt(entry),
  };
}

export function ownerResearchCertificates(fixture, actorId, role) {
  return { state: "ready", entries: fixture.entries.filter((entry) => entry.actorId === actorId && entry.role === role).map((entry) => ({
    role: entry.role, ...eligibility(fixture, entry), certificate: receipt(entry),
  })) };
}

export function researchCertificateDownload(fixture, actorId, role, certificateId) {
  const certificate = fixture.entries.find((entry) => entry.actorId === actorId && entry.role === role && entry.certificate?.id === certificateId)?.certificate;
  return certificate?.status === "issued" && certificate.pdfBase64 ? { state: "ready", pdfBase64: certificate.pdfBase64 } : { state: "not_found" };
}

function batchIsCurrent(fixture, batch) {
  const policy = fixture.policies.get(batch.role);
  return policy.version === batch.policyVersion && policy.template?.version === batch.templateVersion && policy.template.approved
    && batch.recipientIds.every((actorId, index) => {
      const entry = fixture.entries.find((candidate) => candidate.actorId === actorId && candidate.role === batch.role);
      return entry?.signOffVersion === batch.signOffVersions[index] && eligibility(fixture, entry).eligibility === "eligible";
    });
}

function applyCertificateChange(fixture, actor, action, payload) {
  const admin = actor.roles.includes("superAdmin");
  const scientific = actor.roles.includes("scientificAdministrator");
  if (!admin && !scientific) return { state: "denied" };
  const policy = fixture.policies.get(payload.role);
  if (action === "save_policy") {
    if (!admin) return { state: "denied" };
    if (!policy || policy.version !== payload.expectedVersion) return { state: "conflict" };
    policy.version++;
    policy.attendanceRule = payload.attendanceRule;
    policy.requiredReviews = payload.requiredReviews;
    return { state: "updated" };
  }
  if (action === "save_template") {
    if (!admin) return { state: "denied" };
    if (!policy || (policy.template?.version ?? 0) !== payload.expectedVersion) return { state: "conflict" };
    const { titleEn, titleAr, signature } = payload;
    policy.template = { id: randomUUID(), version: payload.expectedVersion + 1, titleEn, titleAr, signature, approved: false };
    return { state: "updated" };
  }
  if (action === "approve_template") {
    if (!admin) return { state: "denied" };
    if (!policy?.template || policy.template.id !== payload.templateId || policy.template.version !== payload.expectedVersion) return { state: "conflict" };
    if (policy.template.approved) return { state: "locked" };
    policy.template.approved = true;
    return { state: "updated" };
  }
  if (action === "sign_off" || action === "revoke_sign_off") {
    if (payload.actorId === actor.actorId) return { state: "denied" };
    const entry = fixture.entries.find((entry) => entry.actorId === payload.actorId && entry.role === payload.role);
    if (!entry || entry.signOffVersion !== payload.expectedSignOffVersion || entry.submissionId !== payload.submissionId
      || entry.expectedVersion !== payload.expectedVersion || entry.allocationId !== payload.allocationId) return { state: "conflict" };
    if (action === "sign_off" && evidenceReasons(fixture, entry).length) return { state: "ineligible" };
    if (action === "sign_off" ? signOffState(fixture, entry) === "signed" : entry.signOff !== "signed") return { state: "locked" };
    entry.signOffVersion++;
    entry.signOff = action === "sign_off" ? "signed" : "revoked";
    entry.signOffPolicyVersion = policy.version;
    return { state: "updated" };
  }
  if (action === "prepare_batch") {
    if (!policy || policy.version !== payload.policyVersion || policy.template?.version !== payload.templateVersion) return { state: "conflict" };
    if (!policy.template.approved) return { state: "approval_required" };
    const recipients = payload.actorIds.map((actorId) => fixture.entries.find((entry) => entry.actorId === actorId && entry.role === payload.role));
    if (!recipients.length || recipients.some((entry) => !entry || eligibility(fixture, entry).eligibility !== "eligible")) return { state: "ineligible" };
    const id = randomUUID();
    fixture.batches.set(id, { id, role: payload.role, recipientIds: payload.actorIds, policyVersion: policy.version,
      templateVersion: policy.template.version, state: "prepared", signOffVersions: recipients.map((entry) => entry.signOffVersion),
    });
    return { state: "prepared", batchId: id, count: recipients.length };
  }
  if (action !== "release_batch") return { state: "invalid" };
  if (!admin) return { state: "denied" };
  const batch = fixture.batches.get(payload.batchId);
  if (!batch) return { state: "not_found" };
  if (batch.state === "released") return { state: "locked" };
  if (!batchIsCurrent(fixture, batch)) return { state: "conflict" };
  const selected = fixture.policies.get(batch.role);
  const recipients = batch.recipientIds.map((actorId) => fixture.entries.find((entry) => entry.actorId === actorId && entry.role === batch.role));
  for (const entry of recipients) {
    entry.certificate = { id: randomUUID(), status: "pending", lease: null, pdfBase64: null,
      artwork: { recipientName: entry.recipientName, certificateType: selected.template.titleEn, signature: selected.template.signature,
        edition: "Synthetic MSRC edition", activity: entry.role === "research_presenter" ? "Synthetic research presentation" : "Synthetic research review",
        code: randomBytes(32).toString("hex"),
      },
    };
  }
  batch.state = "released";
  return { state: "released", batchId: batch.id, count: recipients.length };
}

export function staffResearchCertificates(fixture, actor, { action, payload, operation_id: operationId }) {
  if (!actor.roles.some((role) => role === "superAdmin" || role === "scientificAdministrator")) return { state: "denied" };
  if (action === "list") return { state: "ready", ready: true, policies: [...fixture.policies.values()],
    entries: fixture.entries.map((entry) => staffEntry(fixture, entry)), batches: [...fixture.batches.values()].map(({ signOffVersions, ...batch }) => ({
      ...batch, state: batch.state === "released" || batchIsCurrent(fixture, { ...batch, signOffVersions }) ? batch.state : "stale",
    })),
  };
  const key = `${actor.actorId}:${operationId}`;
  const fingerprint = JSON.stringify([action, payload]);
  const prior = fixture.operations.get(key);
  if (prior) return prior.fingerprint === fingerprint ? prior.result : { state: "conflict" };
  const result = applyCertificateChange(fixture, actor, action, payload);
  if (["updated", "prepared", "released"].includes(result.state)) fixture.operations.set(key, { fingerprint, result });
  return result;
}

export function claimResearchCertificates(scenarios, { worker_id: workerId, batch_size: limit }) {
  const rows = [];
  for (const { certificates } of scenarios) {
    for (const entry of certificates?.entries ?? []) {
      const certificate = entry.certificate;
      if (certificate?.status !== "pending" || certificate.lease) continue;
      const leaseToken = randomUUID();
      certificate.lease = { workerId, leaseToken };
      rows.push({ id: certificate.id, leaseToken, ...certificate.artwork });
      if (rows.length >= limit) return rows;
    }
  }
  return rows;
}

export function finishResearchCertificate(scenarios, { worker_id: workerId, certificate_id: id, lease_token: leaseToken, pdf_base64: pdfBase64 }) {
  for (const { certificates } of scenarios) {
    const certificate = certificates?.entries.find((entry) => entry.certificate?.id === id)?.certificate;
    if (!certificate) continue;
    if (certificate.lease?.workerId !== workerId || certificate.lease?.leaseToken !== leaseToken || certificate.status !== "pending"
      || !Buffer.from(pdfBase64, "base64").subarray(0, 5).equals(Buffer.from("%PDF-"))) return { state: "conflict" };
    certificate.pdfBase64 = pdfBase64;
    certificate.status = "issued";
    return { state: "issued" };
  }
  return { state: "not_found" };
}
