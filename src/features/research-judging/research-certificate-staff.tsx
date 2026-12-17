"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/i18n";
import { researchAttendanceRules, researchCertificateRoles, type ResearchCertificateEntry, type ResearchCertificatePolicy, type ResearchCertificateStaffResponse } from "./certificate-contract";
import { requestResearchCertificateAction, researchCertificatesStaffEndpoint, useResearchCertificateView } from "./research-certificate-client";
import { researchCertificateCopy } from "./research-certificate-copy";
import { ResearchCertificateCorrectionStatus, ResearchCertificateStatus } from "./research-certificate-owner";
import "./research-certificates.css";

type Action = (action: string, payload: Record<string, unknown>) => Promise<boolean>;
const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const success = ["saved", "updated", "approved", "revoked", "recorded", "prepared", "released", "rejected"];

export function StaffResearchCertificates({ locale, admin }: { locale: Locale; admin: boolean }) {
  const copy = researchCertificateCopy[locale];
  const { data, refresh } = useResearchCertificateView<ResearchCertificateStaffResponse>(researchCertificatesStaffEndpoint);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const operation = useRef<{ fingerprint: string; id: string } | null>(null);
  if (!data) return null;
  const ready = data.ready === true;
  const rows = data.entries ?? [];
  const byRole = new Map(data.policies?.map((policy) => [policy.role, policy]));

  async function act(action: string, payload: Record<string, unknown>) {
    if (lock.current || !data?.formToken) return false;
    lock.current = true;
    setBusy(true);
    setMessage("");
    const fingerprint = JSON.stringify([action, payload]);
    if (operation.current?.fingerprint !== fingerprint) operation.current = { fingerprint, id: crypto.randomUUID() };
    try {
      const result = await requestResearchCertificateAction(action, payload, operation.current.id, data.formToken);
      if (result.state !== "unavailable") operation.current = null;
      const savedMessage = action === "approve_correction" ? copy.correctionApproved
        : action === "reject_correction" ? copy.correctionRejected : copy.saved;
      setMessage(result.state === "prepared" ? copy.batchPrepared : result.state === "released" ? copy.batchReleased : success.includes(result.state) ? savedMessage
        : ["conflict", "stale", "ineligible", "operation-conflict"].includes(result.state) ? copy.changed : copy.unavailable);
      return success.includes(result.state);
    } catch {
      setMessage(copy.unavailable);
      return false;
    } finally {
      // The staff nonce may have been consumed by an unsuccessful request.
      await refresh();
      lock.current = false;
      setBusy(false);
    }
  }

  return <section className="staff-panel research-certificate-panel" data-testid="staff-research-certificates" aria-labelledby="staff-research-certificate-title">
    <h2 id="staff-research-certificate-title">{copy.heading}</h2>
    {!ready ? <p>{copy.awaitingReadiness}</p> : null}
    <p className="research-certificate-feedback" role="status">{message}</p>
    {researchCertificateRoles.map((role) => {
      const current: ResearchCertificatePolicy = byRole.get(role) ?? { role, attendanceRule: null, requiredReviews: null, version: 0, template: null };
      return <RoleCertificates key={role} locale={locale} policy={current} entries={rows.filter((entry) => entry.role === role)}
        batches={data.batches?.filter((batch) => batch.role === role) ?? []} ready={ready} admin={admin} busy={busy} act={act} />;
    })}
    <Button variant="secondary" size="small" disabled={busy} onClick={() => { void refresh(); }}>{copy.refresh}</Button>
  </section>;
}

function RoleCertificates({ locale, policy, entries, batches, ready, admin, busy, act }: {
  locale: Locale;
  policy: ResearchCertificatePolicy;
  entries: ResearchCertificateEntry[];
  batches: NonNullable<ResearchCertificateStaffResponse["batches"]>;
  ready: boolean;
  admin: boolean;
  busy: boolean;
  act: Action;
}) {
  const copy = researchCertificateCopy[locale];
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const selected = chosen.filter((id) => entries.some((entry) => entry.actorId === id && entry.eligibility === "eligible"));
  const template = policy.template;
  const readyForBatch = ready && policy.version > 0 && template?.approved === true;
  const names = new Map(entries.map((entry) => [entry.actorId, entry.recipientName]));
  const headingId = `research-certificate-${policy.role}`;
  const number = new Intl.NumberFormat(locale === "ar" ? "ar-SA" : "en-GB");

  return <section className="research-certificate-role" data-testid="research-certificate-role" data-role={policy.role} aria-labelledby={headingId}>
    <h3 id={headingId}>{copy.roles[policy.role]}</h3>
    {admin ? <div className="research-certificate-grid">
      <PolicyForm key={`policy-${policy.version}`} locale={locale} policy={policy} busy={busy} act={act} />
      <TemplateForm key={`template-${template?.version ?? 0}`} locale={locale} policy={policy} busy={busy} act={act} />
    </div> : null}
    {!entries.length ? <p>{copy.empty}</p> : <ul className="research-certificate-list">{entries.map((entry) => <StaffRecipient key={entry.actorId} locale={locale} entry={entry}
      selected={selected.includes(entry.actorId)} disabled={busy || !readyForBatch || entry.eligibility !== "eligible" || selected.length >= 200 && !selected.includes(entry.actorId)}
      onSelect={(enabled) => setChosen((current) => enabled ? [...current, entry.actorId] : current.filter((id) => id !== entry.actorId))} busy={busy} admin={admin} act={act} />)}</ul>}
    {entries.length ? <Button size="small" disabled={busy || !readyForBatch || !selected.length} onClick={() => {
      if (template) void act("prepare_batch", { role: policy.role, actorIds: selected, policyVersion: policy.version, templateVersion: template.version })
        .then((prepared) => { if (prepared) setChosen([]); });
    }}>{copy.preview}</Button> : null}
    {batches.length ? <section className="research-certificate-batches">
      <h4>{copy.batches}</h4>
      {batches.map((batch) => <article className="research-certificate-record" key={batch.id} data-testid="research-certificate-batch">
        <p><strong>{copy.batchStates[batch.state]}</strong></p>
        <dl className="research-certificate-facts">
          <div><dt>{copy.policyVersion}</dt><dd>{number.format(batch.policyVersion)}</dd></div>
          <div><dt>{copy.templateVersion}</dt><dd>{number.format(batch.templateVersion)}</dd></div>
        </dl>
        <ul>{batch.recipientIds.map((id) => <li key={id}><bdi>{names.get(id) || copy.recipientUnavailable}</bdi></li>)}</ul>
        {admin && batch.state === "prepared" ? <Button size="small" disabled={busy || !ready} onClick={() => { void act("release_batch", { batchId: batch.id }); }}>{copy.release}</Button> : null}
      </article>)}
    </section> : null}
  </section>;
}

function PolicyForm({ locale, policy, busy, act }: { locale: Locale; policy: ResearchCertificatePolicy; busy: boolean; act: Action }) {
  const copy = researchCertificateCopy[locale];
  const reviewer = policy.role === "research_reviewer";
  return <form aria-label={copy.policy} onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act("save_policy", { role: policy.role, expectedVersion: policy.version, attendanceRule: value(form, "attendance"),
      requiredReviews: reviewer ? Number(value(form, "requiredReviews")) : null });
  }}>
    <fieldset disabled={busy}>
      <legend>{copy.policy}</legend>
      <label className="field field-label">{copy.attendanceRule}
        <select className="field-input" name="attendance" defaultValue={policy.attendanceRule ?? ""} required>
          <option value="" disabled>{copy.choose}</option>
          {researchAttendanceRules.map((rule) => <option key={rule} value={rule}>{copy.attendanceRules[rule]}</option>)}
        </select>
      </label>
      {reviewer ? <label className="field field-label">{copy.requiredReviews}
        <input className="field-input" dir="ltr" type="number" name="requiredReviews" min={1} max={1000} step={1} defaultValue={policy.requiredReviews ?? undefined} required />
      </label> : null}
      <Button size="small" type="submit">{copy.savePolicy}</Button>
    </fieldset>
  </form>;
}

function TemplateForm({ locale, policy, busy, act }: { locale: Locale; policy: ResearchCertificatePolicy; busy: boolean; act: Action }) {
  const copy = researchCertificateCopy[locale];
  const template = policy.template;
  return <div className="research-certificate-template">
    <form aria-label={copy.template} onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void act("save_template", { role: policy.role, expectedVersion: template?.version ?? 0, titleEn: value(form, "titleEn"), titleAr: value(form, "titleAr"), signature: value(form, "signature") });
    }}>
      <fieldset disabled={busy}>
        <legend>{copy.template}</legend>
        <label className="field field-label">{copy.titleEn}<input className="field-input" name="titleEn" lang="en" dir="ltr" maxLength={200} defaultValue={template?.titleEn} required /></label>
        <label className="field field-label">{copy.titleAr}<input className="field-input" name="titleAr" lang="ar" dir="rtl" maxLength={200} defaultValue={template?.titleAr} required /></label>
        <label className="field field-label">{copy.signature}<input className="field-input" name="signature" maxLength={200} defaultValue={template?.signature} required /></label>
        <Button type="submit" size="small">{copy.saveTemplate}</Button>
      </fieldset>
    </form>
    {template ? <section className="research-certificate-record" data-testid="research-certificate-template-preview">
      <p><bdi lang="en" dir="ltr">{template.titleEn}</bdi></p>
      <p><bdi lang="ar" dir="rtl">{template.titleAr}</bdi></p>
      <p><bdi>{template.signature}</bdi></p>
      <p>{template.approved ? copy.templateApproved : copy.templateUnapproved}</p>
      {!template.approved ? <Button size="small" variant="secondary" disabled={busy}
        onClick={() => { void act("approve_template", { role: policy.role, templateId: template.id, expectedVersion: template.version }); }}>{copy.approveTemplate}</Button> : null}
    </section> : null}
  </div>;
}

function StaffRecipient({ locale, entry, selected, disabled, onSelect, busy, admin, act }: {
  locale: Locale;
  entry: ResearchCertificateEntry;
  selected: boolean;
  disabled: boolean;
  onSelect: (enabled: boolean) => void;
  busy: boolean;
  admin: boolean;
  act: Action;
}) {
  const copy = researchCertificateCopy[locale];
  const number = new Intl.NumberFormat(locale === "ar" ? "ar-SA" : "en-GB");
  const hasProof = entry.role === "research_reviewer" || !!entry.submissionId && !!entry.expectedVersion && !!entry.allocationId;
  const canSign = hasProof && entry.signOff !== "signed" && entry.reasons.every((reason) => ["not_open", "template_required", "signoff_required", "signoff_stale"].includes(reason));
  const canRevoke = hasProof && (entry.signOff === "signed" || entry.signOff === "stale");
  return <li data-testid="research-certificate-staff-record" className="research-certificate-record">
    <p><strong><bdi>{entry.recipientName || copy.recipientUnavailable}</bdi></strong></p>
    <ResearchCertificateStatus locale={locale} entry={entry} />
    <dl className="research-certificate-facts"><div><dt>{copy.attendance}</dt><dd>{number.format(entry.attendanceDays)}</dd></div>
      {entry.role === "research_reviewer" ? <div><dt>{copy.reviewed}</dt><dd>{number.format(entry.completedReviews)}</dd></div> : null}
      <div><dt>{copy.signoff}</dt><dd>{copy.signoffStates[entry.signOff]}</dd></div></dl>
    {canSign || canRevoke ? <details key={entry.signOffVersion}>
      <summary>{canSign ? copy.recordSignoff : copy.revokeSignoff}</summary>
      <form aria-label={copy.signoff} onSubmit={(event) => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const evidence = value(new FormData(event.currentTarget), "evidence");
        void act(submitter?.getAttribute("value") === "revoke" ? "revoke_sign_off" : "sign_off", { role: entry.role, actorId: entry.actorId, expectedSignOffVersion: entry.signOffVersion,
          submissionId: entry.submissionId, expectedVersion: entry.expectedVersion, allocationId: entry.allocationId, evidence });
      }}>
        <fieldset disabled={busy}>
          <legend className="sr-only">{copy.signoff}</legend>
          <label className="field field-label">{copy.signoffNote}<textarea className="field-input" name="evidence" maxLength={1000} rows={3} required /></label>
          <div className="staff-actions">
            {canSign ? <Button size="small" type="submit" value="sign">{copy.recordSignoff}</Button> : null}
            {canRevoke ? <Button size="small" variant="secondary" type="submit" value="revoke">{copy.revokeSignoff}</Button> : null}
          </div>
        </fieldset>
      </form>
    </details> : null}
    {entry.correction ? <StaffCertificateCorrection key={entry.correction.id} locale={locale} correction={entry.correction}
      canReview={admin && entry.certificate?.status === "issued"} busy={busy} act={act} /> : null}
    {entry.eligibility === "eligible" ? <label className="choice-label">
      <input type="checkbox" className="choice-input" checked={selected} disabled={disabled} onChange={(event) => onSelect(event.target.checked)} />
      <span>{copy.select}</span>
    </label> : null}
  </li>;
}

function StaffCertificateCorrection({ locale, correction, canReview, busy, act }: {
  locale: Locale;
  correction: NonNullable<ResearchCertificateEntry["correction"]>;
  canReview: boolean;
  busy: boolean;
  act: Action;
}) {
  const copy = researchCertificateCopy[locale];
  return <>
    <ResearchCertificateCorrectionStatus locale={locale} correction={correction} showName={canReview} />
    {canReview && correction.status === "pending" ? <details>
      <summary>{copy.correctionReview}</summary>
      <form className="research-certificate-correction-form" aria-label={copy.correctionReview} onSubmit={(event) => {
        event.preventDefault();
        const decision = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
        if (decision !== "approve" && decision !== "reject") return;
        const reason = value(new FormData(event.currentTarget), "reason");
        if (reason) void act(decision === "approve" ? "approve_correction" : "reject_correction", { correctionId: correction.id, reason });
      }}>
        <fieldset disabled={busy}>
          <legend className="sr-only">{copy.correctionReview}</legend>
          <label className="field field-label">{copy.correctionReason}
            <textarea className="field-input" name="reason" dir="auto" maxLength={500} rows={3} required />
          </label>
          <div className="staff-actions">
            <Button type="submit" size="small" value="approve">{copy.correctionApprove}</Button>
            <Button type="submit" size="small" variant="secondary" value="reject">{copy.correctionReject}</Button>
          </div>
        </fieldset>
      </form>
    </details> : null}
  </>;
}
