import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { archiveCopy } from "@/features/research-archive/copy";
import { archiveEnabled } from "@/features/research-archive/read.server";
import { ResearchArchiveWorkspace } from "@/features/research-archive/workspace";
import { readStaffPageState } from "@/features/staff-portal/page-state.server";
import { isLocale } from "@/lib/i18n";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return { title: archiveCopy[locale].staffTitle + " | MSRC 2027", robots: { index: false, follow: false } };
}

export default async function StaffResearchArchivePage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale) || !archiveEnabled()) notFound();
  const { profile } = await readStaffPageState();
  if (profile && !profile.roles.some((role) => role === "scientificAdministrator" || role === "superAdmin")) notFound();
  const copy = archiveCopy[locale];
  return <section className="staff-portal research-archive-page">
    <a className="site-link" href={`/${locale}/staff`}>{copy.back}</a>
    <h1>{copy.staffTitle}</h1>
    {profile ? <ResearchArchiveWorkspace locale={locale} staff /> : <p><a className="site-link" href={`/${locale}/staff/sign-in`}>{copy.signIn}</a></p>}
  </section>;
}
