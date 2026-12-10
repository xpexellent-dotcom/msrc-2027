/** Stage-two state for the shared synthetic browser scenario. */
import { randomUUID } from "node:crypto";
import { syntheticStoredMaterial } from "./research-materials-ui-storage.mjs";

const bucket = "msrc-research-final-materials";
const mediaFormats = { "application/pdf": "pdf", "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx" };

export function createMaterialsFixture() {
  return { drafts: new Map(), published: new Map(), files: new Map(), scannable: new Set(), operations: new Map() };
}

function clock(scenario) {
  return scenario.now ?? Date.now();
}

function stillCurrent(scenario, request) {
  return scenario.materials.published.get(request.submissionId)?.id === request.id && scenario.publishedAllocations.get(request.submissionId)?.id === request.allocationId;
}

function describeFile(file) {
  if (!file) return null;
  const { id, version, name, size, mime, state, finalizedAt } = file;
  return { id, version, name, size, mime, state, finalizedAt };
}

function describeRequest(scenario, request) {
  if (!request) return null;
  const { id, deadline, instructionsEn, instructionsAr, deliverables } = request;
  return { id, deadline, instructionsEn, instructionsAr, open: stillCurrent(scenario, request) && clock(scenario) < Date.parse(deadline),
    deliverables: deliverables.map(({ latest, clean, ...slot }) => ({ ...slot, latest: describeFile(latest), clean: describeFile(clean) })),
  };
}

function rows(scenario, ownerSubmissionId, staff) {
  return scenario.entries.flatMap((entry) => {
    if (!staff && entry.id !== ownerSubmissionId) return [];
    const allocation = scenario.publishedAllocations.get(entry.id);
    if (!allocation) return [];
    const published = scenario.materials.published.get(entry.id);
    const request = describeRequest(scenario, published?.allocationId === allocation.id ? published : null);
    if (!staff && !request) return [];
    const draft = describeRequest(scenario, scenario.materials.drafts.get(entry.id));
    return [{ submissionId: entry.id, expectedVersion: entry.version, allocationId: allocation.id, format: allocation.format, request,
      ...(staff ? { draft } : {}),
    }];
  });
}

function remember(scenario, actorId, action, payload, operationId, change) {
  const key = `${actorId}:${operationId}`;
  const fingerprint = JSON.stringify([action, payload]);
  const previous = scenario.materials.operations.get(key);
  if (previous) return previous.fingerprint === fingerprint ? previous.result : { state: "conflict" };
  const result = change();
  if (["prepared", "published", "reserved", "submitted"].includes(result.state)) scenario.materials.operations.set(key, { fingerprint, result });
  return result;
}

function grantFile(scenario, fileId, ownerSubmissionId, staff) {
  const file = scenario.materials.files.get(fileId);
  if (!file || !staff && file.request.submissionId !== ownerSubmissionId || !stillCurrent(scenario, file.request) || file.slot.clean?.id !== file.id || file.state !== "clean") return { state: "not_found" };
  return { state: "available", fileId, bucket, path: file.path, name: file.name };
}

export function staffMaterialsFixture(scenario, fixture, { action, payload, operation_id: operationId }) {
  if (!fixture.roles.some((role) => role === "superAdmin" || role === "scientificAdministrator")) return { state: "denied" };
  if (action === "list") return { state: "ready", uploadsEnabled: true, entries: rows(scenario, null, true) };
  if (action === "file_read") return grantFile(scenario, payload.fileId, null, true);
  return remember(scenario, fixture.actorId, action, payload, operationId, () => {
    const entry = scenario.entries.find((item) => item.id === payload.submissionId);
    if (!entry) return { state: "denied" };
    const allocation = scenario.publishedAllocations.get(entry.id);
    if (entry.version !== payload.expectedVersion || allocation?.id !== payload.allocationId) return { state: "conflict" };
    const { drafts, published } = scenario.materials;
    if (action === "prepare_request") {
      const { deadline, instructionsEn, instructionsAr, deliverables } = payload;
      if (Date.parse(deadline) <= clock(scenario)) return { state: "expired" };
      const request = { id: randomUUID(), submissionId: entry.id, allocationId: allocation.id, deadline, instructionsEn, instructionsAr,
        deliverables: deliverables.map((slot) => ({ ...slot, version: 0, latest: null, clean: null })),
      };
      drafts.set(entry.id, request);
      return { state: "prepared" };
    }
    if (action !== "publish_request") return { state: "invalid" };
    const request = drafts.get(entry.id);
    if (!request || request.id !== payload.requestId) return { state: "conflict" };
    if (clock(scenario) >= Date.parse(request.deadline)) return { state: "expired" };
    drafts.delete(entry.id);
    published.set(entry.id, request);
    return { state: "published" };
  });
}

export function participantMaterialsFixture(scenario, fixture, { action, payload, operation_id: operationId }) {
  const ownerId = fixture.presenterScenario.ownerSubmissionId;
  if (action === "list") return { state: "ready", uploadsEnabled: true, entries: rows(scenario, ownerId, false) };
  if (action === "file_read") return grantFile(scenario, payload.fileId, ownerId, false);
  return remember(scenario, fixture.actorId, action, payload, operationId, () => {
    if (action === "reserve") return reserveFile(scenario, ownerId, payload);
    if (action === "finalize") return finalizeFile(scenario, ownerId, payload);
    return { state: "invalid" };
  });
}

function reserveFile(scenario, ownerId, { requestId, deliverableKey, expectedVersion, name, size, mime }) {
  const request = scenario.materials.published.get(ownerId);
  if (!request || request.id !== requestId || !stillCurrent(scenario, request)) return { state: "denied" };
  if (clock(scenario) >= Date.parse(request.deadline)) return { state: "expired" };
  const slot = request.deliverables.find((item) => item.key === deliverableKey);
  const format = mediaFormats[mime];
  if (!slot || !format || !slot.formats.includes(format) || size < 1 || size > slot.maxBytes || !name.toLowerCase().endsWith(`.${format}`)) return { state: "invalid" };
  if (slot.version !== expectedVersion) return { state: "conflict" };
  const id = randomUUID(), version = slot.version + 1;
  const path = `${request.id}/${id}.${format}`;
  const file = { id, version, name, size, mime, format, state: "reserved", finalizedAt: null, path, slot, request, scans: 0, leaseToken: null };
  slot.version = version;
  slot.latest = file;
  scenario.materials.files.set(id, file);
  return { state: "reserved", fileId: id, version, bucket, path };
}

function finalizeFile(scenario, ownerId, { fileId, expectedVersion }) {
  const file = scenario.materials.files.get(fileId);
  if (!file || file.request.submissionId !== ownerId || !stillCurrent(scenario, file.request)) return { state: "denied" };
  if (clock(scenario) >= Date.parse(file.request.deadline)) return { state: "expired" };
  if (file.id !== file.slot.latest?.id || file.version !== expectedVersion || file.state !== "reserved") return { state: "conflict" };
  const object = syntheticStoredMaterial(file.path);
  if (!object || object.bytes.length !== file.size || object.contentType !== file.mime) return { state: "invalid" };
  file.state = "pending";
  file.finalizedAt = new Date(clock(scenario)).toISOString();
  return { state: "submitted", fileId, version: file.version, finalizedAt: file.finalizedAt };
}

export function releaseFixtureScan(scenario, fileId) {
  const file = scenario?.materials?.files.get(fileId);
  if (file?.state !== "pending" || file.leaseToken) return null;
  scenario.materials.scannable.add(fileId);
  return { attempts: file.scans };
}

export function fixtureScanStatus(scenario, fileId) {
  const file = scenario?.materials?.files.get(fileId);
  return file ? { attempts: file.scans, busy: Boolean(file.leaseToken) } : null;
}

export function claimFixtureScan(scenarios) {
  for (const scenario of scenarios) {
    if (!scenario.materials) continue;
    for (const fileId of scenario.materials.scannable) {
      const file = scenario.materials.files.get(fileId);
      scenario.materials.scannable.delete(fileId);
      if (!file || file.state !== "pending" || file.leaseToken) continue;
      file.leaseToken = randomUUID();
      file.scans++;
      return { state: "claimed", fileId, leaseToken: file.leaseToken, bucket, path: file.path, size: file.size, mime: file.mime, format: file.format };
    }
  }
  return { state: "empty" };
}

export function finishFixtureScan(scenarios, { file_id: fileId, lease_token: leaseToken, verdict }) {
  for (const scenario of scenarios) {
    const file = scenario.materials?.files.get(fileId);
    if (!file) continue;
    if (!file.leaseToken || file.leaseToken !== leaseToken || file.state !== "pending") return { state: "conflict" };
    file.leaseToken = null;
    if (verdict === "retry") {
      if (file.scans < 3) return { state: "retry" };
      file.state = "failed";
      return { state: "failed" };
    }
    if (verdict !== "clean" && verdict !== "rejected") return { state: "invalid" };
    file.state = verdict;
    if (verdict === "clean" && stillCurrent(scenario, file.request) && file.version > (file.slot.clean?.version ?? 0)) file.slot.clean = file;
    return { state: "updated" };
  }
  return { state: "conflict" };
}
