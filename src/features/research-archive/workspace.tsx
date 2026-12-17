"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/i18n";
import type { ArchiveRecord, ArchiveWinner, OwnerArchive, StaffArchive } from "./contract";
import { archiveCopy } from "./copy";
import "./archive.css";

type Action = (action: string, payload: Record<string, unknown>) => Promise<void>;

export function ResearchArchiveWorkspace({ locale, staff = false }: { locale: Locale; staff?: boolean }) {
  const copy = archiveCopy[locale];
  const endpoint = staff ? "/api/staff-portal/research-archive" : "/api/research-archive";
  const [data, setData] = useState<OwnerArchive | StaffArchive | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const controller = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const operation = useRef<{ fingerprint: string; id: string } | null>(null);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    try {
      const response = await fetch(endpoint, { credentials: "same-origin", cache: "no-store", signal: request.signal });
      const value = response.ok ? await response.json() as OwnerArchive | StaffArchive : null;
      if (!request.signal.aborted) setData(value?.state === "ready" && Array.isArray(value.records) ? value : null);
    } catch {
      if (!request.signal.aborted) setData(null);
    } finally {
      if (!request.signal.aborted) setChecked(true);
    }
  }, [endpoint]);

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => { if (mounted) void refresh(); });
    return () => { mounted = false; controller.current?.abort(); };
  }, [refresh]);

  async function act(action: string, payload: Record<string, unknown>) {
    if (lock.current || !data?.formToken) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    const fingerprint = JSON.stringify([action, payload]);
    if (operation.current?.fingerprint !== fingerprint) operation.current = { fingerprint, id: crypto.randomUUID() };
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, payload, operationId: operation.current.id, formToken: data.formToken }),
      });
      const result = await response.json() as { state: string };
      if (result.state !== "unavailable") operation.current = null;
      setMessage(response.ok ? copy.saved : ["conflict", "locked"].includes(result.state) ? copy.changed : copy.unavailable);
    } catch { setMessage(copy.unavailable); }
    finally {
      await refresh();
      lock.current = false;
      setBusy(false);
    }
  }

  if (!data) return staff && checked ? <p role="status">{copy.unavailable}</p> : null;
  if (!staff && !data.records.length) return null;
  const staffData = "candidates" in data ? data : null;
  const ownerEnabled = "enabled" in data && data.enabled;
  return <section className="research-archive-workspace" data-testid={staff ? "staff-research-archive" : "participant-research-archive"} aria-label={staff ? copy.staffTitle : copy.ownerTitle}>
    {!staff ? <h2>{copy.ownerTitle}</h2> : null}
    <p className="archive-feedback" role="status">{message}</p>
    {staffData ? <>
      {staffData.publicEnabled ? <p><a className="site-link" href={`/${locale}/archive/2027`}>{copy.viewArchive}</a></p> : <p>{copy.publicClosed}</p>}
      {staffData.candidates.length ? <section>
        <h2>{copy.candidates}</h2>
        <div className="archive-grid">{staffData.candidates.map((candidate) => <article key={candidate.awardId} className="archive-card">
          <WinnerDetails locale={locale} winner={candidate} />
          <Button size="small" disabled={busy} onClick={() => { void act("prepare", { awardId: candidate.awardId }); }}>{copy.prepare}</Button>
        </article>)}</div>
      </section> : null}
    </> : <p>{copy.ownerHint}</p>}
    {!data.records.length && !staffData?.candidates.length ? <p>{copy.empty}</p> : null}
    <div className="archive-grid">{data.records.map((record) => <ArchiveCard key={`${record.id}-${record.version}`} locale={locale} record={record} staff={staff}
      canPublish={staffData?.publicEnabled === true} ownerEnabled={ownerEnabled} busy={busy} act={act} />)}</div>
    <Button size="small" variant="secondary" disabled={busy} onClick={() => { void refresh(); }}>{copy.refresh}</Button>
  </section>;
}

function WinnerDetails({ locale, winner }: { locale: Locale; winner: ArchiveWinner }) {
  const copy = archiveCopy[locale];
  return <dl className="archive-fields"><div><dt>{copy.name}</dt><dd><bdi>{winner.displayName}</bdi></dd></div>
    <div><dt>{copy.award}</dt><dd><bdi>{winner.awardLabel}</bdi></dd></div></dl>;
}

function ArchiveCard({ locale, record, staff, canPublish, ownerEnabled, busy, act }: {
  locale: Locale; record: ArchiveRecord; staff: boolean; canPublish: boolean; ownerEnabled: boolean; busy: boolean; act: Action;
}) {
  const copy = archiveCopy[locale];
  const [permission, setPermission] = useState(false);
  const base = { recordId: record.id, expectedVersion: record.version };
  const consented = record.state === "consented" || record.state === "published";
  return <article className="archive-card" data-testid="research-archive-record">
    <WinnerDetails locale={locale} winner={record} />
    <p>{copy.states[record.state]}</p>
    {staff ? record.state === "consented" ? <Button size="small" disabled={busy || !canPublish} onClick={() => { void act("publish", base); }}>{copy.publish}</Button> : null
      : consented ? <Button size="small" variant="secondary" disabled={busy} onClick={() => { void act("consent", { ...base, granted: false }); }}>{copy.revoke}</Button>
      : ownerEnabled ? <form onSubmit={(event) => { event.preventDefault(); if (permission && !busy) void act("consent", { ...base, granted: true }); }}>
        <fieldset disabled={busy}>
          <legend className="sr-only">{copy.grant}</legend>
          <label className="choice-label"><input className="choice-input" type="checkbox" required checked={permission} onChange={(event) => setPermission(event.target.checked)} />
            <span>{copy.consent}</span></label>
          <Button size="small" type="submit" disabled={!permission}>{copy.grant}</Button>
        </fieldset>
      </form> : null}
  </article>;
}
