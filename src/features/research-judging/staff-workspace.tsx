"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { riyadhToUtc } from "@/features/submissions/submission-window";
import { formatWindowInstant } from "@/features/submissions/window-copy";
import type { Locale } from "@/lib/i18n";
import type { Role } from "@/lib/permissions/contract";
import { awardCopy } from "./award-copy";
import { AwardReconciliation, type CategoryReconciliation } from "./award-reconciliation";
import { staffMaterialsEndpoint, useResearchMaterials } from "./materials-client";
import { onsiteAction } from "./onsite-contract";
import { JudgeApprovedMaterials, StaffOnsiteControls } from "./onsite-controls";
import { onsiteCopy } from "./onsite-copy";
import { presenterCopy } from "./presenter-copy";
import type { PresenterResponse } from "./presenter-response";
import { presentationScheduleAction, type PresentationSession } from "./presentation-schedule";
import { StaffResearchCertificates } from "./research-certificate-staff";
import { ResearchCloseout } from "./research-closeout";
import { scheduleCopy } from "./schedule-copy";
import { researchStaffCopy } from "./staff-copy";
import { researchSuccess, type ResearchAssignment, type ResearchEntry, type ResearchResponse, type ResearchSettings } from "./staff-contract";
import { StaffMaterials } from "./staff-materials";
import { AllocationScheduleTools, PresentationSessionsPanel } from "./staff-schedule";

type Action = (action: string, payload: Record<string, unknown>) => Promise<void>;
function statusLabel(locale: Locale, state: string) {
  const copy = researchStaffCopy[locale];
  return ({ assigned: copy.assigned, draft: copy.draft, completed: copy.completedStatus, conflict: copy.conflictStatus, withdrawn: copy.withdrawn, winner_pending_supervisor: copy.winnerPendingSupervisor, confirmed: copy.confirmed, published: copy.published, stale: copy.stale } as Record<string, string>)[state] ?? copy.unavailable;
}
function Field({ id, label, value, change, number = false, multiline = false, required = true, maxLength = 6000, children }: { id: string; label: string; value?: string; change?: (value: string) => void; number?: boolean; multiline?: boolean; required?: boolean; maxLength?: number; children?: ReactNode }) {
  const props = { id, name: id, className: "field-input", value, required, onChange: change ? (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(event.target.value) : undefined };
  return <div className="field"><label className="field-label" htmlFor={id}>{label}</label>{children ?? (multiline ? <textarea {...props} rows={3} maxLength={maxLength} /> : <input {...props} type={number ? "number" : "text"} step={number ? "any" : undefined} maxLength={maxLength} />)}</div>;
}
function ActionForm({ name, busy, button, submit, children }: { name: string; busy: boolean; button: string; submit: (form: FormData) => void; children: ReactNode }) { return <form aria-label={name} onSubmit={(event) => { event.preventDefault(); submit(new FormData(event.currentTarget)); }}><fieldset disabled={busy}><legend>{name}</legend>{children}<Button type="submit" size="small">{button}</Button></fieldset></form>; }
function SettingsEditor({ locale, initial, version, busy, act }: { locale: Locale; initial: ResearchSettings; version: number; busy: boolean; act: Action }) {
  const copy = researchStaffCopy[locale], [draft, setDraft] = useState(initial), set = <K extends keyof ResearchSettings>(key: K, value: ResearchSettings[K]) => setDraft((current) => ({ ...current, [key]: value }));
  return <details className="staff-panel"><summary>{copy.settings}</summary><p>{copy.settingsHint}</p><form onSubmit={(event) => { event.preventDefault(); void act("settings", { expectedVersion: version, settings: draft }); }}><fieldset disabled={busy}><legend className="sr-only">{copy.settings}</legend><div className="research-settings-grid">
    <fieldset className="research-rubric"><legend>{copy.rubric}</legend>{!draft.rubric.length ? <p>{copy.unset}</p> : null}{draft.rubric.map((row, index) => <div key={index} className="research-rubric-row">{(["id", "label", "min", "max"] as const).map((part) => <Field key={part} id={`criterion-${index}-${part}`} label={copy[part]} maxLength={part === "id" ? 60 : 500} number={part === "min" || part === "max"} value={typeof row[part] === "number" && !Number.isFinite(row[part]) ? "" : String(row[part])} change={(value) => set("rubric", draft.rubric.map((item, idx) => idx === index ? { ...item, [part]: part === "min" || part === "max" ? value === "" ? NaN : Number(value) : value } : item))} />)}<Button variant="secondary" size="small" onClick={() => set("rubric", draft.rubric.filter((_, idx) => idx !== index))}>{copy.remove}</Button></div>)}<Button variant="secondary" size="small" onClick={() => set("rubric", [...draft.rubric, { id: "", label: "", min: NaN, max: NaN }])}>{copy.addCriterion}</Button></fieldset>
    <fieldset><legend>{copy.categories}</legend>{!draft.categories.length ? <p>{copy.unset}</p> : null}{draft.categories.map((row, index) => <div key={index} className="research-category-row">{(["id", "label"] as const).map((part) => <Field key={part} id={`category-${index}-${part}`} label={copy[part]} maxLength={part === "id" ? 60 : 500} value={row[part]} change={(value) => set("categories", draft.categories.map((item, idx) => idx === index ? { ...item, [part]: value } : item))} />)}<Button variant="secondary" size="small" onClick={() => set("categories", draft.categories.filter((_, idx) => idx !== index))}>{copy.remove}</Button></div>)}<Button variant="secondary" size="small" onClick={() => set("categories", [...draft.categories, { id: "", label: "" }])}>{copy.addCategory}</Button></fieldset>
    {(["judgeCount", "tieRule", "lockAt", "supervisorDeadline", "supervisorEvidence"] as const).map((key) => <Field key={key} id={`setting-${key}`} label={copy[key]} number={key === "judgeCount"} multiline={key === "tieRule" || key === "supervisorEvidence"} required={false} value={draft[key] === null ? "" : String(draft[key])} change={(value) => set(key, (value === "" ? null : key === "judgeCount" ? Number(value) : value) as never)} />)}
  </div><Button type="submit">{copy.saveSettings}</Button></fieldset></form></details>;
}
function PresenterRsvpTools({ locale, request, canOpen, busy, base, act }: {
  locale: Locale;
  request: PresenterResponse;
  canOpen: boolean;
  busy: boolean;
  base: { submissionId: string; expectedVersion: number };
  act: Action;
}) {
  const copy = presenterCopy[locale];
  const [invalidDeadline, setInvalidDeadline] = useState(false);
  const headingId = `staff-presenter-response-${request.allocationId}`;
  const deadlineId = `${headingId}-deadline`;
  return (
    <section className="research-presenter-tools" aria-labelledby={headingId}>
      <h3 id={headingId}>{copy.heading}</h3>
      {request.deadline ? <dl>
        <div><dt>{copy.respondBy}</dt><dd><time dateTime={request.deadline}>{formatWindowInstant(request.deadline, locale)}</time></dd></div>
        {request.respondedAt ? <div><dt>{copy.recorded}</dt><dd><time dateTime={request.respondedAt}>{formatWindowInstant(request.respondedAt, locale)}</time></dd></div> : null}
      </dl> : null}
      {canOpen && request.state === "not_open" ? (
        <form aria-labelledby={headingId} onSubmit={(event) => {
          event.preventDefault();
          const deadline = riyadhToUtc(String(new FormData(event.currentTarget).get(deadlineId) ?? ""));
          if (!deadline) { setInvalidDeadline(true); return; }
          void act("open_presenter_rsvp", { ...base, allocationId: request.allocationId, deadline });
        }}>
          <fieldset disabled={busy}>
            <legend className="sr-only">{copy.heading}</legend>
            <p>{copy.staffHint}</p>
            <Field id={deadlineId} label={copy.deadline}>
              <input id={deadlineId} name={deadlineId} className="field-input" type="datetime-local" dir="ltr" required aria-invalid={invalidDeadline || undefined} onChange={() => setInvalidDeadline(false)} />
            </Field>
            {invalidDeadline ? <p role="alert">{copy.invalidDeadline}</p> : null}
            <Button size="small" type="submit">{copy.open}</Button>
          </fieldset>
        </form>
      ) : null}
    </section>
  );
}

function AwardTools({ locale, entry, settings, reconciliation, busy, act, science, committee }: {
  locale: Locale;
  entry: ResearchEntry;
  settings?: ResearchSettings;
  reconciliation: CategoryReconciliation | null | undefined;
  busy: boolean;
  act: Action;
  science: boolean;
  committee: boolean;
}) {
  const copy = researchStaffCopy[locale];
  const labels = awardCopy[locale];
  const award = entry.award;
  const finished = award?.status === "confirmed" || award?.status === "published";
  const candidate = reconciliation?.entries.find(({ submissionId }) => submissionId === entry.id);
  const basisDigest = reconciliation?.basisDigest;
  const setupMissing = settings && (!settings.supervisorDeadline || !settings.supervisorEvidence);
  const blocked = reconciliation?.state !== "ready" || !basisDigest || !candidate || !!setupMissing;
  const needsTie = candidate?.tied || reconciliation?.entries.some(({ rank, tied }) => rank === 1 && tied);
  const stale = award?.status !== "published" && award?.basisCurrent === false;
  const current = award?.basisCurrent === true;
  const supervisorId = award?.supervisor?.id;
  const base = { submissionId: entry.id, expectedVersion: entry.version };
  const prefix = entry.id;
  const value = (form: FormData, field: string) => String(form.get(prefix + field) ?? "");
  if (!award && !committee) return null;

  return (
    <section className="research-award-tools" data-testid="staff-award-record" id={`research-award-${entry.id}`}>
      <h3>{labels.award}</h3>
      {committee && !finished ? <>
        {blocked ? <p>{reconciliation === undefined ? labels.reconciliationUnavailable : reconciliation && reconciliation.state !== "ready" ? labels[reconciliation.state] : setupMissing ? labels.setupMissing : labels.categoryMissing}</p> : null}
        <ActionForm name={copy.prepareAward} busy={busy || blocked} button={copy.prepareAward}
          submit={(form) => { if (!blocked && basisDigest) void act("prepare_award", { ...base, categoryId: value(form, "awardCategory"), reason: value(form, "reason"),
            tieResolution: needsTie ? value(form, "tie") : "", basisDigest }); }}>
          <p>{copy.awardHint}</p>
          <Field id={prefix + "awardCategory"} label={copy.category}>
            <select id={prefix + "awardCategory"} name={prefix + "awardCategory"} className="field-input" required defaultValue={entry.categoryId ?? ""}>
              <option value="" disabled>{copy.unset}</option>
              {settings?.categories.filter(({ id }) => id === entry.categoryId).map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
            </select>
          </Field>
          <Field id={prefix + "reason"} label={copy.reason} multiline />
          {needsTie ? <>
            <p>{labels.reviewTie}</p>
            <Field id={prefix + "tie"} label={copy.tieResolution} multiline />
          </> : null}
        </ActionForm>
      </> : null}
      {award ? <section className="staff-note">
        <h4><bdi>{award.label}</bdi></h4>
        <p>{statusLabel(locale, award.status)}</p>
        {stale ? <p>{labels.staleBasis}</p> : null}
        {!current && !stale && award.status !== "published" ? <p>{labels.reconciliationUnavailable}</p> : null}
        <dl className="research-award-facts">
          <div><dt>{labels.snapshot}</dt><dd>{entry.version.toLocaleString(locale === "ar" ? "ar-SA" : "en-GB")}</dd></div>
          <div><dt>{copy.reason}</dt><dd dir="auto">{award.reason}</dd></div>
          {award.tieResolution ? <div><dt>{copy.tieResolution}</dt><dd dir="auto">{award.tieResolution}</dd></div> : null}
        </dl>
        <p>{finished ? labels.supervisorVerified : award.supervisorReady ? copy.supervisorReady : copy.supervisorPending}</p>
        {science && award.supervisor ? <dl className="research-award-facts">
          <div><dt>{copy.supervisorName}</dt><dd><bdi>{award.supervisor.name}</bdi></dd></div>
          <div><dt>{copy.supervisorAffiliation}</dt><dd><bdi>{award.supervisor.affiliation}</bdi></dd></div>
          <div><dt>{copy.supervisorEmail}</dt><dd><bdi dir="ltr">{award.supervisor.email}</bdi></dd></div>
        </dl> : null}
        {science && !finished ? <ActionForm name={copy.confirmAward} busy={busy || !current || !award.supervisorReady || !supervisorId} button={copy.confirmAward}
          submit={(form) => { if (current && supervisorId) void act("confirm_award", { ...base, awardId: award.id, validationReason: value(form, "validationReason"), supervisorId }); }}>
          <p>{labels.verificationHint}</p>
          <Field id={prefix + "validationReason"} label={copy.validationReason} maxLength={3000} multiline />
        </ActionForm> : null}
        {committee && (!finished || science && award.status === "confirmed" && stale) ? <ActionForm name={copy.withdrawAward} busy={busy} button={copy.withdrawAward}
          submit={(form) => { void act("withdraw_award", { ...base, awardId: award.id, reason: value(form, "withdrawReason") }); }}>
          <Field id={prefix + "withdrawReason"} label={copy.reason} maxLength={3000} multiline />
        </ActionForm> : null}
        {science && award.status === "confirmed" ? <div>
          <p>{labels.publicationHint}</p>
          <Button disabled={busy || !current} size="small" onClick={() => { void act("publish_award", { ...base, awardId: award.id }); }}>{copy.publishAward}</Button>
        </div> : null}
      </section> : null}
    </section>
  );
}

function EntryTools({ locale, entry, settings, sessions, materials, reconciliation, busy, act, science, committee }: { locale: Locale; entry: ResearchEntry; settings: ResearchSettings | undefined; sessions: readonly PresentationSession[]; materials?: ReactNode; reconciliation: CategoryReconciliation | null | undefined; busy: boolean; act: Action; science: boolean; committee: boolean }) {
  const copy = researchStaffCopy[locale], base = { submissionId: entry.id, expectedVersion: entry.version }, prefix = entry.id, value = (form: FormData, key: string) => String(form.get(prefix + key) ?? "");
  const onsite = onsiteCopy[locale];
  const presenter = entry.presenterResponse;
  const hasSchedule = Boolean(entry.presentationSchedule?.draft || entry.presentationSchedule?.published);
  const category = (id: string) => <Field id={prefix + id} label={copy.category}><select id={prefix + id} name={prefix + id} className="field-input" required defaultValue={entry.categoryId ?? ""}><option value="" disabled>{copy.unset}</option>{settings?.categories.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></Field>;
  return <details className="staff-panel research-entry"><summary><bdi lang="en">{entry.title}</bdi><span>{entry.reference}</span>{presenter ? <span className="research-presenter-status" data-testid="staff-presenter-rsvp-status">{presenterCopy[locale].states[presenter.state]}</span> : null}</summary>{materials ? null : <p>{copy.materialGate}</p>}<div className="research-tools">
    {science ? <section><ActionForm name={copy.allocation} busy={busy} button={copy.allocate} submit={(form) => { void act("allocate", { ...base, format: value(form, "format") }); }}><Field id={prefix + "format"} label={copy.format}><select id={prefix + "format"} name={prefix + "format"} className="field-input" defaultValue={entry.allocation?.format ?? ""} required><option value="" disabled>{copy.unset}</option><option value="oral">{copy.oral}</option><option value="poster">{copy.poster}</option></select></Field></ActionForm>{entry.allocation ? <div className="staff-note"><p>{copy.format}: {copy[entry.allocation.format]} · {entry.allocation.published ? copy.published : copy.prepared}</p>{!entry.allocation.published && !sessions.length ? <Button disabled={busy} size="small" onClick={() => { void act("publish_allocation", { ...base, allocationId: entry.allocation!.id }); }}>{copy.publishAllocation}</Button> : null}</div> : null}</section> : entry.allocation ? <p>{copy.format}: {copy[entry.allocation.format]}</p> : null}
    {committee ? <ActionForm name={copy.assign} busy={busy} button={copy.assign} submit={(form) => { void act("assign", { ...base, categoryId: value(form, "assignCategory"), judgeId: value(form, "judge") }); }}>{category("assignCategory")}<Field id={prefix + "judge"} label={copy.judgeId} /><p>{copy.assignmentHint}</p></ActionForm> : null}
  </div>
    {hasSchedule || science && entry.allocation && sessions.length ? <AllocationScheduleTools locale={locale} entry={entry} sessions={sessions} canEdit={science} busy={busy} act={act} /> : null}
    {presenter && (presenter.state !== "not_open" || science) ? <PresenterRsvpTools key={presenter.allocationId} locale={locale} request={presenter} canOpen={science} busy={busy} base={base} act={act} /> : null}
    {materials}
    {science && entry.onsite ? <StaffOnsiteControls key={entry.onsite.allocationId} locale={locale} submissionId={entry.id} expectedVersion={entry.version} onsite={entry.onsite} busy={busy} act={act} /> : null}
    <section><h3>{copy.progress}</h3><p>{copy.completed}: {entry.assignments.filter((item) => item.status === "completed" && !item.requiresReassignment).length} / {settings?.judgeCount ?? copy.unset}</p>
      <ul>{entry.assignments.map((item) => <li key={item.id}>
        <bdi>{item.judgeId}</bdi> · <span>{statusLabel(locale, item.status)}</span>
        {item.requiresReassignment ? <p>{onsite.reassignment}</p> : null}
        {committee && (item.status === "conflict" || item.requiresReassignment) ? <ActionForm name={copy.reassign} busy={busy} button={copy.reassign}
          submit={(form) => { void act("reassign", { ...base, assignmentId: item.id, judgeId: String(form.get(item.id + "replacement") ?? "") }); }}>
          <Field id={item.id + "replacement"} label={copy.replacement} />
        </ActionForm> : null}
      </li>)}</ul>
      {entry.judgingBasis.length ? <details><summary>{copy.scoreBasis}</summary><p>{settings?.tieRule}</p>{entry.judgingBasis.map((basis) => <article key={basis.assignmentId} lang="en" dir="ltr"><h4>{basis.judgeId}</h4><dl>{basis.rubric.map((criterion) => <div key={criterion.id}><dt>{criterion.label} ({criterion.min}–{criterion.max})</dt><dd>{basis.scorecard.scores.find((score) => score.criterionId === criterion.id)?.value ?? "—"}</dd></div>)}</dl><p>{basis.scorecard.comments}</p></article>)}</details> : null}
    </section>
    <AwardTools key={entry.award?.id} locale={locale} entry={entry} settings={settings} reconciliation={reconciliation} busy={busy} act={act} science={science} committee={committee} />
  </details>;
}
function JudgeCard({ assignment, busy, act, canScore }: { assignment: ResearchAssignment; busy: boolean; act: Action; canScore: boolean }) {
  const copy = researchStaffCopy.en, [scores, setScores] = useState<Record<string, string>>(() => Object.fromEntries(assignment.scorecard?.scores.map((row) => [row.criterionId, String(row.value)]) ?? [])), [comments, setComments] = useState(assignment.scorecard?.comments ?? ""), [reason, setReason] = useState(""), [timeLocked, setTimeLocked] = useState(() => Date.parse(assignment.lockAt) <= Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => { const remaining = Date.parse(assignment.lockAt) - Date.now(); setTimeLocked(remaining <= 0); if (remaining > 0) timer = setTimeout(check, Math.min(2147483647, remaining)); };
    check(); return () => clearTimeout(timer);
  }, [assignment.lockAt]);
  const mayRecuse = canScore && ["assigned", "draft", "completed"].includes(assignment.status);
  const scoreLocked = timeLocked || assignment.scoreLocked === true;
  const locked = !mayRecuse || scoreLocked;
  const base = { assignmentId: assignment.id, expectedVersion: assignment.version };
  function save(submit: boolean) {
    if (busy || locked) return;
    const scorecard = { scores: Object.entries(scores).filter(([, value]) => value !== "").map(([criterionId, value]) => ({ criterionId, value: Number(value) })), comments };
    void act("judge", { ...base, scorecard, submit });
  }

  return (
    <article className="staff-panel" lang="en" dir="ltr">
      <h2>{assignment.title}</h2>
      <p>{statusLabel("en", assignment.status)} · {copy.lock} <time dateTime={assignment.lockAt}>{formatWindowInstant(assignment.lockAt, "en")}</time></p>
      {scoreLocked ? <p className="research-judge-lock">{onsiteCopy.en.scoresLocked}</p> : null}
      <section className="research-packet"><h3>{assignment.packet.title}</h3><p>{assignment.packet.body}</p></section>
      {mayRecuse && assignment.approvedFiles ? <JudgeApprovedMaterials assignmentId={assignment.id} files={assignment.approvedFiles} /> : null}
      <form onSubmit={(event) => { event.preventDefault(); save(true); }}>
        <fieldset disabled={busy || locked}>
          <legend>{copy.judgeTitle}</legend>
          {assignment.rubric.map((criterion) => <Field key={criterion.id} id={`${assignment.id}-${criterion.id}`} label={`${criterion.label} (${criterion.min}–${criterion.max})`}>
            <input className="field-input" id={`${assignment.id}-${criterion.id}`} type="number" step="any" required min={criterion.min} max={criterion.max}
              value={scores[criterion.id] ?? ""} onChange={(event) => setScores((current) => ({ ...current, [criterion.id]: event.target.value }))} />
          </Field>)}
          <Field id={`${assignment.id}-comments`} label={copy.comments} multiline required={false} value={comments} change={setComments} />
          <div className="staff-actions">
            <Button variant="secondary" size="small" onClick={() => save(false)}>{copy.saveDraft}</Button>
            <Button size="small" type="submit">{copy.submit}</Button>
          </div>
        </fieldset>
      </form>
      <ActionForm name={copy.conflict} busy={busy || !mayRecuse} button={copy.conflict} submit={() => { void act("conflict", { ...base, reason }); }}>
        <Field id={`${assignment.id}-conflict`} label={copy.conflictReason} value={reason} change={setReason} multiline maxLength={3000} />
      </ActionForm>
    </article>
  );
}
export function StaffResearchWorkspace({ locale, roles, mode = "staff" }: { locale: Locale; roles: readonly Role[]; mode?: "staff" | "judge" }) {
  const copy = researchStaffCopy[locale], admin = roles.includes("superAdmin"), science = roles.includes("scientificAdministrator"), committee = roles.includes("judgingCommittee"), [data, setData] = useState<ResearchResponse>({ state: "loading" }), [settings, setSettings] = useState<ResearchResponse["policy"] | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const { data: materials, entries: materialEntries, refresh: refreshMaterials } = useResearchMaterials(staffMaterialsEndpoint, mode === "staff" && (science || admin));
  const awardCategories = new Map(data.awardReconciliation?.map((category) => [category.categoryId, category]));
  const operation = useRef<{ fingerprint: string; id: string } | null>(null), token = useRef<string | undefined>(undefined), lock = useRef(false), active = useRef(true), pending = useRef(new Set<AbortController>()), feedback = useRef<HTMLParagraphElement>(null), generation = useRef(0), view = mode === "staff" ? "list" : "judge_queue";
  const error = useCallback((state: string) => state === "closed" ? copy.closed : state === "area-not-ready" ? copy.notReady : ["settings-incomplete", "not-ready"].includes(state) ? copy.incomplete : state === "supervisor-required" ? copy.supervisorRequired : ["judging-incomplete", "reviews-incomplete"].includes(state) ? copy.judgingIncomplete : state === "invalid" ? copy.invalid : state === "locked" ? copy.locked : ["conflict", "operation-conflict"].includes(state) ? copy.changed : copy.unavailable, [copy]);
  const request = useCallback(async (options: { action?: string; payload?: Record<string, unknown>; withSettings?: boolean }): Promise<ResearchResponse> => { const controller = new AbortController(); pending.current.add(controller); const fingerprint = options.action ? JSON.stringify([options.action, options.payload]) : ""; if (options.action && operation.current?.fingerprint !== fingerprint) operation.current = { fingerprint, id: crypto.randomUUID() }; try { const response = await fetch("/api/staff-portal/research-event" + (options.action ? "" : "?" + new URLSearchParams({ view, ...(options.withSettings ? { settings: "1" } : {}) })), { method: options.action ? "POST" : "GET", credentials: "same-origin", cache: "no-store", signal: controller.signal, ...(options.action ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: options.action, payload: options.payload, operationId: operation.current?.id, formToken: token.current }) } : {}) }); if (!response.headers.get("content-type")?.includes("application/json")) return { state: "unavailable" }; const value = await response.json() as ResearchResponse; if (value?.formToken) token.current = value.formToken; if (options.action && value?.state !== "unavailable") operation.current = null; return value && typeof value.state === "string" ? value : { state: "unavailable" }; } catch { return { state: "unavailable" }; } finally { pending.current.delete(controller); } }, [view]);
  const load = useCallback(async () => {
    const gen = ++generation.current;
    const value = await request({ withSettings: mode === "staff" });
    if (!active.current || gen !== generation.current) return;
    setData(value);
    setSettings(value.policy ?? null);
  }, [request, mode]);
  useEffect(() => { active.current = true; const controllers = pending.current; void load(); return () => { active.current = false; for (const controller of controllers) controller.abort(); }; }, [load]);
  useEffect(() => { if (message) feedback.current?.focus(); }, [message]);
  const act: Action = async (action, payload) => {
    if (lock.current || !token.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    const { state } = await request({ action, payload });
    if (active.current) {
      const succeeded = researchSuccess(state);
      const schedule = scheduleCopy[locale];
      const onsite = onsiteCopy[locale];
      const awards = awardCopy[locale];
      const assign = action === "assign" || action === "reassign";
      const onsiteError = state === "pi-required" ? onsite.piRequired : state === "allocation-required" ? onsite.allocationRequired
        : state === "coi" ? mode === "judge" ? onsite.judgeConflict : onsite.conflict
          : assign && state === "duplicate" ? onsite.duplicateJudge : assign && state === "full" ? onsite.judgeLimit : null;
      const scheduleError = state === "full" && !assign ? schedule.full : state === "overlap" ? schedule.overlap
        : state === "schedule-required" ? schedule.required : state === "locked" && action === "save_presentation_session" ? schedule.locked : null;
      const awardError = state === "tie-resolution-required" ? awards.reviewTie
        : state === "reconciliation-required" || action === "prepare_award" && ["conflict", "reviews-incomplete"].includes(state) ? awards.reconciliationChanged
        : action === "confirm_award" && state === "conflict" ? awards.supervisorChanged
        : action === "publish_award" && state === "conflict" ? copy.changed
        : ["confirm_award", "publish_award"].includes(action) && state === "reviews-incomplete" ? awards.staleBasis : null;
      const scheduleReload = presentationScheduleAction(action) && ["full", "locked", "conflict"].includes(state);
      const onsiteReload = (onsiteAction(action) && state === "conflict")
        || (mode === "judge" && ["coi", "locked", "denied"].includes(state));
      if (succeeded || scheduleReload || onsiteReload || awardError || state === "schedule-required") await load();
      if (succeeded && (action === "publish_allocation" || action === "publish_presentation_slot" || action === "settings")) await refreshMaterials();
      if (active.current) {
        setMessage(succeeded ? copy.saved : awardError ?? onsiteError ?? scheduleError ?? error(state));
        setBusy(false);
      }
    }
    lock.current = false;
  };
  return <div className="research-workspace" data-testid={`research-${mode}`}>
    {mode === "judge" && (admin || science || committee) ? <Link href={`/${locale}/staff/research-judging`}>{copy.staff}</Link> : null}
    {mode === "staff" && (admin || roles.includes("facultyJudge")) ? <Link href="/en/judge/research" lang="en" dir="ltr">{researchStaffCopy.en.judge}</Link> : null}
    <p role="status" tabIndex={-1} ref={feedback}>{busy ? copy.loading : message}</p>
    <Button disabled={busy} variant="secondary" size="small" onClick={() => { void load(); }}>{copy.refresh}</Button>
    {!researchSuccess(data.state) ? <p role="status">{data.state === "loading" ? copy.loading : error(data.state)}</p> : mode === "staff" ? <>
      {settings?.settings ? <>
        <section className="staff-panel"><h2>{copy.settings}</h2><p>{copy.settingsVersion}: {settings.version} · {copy.enabled}: {settings.enabled ? copy.yes : copy.no} · {copy.ready}: {settings.ready ? copy.yes : copy.no}</p><p>{copy.incomplete}</p></section>
        {science || admin ? <SettingsEditor key={settings.version} locale={locale} initial={settings.settings} version={settings.version ?? 0} busy={busy} act={act} /> : null}
      </> : settings ? <p>{error(settings.state)}</p> : null}
      {data.presentationSessions ? <PresentationSessionsPanel locale={locale} sessions={data.presentationSessions} canEdit={science || admin} busy={busy} act={act} /> : null}
      {data.awardReconciliation ? <AwardReconciliation locale={locale} categories={data.awardReconciliation} entries={data.entries ?? []} settings={settings?.settings} /> : null}
      <section><h2>{copy.entries}</h2>{!data.entries?.length ? <p>{copy.empty}</p> : data.entries.map((entry) => {
        const materialEntry = materials ? materialEntries.get(entry.id) : undefined;
        const reconciliation = data.awardReconciliation ? awardCategories.get(entry.categoryId ?? "") ?? null : undefined;
        return <EntryTools key={`${entry.id}-${entry.version}`} locale={locale} entry={entry} settings={settings?.settings} sessions={data.presentationSessions ?? []} busy={busy} act={act} science={science || admin} committee={committee || science || admin}
          reconciliation={reconciliation}
          materials={materials && materialEntry ? <StaffMaterials key={materialEntry.allocationId} locale={locale} entry={materialEntry} formToken={materials.formToken} uploadsEnabled={materials.uploadsEnabled} refresh={refreshMaterials} /> : undefined} />;
      })}</section>
      {(science || admin) ? <StaffResearchCertificates locale={locale} admin={admin} /> : null}
      {(science || admin) && data.closeout ? <ResearchCloseout locale={locale} closedAt={data.closeout.closedAt} busy={busy} act={act} /> : null}
    </> : <><p>{copy.judgeHint}</p>{!roles.includes("facultyJudge") ? <p>{copy.oversight}</p> : null}{!data.assignments?.length ? <p>{copy.noAssignments}</p> : data.assignments.map((assignment) => <JudgeCard key={`${assignment.id}-${assignment.version}`} assignment={assignment} busy={busy} act={act} canScore={roles.includes("facultyJudge")} />)}</>}</div>;
}

