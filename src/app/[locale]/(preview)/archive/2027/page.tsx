import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/container";
import { archiveCopy } from "@/features/research-archive/copy";
import { readPublicResearchArchive } from "@/features/research-archive/read.server";
import { isLocale } from "@/lib/i18n";
import "@/features/research-archive/archive.css";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return { title: archiveCopy[locale].title, robots: { index: false, follow: false, noarchive: true } };
}

export default async function ResearchArchivePage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const winners = await readPublicResearchArchive();
  if (!winners) notFound();
  const copy = archiveCopy[locale];
  return <Container className="research-archive-page" data-testid="public-research-archive">
    <h1>{copy.title}</h1>
    <section aria-labelledby="research-archive-winners">
      <h2 id="research-archive-winners">{copy.winners}</h2>
      {winners.length ? <ul className="archive-grid">{winners.map((winner, index) => <li key={`${winner.displayName}-${winner.awardLabel}-${index}`} className="archive-card">
        <strong><bdi>{winner.displayName}</bdi></strong><span><bdi>{winner.awardLabel}</bdi></span>
      </li>)}</ul> : <p>{copy.empty}</p>}
    </section>
  </Container>;
}
