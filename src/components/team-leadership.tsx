import Image from "next/image";
import { Container } from "@/components/ui/container";
import { Link } from "@/components/ui/link";
import { peopleAndPartnersCopy } from "@/content/people-and-partners";
import { socialLinks } from "@/content/social-links";
import { teamLeadership } from "@/content/team";
import type { Locale } from "@/lib/i18n";

const clubAccount = socialLinks.find(link => link.network === "x")?.url;

function SectionLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} className="editorial-action">
      {label}
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
        <path d="M12 3v17m-7-7 7 7 7-7" stroke="currentColor" strokeWidth="1.7" />
      </svg>
    </a>
  );
}

function UniversityIntro({ locale }: { locale: Locale }) {
  const { breadcrumb, home, team } = peopleAndPartnersCopy[locale];
  const copy = teamLeadership[locale];
  const [title, edition] = team.title.split("\n");
  return (
    <section data-header-section="dark" className="experience-intro experience-intro--team premium-photo-hero" aria-labelledby="experience-title">
      <div className="premium-hero-image" aria-hidden="true">
        <Image src="/media/team/team-header-v1.jpg" alt="" fill sizes="100vw" priority />
      </div>
      <Container>
        <nav aria-label={breadcrumb} className="experience-breadcrumb">
          <ol>
            <li><Link href={`/${locale}`}>{home}</Link></li>
            <li><span aria-hidden="true">/</span><span aria-current="page">{team.label}</span></li>
          </ol>
        </nav>
        <div className="experience-intro-grid">
          <div>
            <h1 id="experience-title"><span>{title}</span><br /> <span className="premium-title-accent" dir="ltr" lang="en">{edition}</span></h1>
            <p className="experience-lead">{team.lead}</p>
            <div className="team-shortcuts">
              <SectionLink href="#team-club" label={copy.clubLink} />
              <SectionLink href="#team-directory" label={copy.rosterLink} />
            </div>
          </div>
          <div className="team-president">
            <div className="team-faculty-portrait">
              <Image src="/media/team/tareef-alaama-v1.jpg" alt="" fill sizes="(max-width: 900px) 208px, 350px" loading="eager" />
              <svg className="team-president-frame" viewBox="0 0 240 240" fill="none" aria-hidden="true">
                <circle cx="120" cy="120" r="116" opacity=".42" stroke="currentColor" strokeDasharray="168 14 72 110.4" />
                <circle cx="120" cy="120" r="110" stroke="currentColor" />
                <circle cx="236" cy="120" r="3" fill="currentColor" />
                <circle cx="4" cy="120" r="3" fill="currentColor" />
              </svg>
            </div>
            <h2>{copy.president}</h2>
            <p>{copy.universityRole}</p>
          </div>
        </div>
      </Container>
    </section>
  );
}

function FacultyChairs({ locale }: { locale: Locale }) {
  const copy = teamLeadership[locale];
  const chairs = [
    { ...copy.chair, image: "waleed-alghamdi-v1.jpg" },
    { ...copy.viceChair, image: "sultan-hassan-alamri-v2.png" },
  ];
  return (
    <section className="team-chairs" aria-labelledby="team-chairs-title">
      <Container>
        <h2 id="team-chairs-title">{copy.chairs}</h2>
        <ul>
          {chairs.map(person => (
            <li key={person.image}>
              <div className="team-faculty-portrait">
                <Image src={`/media/team/${person.image}`} alt="" fill sizes="(max-width: 640px) 96px, 160px" />
              </div>
              <div>
                <p className="team-chair-role">{person.role}</p>
                <h3>{person.name}</h3>
                <p>{person.facultyRole}</p>
              </div>
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}

function ResearchPrinciplesClub({ locale }: { locale: Locale }) {
  const copy = teamLeadership[locale];
  return (
    <section className="team-club" id="team-club" tabIndex={-1} aria-labelledby="team-club-title" data-header-section="dark">
      <Container>
        <div className="team-club-story">
          <div className="team-club-heading">
            <Image src="/media/team/research-principles-club-v1.jpg" width={379} height={379} sizes="104px" alt="" />
            <h2 id="team-club-title">{copy.club}</h2>
          </div>
          <p>{copy.about}</p>
          <p>{copy.initiatives}</p>
          {clubAccount && (
            <a className="editorial-action" href={clubAccount} target="_blank" rel="noopener noreferrer">
              {copy.follow}
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M5 19 19 5M6 5h13v13" stroke="currentColor" strokeWidth="1.7" />
              </svg>
            </a>
          )}
        </div>
        <figure>
          <Image src="/media/team/research-summer-school-2026-v1.jpg" width={2048} height={1365} sizes="(max-width: 900px) 94vw, 46vw" alt="" />
          <figcaption>{copy.photo}</figcaption>
        </figure>
        <dl className="team-club-leadership">
          <div><dt>{copy.supervisorRole}</dt><dd>{copy.supervisor}</dd></div>
          <div><dt>{copy.leadersRole}</dt><dd>{copy.leaders}</dd></div>
        </dl>
      </Container>
    </section>
  );
}

export function TeamLeadership({ locale }: { locale: Locale }) {
  return (
    <>
      <UniversityIntro locale={locale} />
      <FacultyChairs locale={locale} />
      <ResearchPrinciplesClub locale={locale} />
    </>
  );
}
