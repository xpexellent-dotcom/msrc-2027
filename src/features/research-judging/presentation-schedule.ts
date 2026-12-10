export type PresentationFormat = "oral" | "poster";

type SessionDetails = {
  titleEn: string;
  titleAr: string;
  roomEn: string;
  roomAr: string;
  startsAt: string;
  endsAt: string;
};

export type PresentationSession = SessionDetails & {
  id: string;
  version: number;
  format: PresentationFormat;
  capacity: number;
  publishedCount: number;
};

export type PublishedPresentationSchedule = SessionDetails & { id: string; sessionId: string };
export type StaffPresentationSchedule = {
  draft: { id: string; allocationId: string; sessionId: string; sessionVersion: number } | null;
  published: PublishedPresentationSchedule | null;
};

export const presentationSessionLabelLimit = 160;
export const presentationSessionCapacityLimit = 10_000;
export const presentationSessionLabelFields = ["titleEn", "titleAr", "roomEn", "roomAr"] as const;

export function presentationSessionLabel(value: unknown): string | null {
  if (typeof value !== "string" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) return null;
  const label = value.trim();
  return label && Array.from(label).length <= presentationSessionLabelLimit ? label : null;
}

export function presentationScheduleAction(action: string): boolean {
  return action === "save_presentation_session" || action === "prepare_presentation_slot" || action === "publish_presentation_slot";
}

const record = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const integer = (value: unknown, min: number, max = 2147483647): value is number => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const instant = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
const sessionDetails = [...presentationSessionLabelFields, "startsAt", "endsAt"] as const;

function decodeSessionDetails(row: Record<string, unknown>): SessionDetails | null {
  const { titleEn, titleAr, roomEn, roomAr, startsAt, endsAt } = row;
  if (typeof titleEn !== "string" || !titleEn || presentationSessionLabel(titleEn) !== titleEn
    || typeof titleAr !== "string" || !titleAr || presentationSessionLabel(titleAr) !== titleAr
    || typeof roomEn !== "string" || !roomEn || presentationSessionLabel(roomEn) !== roomEn
    || typeof roomAr !== "string" || !roomAr || presentationSessionLabel(roomAr) !== roomAr
    || !instant(startsAt) || !instant(endsAt) || Date.parse(startsAt) >= Date.parse(endsAt)) return null;
  return { titleEn, titleAr, roomEn, roomAr, startsAt, endsAt };
}

export function decodePresentationSession(value: unknown): PresentationSession | null {
  const row = record(value);
  if (!row || !exact(row, [...sessionDetails, "id", "version", "format", "capacity", "publishedCount"]) || !uuid(row.id) || !integer(row.version, 1)
    || row.format !== "oral" && row.format !== "poster" || !integer(row.capacity, 1, presentationSessionCapacityLimit) || !integer(row.publishedCount, 0, row.capacity)) return null;
  const details = decodeSessionDetails(row);
  return details ? { ...details, id: row.id, version: row.version, format: row.format, capacity: row.capacity, publishedCount: row.publishedCount } : null;
}

export function decodePublishedPresentationSchedule(value: unknown): PublishedPresentationSchedule | null {
  const row = record(value);
  if (!row || !exact(row, [...sessionDetails, "id", "sessionId"]) || !uuid(row.id) || !uuid(row.sessionId)) return null;
  const details = decodeSessionDetails(row);
  return details ? { ...details, id: row.id, sessionId: row.sessionId } : null;
}

export function decodeStaffPresentationSchedule(value: unknown): StaffPresentationSchedule | null {
  const row = record(value);
  if (!row || !exact(row, ["draft", "published"])) return null;
  let draft: StaffPresentationSchedule["draft"] = null;
  if (row.draft !== null) {
    const item = record(row.draft);
    if (!item || !exact(item, ["id", "allocationId", "sessionId", "sessionVersion"]) || !uuid(item.id) || !uuid(item.allocationId)
      || !uuid(item.sessionId) || !integer(item.sessionVersion, 1)) return null;
    draft = { id: item.id, allocationId: item.allocationId, sessionId: item.sessionId, sessionVersion: item.sessionVersion };
  }
  const published = decodePublishedPresentationSchedule(row.published);
  if (row.published !== null && !published || draft && published && draft.id === published.id) return null;
  return { draft, published };
}
