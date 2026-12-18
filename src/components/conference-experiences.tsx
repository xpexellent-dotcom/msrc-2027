"use client";

import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { RegistrationStepTracker } from "@/components/registration-step-tracker";
import { useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { Link } from "@/components/ui/link";
import { StatusBadge } from "@/components/ui/status-badge";
import { ResearchVisual } from "@/components/research-visual";
import { FlowLines } from "@/components/brand/flow-lines";
import { BrandIcon, type BrandIconName } from "@/components/brand/brand-icon";
import { HorizontalRail } from "@/components/horizontal-rail";
import { PortraitPlaceholder } from "@/components/portrait-placeholder";
import { ConferenceDayLinks } from "@/components/conference-day-links";
import { MediaImage } from "@/components/media-image";
import { AmbientArtwork } from "@/components/ambient-artwork";
import { datesVenueCopy } from "@/content/dates-venue";
import { awardsCopy } from "@/content/awards";
import { sparkName } from "@/content/competition-brands";
import { participationBenefitIcons, participationPathDescriptions } from "@/content/participation-copy";
import { BenefitArtwork } from "@/components/benefit-artwork";
import { JourneyArtwork, type JourneyArtworkMotif } from "@/components/journey-artwork";
import { HackathonHeartbeat, HackathonTechArt } from "@/components/hackathon-tech-art";
import { RegistrationOpeningNotice } from "@/components/registration-opening-notice";
import { abstractDates } from "@/content/abstract-dates";
import { formatRegistrationOpeningDate } from "@/content/registration-opening";
import { usePublicWorkshopCatalogue } from "@/features/workshops/public-catalogue";
import type { PublicHackathonTracks } from "@/features/competitions/public-tracks.server";
import {
  experienceCopy, filterMedia, filterSessions, participationPaths, published,
  type ProgrammeDay, type ExperiencePageId, type MediaEditionFilter, type PublicMedia, type PublicSession, type PublicSpeaker, type PublicWorkshop,
} from "@/content/conference-experiences";
import { ProgramBookingsLink } from "@/features/program/bookings-link";
import { formatProgramTime, groupProgramSlots } from "@/features/program/schedule";
import { conferenceConfig } from "@/config/conference";
import { formatIndex, formatMinutes, formatResultCount, type Locale } from "@/lib/i18n";

export type CatalogueQuery = { q?: string; day?: string; category?: string; room?: string; edition?: string; kind?: string };

// Keep native controls inert until the client commits hydration. An early change
// must not write history before the router can reflect it in useSearchParams.
const subscribeHydration = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

function queryDay(value?: string): "all" | ProgrammeDay {
  return value === "day1" || value === "day2" ? value : value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00+03:00`)) ? value as ProgrammeDay : "all";
}
function programmeDayLabel(day: ProgrammeDay, locale: Locale, short = false) {
  const copy = experienceCopy[locale];
  if (day === "day1" || day === "day2") return short ? copy[day === "day1" ? "day1Short" : "day2Short"] : copy[day];
  return formatRegistrationOpeningDate(`${day}T00:00:00+03:00`, locale, false);
}
function queryEdition(value?: string): MediaEditionFilter {
  return value && /^(19\d{2}|20\d{2}|21\d{2}|2200)$/.test(value) ? value as MediaEditionFilter : "all";
}
// Writes only the filters that changed, onto the current address. The rendered values lag the
// address until React re-renders, so writing them all let a second quick change put back a
// stale value (choosing an edition and then a kind dropped the edition).
function updateAddress(filters: Record<string, string | undefined>) {
  const address = new URL(window.location.href);
  for (const [key, value] of Object.entries(filters)) {
    if (value === "all" || !value) address.searchParams.delete(key);
    else address.searchParams.set(key, value);
  }
  window.history.replaceState(null, "", address.href);
}

function Arrow() {
  return <svg className="directional-arrow" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" stroke="currentColor" strokeWidth="1.5" /></svg>;
}

const experiencePhotos: Partial<Record<ExperiencePageId, string>> = {
  participate: "/media/participate/participate-header-v1.jpg",
  program: "programme-panel.jpg",
  registration: "attend-majed-9744.jpg",
  submissions: "share-research-manar-2560.jpg",
  workshops: "learn-doing-manar-2529.jpg",
  hackathon: "build-idea-majed-9846.jpg",
  threeMinuteThesis: "gallery-presentation.jpg",
  speakers: "speakers-rania-9801.jpg",
};

/** ORG-054: the date, edition and venue block appears only on the Participate hub and Attend. */
const showsEventFacts = (page: ExperiencePageId) => page === "participate" || page === "registration";

export function ExperienceIntro({ locale, page, announcement, children }: { locale: Locale; page: ExperiencePageId; announcement?: string; children?: ReactNode }) {
  const copy = experienceCopy[locale];
  const intro = copy.pages[page];
  const photo = experiencePhotos[page];
  const lines = intro.title.split("\n");
  const accentStart = intro.title.lastIndexOf(" ") + 1;
  return <section data-header-section={photo ? "dark" : "light"} className={`experience-intro experience-intro--${page}${photo ? " premium-photo-hero fluid-journey-hero" : ""}`} data-publication-pending={announcement ? true : undefined} aria-labelledby="experience-title">
    {photo ? <div className="premium-hero-image" aria-hidden="true"><Image src={photo.startsWith("/") ? photo : `/media/msrc-demo/${photo}`} alt="" fill sizes="100vw" priority /></div> : null}
    <Container>
      <nav aria-label={copy.breadcrumb} className="experience-breadcrumb"><ol><li><Link href={`/${locale}`}>{copy.home}</Link></li><li><span aria-hidden="true">/</span><span aria-current="page">{page === "hackathon" ? <bdi lang="en" dir="ltr">{sparkName}</bdi> : intro.label}</span></li></ol></nav>
      <div className="experience-intro-grid">
        <div>
          {page === "hackathon" ? <p className="hackathon-hero-label"><span aria-hidden="true" />{locale === "ar" ? "الهاكاثون الطبي" : "MEDICAL HACKATHON"} · <bdi>MSRC 2027</bdi></p> : null}
          <h1 id="experience-title">
            {page === "hackathon" ? (
              <bdi lang="en" dir="ltr">{intro.title.slice(0, accentStart)}<span className="hackathon-title-word">{intro.title.slice(accentStart)}</span></bdi>
            ) : lines.map((line, index) => (
              <span key={line} className={index === lines.length - 1 ? "premium-title-accent" : undefined}>{index > 0 ? <><br />{" "}</> : null}{line}</span>
            ))}
          </h1>
          {announcement ? <p className="experience-publication-status">{announcement}</p> : null}<p className="experience-lead">{intro.lead}</p>{children ? <div className="fluid-journey-hero-actions">{children}</div> : null}
        </div>
        <div className="experience-intro-art">{page === "hackathon" ? <HackathonTechArt /> : page === "program" ? <div className="program-date-panel" role="group" aria-label={conferenceConfig.dates ? datesVenueCopy[locale].datesHeading : conferenceConfig.monthLabel[locale]}><ConferenceDayLinks locale={locale} />{conferenceConfig.dates ? <a className="text-link program-calendar-link" href={`/${locale}/msrc-2027.ics`} download="msrc-2027.ics">{datesVenueCopy[locale].addToCalendar}</a> : null}</div> : showsEventFacts(page) ? <div className="experience-location"><span dir="ltr">MSRC / 2027</span><span>{copy.dates}</span><span>{copy.location}</span></div> : null}</div>
      </div>
    </Container>
    {page === "hackathon" ? <HackathonHeartbeat /> : null}
  </section>;
}

function EmptyCatalogue({ title, body, testId, icon }: { title: string; body: string; testId: string; icon: BrandIconName }) {
  return <div className="experience-empty catalogue-status" data-testid={testId}>
    <BrandIcon className="catalogue-status-icon" name={icon} size={72} />
    <div className="experience-empty-copy"><h2>{title}</h2><p>{body}</p></div>
  </div>;
}

function ExploreBand({ locale, title, href, label }: { locale: Locale; title: string; href: string; label: string }) {
  return <section className="experience-band media-film-invitation" data-header-section="dark"><Container><h2>{title}</h2><ButtonLink variant="gold" href={`/${locale}${href}`}>{label}<Arrow /></ButtonLink></Container></section>;
}

export function ProgrammeExperience({ locale, sessions: approvedSessions, speakers, bookingsEnabled = false }: { locale: Locale; sessions: readonly PublicSession[]; speakers: readonly PublicSpeaker[]; bookingsEnabled?: boolean; initialQuery?: CatalogueQuery }) {
  const copy = experienceCopy[locale];
  const hydrated = useSyncExternalStore(subscribeHydration, clientSnapshot, serverSnapshot);
  const addressQuery = useSearchParams();
  const day = queryDay(addressQuery.get("day") ?? undefined);
  const category = addressQuery.get("category") ?? "all";
  const room = addressQuery.get("room") ?? "all";
  const query = addressQuery.get("q") ?? "";
  const confirmed = published(approvedSessions);
  const days: ProgrammeDay[] = ["day1", "day2", ...[...new Set(confirmed.map((session) => session.day).filter((value) => value !== "day1" && value !== "day2"))].sort()];
  const categories = [...new Map(confirmed.map((session) => [session.category.id, session.category])).values()];
  const rooms = [...new Set(confirmed.flatMap((session) => session.room ? [session.room] : []))];
  const sessions = filterSessions(approvedSessions, { day, category, room, query });
  const hasActiveFilters = query.trim() !== "" || category !== "all" || room !== "all" || day !== "all";
  const filtering = confirmed.length > 0 && hasActiveFilters;

  function change(values: Partial<{ day: "all" | ProgrammeDay; category: string; room: string; q: string }>) {
    if (!hydrated) return;
    updateAddress(values);
  }
  function clearHref() {
    const params = new URLSearchParams(addressQuery.toString());
    for (const key of ["day", "category", "room", "q"]) params.delete(key);
    const query = params.toString();
    return `/${locale}/program${query ? `?${query}` : ""}#programme`;
  }
  function dayHref(value: string) {
    const params = new URLSearchParams(addressQuery.toString());
    if (value === "all") params.delete("day"); else params.set("day", value);
    return `/${locale}/program?${params.toString()}#programme`;
  }

  return <>
    <ExperienceIntro locale={locale} page="program" announcement={confirmed.length === 0 ? copy.programPending : undefined} />
    <section id="programme" data-hydrated={hydrated} tabIndex={-1} className="experience-catalogue programme-catalogue" aria-label={copy.pages.program.label}>
      <Container>
        <div className="catalogue-filter-frame">
          <div className="programme-toolbar"><div className="programme-days" role="group" aria-label={copy.conferenceDays}>
            {(["all", ...days] as const).map((value) => <a data-testid={`program-day-${value}`} key={value} aria-current={day === value ? "true" : undefined} href={dayHref(value)} onClick={(event) => { if (hydrated && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) { event.preventDefault(); change({ day: value }); } }}>{value === "all" ? days.length > 2 ? locale === "ar" ? "جميع الأيام" : "All days" : copy.allDays : programmeDayLabel(value, locale, true)}</a>)}
          </div><p className="experience-timezone"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l2.75 1.75" /></svg>{copy.timezone}</p></div>
          {bookingsEnabled ? <ProgramBookingsLink locale={locale} /> : null}
          <form className="experience-filters" action={`/${locale}/program#programme`} method="get">
            <input type="hidden" name="day" value={day} />
            <label className="experience-search" htmlFor="programme-search">{copy.searchSessions}<span><svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.5" /><path d="m16 16 4 4" stroke="currentColor" strokeWidth="1.5" /></svg><input id="programme-search" data-testid="program-search" name="q" type="search" value={query} onChange={(event) => change({ q: event.target.value })} placeholder={copy.searchSessionsPlaceholder} /></span></label>
            <label htmlFor="programme-category">{copy.category}<select id="programme-category" name="category" data-testid="program-category" value={category} onChange={(event) => change({ category: event.target.value })} disabled={categories.length === 0} aria-describedby={categories.length === 0 ? "programme-filter-note" : undefined}><option value="all">{copy.allFormats}</option>{categories.map((item) => <option value={item.id} key={item.id}>{item.label[locale]}</option>)}</select></label>
            <label htmlFor="programme-room">{copy.room}<select id="programme-room" name="room" data-testid="program-room" value={room} onChange={(event) => change({ room: event.target.value })} disabled={rooms.length === 0} aria-describedby={rooms.length === 0 ? "programme-filter-note" : undefined}><option value="all">{copy.allRooms}</option>{rooms.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
            <Button type="submit">{locale === "ar" ? "تطبيق المرشحات" : "Apply filters"}</Button>
          </form>
          {categories.length === 0 || rooms.length === 0 ? <p id="programme-filter-note" className="experience-filter-note">{copy.filterNote}</p> : null}
        </div>
        <div className={`experience-result-bar${!sessions.length && !hasActiveFilters ? " experience-result-bar--quiet" : ""}`}><p className={!sessions.length ? "sr-only" : undefined} role="status" aria-live="polite">{sessions.length ? formatResultCount(sessions.length, locale) : filtering ? copy.noResults : copy.programPending}</p>{hasActiveFilters ? <a data-testid="program-clear" href={clearHref()} onClick={(event) => { if (hydrated && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) { event.preventDefault(); document.getElementById("programme-search")?.focus(); change({ day: "all", category: "all", room: "all", q: "" }); } }}>{copy.clear}</a> : null}</div>
        {sessions.length ? <div className="programme-results">{days.map((value) => {
          const rows = sessions.filter((session) => session.day === value);
          return rows.length ? <section key={value} aria-labelledby={`programme-${value}-heading`}><h2 id={`programme-${value}-heading`} className="programme-day-heading">{programmeDayLabel(value, locale)}</h2>{groupProgramSlots(rows).map((slot) => <div className="programme-time-slot" data-testid="program-time-slot" key={slot.key} role="group" aria-label={`${sessionClock(slot.sessions[0].startAt, locale)} - ${sessionClock(slot.sessions[0].endAt, locale)}`}><div className="programme-parallel">{slot.sessions.map((session) => <SessionRow locale={locale} session={session} speakers={speakers} key={session.slug} />)}</div></div>)}</section> : null;
        })}</div> : <EmptyCatalogue icon="15-schedule" testId="program-empty" title={filtering ? copy.noResults : copy.programPending} body={filtering ? copy.noResultsBody : copy.programPendingBody} />}
      </Container>
    </section>
  </>;
}

function sessionClock(instant: string | null, locale: Locale) {
  return formatProgramTime(instant, locale);
}
function sessionMinutes(session: PublicSession) {
  if (!session.startAt || !session.endAt) return null;
  const duration = (Date.parse(session.endAt) - Date.parse(session.startAt)) / 60_000;
  return Number.isFinite(duration) && duration > 0 ? duration : null;
}

export function SessionRow({ locale, session, speakers: approvedSpeakers = [] }: { locale: Locale; session: PublicSession; speakers?: readonly PublicSpeaker[] }) {
  const copy = experienceCopy[locale];
  const start = sessionClock(session.startAt, locale);
  const end = sessionClock(session.endAt, locale);
  const duration = sessionMinutes(session);
  const speakers = published(approvedSpeakers).filter((speaker) => session.speakerSlugs.includes(speaker.slug));
  return <article className="conference-session-row">
    <div className="conference-session-time">{start ? <time dateTime={session.startAt!}>{start}{end ? ` – ${end}` : ""}</time> : <span>{copy.timePending}</span>}{duration ? <span>{formatMinutes(duration, locale)}</span> : null}</div>
    <div><p className="conference-session-format">{session.category.label[locale]}{session.room ? <span> · <bdi>{session.room}</bdi></span> : null}</p><h3 lang={session.contentLocale ?? "en"} dir={session.contentLocale === "ar" ? "rtl" : "ltr"}><Link href={`/${locale}/program/${session.slug}`}>{session.title}<Arrow /></Link></h3>{speakers.length ? <p className="conference-session-speakers" dir={session.contentLocale === "ar" ? "rtl" : "ltr"}>{speakers.map((speaker, index) => <span key={speaker.slug}>{index ? " / " : ""}<Link href={`/${locale}/speakers/${speaker.slug}`}>{speaker.name}</Link></span>)}</p> : null}{session.description ? <p lang={session.contentLocale ?? "en"} dir={session.contentLocale === "ar" ? "rtl" : "ltr"}>{session.description}</p> : null}</div>
  </article>;
}

export function SpeakersExperience({ locale, speakers: approvedSpeakers }: { locale: Locale; speakers: readonly PublicSpeaker[] }) {
  const copy = experienceCopy[locale];
  const speakers = published(approvedSpeakers);
  return <><ExperienceIntro locale={locale} page="speakers" /><section className="experience-catalogue fluid-speakers-catalogue fluid-art-surface"><AmbientArtwork variant="people" /><Container>{speakers.length ? <div className="speaker-grid">{speakers.map((speaker) => <SpeakerCard locale={locale} speaker={speaker} key={speaker.slug} />)}</div> : <><EmptyCatalogue icon="11-speakers" testId="speakers-empty" title={copy.speakersPending} body={copy.speakersPendingBody} /><SpeakerPreviewRail locale={locale} /></>}</Container></section></>;
}

/** Anonymous cards until the approved speaker roster is published. */
function SpeakerPreviewRail({ locale }: { locale: Locale }) {
  const copy = locale === "ar" ? {
    label: "المتحدثون في المؤتمر",
    name: "سيُعلن المتحدث لاحقًا",
    description: "ستُضاف السيرة والتخصص بعد الإعلان عن المتحدثين.",
  } : {
    label: "Conference speakers",
    name: "Speaker to be announced",
    description: "Biography and specialty will follow the speaker announcement.",
  };
  return <div className="speaker-page-preview" data-testid="speaker-pending-preview">
    <HorizontalRail locale={locale} label={copy.label}>
      {Array.from({ length: 4 }, (_, index) => <article className="speaker-preview-card" key={index}>
        <div className="speaker-preview-portrait"><PortraitPlaceholder variant={index} /></div>
        <div className="speaker-preview-content"><h3>{copy.name}</h3><p>{copy.description}</p></div>
      </article>)}
    </HorizontalRail>
  </div>;
}

export function SpeakerCard({ locale, speaker, compact = false }: { locale: Locale; speaker: PublicSpeaker; compact?: boolean }) {
  const Heading = compact ? "h3" : "h2";
  const sizes = compact ? "72px" : "(max-width: 600px) 90vw, (max-width: 900px) 45vw, 28vw";
  return <article className="conference-speaker-card">
    <Link className="conference-speaker-card-link" href={`/${locale}/speakers/${speaker.slug}`} aria-label={speaker.name}>
      <div className="conference-speaker-portrait">
        {speaker.portrait
          ? <Image src={speaker.portrait} alt={speaker.portraitAlt[locale]} unoptimized={speaker.portrait.startsWith("https:") || speaker.portrait.startsWith("http:")} style={{ objectPosition: speaker.portraitPosition }} fill sizes={sizes} />
          : <ResearchVisual variant={0} />}
        <FlowLines className="speaker-flow-lines" />
      </div>
      <div className="conference-speaker-copy" lang={speaker.contentLocale ?? "en"} dir={speaker.contentLocale === "ar" ? "rtl" : "ltr"}>
        <Heading>{speaker.name}</Heading>
        <p>{speaker.title}</p>
        <p>{speaker.institution}</p>
      </div>
    </Link>
  </article>;
}

export function MediaExperience({ locale, media, sessions }: { locale: Locale; media: readonly PublicMedia[]; sessions: readonly PublicSession[]; initialQuery?: CatalogueQuery }) {
  const copy = experienceCopy[locale];
  const hydrated = useSyncExternalStore(subscribeHydration, clientSnapshot, serverSnapshot);
  const addressQuery = useSearchParams();
  const query = addressQuery.get("q") ?? "";
  const edition = queryEdition(addressQuery.get("edition") ?? undefined);
  const kind = addressQuery.get("kind") ?? "all";
  const records = filterMedia(media, { query, edition, kind });
  const editions = [...new Set(records.map((record) => record.edition))];
  const editionOptions = [...new Set([2026, 2025, 2024, 2023, 2027, ...media.map((record) => record.edition)])];
  const filtering = query.trim() !== "" || kind !== "all";
  const hasActiveFilters = filtering || edition !== "all";
  function change(values: Partial<{ q: string; edition: MediaEditionFilter; kind: string }>) {
    if (!hydrated) return;
    updateAddress(values);
  }
  function clear() {
    document.getElementById("media-search")?.focus();
    change({ q: "", edition: "all", kind: "all" });
  }
  const editionText = edition === "all" ? copy.mediaPendingBody : copy.selectedMediaPending.replace("{edition}", new Intl.NumberFormat(locale === "ar" ? "ar-SA" : "en-GB", { numberingSystem: locale === "ar" ? "arab" : "latn", useGrouping: false }).format(Number(edition)));
  return <><ExperienceIntro locale={locale} page="media" /><section className="experience-catalogue media-catalogue" data-testid="media-catalogue"><Container>
    <div className="experience-filters catalogue-filter-frame">
      <label className="experience-search" htmlFor="media-search">{copy.searchMedia}<span><svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.5" /><path d="m16 16 4 4" stroke="currentColor" strokeWidth="1.5" /></svg><input id="media-search" data-testid="media-search" type="search" value={query} disabled={!hydrated} placeholder={copy.searchMediaPlaceholder} onChange={(event) => change({ q: event.target.value })} /></span></label>
      <label htmlFor="media-edition">{copy.edition}<select id="media-edition" data-testid="media-edition" value={edition} disabled={!hydrated} onChange={(event) => change({ edition: queryEdition(event.target.value) })}><option value="all">{copy.allEditions}</option>{editionOptions.map((year) => <option value={year} key={year}>MSRC {year}</option>)}</select></label>
      <label htmlFor="media-kind">{copy.mediaKind}<select id="media-kind" data-testid="media-kind" value={kind} disabled={!hydrated} onChange={(event) => change({ kind: event.target.value })}><option value="all">{copy.allMedia}</option><option value="recording">{copy.recordings}</option><option value="highlight">{copy.highlights}</option><option value="photograph">{copy.photographs}</option></select></label>
    </div>
    <div className={`experience-result-bar${!records.length && !hasActiveFilters ? " experience-result-bar--quiet" : ""}`}><p className={!records.length ? "sr-only" : undefined} role="status" aria-live="polite">{records.length ? formatResultCount(records.length, locale) : filtering ? copy.noResults : copy.mediaPending}</p>{hasActiveFilters ? <Button variant="ghost" size="small" data-testid="media-clear" disabled={!hydrated} onClick={clear}>{copy.clear}</Button> : null}</div>
    {records.length ? <div className="conference-media-albums">{editions.map((year) => <section className="conference-media-edition" data-edition={year} aria-labelledby={`media-edition-${year}`} key={year}>
      <h2 id={`media-edition-${year}`}><bdi dir="ltr">MSRC {year}</bdi></h2>
      <div className="conference-media-grid">{records.filter((record) => record.edition === year).map((record) => <MediaCard locale={locale} record={record} session={published(sessions).find((session) => session.slug === record.sessionSlug)} key={record.slug} />)}</div>
    </section>)}</div> : <EmptyCatalogue icon="24-gallery" testId="media-empty" title={filtering ? copy.noResults : copy.mediaPending} body={filtering ? copy.noResultsBody : editionText} />}
    <p className="experience-access-note" data-testid="media-access-note">{copy.accessNote}</p>
  </Container></section><ExploreBand locale={locale} title={copy.previousTitle} href="/#film" label={copy.previousLink} /></>;
}

export function MediaCard({ locale, record, session }: { locale: Locale; record: PublicMedia; session?: PublicSession }) {
  const copy = experienceCopy[locale];
  const isPhoto = record.kind === "photograph" && record.access === "public";
  const title = locale === "ar" && record.titleAr ? record.titleAr : record.title;
  const description = locale === "ar" && record.descriptionAr ? record.descriptionAr : record.description;
  const captionLocale = locale === "ar" && record.titleAr ? "ar" : "en";
  const duration = record.durationSeconds ? record.durationSeconds < 60
    ? new Intl.NumberFormat(locale === "ar" ? "ar-SA" : "en-GB", { style: "unit", unit: "second", unitDisplay: "long", maximumFractionDigits: 0 }).format(Math.max(1, Math.round(record.durationSeconds)))
    : formatMinutes(Math.ceil(record.durationSeconds / 60), locale) : null;
  return <article className="conference-media-card" data-media-kind={record.kind} data-media-slug={record.slug}>
    <div className={`conference-media-player${isPhoto ? " conference-media-player--photo" : ""}`}>
      {record.access === "public" ? record.kind === "photograph" ? <>
        {record.libraryImage && record.width && record.height ? <MediaImage asset={{ ...record.libraryImage, state: "published", publicUrl: record.asset, width: record.width, height: record.height }} locale={locale} sizes="(max-width: 600px) 90vw, 45vw" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} /> : <Image src={record.asset} alt={description} fill style={{ objectPosition: record.objectPosition ?? "50% 50%" }} sizes="(max-width: 600px) 90vw, 45vw" />}
        <span className="conference-media-year" dir="ltr">{record.edition}</span>
      </> : <video controls playsInline preload="none" poster={record.poster ?? undefined} src={record.asset} aria-label={title}>{record.captions?.map((caption, index) => <track key={caption.src} kind="captions" src={caption.src} srcLang={caption.language} label={caption.label} default={index === 0} />)}</video> : <div className="conference-media-unavailable"><ResearchVisual variant={2} /><p>{record.access === "restricted" ? copy.recordingRestricted : copy.recordingPending}</p></div>}
    </div>
    <div className="conference-media-copy">
      <h3 lang={captionLocale} dir={captionLocale === "ar" ? "rtl" : "ltr"}>{title}</h3>
      {!isPhoto ? <p><bdi>MSRC {record.edition}</bdi>{duration ? ` · ${duration}` : ""}</p> : null}
      {record.speakerNames.length ? <p dir="ltr">{record.speakerNames.join(" · ")}</p> : null}
      {record.topic ? <p lang="en" dir="ltr">{record.topic}</p> : null}
      {session && session.publication === "approved" && session.slug === record.sessionSlug && record.edition === 2027 ? <Link href={`/${locale}/program/${session.slug}`}>{copy.sessionDetails}<Arrow /></Link> : null}
    </div>
  </article>;
}

export function ParticipateExperience({ locale }: { locale: Locale }) {
  const copy = experienceCopy[locale];
  const awards = awardsCopy[locale];
  const destinations = [
    ...participationPaths.map((path) => ({
      ...path, label: copy.pages[path.id].label, description: participationPathDescriptions[locale][path.id],
    })),
    { id: "awards", href: "/awards", icon: "14-awards", label: awards.name, description: awards.summary } as const,
  ];
  const options = locale === "ar" ? "استكشف مسارات المشاركة" : "Explore ways to participate";
  return <>
    <ExperienceIntro locale={locale} page="participate" />
    <div className="participation-hub-shortcut">
      <Container><ButtonLink variant="secondary" href="#participation-options">{options}<Arrow /></ButtonLink></Container>
    </div>
    <RegistrationOpeningNotice locale={locale} />
    <section id="participation-options" tabIndex={-1} className="participation-hub" aria-label={copy.pages.participate.label}>
      <Container>
        <div className="participation-paths">
          {destinations.map((path) => (
            <article className={`participation-path participation-path--${path.id}`} key={path.id} id={path.id === "threeMinuteThesis" ? "three-minute-thesis" : path.id} tabIndex={-1}>
              <Link className="participation-path-link" href={`/${locale}${path.href}`}>
                <span className="participation-path-icon" aria-hidden="true"><BrandIcon name={path.icon} size={96} /></span>
                <div className="participation-path-copy">
                  <h2>{path.id === "hackathon" ? <bdi lang="en" dir="ltr">{path.label}</bdi> : path.label}</h2>
                  <p>{path.description}</p>
                </div>
                <Arrow />
              </Link>
            </article>
          ))}
        </div>
      </Container>
    </section>
  </>;
}

export function JourneyExperience({ locale, journey, workshops: approvedWorkshops = [], hackathonTracks }: { locale: Locale; journey: keyof typeof experienceCopy.en.journeys; workshops?: readonly PublicWorkshop[]; hackathonTracks?: PublicHackathonTracks | null }) {
  const copy = experienceCopy[locale];
  const original = copy.journeys[journey];
  const content = journey === "hackathon" && hackathonTracks && original.tracks ? { ...original, tracks: { ...original.tracks, items: original.tracks.items.map((track, index) => { const configured = hackathonTracks[index === 0 ? "translating_research" : "advancing_research"]; return { ...track, title: configured.label[locale], body: configured.description[locale] }; }) } } : original;
  const workshops = published(approvedWorkshops);
  const actions = journeyActionCopy[locale];
  const illustratedBenefits = journey === "registration" || journey === "workshops";
  return <div className={`participation-journey participation-journey--${journey}`}><ExperienceIntro locale={locale} page={journey}>
      {journey !== "registration" ? <ButtonLink variant="gold" href={journey === "workshops" ? "#workshop-catalogue" : "#journey-availability"} aria-describedby={journey === "workshops" ? undefined : "journey-closed-title"}>{actions.primary[journey]}<Arrow /></ButtonLink>
        : <ButtonLink variant="gold" href="#journey-steps" data-testid="registration-steps-jump">{actions.primary.registration}<Arrow /></ButtonLink>}
      <div className="participation-program"><Button disabled data-testid="brochure-unavailable" aria-describedby="brochure-unavailable-note" variant="ghost" size="small">{actions.brochure}</Button><p id="brochure-unavailable-note">{actions.brochurePending}</p></div>
    </ExperienceIntro>
    <section id="journey-availability" tabIndex={-1} className="journey-availability fluid-journey-availability" data-testid="journey-closed" aria-labelledby="journey-closed-title"><Container><div className="journey-availability-dot" aria-hidden="true" /><div><h2 id="journey-closed-title">{content.closed}</h2><p>{content.closedBody}</p></div></Container></section>
    {content.tracks ? <section id="journey-tracks" className="participation-tracks participation-ambient" aria-labelledby="journey-tracks-title"><SideArtwork motif={journey} area="tracks" /><Container><ArtworkHeading motif={journey} area="tracks"><h2 id="journey-tracks-title">{content.tracks.title}</h2></ArtworkHeading><div className="participation-track-list">{content.tracks.items.map((track) => <article className="participation-track" key={track.label}><p className="participation-track-label">{track.label}</p><h3 lang={locale} dir={locale === "ar" ? "rtl" : "ltr"}>{track.title}</h3><p>{track.body}</p></article>)}</div><p className="participation-track-note">{content.tracks.note}</p></Container></section> : null}
    <section id="journey-benefits" className="participation-benefits participation-ambient" aria-labelledby="journey-benefits-title">
      <SideArtwork motif={journey} area="benefits" />
      <Container>
        <ArtworkHeading motif={journey} area="benefits"><h2 id="journey-benefits-title">{content.detailsTitle}</h2></ArtworkHeading>
        <div className={`participation-benefit-list${illustratedBenefits ? " participation-benefit-list--illustrated" : ""}`}>
          {content.details.map((detail, index) => (
            <article className="participation-benefit" key={detail.title}>
              <BenefitArtwork icon={participationBenefitIcons[journey][index] ?? "research"} variant={illustratedBenefits ? "brand" : "line"} size={illustratedBenefits ? 112 : 56} />
              <div>
                <h3>{detail.title}</h3>
                <p>{detail.body}</p>
              </div>
            </article>
          ))}
        </div>
      {content.goodToKnow ? <aside className="participation-good-to-know" aria-labelledby="good-to-know-title"><h3 id="good-to-know-title">{content.goodToKnow.title}</h3><ul>{content.goodToKnow.points.map((point) => <li key={point}>{point}</li>)}</ul></aside> : null}
    </Container></section>
    {journey === "submissions" ? <section className="participation-schedule abstract-timeline" aria-labelledby="abstract-dates-title"><Container><h2 id="abstract-dates-title">{locale === "ar" ? "مواعيد مهمة" : "Important dates"}</h2><ol className="abstract-timeline-list" role="list">{abstractDates.map((item, index) => <li key={item.date} style={{ "--timeline-index": index } as CSSProperties}><span className="abstract-timeline-dot" aria-hidden="true" /><div className="abstract-timeline-card"><time className="participation-schedule-day" dateTime={item.date}>{formatRegistrationOpeningDate(item.date, locale, false)}</time><h3>{item[locale]}</h3></div></li>)}</ol></Container></section> : null}
    {content.schedule ? <section id="journey-schedule" className="participation-schedule" aria-labelledby="journey-schedule-title"><Container><h2 id="journey-schedule-title">{content.schedule.title}</h2><ol className="participation-schedule-list">{content.schedule.items.map((item) => <li key={item.label}><span className="participation-schedule-day">{item.label}</span><h3>{item.title}</h3><p>{item.body}</p></li>)}</ol></Container></section> : null}
    {journey === "workshops" ? <WorkshopRail locale={locale} workshops={workshops} /> : null}
    <section id="journey-steps" className="participation-steps participation-ambient" aria-labelledby="journey-steps-title"><SideArtwork motif={journey} area="steps" /><Container><ArtworkHeading motif={journey} area="steps"><h2 id="journey-steps-title">{content.stepsTitle}</h2></ArtworkHeading>{journey === "registration" ? <RegistrationStepTracker locale={locale} steps={content.steps} />
        : <ol>{content.steps.map((step, index) => <li key={step}><span aria-hidden="true">{formatIndex(index + 1, locale)}</span><p>{step}</p></li>)}</ol>}
    </Container></section>
    <section className="fluid-journey-resources participation-ambient" aria-labelledby="journey-resources-title"><SideArtwork motif={journey} area="resources" /><Container><ArtworkHeading motif={journey} area="resources"><h2 id="journey-resources-title">{actions.resources}</h2></ArtworkHeading><div className="fluid-resource-grid">
      <div className="fluid-resource fluid-resource--pending"><BrandIcon name="27-tickets" /><Button disabled data-testid="ticket-unavailable" aria-describedby="ticket-unavailable-note" variant="secondary">{actions.ticket}</Button><p id="ticket-unavailable-note">{actions.ticketPending}</p></div>
      <Link className="fluid-resource" href={`/${locale}/participate`}><BrandIcon name="13-collaboration" /><span>{copy.otherPaths}</span><Arrow /></Link>
      <Link className="fluid-resource" href={`/${locale}#faq`}><BrandIcon name="25-faq" /><span>{actions.faq}</span><Arrow /></Link>
    </div></Container></section>
  </div>;
}

const journeyActionCopy = {
  en: {
    primary: { registration: "Sign up for MSRC", submissions: "Submit your abstract", workshops: "Explore workshops", hackathon: `Enter ${sparkName}`, threeMinuteThesis: "Enter 3MT" },
    resources: "Your next move.", ticket: "View my ticket", ticketPending: "Tickets will be available after registration opens and your place is confirmed by email.",
    guidelines: "View submission guidelines", requirements: "Review participation requirements", faq: "Frequently asked questions", brochure: "Download the program", brochurePending: "The program brochure will be available once published.",
  },
  ar: {
    primary: { registration: "سجّل في MSRC", submissions: "قدّم ملخصك البحثي", workshops: "استكشف ورش العمل", hackathon: <span>شارك في <bdi lang="en" dir="ltr">{sparkName}</bdi></span>, threeMinuteThesis: "شارك في 3MT" },
    resources: "خطوتك التالية.", ticket: "عرض تذكرتي", ticketPending: "ستتاح التذاكر بعد فتح التسجيل وتأكيد مقعدك عبر البريد الإلكتروني.",
    guidelines: "عرض إرشادات التقديم", requirements: "مراجعة متطلبات المشاركة", faq: "الأسئلة الشائعة", brochure: "تنزيل البرنامج", brochurePending: "سيتاح كتيّب البرنامج بعد نشره.",
  },
} as const;

type ArtworkArea = "tracks" | "benefits" | "rail" | "steps" | "resources";
const journeyOrder = ["registration", "submissions", "workshops", "hackathon", "threeMinuteThesis"] as const;
const areaSeeds: Record<ArtworkArea, number> = { tracks: 3, benefits: 0, rail: 4, steps: 7, resources: 9 };

/** The second grid cell is genuinely empty space, even when Arabic headings wrap. */
function ArtworkHeading({ motif, area, children }: { motif: JourneyArtworkMotif; area: ArtworkArea; children: ReactNode }) {
  return <div className={`participation-heading participation-heading--${area}`}>
    <div className="participation-heading-copy">{children}</div>
    {motif === "hackathon" && (area === "benefits" || area === "resources") ? <div className="hackathon-section-art"><HackathonTechArt variant={area === "benefits" ? "field" : "closing"} /></div> : null}
  </div>;
}

// One large, very faint study per section sits behind the whole section like a
// watermark, alternating sides down the page so the background reads as one theme.
// A few large studies fill the background; smaller decorations would only add noise.
const backdropAreas: readonly ArtworkArea[] = ["benefits", "steps"];
const backdropSides: Record<ArtworkArea, "start" | "end"> = { tracks: "start", benefits: "end", rail: "start", steps: "start", resources: "start" };
function SideArtwork({ motif, area }: { motif: JourneyArtworkMotif; area: ArtworkArea }) {
  if (motif === "hackathon") {
    return null;
  }
  if (!backdropAreas.includes(area)) return null;
  return <div aria-hidden="true" className={`journey-art-backdrop journey-art-backdrop--${backdropSides[area]} journey-art-backdrop--${area}`}>
    <JourneyArtwork motif={motif} variant={areaSeeds[area] + 11 + journeyOrder.indexOf(motif)} />
  </div>;
}

function WorkshopRail({ locale, workshops: initialWorkshops }: { locale: Locale; workshops: readonly PublicWorkshop[] }) {
  const workshops = usePublicWorkshopCatalogue(initialWorkshops);
  const copy = experienceCopy[locale];
  const heading = locale === "ar" ? "اختر مساحةً للتعلّم." : "Find your next skill.";
  return <section id="workshop-catalogue" tabIndex={-1} className="fluid-workshop-section fluid-art-surface participation-ambient" aria-labelledby="workshop-catalogue-title"><SideArtwork motif="workshops" area="rail" /><Container>
    <ArtworkHeading motif="workshops" area="rail"><h2 id="workshop-catalogue-title">{heading}</h2></ArtworkHeading>
    {!workshops.length ? <div data-testid="workshops-empty" className="fluid-workshop-pending"><BrandIcon name="19-workshops" size={96} /><div><h3>{copy.workshopsPending}</h3><p>{copy.workshopsPendingBody}</p></div></div> : null}
    <HorizontalRail locale={locale} label={copy.pages.workshops.label} className="fluid-workshop-rail">
      {workshops.length ? workshops.map((workshop) => <article className="fluid-workshop-card" key={workshop.slug}><WorkshopCardCover /><div className="fluid-workshop-copy"><h3>{workshop.title[locale]}</h3><p>{workshop.description[locale]}</p>
        {workshop.instructor ? <p>{locale === "ar" ? "المدرّب" : "Instructor"}: <bdi>{workshop.instructor}</bdi></p> : null}
        <p>{sessionClock(workshop.startAt, locale) ?? copy.timePending}{workshop.endAt ? " – " + sessionClock(workshop.endAt, locale) : ""}{workshop.room ? ` · ${workshop.room}` : ""}</p>
        {workshop.eligibility ? <p>{workshop.eligibility[locale]}</p> : null}
        {workshop.capacity !== null ? <p>{locale === "ar" ? "السعة" : "Capacity"}: {formatIndex(workshop.capacity, locale)}</p> : null}
        {workshop.remainingSeats !== null ? <p data-testid="workshop-public-remaining">{locale === "ar" ? "المقاعد المتاحة للحجز" : "Bookable seats"}: {formatIndex(workshop.remainingSeats, locale)}</p> : null}
        {workshop.priceLabel ? <p>{workshop.priceLabel[locale]}</p> : null}
        {workshop.bookingDeadline ? <p>{locale === "ar" ? "آخر موعد للحجز" : "Booking deadline"}: {new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory" : "en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(workshop.bookingDeadline))} ({locale === "ar" ? "بتوقيت الرياض" : "Riyadh time"})</p> : null}
        {workshop.transferBufferMinutes !== null && workshop.transferBufferMinutes !== undefined ? <p>{locale === "ar" ? "وقت الانتقال بالدقائق" : "Transfer buffer in minutes"}: {formatIndex(workshop.transferBufferMinutes, locale)}</p> : null}
        {workshop.bookingAvailable ? <ButtonLink href={`/${locale}/my-msrc`} variant="secondary">{locale === "ar" ? "حجوزاتي" : "My Bookings"}</ButtonLink> : <StatusBadge tone="neutral">{copy.closedLabel}</StatusBadge>}
      </div></article>) : Array.from({ length: 3 }, (_, index) => <article className="fluid-workshop-card" key={index}><WorkshopCardCover /><div className="fluid-workshop-copy"><h3>{locale === "ar" ? "سيُعلن عن الورشة لاحقًا" : "Workshop to be announced"}</h3><p>{locale === "ar" ? "سيُضاف الموضوع والمدرب والوقت بعد إعلان دليل الورش." : "Topic, instructor and time will follow the catalogue announcement."}</p><StatusBadge tone="neutral">{copy.closedLabel}</StatusBadge></div></article>)}
    </HorizontalRail>
  </Container></section>;
}

function WorkshopCardCover() {
  return <div className="fluid-workshop-image" aria-hidden="true">
    <FlowLines className="workshop-cover-lines" />
    <BrandIcon name="19-workshops" size={152} />
  </div>;
}

export function SessionDetailExperience({ locale, session, speakers: approvedSpeakers = [], recording }: { locale: Locale; session: PublicSession; speakers?: readonly PublicSpeaker[]; recording?: PublicMedia }) {
  const copy = experienceCopy[locale];
  const speakers = published(approvedSpeakers).filter((speaker) => session.speakerSlugs.includes(speaker.slug));
  const start = sessionClock(session.startAt, locale); const end = sessionClock(session.endAt, locale); const duration = sessionMinutes(session);
  return <><section data-header-section="light" className="experience-detail-intro"><Container><Link className="catalogue-back-link" href={`/${locale}/program`}><Arrow />{copy.pages.program.label}</Link><h1 lang={session.contentLocale ?? "en"} dir={session.contentLocale === "ar" ? "rtl" : "ltr"}>{session.title}</h1><p className="catalogue-detail-meta">{session.category.label[locale]} · {programmeDayLabel(session.day, locale)}</p><dl className="session-detail-facts"><div><dt>{copy.time}</dt><dd>{start ? `${start}${end ? ` – ${end}` : ""}` : copy.timePending}</dd></div>{duration ? <div><dt>{copy.duration}</dt><dd>{formatMinutes(duration, locale)}</dd></div> : null}{session.room ? <div><dt>{copy.room}</dt><dd><bdi>{session.room}</bdi></dd></div> : null}</dl><p className="experience-timezone">{copy.timezone}</p></Container></section><section className="experience-detail-body"><Container narrow><p lang={session.contentLocale ?? "en"} dir={session.contentLocale === "ar" ? "rtl" : "ltr"}>{session.description}</p>{session.objectives.length ? <div><h2>{copy.objectives}</h2><ul lang="en" dir="ltr">{session.objectives.map((objective) => <li key={objective}>{objective}</li>)}</ul></div> : null}{speakers.length ? <div><h2>{copy.pages.speakers.label}</h2><div className="speaker-grid">{speakers.map((speaker) => <SpeakerCard locale={locale} speaker={speaker} key={speaker.slug} />)}</div></div> : null}<div><h2>{copy.recording}</h2>{recording ? <MediaCard locale={locale} record={recording} session={session} /> : <p>{copy.recordingPending}</p>}</div></Container></section></>;
}

export function SpeakerDetailExperience({ locale, speaker, sessions: approvedSessions = [] }: { locale: Locale; speaker: PublicSpeaker; sessions?: readonly PublicSession[] }) {
  const copy = experienceCopy[locale];
  const sessions = published(approvedSessions).filter((session) => session.speakerSlugs.includes(speaker.slug));
  return <><section data-header-section="light" className="experience-detail-intro"><Container><Link className="catalogue-back-link" href={`/${locale}/speakers`}><Arrow />{copy.pages.speakers.label}</Link><div className="speaker-profile-heading"><div><h1 lang={speaker.contentLocale ?? "en"} dir={speaker.contentLocale === "ar" ? "rtl" : "ltr"}>{speaker.name}</h1><p lang={speaker.contentLocale ?? "en"} dir={speaker.contentLocale === "ar" ? "rtl" : "ltr"}>{speaker.title}</p><p lang={speaker.contentLocale ?? "en"} dir={speaker.contentLocale === "ar" ? "rtl" : "ltr"}>{speaker.institution}</p></div><div className="conference-speaker-portrait">{speaker.portrait ? <Image src={speaker.portrait} alt={speaker.portraitAlt[locale]} unoptimized={speaker.portrait.startsWith("https:") || speaker.portrait.startsWith("http:")} style={{ objectPosition: speaker.portraitPosition }} fill sizes="(max-width: 600px) 90vw, 35vw" priority /> : <ResearchVisual variant={0} />}</div></div></Container></section><section className="experience-detail-body"><Container narrow><h2>{copy.biography}</h2><p lang={speaker.contentLocale ?? "en"} dir={speaker.contentLocale === "ar" ? "rtl" : "ltr"}>{speaker.biography}</p>{speaker.professionalLinks.length ? <ul className="speaker-professional-links">{speaker.professionalLinks.map((link) => <li key={link.href}><Link href={link.href} target="_blank" rel="noopener noreferrer">{link.label}<Arrow /></Link></li>)}</ul> : null}<div><h2>{copy.speakerSessions}</h2>{sessions.length ? sessions.map((session) => <SessionRow key={session.slug} locale={locale} session={session} speakers={[speaker]} />) : <p>{copy.programPending}</p>}</div></Container></section></>;
}
