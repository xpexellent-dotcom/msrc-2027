import { Link } from "@/components/ui/link";
import { conferenceConfig, conferenceDateLabel } from "@/config/conference";
import type { Locale } from "@/lib/i18n";
import { staffConferenceDayStatus } from "./conference-day-status";

const copy = {
  en: {
    published: "The published conference dates are {dates}.",
    mismatch: "The saved attendance dates differ from the published dates.",
    unset: "Attendance dates have not been saved.",
    settings: "Open Registration settings",
    contact: "Ask a Super Admin to review the attendance dates.",
  },
  ar: {
    published: "موعد المؤتمر المنشور هو {dates}.",
    mismatch: "تختلف تواريخ تسجيل الحضور المحفوظة عن موعد المؤتمر المنشور.",
    unset: "لم تُحفظ تواريخ تسجيل الحضور بعد.",
    settings: "فتح إعدادات التسجيل",
    contact: "اطلب من مشرف أعلى مراجعة تواريخ تسجيل الحضور.",
  },
} as const;

export function StaffConferenceDateNotice({ locale, savedDays, action }: {
  locale: Locale;
  savedDays: readonly string[] | null | undefined;
  action?: "settings" | "contact";
}) {
  const status = staffConferenceDayStatus(savedDays);
  if (status === "matches" || (status === "unconfirmed" && savedDays?.length)) return null;
  const text = copy[locale];
  return <p className="staff-note" data-testid="staff-attendance-date-notice">
    {conferenceConfig.dates ? `${text.published.replace("{dates}", conferenceDateLabel(locale))} ` : null}
    {status === "mismatch" ? text.mismatch : text.unset}
    {action === "settings" ? <> <Link href={`/${locale}/staff/registration-settings#registration-settings-conference_days`}>{text.settings}</Link>.</> : null}
    {action === "contact" ? ` ${text.contact}` : null}
  </p>;
}
