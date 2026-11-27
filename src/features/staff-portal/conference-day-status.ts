import { conferenceConfig } from "@/config/conference";

/** Published calendar dates and the saved attendance configuration have separate sources. */
export function staffConferenceDayStatus(savedDays: readonly string[] | null | undefined) {
  const { dates } = conferenceConfig;
  if (!dates) return "unconfirmed";
  if (!savedDays?.length) return "unset";
  return savedDays.length === 2 && savedDays.includes(dates.day1) && savedDays.includes(dates.day2)
    ? "matches" : "mismatch";
}
