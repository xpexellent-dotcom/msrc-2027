"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { riyadhToUtc, utcToRiyadh } from "@/features/submissions/submission-window";
import { formatWindowInstant } from "@/features/submissions/window-copy";
import type { Locale } from "@/lib/i18n";
import { presentationSessionCapacityLimit, presentationSessionLabelFields, presentationSessionLabelLimit, type PresentationFormat, type PresentationSession } from "./presentation-schedule";
import { scheduleCopy } from "./schedule-copy";
import { PresentationScheduleDetails } from "./schedule-details";
import type { ResearchEntry } from "./staff-contract";
import { researchStaffCopy } from "./staff-copy";

type Action = (action: string, payload: Record<string, unknown>) => Promise<void>;
type AllocationTarget = { id: string; format: PresentationFormat };

const sessionTitle = (session: Pick<PresentationSession, "titleEn" | "titleAr">, locale: Locale) => locale === "ar" ? session.titleAr : session.titleEn;
const sessionRoom = (session: Pick<PresentationSession, "roomEn" | "roomAr">, locale: Locale) => locale === "ar" ? session.roomAr : session.roomEn;

function PresentationSessionForm({ locale, session, busy, act }: { locale: Locale; session?: PresentationSession; busy: boolean; act: Action }) {
  const copy = scheduleCopy[locale];
  const labels = researchStaffCopy[locale];
  const [invalidTimes, setInvalidTimes] = useState(false);
  const headingId = session ? `session-edit-${session.id}` : "session-create";
  const formLabel = session ? copy.edit : copy.create;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    const startsAt = riyadhToUtc(value("startsAt"));
    const endsAt = riyadhToUtc(value("endsAt"));
    if (!startsAt || !endsAt || Date.parse(endsAt) <= Date.parse(startsAt)) {
      setInvalidTimes(true);
      return;
    }
    setInvalidTimes(false);
    void act("save_presentation_session", {
      ...(session ? { sessionId: session.id, expectedVersion: session.version } : {}),
      format: value("format"), titleEn: value("titleEn"), titleAr: value("titleAr"),
      roomEn: value("roomEn"), roomAr: value("roomAr"), startsAt, endsAt, capacity: Number(value("capacity")),
    });
  }

  return (
    <form aria-label={formLabel} onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend className={session ? "sr-only" : undefined}>{formLabel}</legend>
        <div className="research-session-fields">
          <label className="field field-label">
            {labels.format}
            <select name="format" className="field-input" defaultValue={session?.format ?? ""} required>
              <option value="" disabled>{labels.unset}</option>
              <option value="oral">{labels.oral}</option>
              <option value="poster">{labels.poster}</option>
            </select>
          </label>
          <label className="field field-label">
            {copy.capacity}
            <input name="capacity" className="field-input" type="number" min={1} max={presentationSessionCapacityLimit} step={1} inputMode="numeric" defaultValue={session?.capacity} required />
          </label>
          {presentationSessionLabelFields.map((field) => (
            <label key={field} className="field field-label">
              {copy[field]}
              <input name={field} className="field-input" dir={field.endsWith("Ar") ? "rtl" : "ltr"} lang={field.endsWith("Ar") ? "ar" : "en"} defaultValue={session?.[field]} maxLength={presentationSessionLabelLimit} required />
            </label>
          ))}
        </div>
        <p id={`${headingId}-timezone`}>{copy.timeZone}</p>
        <div className="research-session-fields">
          {(["startsAt", "endsAt"] as const).map((field) => (
            <label key={field} className="field field-label">
              {copy[field === "startsAt" ? "start" : "end"]}
              <input name={field} className="field-input" type="datetime-local" dir="ltr" defaultValue={utcToRiyadh(session?.[field] ?? null)} required
                aria-describedby={invalidTimes ? `${headingId}-timezone ${headingId}-time-error` : `${headingId}-timezone`}
                aria-invalid={invalidTimes || undefined} onChange={() => setInvalidTimes(false)} />
            </label>
          ))}
        </div>
        {invalidTimes ? <p id={`${headingId}-time-error`} role="alert">{copy.invalidTimes}</p> : null}
        <Button type="submit" size="small">{session ? copy.save : copy.create}</Button>
      </fieldset>
    </form>
  );
}

export function PresentationSessionsPanel({ locale, sessions, canEdit, busy, act }: {
  locale: Locale;
  sessions: readonly PresentationSession[];
  canEdit: boolean;
  busy: boolean;
  act: Action;
}) {
  const copy = scheduleCopy[locale];
  const labels = researchStaffCopy[locale];
  const number = new Intl.NumberFormat(locale === "ar" ? "ar-SA" : "en-GB");
  return (
    <section className="staff-panel research-sessions" data-testid="presentation-sessions" aria-labelledby="research-sessions-heading">
      <h2 id="research-sessions-heading">{copy.sessions}</h2>
      {sessions.length ? (
        <div className="research-session-list">
          {sessions.map((session) => (
            <article key={session.id} className="research-session-card" data-testid="presentation-session">
              <h3><bdi>{sessionTitle(session, locale)}</bdi></h3>
              <dl className="research-session-details">
                <div><dt>{labels.format}</dt><dd>{labels[session.format]}</dd></div>
                <PresentationScheduleDetails locale={locale} room={sessionRoom(session, locale)} start={session.startsAt} end={session.endsAt} />
                <div><dt>{copy.capacity}</dt><dd>{number.format(session.capacity)}</dd></div>
                <div><dt>{copy.used}</dt><dd>{number.format(session.publishedCount)}</dd></div>
                <div><dt>{copy.available}</dt><dd>{number.format(session.capacity - session.publishedCount)}</dd></div>
              </dl>
              {canEdit && session.publishedCount === 0 ? (
                <details>
                  <summary>{copy.edit}</summary>
                  <PresentationSessionForm key={session.version} locale={locale} session={session} busy={busy} act={act} />
                </details>
              ) : null}
            </article>
          ))}
        </div>
      ) : <p>{copy.empty}</p>}
      {canEdit ? <PresentationSessionForm key={sessions.length} locale={locale} busy={busy} act={act} /> : null}
    </section>
  );
}

export function AllocationScheduleTools({ locale, entry, sessions, canEdit, busy, act }: {
  locale: Locale;
  entry: ResearchEntry;
  sessions: readonly PresentationSession[];
  canEdit: boolean;
  busy: boolean;
  act: Action;
}) {
  const copy = scheduleCopy[locale];
  const labels = researchStaffCopy[locale];
  const latest = entry.allocation;
  const active = entry.publishedAllocation;
  const targets = latest && active && latest.id !== active.id ? [latest, active] : latest ? [latest] : [];
  const draft = entry.presentationSchedule?.draft;
  const published = entry.presentationSchedule?.published;
  const draftTarget = draft && targets.find((target) => target.id === draft.allocationId);
  const draftSession = draft && sessions.find((session) => session.id === draft.sessionId);
  const stale = draft && (!draftTarget || !draftSession || draftSession.version !== draft.sessionVersion || draftSession.format !== draftTarget.format);
  const initialTarget = draftTarget ?? latest;
  const headingId = `presentation-schedule-${entry.id}`;
  const base = { submissionId: entry.id, expectedVersion: entry.version };

  return (
    <section className="research-allocation-schedule" aria-labelledby={headingId}>
      <h3 id={headingId}>{copy.schedule}</h3>
      {published ? <div>
        <h4>{copy.published}</h4>
        <dl className="research-session-details"><PresentationScheduleDetails locale={locale}
          title={sessionTitle(published, locale)} room={sessionRoom(published, locale)} start={published.startsAt} end={published.endsAt} /></dl>
      </div> : null}
      {draft ? <div>
        <h4>{copy.draft}</h4>
        {targets.length > 1 && draftTarget ? <p>{draftTarget.id === active?.id ? copy.currentAllocation : copy.draftAllocation} · {labels[draftTarget.format]}</p> : null}
        {stale ? <p>{copy.stale}</p> : draftSession ? <dl className="research-session-details"><PresentationScheduleDetails locale={locale}
          title={sessionTitle(draftSession, locale)} room={sessionRoom(draftSession, locale)} start={draftSession.startsAt} end={draftSession.endsAt} /></dl> : null}
        {canEdit && draftTarget && !stale ? <Button size="small" disabled={busy} onClick={() => {
          void act("publish_presentation_slot", { ...base, allocationId: draftTarget.id, scheduleId: draft.id });
        }}>{copy.publish}</Button> : null}
      </div> : null}
      {canEdit && initialTarget ? <ScheduleChooser key={`${latest?.id}-${active?.id}-${draft?.id}`} locale={locale} targets={targets}
        initialTarget={initialTarget} activeId={active?.id} draft={draft} hintId={`${headingId}-hint`} sessions={sessions} busy={busy}
        onPrepare={(allocationId, session) => act("prepare_presentation_slot", { ...base, allocationId, sessionId: session.id, sessionVersion: session.version })} /> : null}
    </section>
  );
}

function ScheduleChooser({ locale, targets, initialTarget, activeId, draft, hintId, sessions, busy, onPrepare }: {
  locale: Locale;
  targets: readonly AllocationTarget[];
  initialTarget: AllocationTarget;
  activeId?: string;
  draft: NonNullable<ResearchEntry["presentationSchedule"]>["draft"] | undefined;
  hintId: string;
  sessions: readonly PresentationSession[];
  busy: boolean;
  onPrepare: (allocationId: string, session: PresentationSession) => Promise<void>;
}) {
  const copy = scheduleCopy[locale];
  const labels = researchStaffCopy[locale];
  const [targetId, setTargetId] = useState(initialTarget.id);
  const target = targets.find(({ id }) => id === targetId) ?? initialTarget;
  const candidates = sessions.filter((session) => session.format === target.format);
  const defaultSession = draft?.allocationId === target.id && candidates.some((session) => session.id === draft.sessionId) ? draft.sessionId : "";
  if (targets.length === 1 && !candidates.length) return <p>{copy.noMatching}</p>;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = new FormData(event.currentTarget).get("sessionId");
    const session = candidates.find((candidate) => candidate.id === id);
    if (session) void onPrepare(target.id, session);
  }

  return (
    <form aria-label={copy.prepare} onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend className="sr-only">{copy.prepare}</legend>
        {targets.length > 1 ? (
          <label className="field field-label">
            {copy.allocationTarget}
            <select className="field-input" value={target.id} onChange={(event) => setTargetId(event.target.value)}>
              {targets.map((item) => <option key={item.id} value={item.id}>
                {item.id === activeId ? copy.currentAllocation : copy.draftAllocation} · {labels[item.format]}
              </option>)}
            </select>
          </label>
        ) : null}
        {candidates.length ? <>
          <p id={hintId}>{copy.chooseHint}</p>
          <label className="field field-label">
            {copy.choose}
            <select key={target.id} name="sessionId" className="field-input" defaultValue={defaultSession} aria-describedby={hintId} required>
              <option value="" disabled>{labels.unset}</option>
              {candidates.map((session) => <option key={session.id} value={session.id}>
                {sessionTitle(session, locale)} · {formatWindowInstant(session.startsAt, locale)}{session.publishedCount >= session.capacity ? ` · ${copy.fullLabel}` : ""}
              </option>)}
            </select>
          </label>
          <Button type="submit" size="small">{copy.prepare}</Button>
        </> : <p>{copy.noMatching}</p>}
      </fieldset>
    </form>
  );
}
