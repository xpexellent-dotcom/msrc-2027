import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { BrandIcon } from "@/components/brand/brand-icon";
import { Arrow } from "@/components/ui/arrow";
import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { Link } from "@/components/ui/link";
import { awardsCopy } from "@/content/awards";
import { awardsPhoto } from "@/content/cinematic-demo";
import { experienceCopy } from "@/content/conference-experiences";
import { isLocale } from "@/lib/i18n";
import { localizedPageMetadata, siteTitle } from "@/lib/metadata";
import "./awards.css";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const copy = awardsCopy[locale];
  const title = siteTitle(copy.name);
  const description = `${copy.summary} ${copy.details}`;
  return { ...localizedPageMetadata(locale, "/awards", title, description), title, description };
}

export default async function AwardsPage({ params }: PageProps) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const copy = awardsCopy[locale];
  const navigation = experienceCopy[locale];
  return <>
    <section className="awards-hero" data-header-section="dark" aria-labelledby="awards-title">
      <Container>
        <nav className="experience-breadcrumb" aria-label={navigation.breadcrumb}>
          <ol>
            <li><Link href={`/${locale}`}>{navigation.home}</Link></li>
            <li><span aria-hidden="true">/</span><Link href={`/${locale}/participate`}>{navigation.pages.participate.label}</Link></li>
            <li><span aria-hidden="true">/</span><span aria-current="page">{copy.name}</span></li>
          </ol>
        </nav>
        <div className="awards-layout">
          <div className="awards-intro">
            <h1 id="awards-title">{locale === "ar"
              ? <>جوائز <bdi lang="en" dir="ltr">MSRC</bdi></>
              : <>MSRC <span>Awards</span></>}</h1>
            <p>{copy.lead}</p>
          </div>
          <figure>
            <Image src={awardsPhoto.src} width={awardsPhoto.width} height={awardsPhoto.height}
              alt={awardsPhoto.alt[locale]} sizes="(max-width: 800px) 92vw, (max-width: 1500px) 50vw, 760px" priority />
            <figcaption>
              {copy.caption}
              <Link href={`/${locale}/media#media-edition-2026`} className="editorial-action">{copy.album}<Arrow /></Link>
            </figcaption>
          </figure>
        </div>
      </Container>
    </section>
    <section className="awards-details" data-header-section="light" aria-labelledby="awards-details-title">
      <Container>
        <BrandIcon name="14-awards" size={96} />
        <div>
          <h2 id="awards-details-title">{copy.heading}</h2>
          <p>{copy.details}</p>
        </div>
        <ButtonLink href={`/${locale}/contact`} variant="secondary">{copy.contact}<Arrow /></ButtonLink>
      </Container>
    </section>
  </>;
}
