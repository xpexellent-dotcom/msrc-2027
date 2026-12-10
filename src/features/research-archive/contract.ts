export type ArchiveWinner = { displayName: string; awardLabel: string };
export type ArchiveRecord = ArchiveWinner & { id: string; version: number; state: "pending" | "consented" | "revoked" | "published" };
export type ArchiveCandidate = ArchiveWinner & { awardId: string };
export type OwnerArchive = { state: "ready"; enabled: boolean; records: ArchiveRecord[]; formToken?: string };
export type StaffArchive = { state: "ready"; publicEnabled: boolean; candidates: ArchiveCandidate[]; records: ArchiveRecord[]; formToken?: string };

const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const version = (value: unknown, min = 0): value is number => Number.isInteger(value) && Number(value) >= min && Number(value) <= 2147483647;
const label = (value: unknown, limit: number): value is string => typeof value === "string" && !!value.trim()
  && value.length <= limit && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
export const archiveObject = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const keys = (value: Record<string, unknown>, fields: string[]) => Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));

function winner(row: Record<string, unknown>): ArchiveWinner | null {
  return label(row.displayName, 200) && label(row.awardLabel, 500) ? { displayName: row.displayName, awardLabel: row.awardLabel } : null;
}

function records(value: unknown): ArchiveRecord[] | null {
  if (!Array.isArray(value) || value.length > 5000) return null;
  const result: ArchiveRecord[] = [];
  for (const entry of value) {
    const row = archiveObject(entry);
    if (!row || !keys(row, ["id", "version", "state", "displayName", "awardLabel"]) || !uuid(row.id) || !version(row.version)) return null;
    const item = winner(row);
    const state = row.state;
    if (!item || state !== "pending" && state !== "consented" && state !== "revoked" && state !== "published" || (state === "pending") !== (row.version === 0)) return null;
    result.push({ ...item, id: row.id, version: row.version, state });
  }
  return new Set(result.map((row) => row.id)).size === result.length ? result : null;
}

export function decodeOwnerArchive(value: unknown): OwnerArchive | null {
  const row = archiveObject(value);
  if (!row || row.state !== "ready" || !keys(row, ["state", "enabled", "records"]) || typeof row.enabled !== "boolean") return null;
  const items = records(row.records);
  return items ? { state: "ready", enabled: row.enabled, records: items } : null;
}

export function decodeStaffArchive(value: unknown): StaffArchive | null {
  const row = archiveObject(value);
  if (!row || row.state !== "ready" || !keys(row, ["state", "publicEnabled", "records", "candidates"])
    || typeof row.publicEnabled !== "boolean" || !Array.isArray(row.candidates) || row.candidates.length > 5000) return null;
  const items = records(row.records);
  if (!items) return null;
  const candidates: ArchiveCandidate[] = [];
  for (const entry of row.candidates) {
    const candidate = archiveObject(entry);
    if (!candidate || !keys(candidate, ["awardId", "displayName", "awardLabel"]) || !uuid(candidate.awardId)) return null;
    const item = winner(candidate);
    if (!item) return null;
    candidates.push({ ...item, awardId: candidate.awardId });
  }
  if (new Set(candidates.map((row) => row.awardId)).size !== candidates.length) return null;
  return { state: "ready", publicEnabled: row.publicEnabled, records: items, candidates };
}

export function decodePublicArchive(value: unknown): ArchiveWinner[] | null {
  const row = archiveObject(value);
  if (!row || row.state !== "ready" || !keys(row, ["state", "winners"]) || !Array.isArray(row.winners) || row.winners.length > 5000) return null;
  const winners: ArchiveWinner[] = [];
  for (const entry of row.winners) {
    const item = archiveObject(entry);
    if (!item || !keys(item, ["displayName", "awardLabel"])) return null;
    const decoded = winner(item);
    if (!decoded) return null;
    winners.push(decoded);
  }
  return winners;
}

export function archiveMutation(value: unknown, staff: boolean) {
  const row = archiveObject(value), payload = archiveObject(row?.payload);
  if (!row || !payload || !keys(row, ["action", "payload", "operationId", "formToken"]) || !uuid(row.operationId)) return null;
  const action = row.action;
  if (staff && action === "prepare" && keys(payload, ["awardId"]) && uuid(payload.awardId)) return { ...row, action, payload, operationId: row.operationId };
  if (staff && action === "publish" && keys(payload, ["recordId", "expectedVersion"]) && uuid(payload.recordId) && version(payload.expectedVersion, 1)) return { ...row, action, payload, operationId: row.operationId };
  if (!staff && action === "consent" && keys(payload, ["recordId", "expectedVersion", "granted"]) && uuid(payload.recordId)
    && version(payload.expectedVersion) && typeof payload.granted === "boolean") return { ...row, action, payload, operationId: row.operationId };
  return null;
}
