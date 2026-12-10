"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/i18n";
import { materialSize } from "./materials-details";
import { onsiteCopy } from "./onsite-copy";
import { uuid, type ResearchAssignment, type ResearchEntry } from "./staff-contract";

type Onsite = NonNullable<ResearchEntry["onsite"]>;
type Action = (action: string, payload: Record<string, unknown>) => Promise<void>;

export function StaffOnsiteControls({ locale, submissionId, expectedVersion, onsite, busy, act }: {
  locale: Locale;
  submissionId: string;
  expectedVersion: number;
  onsite: Onsite;
  busy: boolean;
  act: Action;
}) {
  const copy = onsiteCopy[locale];
  const headingId = `onsite-judging-${submissionId}`;
  const base = { submissionId, expectedVersion, allocationId: onsite.allocationId };
  return (
    <section className="research-onsite" data-testid="staff-onsite-judging" aria-labelledby={headingId}>
      <h3 id={headingId}>{copy.heading}</h3>
      <div className="research-onsite-tools">
        {onsite.format === "oral" ? <PiVerification key={onsite.piVerificationVersion} locale={locale} headingId={`${headingId}-pi`} status={onsite.piStatus} busy={busy}
          save={(piActorId, evidence) => act("verify_oral_pi", { ...base, expectedPiVersion: onsite.piVerificationVersion, piActorId, evidence })} /> : null}
        <section className="research-onsite-materials" data-testid="staff-judge-materials" aria-labelledby={`${headingId}-materials`}>
          <h4 id={`${headingId}-materials`}>{copy.materials}</h4>
          {onsite.files.length ? <>
            <p>{copy.materialHint}</p>
            <ul className="research-onsite-files">{onsite.files.map((file) => (
              <li key={file.id} data-testid="staff-judge-material">
                <p><bdi>{file.name}</bdi> · {materialSize(file.size, locale)}</p>
                {file.shared ? <p>{copy.released}</p> : null}
                <Button size="small" variant={file.shared ? "secondary" : "primary"} disabled={busy} onClick={() => {
                  void act(file.shared ? "unshare_judge_material" : "share_judge_material", { ...base, fileId: file.id });
                }}>{file.shared ? copy.revoke : copy.release}</Button>
              </li>
            ))}</ul>
          </> : <p>{copy.noCleanFiles}</p>}
        </section>
      </div>
    </section>
  );
}

function PiVerification({ locale, headingId, status, busy, save }: {
  locale: Locale;
  headingId: string;
  status: Onsite["piStatus"];
  busy: boolean;
  save: (piActorId: string | null, evidence: string) => Promise<void>;
}) {
  const copy = onsiteCopy[locale];
  const [choice, setChoice] = useState<"matched" | "no_match" | null>(null);
  const [invalidAccount, setInvalidAccount] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choice) return;
    const data = new FormData(event.currentTarget);
    const piActorId = choice === "matched" ? String(data.get("piActorId") ?? "").trim() : null;
    if (choice === "matched" && !uuid(piActorId)) { setInvalidAccount(true); return; }
    void save(piActorId, String(data.get("evidence") ?? "").trim());
  }

  return (
    <section data-testid="staff-pi-verification" aria-labelledby={headingId}>
      <h4 id={headingId}>{copy.pi}</h4>
      <p>{copy.piStatus[status]}</p>
      <form aria-labelledby={headingId} onSubmit={submit}>
        <fieldset disabled={busy}>
          <legend className="sr-only">{copy.pi}</legend>
          <label className="choice-label"><input className="choice-input" type="radio" name="piChoice" checked={choice === "matched"} required onChange={() => setChoice("matched")} />{copy.matchPi}</label>
          <label className="choice-label"><input className="choice-input" type="radio" name="piChoice" checked={choice === "no_match"} required onChange={() => { setChoice("no_match"); setInvalidAccount(false); }} />{copy.outsideRoster}</label>
          {choice === "matched" ? <label className="field field-label">{copy.piAccount}
            <input className="field-input" name="piActorId" dir="ltr" autoComplete="off" spellCheck={false} maxLength={36} required
              aria-invalid={invalidAccount || undefined} aria-describedby={invalidAccount ? `${headingId}-account-error` : undefined} onChange={() => setInvalidAccount(false)} />
          </label> : null}
          {invalidAccount ? <p id={`${headingId}-account-error`} role="alert">{copy.invalidAccount}</p> : null}
          <label className="field field-label">{copy.piNote}
            <textarea className="field-input" name="evidence" rows={3} maxLength={1000} aria-describedby={`${headingId}-evidence`} required />
          </label>
          <p id={`${headingId}-evidence`}>{copy.privateNote}</p>
          <Button size="small" type="submit">{copy.recordPi}</Button>
        </fieldset>
      </form>
    </section>
  );
}

export function JudgeApprovedMaterials({ assignmentId, files }: { assignmentId: string; files: NonNullable<ResearchAssignment["approvedFiles"]> }) {
  const copy = onsiteCopy.en;
  const headingId = `judge-approved-materials-${assignmentId}`;
  return (
    <section className="research-onsite" data-testid="judge-approved-materials" aria-labelledby={headingId}>
      <h3 id={headingId}>{copy.judgeMaterials}</h3>
      {files.length ? <ul className="research-onsite-files">{files.map((file) => (
        <li key={file.id}>
          <a className="site-link" href={`/api/staff-portal/research-event?${new URLSearchParams({ assignment: assignmentId, file: file.id })}`}>
            <span className="sr-only">{copy.fileDownload} </span><bdi>{file.name}</bdi>
          </a>
          <p>{materialSize(file.size, "en")}</p>
        </li>
      ))}</ul> : <p>{copy.judgeMaterialsEmpty}</p>}
    </section>
  );
}
