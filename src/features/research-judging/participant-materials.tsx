"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/i18n";
import { participantMaterialsEndpoint, sendMaterialAction } from "./materials-client";
import { materialFileInput, materialMime, type MaterialAreaEntry, type MaterialDeliverable } from "./materials-contract";
import { materialCopy } from "./materials-copy";
import { MaterialDeliverableDetails, MaterialFiles, MaterialRequestHeader } from "./materials-details";

type Transfer = { fileId: string; version: number };
type UploadAttempt = {
  file: File;
  expectedVersion: number;
  reserveId: string;
  finalizeId: string;
  transfer?: Transfer;
};

export function ParticipantMaterials({ locale, entry, uploadsEnabled, formToken, refresh }: {
  locale: Locale;
  entry: MaterialAreaEntry;
  uploadsEnabled: boolean;
  formToken: string;
  refresh: () => Promise<void>;
}) {
  const copy = materialCopy[locale];
  const request = entry.request;
  if (!request) return null;
  const headingId = `research-materials-${entry.submissionId}`;
  return (
    <section className="research-materials" data-testid="participant-final-materials" aria-labelledby={headingId}>
      <h4 id={headingId}>{copy.heading}</h4>
      <MaterialRequestHeader locale={locale} request={request} />
      {!request.open ? <p>{copy.closed}</p> : !uploadsEnabled ? <p>{copy.unavailable}</p> : null}
      {request.deliverables.map((deliverable) => (
        <article key={`${request.id}-${deliverable.key}`} className="research-material-card" data-testid="material-request">
          <h5><bdi>{locale === "ar" ? deliverable.labelAr : deliverable.labelEn}</bdi></h5>
          <MaterialDeliverableDetails locale={locale} deliverable={deliverable} />
          <MaterialFiles locale={locale} deliverable={deliverable} endpoint={participantMaterialsEndpoint} />
          {request.open && uploadsEnabled ? <MaterialUploadForm locale={locale} requestId={request.id} deliverable={deliverable} formToken={formToken} refresh={refresh} /> : null}
        </article>
      ))}
      <div className="participant-account-actions"><Button variant="secondary" size="small" onClick={() => { void refresh(); }}>{copy.refresh}</Button></div>
    </section>
  );
}

function MaterialUploadForm({ locale, requestId, deliverable, formToken, refresh }: {
  locale: Locale;
  requestId: string;
  deliverable: MaterialDeliverable;
  formToken: string;
  refresh: () => Promise<void>;
}) {
  const copy = materialCopy[locale];
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const retry = useRef<UploadAttempt | null>(null);
  const title = locale === "ar" ? deliverable.labelAr : deliverable.labelEn;
  const accept = deliverable.formats.flatMap((format) => [`.${format}`, materialMime[format]]).join(",");
  const actionLabel = deliverable.clean || deliverable.latest ? copy.replace : copy.submit;

  async function showError(state: string) {
    if (["expired", "locked", "conflict"].includes(state)) {
      retry.current = null;
      setMessage(state === "expired" ? copy.closed : copy.conflict);
      await refresh();
    } else {
      setMessage(state === "closed" || state === "unavailable" ? copy.unavailable : copy.uploadError);
      if (state === "invalid" || state === "closed") await refresh();
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const form = event.currentTarget;
    const file = input.current?.files?.item(0);
    const format = file ? materialFileInput(file.name, file.type) : null;
    if (!file || !format || !deliverable.formats.includes(format) || file.size < 1 || file.size > deliverable.maxBytes) {
      setMessage(copy.invalidFile);
      return;
    }
    const mime = materialMime[format];
    lock.current = true;
    setBusy(true);
    setMessage(copy.uploadBusy);
    const attempt: UploadAttempt = retry.current?.file === file ? retry.current : {
      file, expectedVersion: deliverable.version, reserveId: crypto.randomUUID(), finalizeId: crypto.randomUUID(),
    };
    retry.current = attempt;
    try {
      let transferConfirmed = true;
      if (!attempt.transfer) {
        const reservation = await sendMaterialAction(participantMaterialsEndpoint, formToken, "reserve", attempt.reserveId, {
          requestId, deliverableKey: deliverable.key, expectedVersion: attempt.expectedVersion, name: file.name, size: file.size, mime,
        });
        if (reservation.state !== "reserved" || !reservation.fileId || typeof reservation.version !== "number" || !reservation.uploadUrl) {
          await showError(reservation.state);
          return;
        }
        const upload = await fetch(reservation.uploadUrl, {
          method: "PUT", credentials: "omit", redirect: "error", cache: "no-store", body: file,
          headers: { "Content-Type": mime, "Cache-Control": "max-age=0", "x-upsert": "false" },
        });
        await upload.body?.cancel();
        // Private Storage can return 400 or 409 if an earlier transfer committed.
        if (!upload.ok && upload.status !== 400 && upload.status !== 409) { setMessage(copy.uploadError); return; }
        transferConfirmed = upload.ok;
        attempt.transfer = { fileId: reservation.fileId, version: reservation.version };
      }
      const finalized = await sendMaterialAction(participantMaterialsEndpoint, formToken, "finalize", attempt.finalizeId, {
        fileId: attempt.transfer.fileId, expectedVersion: attempt.transfer.version,
      });
      if (finalized.state !== "submitted") {
        if (!transferConfirmed) attempt.transfer = undefined;
        await showError(finalized.state);
        return;
      }
      retry.current = null;
      form.reset();
      setMessage(copy.uploaded);
      await refresh();
    } catch {
      setMessage(copy.uploadError);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <form aria-label={title} onSubmit={(event) => { void submit(event); }}>
      <fieldset className="participant-account-fields" disabled={busy}>
        <legend className="sr-only">{actionLabel}</legend>
        <label className="field-label">{copy.file}<input ref={input} className="field-input" type="file" name="material" accept={accept} required /></label>
        <Button type="submit" size="small">{actionLabel}</Button>
      </fieldset>
      <p className="research-material-feedback" role="status">{message}</p>
    </form>
  );
}
