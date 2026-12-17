"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { riyadhToUtc, utcToRiyadh } from "@/features/submissions/submission-window";
import type { Locale } from "@/lib/i18n";
import { sendMaterialAction, staffMaterialsEndpoint } from "./materials-client";
import { materialMaxBytes, type MaterialAreaEntry, type MaterialRequest } from "./materials-contract";
import { materialCopy } from "./materials-copy";
import { MaterialDeliverableDetails, MaterialFiles, MaterialRequestHeader } from "./materials-details";

const megabyte = 1_000_000;
const formatOptions = ["pdf", "pptx", "docx"] as const;
type RequestAction = "prepare_request" | "publish_request";

export function StaffMaterials({ locale, entry, formToken, uploadsEnabled, refresh }: {
  locale: Locale;
  entry: MaterialAreaEntry;
  formToken: string;
  uploadsEnabled: boolean;
  refresh: () => Promise<void>;
}) {
  const copy = materialCopy[locale];
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const operation = useRef<{ fingerprint: string; id: string } | null>(null);
  const headingId = `staff-materials-${entry.submissionId}`;
  const draft = entry.draft;

  async function act(action: RequestAction, details: Record<string, unknown>) {
    if (lock.current || !uploadsEnabled) return;
    lock.current = true;
    setPending(true);
    setMessage("");
    const payload = { submissionId: entry.submissionId, expectedVersion: entry.expectedVersion, allocationId: entry.allocationId, ...details };
    const fingerprint = JSON.stringify([action, payload]);
    if (operation.current?.fingerprint !== fingerprint) operation.current = { fingerprint, id: crypto.randomUUID() };
    try {
      const { state } = await sendMaterialAction(staffMaterialsEndpoint, formToken, action, operation.current.id, payload);
      const changed = ["conflict", "expired", "locked"].includes(state);
      if (state === "prepared" || state === "published" || changed) operation.current = null;
      setMessage(state === "published" ? copy.publishedNotice : state === "prepared" ? copy.saved : changed ? copy.conflict : state === "closed" ? copy.unavailable : copy.requestError);
    } catch {
      setMessage(copy.requestError);
    } finally {
      // A rejected write can also consume the staff form token.
      await refresh();
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <section className="research-materials" data-testid="staff-final-materials" aria-labelledby={headingId}>
      <h3 id={headingId}>{copy.heading}</h3>
      {!uploadsEnabled ? <p>{copy.unavailable}</p> : null}
      <p className="research-material-feedback" role="status">{message}</p>
      {entry.request ? <StaffMaterialRequest locale={locale} request={entry.request} /> : null}
      {draft ? <div>
        <StaffMaterialRequest locale={locale} request={draft} draft />
        {uploadsEnabled ? <Button size="small" disabled={pending} onClick={() => { void act("publish_request", { requestId: draft.id }); }}>{copy.publish}</Button> : null}
      </div> : null}
      {!entry.draft && !entry.request ? <p>{copy.empty}</p> : null}
      {uploadsEnabled ? <PrepareMaterialRequest key={entry.draft?.id ?? entry.request?.id} locale={locale} pending={pending} initial={entry.draft}
        onPrepare={(details) => act("prepare_request", details)} /> : null}
      {entry.request || entry.draft ? <Button size="small" variant="secondary" disabled={pending} onClick={() => { void refresh(); }}>{copy.refresh}</Button> : null}
    </section>
  );
}

function StaffMaterialRequest({ locale, request, draft = false }: { locale: Locale; request: MaterialRequest; draft?: boolean }) {
  const copy = materialCopy[locale];
  return (
    <section className="research-material-request" aria-label={draft ? copy.draft : copy.published}>
      <h4>{draft ? copy.draft : copy.published}</h4>
      <MaterialRequestHeader locale={locale} request={request} showBoth={draft} />
      {request.deliverables.map((deliverable) => (
        <article key={deliverable.key} className="research-material-card" data-testid="material-request">
          <h5><bdi>{locale === "ar" ? deliverable.labelAr : deliverable.labelEn}</bdi></h5>
          {draft ? <p lang={locale === "ar" ? "en" : "ar"} dir={locale === "ar" ? "ltr" : "rtl"}><bdi>{locale === "ar" ? deliverable.labelEn : deliverable.labelAr}</bdi></p> : null}
          <MaterialDeliverableDetails locale={locale} deliverable={deliverable} />
          {!draft ? <MaterialFiles locale={locale} deliverable={deliverable} endpoint={staffMaterialsEndpoint} /> : null}
        </article>
      ))}
    </section>
  );
}

function PrepareMaterialRequest({ locale, initial, pending, onPrepare }: {
  locale: Locale;
  initial?: MaterialRequest | null;
  pending: boolean;
  onPrepare: (details: Record<string, unknown>) => Promise<void>;
}) {
  const copy = materialCopy[locale];
  const [keys, setKeys] = useState(() => initial?.deliverables.map(({ key }) => key) ?? ["file-1"]);
  const [message, setMessage] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? "").trim();
    const deadline = riyadhToUtc(value("deadline"));
    if (!deadline) { setMessage(copy.invalidDeadline); return; }
    const deliverables = keys.map((key) => ({ key, labelEn: value(`${key}-en`), labelAr: value(`${key}-ar`),
      maxBytes: Math.round(Number(value(`${key}-limit`)) * megabyte), formats: fields.getAll(`${key}-format`) }));
    if (deliverables.some(({ formats }) => !formats.length)) { setMessage(copy.invalidRequest); return; }
    setMessage("");
    void onPrepare({ deadline, instructionsEn: value("instructionsEn"), instructionsAr: value("instructionsAr"), deliverables });
  }

  return (
    <form aria-label={copy.prepare} onSubmit={submit}>
      <fieldset disabled={pending}>
        <legend className="sr-only">{copy.prepare}</legend>
        <label className="field field-label">{copy.deadlineInput}
          <input className="field-input" dir="ltr" type="datetime-local" name="deadline" defaultValue={utcToRiyadh(initial?.deadline ?? null)} required />
        </label>
        <div className="research-material-grid">
          <label className="field field-label">{copy.instructionsEn}
            <textarea className="field-input" dir="ltr" lang="en" rows={3} name="instructionsEn" maxLength={2000} defaultValue={initial?.instructionsEn} required />
          </label>
          <label className="field field-label">{copy.instructionsAr}
            <textarea className="field-input" dir="rtl" lang="ar" rows={3} name="instructionsAr" maxLength={2000} defaultValue={initial?.instructionsAr} required />
          </label>
        </div>
        {keys.map((key) => {
          const original = initial?.deliverables.find((deliverable) => deliverable.key === key);
          return <fieldset className="research-material-editor" key={key}>
            <legend>{copy.deliverable}</legend>
            <div className="research-material-grid">
              <label className="field field-label">{copy.titleEn}<input className="field-input" name={`${key}-en`} dir="ltr" lang="en" maxLength={160} defaultValue={original?.labelEn} required /></label>
              <label className="field field-label">{copy.titleAr}<input className="field-input" name={`${key}-ar`} dir="rtl" lang="ar" maxLength={160} defaultValue={original?.labelAr} required /></label>
              <label className="field field-label">{copy.limitInput}<input className="field-input" name={`${key}-limit`} dir="ltr" type="number" min={0.000001}
                max={materialMaxBytes / megabyte} step={0.000001} defaultValue={original ? original.maxBytes / megabyte : undefined} required /></label>
            </div>
            <fieldset className="research-material-formats">
              <legend>{copy.format}</legend>
              {formatOptions.map((format) => <label className="choice-label" key={format}>
                <input className="choice-input" type="checkbox" name={`${key}-format`} value={format} defaultChecked={original?.formats.includes(format)} /><bdi>{format.toUpperCase()}</bdi>
              </label>)}
            </fieldset>
            {keys.length > 1 ? <Button variant="ghost" size="small" onClick={() => setKeys(keys.filter((id) => id !== key))}>{copy.remove}</Button> : null}
          </fieldset>;
        })}
        {message ? <p role="alert">{message}</p> : null}
        <div className="research-material-actions">
          {keys.length < 5 ? <Button variant="secondary" size="small" onClick={() => setKeys([...keys, `f-${crypto.randomUUID()}`])}>{copy.add}</Button> : null}
          <Button type="submit" size="small">{copy.prepare}</Button>
        </div>
      </fieldset>
    </form>
  );
}
