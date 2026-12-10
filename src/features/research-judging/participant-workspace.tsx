"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { formatWindowInstant } from "@/features/submissions/window-copy";
import type { Locale } from "@/lib/i18n";
import { awardCopy } from "./award-copy";
import { participantMaterialsEndpoint, useResearchMaterials } from "./materials-client";
import { materialCopy } from "./materials-copy";
import { decodeWinnerSupervisor, type ResearchParticipantEntry, type ResearchParticipantResponse, type WinnerSupervisor } from "./participant-contracts";
import { researchParticipantCopy } from "./participant-copy";
import { ParticipantMaterials } from "./participant-materials";
import { presenterCopy } from "./presenter-copy";
import type { PresenterReply, PresenterResponse } from "./presenter-response";
import { scheduleCopy } from "./schedule-copy";
import { PresentationScheduleDetails } from "./schedule-details";
import "./participant.css";

type ParticipantMutation =
  | { action: "supervisor"; awardId: string; details: WinnerSupervisor }
  | { action: "presenter_rsvp"; allocationId: string; response: PresenterReply };

export function ResearchParticipantWorkspace({ locale, initial, allowMaterials = false }: { locale: Locale; initial?: ResearchParticipantResponse; allowMaterials?: boolean }) {
  const copy = researchParticipantCopy[locale], [result, setResult] = useState<ResearchParticipantResponse>(initial ?? { state: "denied" });
  const [pending, setPending] = useState(false), [message, setMessage] = useState("");
  const { data: materials, entries: materialEntries, refresh: refreshMaterials } = useResearchMaterials(participantMaterialsEndpoint,
    allowMaterials && result.state === "ready" && result.entries.length > 0);
  const mounted = useRef(true), busy = useRef(false), operation = useRef<{ payload: string; id: string } | null>(null);
  const generation = useRef(0);
  const checkedDeadlines = useRef(new Set<number>());
  const refresh = useCallback(async () => {
    if (busy.current) return;
    const request = ++generation.current;
    try {
      const response = await fetch("/api/research-event?locale=" + locale, { credentials: "same-origin", cache: "no-store" });
      const next = await response.json() as ResearchParticipantResponse;
      if (mounted.current && request === generation.current) setResult(next);
    } catch { if (mounted.current && request === generation.current) setMessage(copy.unavailable); }
  }, [copy.unavailable, locale]);
  useEffect(() => { mounted.current = true; if (!initial || initial.state === "denied") queueMicrotask(() => { if (mounted.current) void refresh(); }); return () => { mounted.current = false; }; }, [initial, refresh]);

  useEffect(() => {
    if (pending || result.state !== "ready") return;
    const deadline = result.entries.reduce((earliest, { presenterResponse }) => {
      if (presenterResponse?.state !== "pending" || !presenterResponse.deadline) return earliest;
      const ends = Date.parse(presenterResponse.deadline);
      return checkedDeadlines.current.has(ends) ? earliest : Math.min(earliest, ends);
    }, Number.POSITIVE_INFINITY);
    if (!Number.isFinite(deadline)) return;
    let timer: ReturnType<typeof setTimeout>;
    function scheduleRefresh() {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        if (busy.current) return;
        checkedDeadlines.current.add(deadline);
        void refresh();
      } else timer = setTimeout(scheduleRefresh, Math.min(remaining + 500, 2147483647));
    }
    scheduleRefresh();
    return () => clearTimeout(timer);
  }, [pending, refresh, result]);

  async function mutate(payload: ParticipantMutation) {
    if (busy.current || result.state !== "ready") return;
    const isRsvp = payload.action === "presenter_rsvp";
    const responseCopy = isRsvp ? presenterCopy[locale] : copy;
    generation.current++;
    busy.current = true; setPending(true); setMessage("");
    const fingerprint = JSON.stringify(payload);
    if (operation.current?.payload !== fingerprint) operation.current = { payload: fingerprint, id: crypto.randomUUID() };
    try {
      const response = await fetch("/api/research-event?locale=" + locale, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, operationId: operation.current.id, formToken: result.formToken }) });
      const next = await response.json() as ResearchParticipantResponse;
      if (!mounted.current) return;
      if (next.state === "ready") {
        setResult(next);
        if (next.outcome === "saved") { setMessage(responseCopy.saved); operation.current = null; }
        else setMessage(next.outcome === "conflict" ? responseCopy.conflict : next.outcome === "expired" ? presenterCopy[locale].expired : next.outcome === "locked" ? responseCopy.locked : responseCopy.invalid);
      } else setMessage(next.state === "limited" ? copy.limited : next.state === "area-not-ready" ? copy.notReady : next.state === "closed" ? copy.closed : next.state === "invalid_input" ? responseCopy.invalid : copy.unavailable);
    } catch { if (mounted.current) setMessage(copy.unavailable); }
    finally { busy.current = false; if (mounted.current) setPending(false); }
  }
  async function save(awardId: string, details: WinnerSupervisor) {
    if (busy.current || result.state !== "ready") return;
    if (!decodeWinnerSupervisor(details) || !details.confirmed) { setMessage(copy.invalid); return; }
    await mutate({ action: "supervisor", awardId, details });
  }
  return <section className="research-participant" data-testid="research-participant" aria-labelledby="research-participant-heading" dir={locale === "ar" ? "rtl" : "ltr"}>
    <h2 id="research-participant-heading">{copy.title}</h2>
    <p role="status" aria-live="polite">{message}</p>
    {result.state !== "ready" ? <div className="participant-account-card"><p role="status">{result.state === "closed" ? copy.closed : result.state === "denied" ? copy.denied : result.state === "area-not-ready" ? copy.notReady : copy.unavailable}</p>
      {result.state === "denied" ? <ButtonLink href={`/${locale}/sign-in`}>{locale === "ar" ? "تسجيل الدخول" : "Sign in"}</ButtonLink> : null}
    </div> : result.entries.length ? <div className="research-participant-list">{result.entries.map((entry) => {
      const materialEntry = materials ? materialEntries.get(entry.id) : undefined;
      return <article key={entry.id} className="participant-account-card">
      <h3 lang="en" dir="ltr">{entry.title}</h3>{entry.reference ? <p><bdi>{entry.reference}</bdi></p> : null}
      {entry.presentationFormat ? <dl className="participant-account-profile"><div><dt>{copy.format}</dt><dd>{copy[entry.presentationFormat]}</dd></div></dl> : <p>{copy.unpublished}</p>}
      {entry.presentationFormat && entry.presentationSchedule !== undefined ? <ParticipantSchedule locale={locale} entry={entry} /> : null}
      {entry.presentationFormat && entry.presenterResponse && entry.presenterResponse.state !== "not_open" ? <PresenterRsvp key={entry.presenterResponse.allocationId} locale={locale} request={entry.presenterResponse} pending={pending} onSave={(allocationId, response) => mutate({ action: "presenter_rsvp", allocationId, response })} /> : null}
      {materials && materialEntry ? <ParticipantMaterials locale={locale} entry={materialEntry} formToken={materials.formToken} uploadsEnabled={materials.uploadsEnabled} refresh={refreshMaterials} /> : null}
      {entry.award ? <dl className="participant-account-profile" data-testid="research-published-award">
        <div><dt>{copy.award}</dt><dd><bdi>{entry.award.label}</bdi></dd></div>
        {entry.award.publishedAt ? <div><dt>{awardCopy[locale].publishedAt}</dt><dd><time dateTime={entry.award.publishedAt}>{formatWindowInstant(entry.award.publishedAt, locale)}</time></dd></div> : null}
      </dl> : null}
      {entry.supervisorRequest ? <SupervisorForm key={entry.supervisorRequest.awardId + JSON.stringify(entry.supervisorRequest.details)} locale={locale} entry={entry} pending={pending} onSave={save} /> : null}
      </article>;
    })}</div> : <p>{copy.empty}</p>}
    <div className="participant-account-actions">
      <Button variant="secondary" disabled={pending} onClick={() => void refresh()}>{copy.refresh}</Button>
      {!allowMaterials && result.state === "ready" && result.entries.length ? <ButtonLink href={`/${locale}/my-msrc/research`} variant="secondary">{materialCopy[locale].accountLink}</ButtonLink> : null}
    </div>
  </section>;
}

function ParticipantSchedule({ locale, entry }: { locale: Locale; entry: ResearchParticipantEntry }) {
  const copy = scheduleCopy[locale];
  const schedule = entry.presentationSchedule;
  const headingId = `participant-schedule-${entry.id}`;
  return (
    <section className="research-presentation-schedule" data-testid="presentation-schedule" aria-labelledby={headingId}>
      <h4 id={headingId}>{copy.schedule}</h4>
      {schedule ? (
        <dl className="participant-account-profile">
          <PresentationScheduleDetails locale={locale} title={locale === "ar" ? schedule.titleAr : schedule.titleEn}
            room={locale === "ar" ? schedule.roomAr : schedule.roomEn} start={schedule.startsAt} end={schedule.endsAt} />
        </dl>
      ) : <p>{copy.pending}</p>}
    </section>
  );
}

function PresenterRsvp({ locale, request, pending, onSave }: {
  locale: Locale;
  request: PresenterResponse;
  pending: boolean;
  onSave: (allocationId: string, response: PresenterReply) => Promise<void>;
}) {
  const copy = presenterCopy[locale];
  const [choice, setChoice] = useState<PresenterReply | null>(null);
  const headingId = `presenter-response-${request.allocationId}`;
  const hintId = `${headingId}-hint`;
  return (
    <section className="research-presenter-response" data-testid="presenter-rsvp" aria-labelledby={headingId}>
      <h4 id={headingId}>{copy.heading}</h4>
      <p className="research-presenter-state" aria-live="polite">{copy.states[request.state]}</p>
      <dl className="participant-account-profile">
        {request.deadline ? <div><dt>{copy.respondBy}</dt><dd><time dateTime={request.deadline}>{formatWindowInstant(request.deadline, locale)}</time></dd></div> : null}
        {request.respondedAt ? <div><dt>{copy.recorded}</dt><dd><time dateTime={request.respondedAt}>{formatWindowInstant(request.respondedAt, locale)}</time></dd></div> : null}
      </dl>
      {request.state === "pending" ? (
        <form onSubmit={(event) => { event.preventDefault(); if (choice) void onSave(request.allocationId, choice); }}>
          <fieldset className="participant-account-fields" aria-describedby={hintId} disabled={pending}>
            <legend>{copy.choice}</legend>
            {(["confirm", "decline"] as const).map((response) => (
              <label className="choice-label" key={response}>
                <input className="choice-input" type="radio" name={`choice-${request.allocationId}`} value={response} checked={choice === response} required onChange={() => setChoice(response)} />
                <span>{copy[response]}</span>
              </label>
            ))}
          </fieldset>
          <p id={hintId}>{copy.finalChoice}</p>
          <div className="participant-account-actions"><Button type="submit" disabled={pending || !choice}>{copy.save}</Button></div>
        </form>
      ) : null}
    </section>
  );
}

function SupervisorForm({ locale, entry, pending, onSave }: { locale: Locale; entry: ResearchParticipantEntry; pending: boolean; onSave: (awardId: string, details: WinnerSupervisor) => Promise<void> }) {
  const copy = researchParticipantCopy[locale], request = entry.supervisorRequest!;
  const award = awardCopy[locale];
  const [details, setDetails] = useState<WinnerSupervisor>(request.details ?? { name: "", affiliation: "", email: "", confirmed: false });
  const locked = request.editable === false;
  const saved = request.details?.confirmed ? request.details : null;
  const headingId = `research-supervisor-${request.awardId}`;
  return <section className="research-supervisor-form" aria-labelledby={headingId}>
    <h4 id={headingId}>{copy.supervisor}</h4>
    {!locked ? <p>{copy.supervisorNote}</p> : null}
    <p className="research-supervisor-evidence" dir="auto">{request.evidence}</p>
    <dl className="participant-account-profile"><div><dt>{award.responseDeadline}</dt><dd><time dateTime={request.deadline}>{formatWindowInstant(request.deadline, locale)}</time></dd></div></dl>
    {saved ? <section className="research-supervisor-receipt" data-testid="research-supervisor-receipt">
      <h5>{award.supervisorReceipt}</h5>
      <p>{award.supervisorReceiptNote}</p>
      {locked ? <dl className="participant-account-profile">
        <div><dt>{copy.name}</dt><dd><bdi>{saved.name}</bdi></dd></div>
        <div><dt>{copy.affiliation}</dt><dd><bdi>{saved.affiliation}</bdi></dd></div>
        <div><dt>{copy.email}</dt><dd><bdi dir="ltr">{saved.email}</bdi></dd></div>
      </dl> : null}
    </section> : null}
    {locked ? <p>{award.supervisorClosed}</p> : (
      <form aria-labelledby={headingId} onSubmit={(event) => { event.preventDefault(); void onSave(request.awardId, details); }}>
        <fieldset className="participant-account-fields" disabled={pending}>
          <legend className="sr-only">{copy.supervisor}</legend>
          <label className="field-label">{copy.name}<input className="field-input" required maxLength={500} value={details.name} onChange={(event) => setDetails({ ...details, name: event.target.value })} /></label>
          <label className="field-label">{copy.affiliation}<input className="field-input" required maxLength={500} value={details.affiliation} onChange={(event) => setDetails({ ...details, affiliation: event.target.value })} /></label>
          <label className="field-label">{copy.email}<input className="field-input" type="email" dir="ltr" required maxLength={254} value={details.email} onChange={(event) => setDetails({ ...details, email: event.target.value })} /></label>
          <label className="choice-label"><input className="choice-input" type="checkbox" required checked={details.confirmed} onChange={(event) => setDetails({ ...details, confirmed: event.target.checked })} /><span>{copy.confirmation}</span></label>
        </fieldset>
        <div className="participant-account-actions"><Button type="submit" disabled={pending}>{copy.submit}</Button></div>
      </form>
    )}
  </section>;
}
