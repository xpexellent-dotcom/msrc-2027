"use client";

import { ButtonLink } from "@/components/ui/button";
import { SciencePanel } from "@/features/staff-portal/research-panel";
import { AbstractWorkspace } from "@/features/submissions/abstract-workspace";
import type { Locale } from "@/lib/i18n";
import { initialDemoAbstract, requestDemoAbstract, requestDemoResearch, sampleAbstract } from "./preview-model";

const copy = {
  en: { notice: "Research workflow preview", instructions: "Use fictional data. Changes stay in this browser. Reviewer outcomes and email previews are simulated. Open both views on the same preview address to follow a submission.",
    intake: "Open abstract submission", staff: "Open staff view", sample: "Load a sample abstract", staffTitle: "Scientific Administration preview" },
  ar: { notice: "معاينة مسار الأبحاث", instructions: "استخدم بيانات وهمية. تُحفظ التغييرات في هذا المتصفح فقط. نتائج المراجعة ومعاينات البريد محاكاة. افتح الواجهتين على عنوان المعاينة نفسه لمتابعة الملخص.",
    intake: "فتح نموذج تقديم الملخص", staff: "فتح واجهة المنظمين", sample: "تحميل ملخص تجريبي", staffTitle: "معاينة الإدارة العلمية" },
};

function PreviewNotice({ locale, staff = false }: { locale: Locale; staff?: boolean }) {
  const t = copy[locale];
  return <aside className={staff ? "staff-panel staff-note" : "participant-account-card"} aria-label={t.notice} data-testid="research-preview-notice">
    <p><strong>{t.notice}</strong></p>
    <p>{t.instructions}</p>
    <ButtonLink href={staff ? `/${locale}/abstracts/submit` : `/${locale}/staff/research-preview`} variant="secondary">
      {staff ? t.intake : t.staff}
    </ButtonLink>
  </aside>;
}

export function ResearchPreviewIntake({ locale }: { locale: Locale }) {
  return <>
    <PreviewNotice locale={locale} />
    <AbstractWorkspace locale={locale} initial={initialDemoAbstract} transport={requestDemoAbstract}
      sample={{ document: sampleAbstract, label: copy[locale].sample }} />
  </>;
}

export function ResearchPreviewStaff({ locale }: { locale: Locale }) {
  return <main className="staff-portal" dir={locale === "ar" ? "rtl" : "ltr"} data-testid="research-preview-staff">
    <header className="staff-heading"><h1>{copy[locale].staffTitle}</h1></header>
    <PreviewNotice locale={locale} staff />
    <SciencePanel locale={locale} roles={["superAdmin", "scientificAdministrator"]} request={requestDemoResearch} />
  </main>;
}
