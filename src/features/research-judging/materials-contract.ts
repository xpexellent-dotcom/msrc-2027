import { explicitUtc } from "@/features/submissions/submission-window";
import { materialFileInput, materialMaxBytes, materialMime, type MaterialFormat } from "./material-file";
import { integer, record, uuid } from "./staff-contract";

export { materialFileInput, materialMaxBytes, materialMime, materialBucket, type MaterialFormat } from "./material-file";

type DeliverableSettings = { key: string; labelEn: string; labelAr: string; formats: MaterialFormat[]; maxBytes: number };
export type MaterialFile = { id: string; version: number; name: string; size: number; mime: string; state: "reserved" | "pending" | "clean" | "rejected" | "failed"; finalizedAt: string | null };
export type MaterialDeliverable = DeliverableSettings & { version: number; latest: MaterialFile | null; clean: MaterialFile | null };
export type MaterialRequest = { id: string; deadline: string; instructionsEn: string; instructionsAr: string; open: boolean; deliverables: MaterialDeliverable[] };
export type MaterialAreaEntry = { submissionId: string; expectedVersion: number; allocationId: string; format: "oral" | "poster"; request: MaterialRequest | null; draft?: MaterialRequest | null };
export type MaterialAreaRead = { state: "ready"; uploadsEnabled: boolean; formToken: string; entries: MaterialAreaEntry[] };

const hasKeys = (row: Record<string, unknown>, keys: readonly string[]) => Object.keys(row).length === keys.length && keys.every((key) => Object.hasOwn(row, key));
const text = (value: unknown, limit: number, multiline = false): value is string => typeof value === "string" && Array.from(value).length <= limit
  && !/\p{Cc}/u.test(multiline ? value.replace(/[\n\r\t]/g, "") : value);
const utc = (value: unknown): value is string => typeof value === "string" && explicitUtc(value);
const key = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(value);
const format = (value: unknown): value is MaterialFormat => typeof value === "string" && Object.hasOwn(materialMime, value);
const size = (value: unknown, limit = materialMaxBytes): value is number => integer(value, 1) && value <= limit;

const deliverableFields = ["key", "labelEn", "labelAr", "formats", "maxBytes"] as const;

function settings(row: Record<string, unknown>): DeliverableSettings | null {
  const { labelEn, labelAr, formats, maxBytes } = row;
  if (!key(row.key) || !text(labelEn, 160) || !labelEn.trim() || !text(labelAr, 160) || !labelAr.trim() || !size(maxBytes)
    || !Array.isArray(formats) || !formats.length || formats.length > 3 || !formats.every(format) || new Set(formats).size !== formats.length) return null;
  return { key: row.key, labelEn: labelEn.trim(), labelAr: labelAr.trim(), formats, maxBytes };
}

function materialFile(value: unknown, config: DeliverableSettings): MaterialFile | null {
  const row = record(value);
  if (!row || !hasKeys(row, ["id", "version", "name", "size", "mime", "state", "finalizedAt"]) || !uuid(row.id) || !integer(row.version, 1)
    || typeof row.name !== "string" || typeof row.mime !== "string" || !size(row.size, config.maxBytes)) return null;
  const extension = materialFileInput(row.name, row.mime);
  const { state, finalizedAt } = row;
  if (!extension || !config.formats.includes(extension) || row.mime !== materialMime[extension]) return null;
  if (state === "reserved" ? finalizedAt !== null : !utc(finalizedAt)) return null;
  if (state !== "reserved" && state !== "pending" && state !== "clean" && state !== "rejected" && state !== "failed") return null;
  return { id: row.id, version: row.version, name: row.name, size: row.size, mime: row.mime, state, finalizedAt: finalizedAt as string | null };
}

function materialRequest(value: unknown): MaterialRequest | null {
  const row = record(value);
  if (!row || !hasKeys(row, ["id", "deadline", "instructionsEn", "instructionsAr", "open", "deliverables"]) || !uuid(row.id) || !utc(row.deadline)
    || !text(row.instructionsEn, 2000, true) || !text(row.instructionsAr, 2000, true) || typeof row.open !== "boolean"
    || !Array.isArray(row.deliverables) || row.deliverables.length < 1 || row.deliverables.length > 5) return null;
  const deliverables: MaterialDeliverable[] = [];
  for (const value of row.deliverables) {
    const slot = record(value);
    const config = slot && settings(slot);
    if (!slot || !config || !hasKeys(slot, [...deliverableFields, "version", "latest", "clean"]) || !integer(slot.version)) return null;
    const latest = materialFile(slot.latest, config);
    const clean = materialFile(slot.clean, config);
    if (slot.latest !== null && !latest || slot.clean !== null && clean?.state !== "clean" || (latest?.version ?? 0) !== slot.version
      || clean && clean.version > slot.version || latest?.state === "clean" && clean?.id !== latest.id) return null;
    deliverables.push({ ...config, version: slot.version, latest, clean });
  }
  if (new Set(deliverables.map((item) => item.key)).size !== deliverables.length) return null;
  return { id: row.id, deadline: row.deadline, instructionsEn: row.instructionsEn, instructionsAr: row.instructionsAr, open: row.open, deliverables };
}

export function projectMaterialArea(value: unknown, staff: boolean): Omit<MaterialAreaRead, "formToken"> | null {
  const root = record(value);
  if (!root || !hasKeys(root, ["state", "uploadsEnabled", "entries"]) || root.state !== "ready" || typeof root.uploadsEnabled !== "boolean"
    || !Array.isArray(root.entries) || root.entries.length > 5000) return null;
  const entries: MaterialAreaEntry[] = [];
  for (const value of root.entries) {
    const row = record(value);
    if (!row || !hasKeys(row, ["submissionId", "expectedVersion", "allocationId", "format", "request", ...(staff ? ["draft"] : [])])
      || !uuid(row.submissionId) || !integer(row.expectedVersion, 1) || !uuid(row.allocationId) || row.format !== "oral" && row.format !== "poster") return null;
    const request = materialRequest(row.request);
    const draft = staff ? materialRequest(row.draft) : null;
    if (row.request !== null && !request || staff && row.draft !== null && !draft) return null;
    entries.push({ submissionId: row.submissionId, expectedVersion: row.expectedVersion, allocationId: row.allocationId, format: row.format, request, ...(staff ? { draft } : {}) });
  }
  return new Set(entries.map((entry) => entry.submissionId)).size === entries.length ? { state: "ready", uploadsEnabled: root.uploadsEnabled, entries } : null;
}

export function materialActionPayload(action: unknown, payload: unknown, staff: boolean): Record<string, unknown> | null {
  const row = record(payload);
  if (!row) return null;
  if (!staff) {
    if (action === "reserve") {
      const extension = materialFileInput(row.name, row.mime);
      return hasKeys(row, ["requestId", "deliverableKey", "expectedVersion", "name", "size", "mime"]) && uuid(row.requestId) && key(row.deliverableKey)
        && integer(row.expectedVersion) && size(row.size) && extension && row.mime === materialMime[extension] ? row : null;
    }
    return action === "finalize" && hasKeys(row, ["fileId", "expectedVersion"]) && uuid(row.fileId) && integer(row.expectedVersion, 1) ? row : null;
  }
  const base = ["submissionId", "expectedVersion", "allocationId"];
  if (!uuid(row.submissionId) || !integer(row.expectedVersion, 1) || !uuid(row.allocationId)) return null;
  if (action === "publish_request") return hasKeys(row, [...base, "requestId"]) && uuid(row.requestId) ? row : null;
  if (action !== "prepare_request" || !hasKeys(row, [...base, "deadline", "deliverables", "instructionsEn", "instructionsAr"]) || !utc(row.deadline)
    || !text(row.instructionsEn, 2000, true) || !row.instructionsEn.trim() || !text(row.instructionsAr, 2000, true) || !row.instructionsAr.trim()
    || !Array.isArray(row.deliverables) || row.deliverables.length < 1 || row.deliverables.length > 5) return null;
  const deliverables = row.deliverables.map((value: unknown) => {
    const slot = record(value);
    return slot && hasKeys(slot, deliverableFields) ? settings(slot) : null;
  });
  if (deliverables.some((slot) => !slot) || new Set(deliverables.map((slot) => slot?.key)).size !== deliverables.length) return null;
  return { ...row, deliverables, instructionsEn: row.instructionsEn.trim(), instructionsAr: row.instructionsAr.trim() };
}
