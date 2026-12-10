export type PresenterResponse = {
  allocationId: string;
  deadline: string | null;
  state: "not_open" | "pending" | "confirmed" | "declined" | "expired";
  respondedAt: string | null;
};

export type PresenterReply = "confirm" | "decline";

const states = ["not_open", "pending", "confirmed", "declined", "expired"] as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const instant = (value: unknown): value is string => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));

export function decodePresenterResponse(value: unknown): PresenterResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const { allocationId, deadline, respondedAt } = row;
  const state = states.find((candidate) => candidate === row.state);
  if (Object.keys(row).length !== 4 || typeof allocationId !== "string" || !uuid.test(allocationId) || !state) return null;
  if (state === "not_open") return deadline === null && respondedAt === null ? { allocationId, state, deadline, respondedAt } : null;
  if (!instant(deadline)) return null;
  if (state === "pending" || state === "expired") return respondedAt === null ? { allocationId, state, deadline, respondedAt } : null;
  return instant(respondedAt) && Date.parse(respondedAt) <= Date.parse(deadline) ? { allocationId, state, deadline, respondedAt } : null;
}
