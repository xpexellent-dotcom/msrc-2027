import { ButtonLink } from "@/components/ui/button";
import { sparkName } from "@/content/competition-brands";
import type { Locale } from "@/lib/i18n";

/** ORG-067: submission eligibility only; registration and bookings remain separate. */
export function ProfileSubmissionGate({ locale }: { locale: Locale }) {
  return <aside className="participant-account-card" data-testid="profile-submission-gate">
    <p role="status">{locale === "ar" ? `أكمل ملفك الشخصي أولًا قبل إرسال ملخص بحثي أو مشاركة في هاكاثون ${sparkName} أو مسابقة الأطروحة في ثلاث دقائق.` : `Complete your profile before submitting an abstract, an ${sparkName} entry or a 3MT entry.`}</p>
    <ButtonLink href={`/${locale}/my-msrc#profile`}>{locale === "ar" ? "أكمل ملفك الشخصي" : "Complete your profile"}</ButtonLink>
  </aside>;
}
