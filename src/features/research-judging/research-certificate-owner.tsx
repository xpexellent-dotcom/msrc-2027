"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/i18n";
import type { ResearchCertificateOwnerEntry, ResearchCertificateOwnerResponse } from "./certificate-contract";
import { requestResearchCertificateAction, researchCertificatesPresenterEndpoint, researchCertificatesStaffEndpoint, useResearchCertificateView } from "./research-certificate-client";
import { researchCertificateCopy } from "./research-certificate-copy";
import "./research-certificates.css";

export function ResearchCertificateStatus({ locale, entry }: { locale: Locale; entry: ResearchCertificateOwnerEntry }) {
  const copy = researchCertificateCopy[locale];
  return <>
    <p className="research-certificate-status">{copy.status[entry.certificate?.status ?? entry.eligibility]}</p>
    {entry.reasons.length ? <ul>{entry.reasons.map((reason) => <li key={reason}>{copy.reasons[reason]}</li>)}</ul> : null}
  </>;
}

export function ResearchCertificateCorrectionStatus({ locale, correction, showName = true }: {
  locale: Locale;
  correction: NonNullable<ResearchCertificateOwnerEntry["correction"]>;
  showName?: boolean;
}) {
  const copy = researchCertificateCopy[locale];
  return <div className="research-certificate-correction" data-testid="research-certificate-correction" data-status={correction.status}>
    <p role="status">{copy.correctionStates[correction.status]}</p>
    {showName ? <dl className="research-certificate-facts">
      <div><dt>{copy.correctionRequestedName}</dt><dd><bdi>{correction.requestedName}</bdi></dd></div>
    </dl> : null}
  </div>;
}

function CertificateCorrectionRequest({ certificateId, endpoint, formToken, locale, refresh }: {
  certificateId: string;
  endpoint: string;
  formToken: string;
  locale: Locale;
  refresh: () => Promise<void>;
}) {
  const copy = researchCertificateCopy[locale];
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const lock = useRef(false);
  const operation = useRef<{ name: string; id: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestedName = String(new FormData(event.currentTarget).get("requestedName") ?? "").trim();
    if (lock.current || !requestedName || submitted) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    if (operation.current?.name !== requestedName) operation.current = { name: requestedName, id: crypto.randomUUID() };
    try {
      const result = await requestResearchCertificateAction("request_correction", { certificateId, requestedName }, operation.current.id, formToken, endpoint);
      if (result.state === "saved") {
        setSubmitted(true);
        setMessage(copy.correctionSent);
      } else {
        setMessage(["conflict", "stale", "operation-conflict", "locked"].includes(result.state) ? copy.correctionChanged : copy.unavailable);
      }
    } catch {
      setMessage(copy.unavailable);
    } finally {
      await refresh();
      lock.current = false;
      setBusy(false);
    }
  }

  return <details>
    <summary>{copy.correction}</summary>
    <form className="research-certificate-correction-form" aria-label={copy.correction} onSubmit={submit}>
      <fieldset disabled={busy || submitted}>
        <legend className="sr-only">{copy.correction}</legend>
        <label className="field field-label">{copy.correctionName}
          <input className="field-input" name="requestedName" autoComplete="name" dir="auto" maxLength={120} required />
        </label>
        <Button type="submit" size="small">{copy.correctionSubmit}</Button>
      </fieldset>
      <p className="research-certificate-feedback" role="status">{message}</p>
    </form>
  </details>;
}

export function ResearchCertificateOwner({ locale, reviewer = false }: { locale: Locale; reviewer?: boolean }) {
  const copy = researchCertificateCopy[locale];
  const endpoint = reviewer ? researchCertificatesStaffEndpoint : researchCertificatesPresenterEndpoint;
  const { data, refresh } = useResearchCertificateView<ResearchCertificateOwnerResponse>(reviewer ? `${endpoint}?view=me` : endpoint);
  if (!data?.entries?.length) return null;
  const Heading = reviewer ? "h3" : "h2";
  return <section id="research-role-certificates" className={reviewer ? "staff-panel research-certificate-panel" : "participant-account-card research-certificate-panel"}
    data-testid={reviewer ? "reviewer-research-certificates" : "participant-research-certificates"} aria-labelledby="research-role-certificates-heading">
    <Heading id="research-role-certificates-heading">{copy.heading}</Heading>
    {data.entries.map((entry) => <article key={entry.role} className="research-certificate-record" data-testid="research-certificate-owner-record">
      <p><strong>{copy.roles[entry.role]}</strong></p>
      <ResearchCertificateStatus locale={locale} entry={entry} />
      {entry.certificate?.status === "issued" ? <div className="research-certificate-receipt" data-testid="research-certificate-receipt">
        <p>{copy.receipt}</p>
        <a className="button button--primary button--small" href={`${endpoint}?certificateId=${encodeURIComponent(entry.certificate.id)}`}>{copy.download}</a>
      </div> : null}
      {entry.correction ? <ResearchCertificateCorrectionStatus locale={locale} correction={entry.correction} /> : null}
      {entry.correction?.status === "approved" && entry.certificate?.status === "issued" ? <p>{copy.correctionCurrentValid}</p> : null}
      {entry.certificate?.status === "issued" && entry.correction?.status !== "pending" && entry.correction?.status !== "approved" && data.formToken
        ? <CertificateCorrectionRequest key={entry.certificate.id} certificateId={entry.certificate.id} endpoint={endpoint} formToken={data.formToken} locale={locale} refresh={refresh} />
        : null}
    </article>)}
    <Button variant="secondary" size="small" onClick={() => { void refresh(); }}>{copy.refresh}</Button>
  </section>;
}
