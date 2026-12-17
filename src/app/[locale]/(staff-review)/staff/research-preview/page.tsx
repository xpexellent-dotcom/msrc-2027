import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { researchPreviewAllowed } from "@/features/research-preview/gate";
import { ResearchPreviewStaff } from "@/features/research-preview/preview-workspaces";
import { isLocale } from "@/lib/i18n";
import "@/styles/staff-portal.css";
import "@/styles/staff-console.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "MSRC 2027 | Research workflow preview", robots: { index: false, follow: false, noarchive: true }, referrer: "no-referrer" };

export default async function ResearchPreviewStaffPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale) || !researchPreviewAllowed(process.env, (await headers()).get("host"))) notFound();
  return <ResearchPreviewStaff locale={locale} />;
}
