"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ResearchCertificateOwner } from "@/features/research-judging/research-certificate-owner";
import type { Locale } from "@/lib/i18n";
import type { Role } from "@/lib/permissions/contract";
import { DECISION_INSTRUCTION_LIMIT, isArabicDecisionInstructions } from "@/features/submissions/decision-instructions";
import { countAbstractWords } from "@/features/submissions/validation";
import { requestResearch } from "./research-client";
import { emptyResearchSettings, SCIENCE_QUERY_LIMIT, SCIENCE_STAGES, type ResearchAssignment, type ResearchCriterion, type ResearchDetail, type ResearchPacket, type ResearchPayload, type ResearchResponse, type ResearchReviewSummary, type ResearchScorecard, type ResearchSettings, type ScientificQueueCursor, type ScientificQueuePage, type ScientificQueueStage, type ScientificQueueSubmission } from "./research-contract";
import { researchCopy, reviewCopy } from "./research-copy";
import { ReviewerAdvisory } from "./advisory-panel";
import { ABSTRACT_ANCHORS, ABSTRACT_RUBRIC, abstractWeightedTotal, type AbstractCriterionId, type RecommendedBand } from "./abstract-rubric";
import { AdditionalAbstractReview, CriterionDisagreement, FixedAbstractRubric, RecommendedAbstractBand, ScreeningChecklist, ScreeningSettingsEditor } from "./screening-panel";
import type { ScreeningReview } from "./screening-contract";
import { SubmissionWindowPanel } from "./submission-window-panel";
import { screeningCopy } from "./screening-copy";
import { formatStaffNumber } from "./console-shell";

type Act = (payload: ResearchPayload, success?: string) => Promise<ResearchResponse>;
const successful = (state: string) => ["ready", "updated", "created", "prepared", "published", "assigned"].includes(state);
const errorText = (state: string, locale: Locale) => state === "recipient-unavailable" ? researchCopy[locale].recipientUnavailable
  : state === "preview-too-large" ? researchCopy[locale].previewTooLarge
  : researchCopy[locale].errors[state as keyof typeof researchCopy.en.errors] ?? researchCopy[locale].errors.unavailable;
const bodyKeys = ["background", "objectives", "methods", "results", "limitations", "conclusion"] as const;
const bodyLabels = ["Background", "Objectives", "Methods", "Results", "Limitations", "Conclusion"];
const DECISION_BATCH_LIMIT = 200;
const BATCH_RECHECK_REQUIRED = new Set(["batch-conflict", "recipient-unavailable", "reviews-incomplete", "screening-required", "investigation-open", "review-locked"]);
const SCIENCE_READ_AREAS = ["settings", "screening-settings", "window", "reviewers"] as const;
type ScienceReadArea = typeof SCIENCE_READ_AREAS[number];
type ScienceSelection = { id: string; reference: string; response?: ResearchResponse; refreshing?: boolean };
type ScienceQueueRequest = { query: string; stage: ScientificQueueStage; cursors: ScientificQueueCursor[] };
type DecisionSelection = { submissionId: string; decisionId: string };

function scienceStage(value: string | null): ScientificQueueStage {
  return SCIENCE_STAGES.find((stage) => stage === value) ?? "all";
}

function acceptsScienceDecision(status: string) {
  return status === "submitted" || status === "scientific_review";
}

function isQueuePage(response: ResearchResponse): response is Omit<ResearchResponse, "submissions"> & ScientificQueuePage {
  return response.state === "ready" && response.submissions !== undefined && response.stageCounts !== undefined
    && response.total !== undefined && response.nextCursor !== undefined;
}

function currentDecisionDraft(submission: ScientificQueueSubmission) {
  return submission.workStage === "publication" && submission.decision?.state === "draft" && submission.decision.outcome !== "revise"
    ? submission.decision : null;
}
const toLocal = (value: string | null) => value ? new Date(Date.parse(value) + 3 * 3600000).toISOString().slice(0, 16) : "";
const toInstant = (value: string) => value ? new Date(value + ":00+03:00").toISOString() : null;
function Field({ id, label, value, onChange, multiline = false, type = "text", scientific = false, required = false, maxLength, children }: { id: string; label: ReactNode; value?: string; onChange?: (value: string) => void; multiline?: boolean; type?: string; scientific?: boolean; required?: boolean; maxLength?: number; children?: ReactNode }) {
  return <div className="field"><label className="field-label" htmlFor={id}>{label}</label>{children ?? (multiline ? <textarea id={id} className="field-input" value={value} onChange={(event) => onChange?.(event.target.value)} rows={4} maxLength={maxLength ?? 12000} dir={scientific ? "ltr" : undefined} lang={scientific ? "en" : undefined} required={required} /> : <input id={id} className="field-input" value={value} onChange={(event) => onChange?.(event.target.value)} type={type} step={type === "number" ? "any" : undefined} maxLength={maxLength} dir={scientific || type === "datetime-local" ? "ltr" : undefined} lang={scientific ? "en" : undefined} required={required} />)}</div>;
}

function useResearchWorkspace(locale: Locale, request = requestResearch) {
  const active = useRef(true), token = useRef<string | undefined>(undefined), lock = useRef(false), pending = useRef(new Set<AbortController>()), feedback = useRef<HTMLParagraphElement>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [failed, setFailed] = useState(false);
  useEffect(() => { active.current = true; const requests = pending.current; return () => { active.current = false; for (const controller of requests) controller.abort(); }; }, []);
  useEffect(() => { if (message) feedback.current?.focus(); }, [message]);
  const read = useCallback(async (options: Parameters<typeof requestResearch>[1], reportError = true) => {
    const controller = new AbortController(); pending.current.add(controller);
    const abort = () => controller.abort();
    const callerSignal = options?.signal;
    if (callerSignal?.aborted) abort();
    else callerSignal?.addEventListener("abort", abort, { once: true });
    const response = await request(undefined, { ...options, signal: controller.signal }); pending.current.delete(controller);
    callerSignal?.removeEventListener("abort", abort);
    if (!active.current || controller.signal.aborted) return { state: "cancelled" };
    if (response.formToken) token.current = response.formToken;
    if (reportError && !successful(response.state)) { setMessage(errorText(response.state, locale)); setFailed(true); }
    return response;
  }, [locale, request]);
  const act = useCallback<Act>(async (payload, success) => {
    if (lock.current || !token.current) return { state: "unavailable" };
    lock.current = true; setBusy(true); setMessage(""); setFailed(false);
    const controller = new AbortController(); pending.current.add(controller);
    const response = await request({ ...payload, formToken: token.current }, { signal: controller.signal }); pending.current.delete(controller);
    lock.current = false; if (!active.current || controller.signal.aborted) return { state: "cancelled" };
    if (response.formToken) token.current = response.formToken;
    setBusy(false); setFailed(!successful(response.state)); setMessage(successful(response.state) ? success ?? researchCopy[locale].saved : errorText(response.state, locale)); return response;
  }, [locale, request]);
  return { read, act, busy, feedback: <p ref={feedback} tabIndex={-1} role={failed ? "alert" : "status"} className={message ? "staff-feedback" : "staff-feedback staff-feedback--empty"}>{busy ? researchCopy[locale].loading : message}</p> };
}

type SettingsDraft = Omit<ResearchSettings, "rubric"> & { rubric: { id: string; label: string; weight: string; min: string; max: string }[] };
function SettingsEditor({ locale, initial, version, busy, act, onSaved }: { locale: Locale; initial: ResearchSettings; version: number; busy: boolean; act: Act; onSaved: () => void }) {
  const text = researchCopy[locale], [draft, setDraft] = useState<SettingsDraft>(() => ({ ...initial, rubric: ABSTRACT_RUBRIC.map((row) => ({ ...row, weight: String(row.weight), min: String(row.min), max: String(row.max) })) }));
  const change = <K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  return <details className="staff-panel staff-research-settings"><summary>{text.settings}</summary><p>{text.settingsHint}</p>
    <form onSubmit={(event) => { event.preventDefault(); const settings: ResearchSettings = { ...draft, rubric: draft.rubric.map((row) => ({ ...row, weight: Number(row.weight), min: Number(row.min), max: Number(row.max) })) }; void act({ action: "save-settings", version, settings }, text.settingsSaved).then((response) => { if (successful(response.state)) onSaved(); }); }}>
      <fieldset disabled={busy} className="staff-research-fields"><legend className="sr-only">{text.settings}</legend>
        <div className="staff-research-grid">{(["reviewDeadline"] as const).map((key) => <Field key={key} id={`research-${key}`} label={text[key]} type="datetime-local" value={toLocal(draft[key])} onChange={(value) => change(key, toInstant(value))} />)}
        {(["reviewersPerAbstract", "keywordCount"] as const).map((key) => <Field key={key} id={`research-${key}`} label={text[key]} type="number" value={draft[key] === null ? "" : String(draft[key])} onChange={(value) => change(key, value === "" ? null : Number(value))} />)}</div>
        {(["specialties", "studyTypes"] as const).map((key) => <fieldset key={key} className="staff-research-collection"><legend>{text[key]}</legend>{draft[key].map((row, index) => <div key={index} className="staff-research-option">
          <Field id={`research-${key}-${index}-id`} label={text.id} scientific required value={row.id} onChange={(value) => change(key, draft[key].map((item, i) => i === index ? { ...item, id: value } : item) as SettingsDraft[typeof key])} />
          <Field id={`research-${key}-${index}-label`} label={text.label} scientific required value={row.label} onChange={(value) => change(key, draft[key].map((item, i) => i === index ? { ...item, label: value } : item) as SettingsDraft[typeof key])} />
          {key === "studyTypes" ? <Field id={`research-${key}-${index}-template`} label={text.template}><select id={`research-${key}-${index}-template`} className="field-input" required value={(row as ResearchSettings["studyTypes"][number]).template} onChange={(event) => change("studyTypes", draft.studyTypes.map((item, i) => i === index ? { ...item, template: event.target.value as "research" | "case_report" } : item))}><option value="">{text.choose}</option><option value="research">{text.research}</option><option value="case_report">{text.case_report}</option></select></Field> : null}
          <Button variant="secondary" size="small" type="button" onClick={() => change(key, draft[key].filter((_, i) => i !== index) as SettingsDraft[typeof key])}>{text.remove}</Button>
        </div>)}<Button type="button" variant="secondary" size="small" onClick={() => key === "specialties" ? change(key, [...draft.specialties, { id: "", label: "" }]) : change(key, [...draft.studyTypes, { id: "", label: "", template: "" as "research" }])}>{text.add}</Button></fieldset>)}
        <FixedAbstractRubric locale={locale} />
        <div className="staff-research-grid">{(["blindingPolicy", "correspondingAuthorPolicy", "ongoingPolicy"] as const).map((key) => <Field key={key} id={`research-${key}`} label={text[key]} multiline scientific value={draft[key] ?? ""} onChange={(value) => change(key, value || null)} />)}</div>
        <div className="staff-research-grid">{(["aggregationPolicy", "notApplicablePolicy"] as const).map((key) => <Field key={key} id={`research-${key}`} label={text[key]}><select id={`research-${key}`} className="field-input" value={draft[key] ?? ""} onChange={(event) => change(key, event.target.value || null)}><option value="">{text.choose}</option><option value={key === "aggregationPolicy" ? "weighted_normalized_mean" : "all_required"}>{key === "aggregationPolicy" ? text.weightedMean : text.allRequired}</option></select></Field>)}</div><p className="staff-muted">{text.calculationHint}</p><Button type="submit">{text.saveSettings}</Button>
      </fieldset>
    </form>
  </details>;
}

function ScientificReviewResults({ locale, summary, showScorecards }: { locale: Locale; summary: ResearchReviewSummary; showScorecards: boolean }) {
  const text = researchCopy[locale], number = (value: number) => new Intl.NumberFormat(locale === "ar" ? "ar-SA" : "en-GB", { maximumFractionDigits: 2 }).format(value);
  return <section className="staff-research-section" aria-label={text.reviewResults}>
    <h4 id="science-review-results" tabIndex={-1}>{text.reviewResults}</h4>
    <p>{text.reviewsHint}</p>
    <p>{text.reviewCount}: {number(summary.completedReviews)} / {summary.requiredReviews === null ? text.unset : number(summary.requiredReviews)}</p>
    <p className="staff-note">{summary.requiredReviews !== null && summary.completedReviews >= summary.requiredReviews ? text.quorumComplete : text.quorumIncomplete}</p>
    <p><strong>{text.meanScore}: {summary.meanScore === null ? "—" : `${number(summary.meanScore)} / ${number(100)}`}</strong></p>
    {!summary.reviews.length ? <p>{text.noScores}</p> : summary.reviews.map((review, index) => <details className="staff-research-results" key={review.assignmentId} open={showScorecards || undefined}>
      <summary>{text.reviewNumber} {number(index + 1)} · {text.total}: {number(review.total)} / {number(100)}</summary>
      <p>{text.version}: {number(review.submissionVersion)} · {text.rubricVersion}: {number(review.rubricVersion)}</p>
      <div className="staff-table-scroll" tabIndex={0} role="region" aria-label={`${text.reviewNumber} ${number(index + 1)} · ${text.scoreComponents}`}>
        <table className="staff-table">
          <thead><tr><th scope="col">{text.component}</th><th scope="col">{text.score}</th><th scope="col">{text.weight}</th></tr></thead>
          <tbody>{review.rubric.map((criterion) => <tr key={criterion.id}>
            <th scope="row" lang="en" dir="ltr">{criterion.label}</th>
            <td>{number(review.scorecard.scores.find((score) => score.criterionId === criterion.id)!.value)} ({number(criterion.min)}–{number(criterion.max)})</td>
            <td>{number(criterion.weight)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>{text.recommendation}: {text[review.scorecard.recommendation]}</p>
      <h5>{text.comments}</h5>
      <p lang="en" dir="ltr" className="staff-research-comment">{review.scorecard.comments || "—"}</p>
    </details>)}
  </section>;
}

function ScienceDetail({ locale, detail, initialPacket, reviewSummary, reviewAssignments, eligibleReviewerIds, committeeReviewRequired = false, screening, recommendedBand, reviewerRoster, canManage, busy, act, onClose, onChanged, reloadReviewers, advisoryAvailable }: { locale: Locale; detail: ResearchDetail; initialPacket: ResearchPacket | null; reviewSummary?: ResearchReviewSummary; reviewAssignments?: ResearchResponse["reviewAssignments"]; eligibleReviewerIds?: string[]; committeeReviewRequired?: boolean; screening?: ScreeningReview; recommendedBand?: RecommendedBand; reviewerRoster?: ResearchResponse; canManage: boolean; busy: boolean; act: Act; onClose: () => void; onChanged: (reviewerAssignmentsChanged?: boolean) => void; reloadReviewers: () => void; advisoryAvailable: boolean }) {
  const text = researchCopy[locale], [packet, setPacket] = useState<ResearchPacket>(initialPacket ?? detail.document), [attested, setAttested] = useState(false), [reviewerId, setReviewerId] = useState("");
  const [outcome, setOutcome] = useState<"" | "accept" | "reject">(""), [reason, setReason] = useState(""), [instructions, setInstructions] = useState("");
  const [instructionsArabic, setInstructionsArabic] = useState("");
  const heading = useRef<HTMLHeadingElement>(null); useEffect(() => { heading.current?.focus(); }, []);
  const words = countAbstractWords(packet.body);
  const reviewerIds = new Set(reviewAssignments?.map((assignment) => assignment.reviewerId));
  const eligible = eligibleReviewerIds && new Set(eligibleReviewerIds);
  const reviewers = reviewerRoster?.state === "ready"
    ? (reviewerRoster.reviewers ?? []).filter((reviewer) => !reviewerIds.has(reviewer.id) && (!eligible || eligible.has(reviewer.id)))
    : [];
  const versionOpen = acceptsScienceDecision(detail.status);
  const assignmentAllowed = versionOpen && screening?.current && initialPacket !== null;
  const rejectOnly = screening?.status === "failed_final" && recommendedBand === "reject";
  const requiredReviews = reviewSummary?.requiredReviews;
  const assignedReviews = reviewAssignments?.filter(({ status }) => status === "assigned" || status === "draft" || status === "completed").length;
  const assignmentComplete = assignedReviews !== undefined && requiredReviews != null && assignedReviews >= requiredReviews;
  const replacementNeeded = assignmentAllowed && !assignmentComplete && assignedReviews !== undefined && assignedReviews < (reviewAssignments?.length ?? 0);
  const canAssign = assignmentAllowed && !assignmentComplete && !committeeReviewRequired;
  const reviewersComplete = reviewSummary && requiredReviews != null && reviewSummary.completedReviews >= requiredReviews;
  let decisionBlock = "";
  if (!versionOpen) decisionBlock = text.decisionClosed;
  else if (screening?.investigation) decisionBlock = text.decisionInvestigation;
  else if (!screening) decisionBlock = text.decisionUnavailable;
  else if (!rejectOnly && !screening.current) decisionBlock = text.decisionScreening;
  else if (!rejectOnly && (requiredReviews == null || (reviewSummary?.completedReviews ?? 0) < requiredReviews)) decisionBlock = text.decisionQuorum;
  const decisionValue = rejectOnly && outcome === "accept" ? "" : outcome;
  const arabicReady = isArabicDecisionInstructions(instructions, instructionsArabic);
  const decisionReady = !!(decisionValue && reason.trim() && arabicReady);
  function changePacket(next: ResearchPacket) { setPacket(next); setAttested(false); }
  const after = async (payload: ResearchPayload) => {
    const response = await act(payload);
    if (!successful(response.state)) return;
    const assignmentChanged = payload.action === "assign" || payload.action === "auto-assign";
    if (assignmentChanged) setReviewerId("");
    onChanged(assignmentChanged);
  };
  return <section id="science-selected-abstract" className="staff-panel staff-research-detail" aria-label={text.packet}><div className="staff-detail-head"><h3 ref={heading} tabIndex={-1}><bdi>{detail.reference}</bdi></h3><Button variant="secondary" size="small" disabled={busy} onClick={onClose}>{text.close}</Button></div>
    {!canManage ? <p className="staff-note">{text.oversight}</p> : null}
    {committeeReviewRequired ? <div className="staff-note">
      <p>{text.committeeDecisionHint}</p>
      {reviewSummary ? <Button variant="secondary" size="small" onClick={() => document.getElementById("science-review-results")?.focus()}>{text.readBothReviews}</Button> : null}
    </div> : null}
    {detail.supervisor ? <section className="staff-research-section" aria-label={text.supervisor}><h4>{text.supervisor}</h4><dl><dt>{text.supervisorName}</dt><dd><bdi>{detail.supervisor.fullName}</bdi></dd><dt>{text.supervisorEmail}</dt><dd dir="ltr">{detail.supervisor.email}</dd><dt>{text.supervisorPhone}</dt><dd dir="ltr">{detail.supervisor.phone}</dd></dl><p>{text.supervisorPrivate}</p></section> : null}
    {screening ? <ScreeningChecklist key={screening.sequence} locale={locale} review={screening} submissionId={detail.id} version={detail.version} busy={busy} act={act} onChanged={onChanged} canRecord={canManage && versionOpen} advisoryAvailable={advisoryAvailable} /> : null}
    {!committeeReviewRequired ? <>
      <p>{screeningCopy[locale].recommendation}: <RecommendedAbstractBand locale={locale} band={recommendedBand} /></p>
      <p>{screeningCopy[locale].additionalHint}</p>
    </> : null}
    <h4>{text.packet}</h4><p>{text.packetHint}</p><form onSubmit={(event) => { event.preventDefault(); if (attested) void after({ action: "prepare-packet", submissionId: detail.id, version: detail.version, packet, attestation: true }); }}>
      <fieldset disabled={busy || !canManage || !versionOpen || initialPacket !== null} className="staff-research-fields"><legend className="sr-only">{text.packet}</legend><Field id="packet-title" label={text.scientificTitle} scientific required value={packet.title} onChange={(title) => changePacket({ ...packet, title })} />
        {bodyKeys.map((key, index) => <Field key={key} id={`packet-${key}`} label={<span lang="en" dir="ltr">{bodyLabels[index]}</span>} scientific multiline value={packet.body[key]} onChange={(value) => changePacket({ ...packet, body: { ...packet.body, [key]: value } })} />)}
        <p role="status" lang="en" dir="ltr">{words} / 350 words (including headings)</p>
        {canManage && versionOpen && initialPacket === null ? <><label className="staff-research-check"><input type="checkbox" checked={attested} onChange={(event) => setAttested(event.target.checked)} /><span>{text.attestation}</span></label><Button type="submit" disabled={!attested || words > 350}>{text.savePacket}</Button></> : null}
      </fieldset></form>
    {reviewSummary ? <>
      <ScientificReviewResults locale={locale} summary={reviewSummary} showScorecards={committeeReviewRequired} />
      <CriterionDisagreement locale={locale} summary={reviewSummary} />
      {canManage && versionOpen && screening?.current && reviewersComplete && !committeeReviewRequired ? <AdditionalAbstractReview key={reviewSummary.requiredReviews} locale={locale} submissionId={detail.id} summary={reviewSummary} busy={busy} act={act} onChanged={onChanged} /> : null}
    </> : null}
    {canManage ? <>
      <section className="staff-research-section" aria-label={text.assignment}>
        <h4>{text.assignment}</h4>
        {reviewAssignments && assignedReviews !== undefined ? <div>
          <h5>{text.assignmentHistory}</h5>
          <p>{text.assignmentCoverage} <bdi>{formatStaffNumber(assignedReviews, locale)} / {requiredReviews == null ? text.unset : formatStaffNumber(requiredReviews, locale)}</bdi></p>
          {reviewAssignments.length ? <ul className="staff-research-queue" aria-label={text.assignmentHistory}>{reviewAssignments.map((assignment) => <li key={assignment.reviewerId}>
            <div>
              <p><strong><bdi>{assignment.name ?? text.assignmentUnknownReviewer}</bdi></strong> · {text.assignmentStatuses[assignment.status]}</p>
              {assignment.reason ? <p dir="auto" className="staff-research-comment">{assignment.reason}</p> : null}
            </div>
          </li>)}</ul> : <p>{text.assignmentEmpty}</p>}
        </div> : null}
        {replacementNeeded ? <p className="staff-note">{text.assignmentReplacement}</p> : null}
        {assignmentComplete ? <p>{text.assignmentComplete}</p> : null}
        <p>{text.assignmentHint}</p>
        <Field id="research-reviewer" label={text.reviewer}>
          <select id="research-reviewer" className="field-input" value={reviewerId} disabled={busy || !canAssign || !reviewers.length} onChange={(event) => setReviewerId(event.target.value)}>
            <option value="">{text.choose}</option>
            {reviewers.map((reviewer) => <option key={reviewer.id} value={reviewer.id}>{reviewer.name} · {formatStaffNumber(reviewer.activeAssignments, locale)} {text.workload} · {reviewer.affiliations.join(", ")}</option>)}
          </select>
        </Field>
        {!assignmentAllowed ? <p>{!versionOpen ? text.decisionClosed : !screening?.current ? text.errors["screening-required"] : text.packetMissing}</p> : null}
        {!reviewerRoster ? <p role="status">{text.loading}</p> : reviewerRoster.state !== "ready" ? <div className="staff-actions"><p role="status">{text.reviewerUnavailable}</p><Button variant="secondary" size="small" onClick={reloadReviewers}>{text.reviewerRetry}</Button></div> : canAssign && !reviewers.length ? <p>{eligible ? text.assignmentCandidateEmpty : text.noReviewers}</p> : null}
        <div className="staff-actions">
          <Button disabled={busy || !canAssign || !reviewers.some((reviewer) => reviewer.id === reviewerId)} onClick={() => void after({ action: "assign", submissionId: detail.id, reviewerId })}>{text.assign}</Button>
          <Button variant="secondary" disabled={busy || !canAssign || eligible?.size === 0} onClick={() => void after({ action: "auto-assign", submissionId: detail.id })}>{text.autoAssign}</Button>
        </div>
      </section>
      <section className="staff-research-section" aria-label={text.decision}>
        <h4>{committeeReviewRequired ? text.committeeDecision : text.decision}</h4>
        {decisionBlock ? <p>{decisionBlock}</p> : <>
          <p>{text.decisionHint}</p>
          {rejectOnly ? <p className="staff-note">{text.decisionFinalFailure}</p> : null}
          <form onSubmit={(event) => { event.preventDefault(); if (decisionValue && decisionReady) void after({ action: "decision", submissionId: detail.id, version: detail.version, outcome: decisionValue, reason: reason.trim(), instructions: instructions.trim(), instructionsArabic: instructionsArabic.trim(), revisionDeadline: null }); }}>
            <fieldset disabled={busy} className="staff-research-fields">
              <legend className="sr-only">{text.decision}</legend>
              <Field id="research-outcome" label={text.outcome}>
                <select id="research-outcome" className="field-input" required value={decisionValue} onChange={(event) => setOutcome(event.target.value as typeof outcome)}>
                  <option value="">{text.choose}</option>
                  {!rejectOnly ? <option value="accept">{text.accept}</option> : null}
                  <option value="reject">{text.reject}</option>
                </select>
              </Field>
              <Field id="research-reason" label={text.reason} multiline required maxLength={3000} value={reason} onChange={setReason} />
              <Field id="research-instructions" label={text.instructions} multiline scientific required maxLength={DECISION_INSTRUCTION_LIMIT} value={instructions} onChange={setInstructions} />
              <Field id="research-instructions-ar" label={text.instructionsArabic}>
                <textarea id="research-instructions-ar" lang="ar" dir="rtl" className="field-input" rows={4} required maxLength={DECISION_INSTRUCTION_LIMIT}
                  value={instructionsArabic} onChange={(event) => setInstructionsArabic(event.target.value)} aria-describedby="research-instructions-ar-hint" />
              </Field>
              <p id="research-instructions-ar-hint" className="staff-muted">{text.instructionsArabicHint}</p>
              <Button type="submit" disabled={!decisionReady}>{text.saveDecision}</Button>
            </fieldset>
          </form>
        </>}
      </section>
    </> : null}
  </section>;
}

export function SciencePanel({ locale, roles, initialStage = null, request }: { locale: Locale; roles: readonly Role[]; initialStage?: string | null; request?: typeof requestResearch }) {
  const text = researchCopy[locale];
  const { read, act, busy, feedback } = useResearchWorkspace(locale, request);
  const admin = roles.includes("superAdmin");
  const canManage = roles.includes("scientificAdministrator") || admin;
  const requests = useRef<Partial<Record<ScienceReadArea, AbortController>>>({});
  const queueRequestController = useRef<AbortController>(null);
  const detailRequest = useRef<AbortController>(null);
  const lastOpenButton = useRef<HTMLButtonElement>(null);
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const [sections, setSections] = useState<Partial<Record<ScienceReadArea, ResearchResponse>>>({});
  const [selection, setSelection] = useState<ScienceSelection | null>(null);
  const [selectedDecisions, setSelectedDecisions] = useState<DecisionSelection[]>([]);
  const [batch, setBatch] = useState<{ response: ResearchResponse; operationId: string; ids: string[]; invalidated?: boolean } | null>(null);
  const [queueRequest, setQueueRequest] = useState<ScienceQueueRequest>(() => ({ query: "", stage: scienceStage(initialStage), cursors: [] }));
  const [queueResult, setQueueResult] = useState<{ request: ScienceQueueRequest; response: ResearchResponse }>();

  const closeDetail = useCallback((restoreFocus = false) => {
    detailRequest.current?.abort();
    setSelection(null);
    if (restoreFocus) (lastOpenButton.current?.isConnected ? lastOpenButton.current : queueHeading.current)?.focus();
  }, []);

  const readArea = useCallback(async (area: ScienceReadArea) => {
    requests.current[area]?.abort();
    const controller = new AbortController();
    requests.current[area] = controller;
    const response = await read({ area, signal: controller.signal }, false);
    if (controller.signal.aborted || response.state === "cancelled") return;
    setSections((current) => ({ ...current, [area]: response }));
  }, [read]);

  const changeQueue = useCallback((change: Partial<ScienceQueueRequest> = {}) => {
    queueRequestController.current?.abort();
    setQueueRequest((current) => ({ ...current, ...change }));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    queueRequestController.current = controller;
    const { cursors, query, stage } = queueRequest;
    const timer = window.setTimeout(async () => {
      if (controller.signal.aborted) return;
      const response = await read({ area: "list-page", query, stage, cursor: cursors.at(-1) ?? null, signal: controller.signal }, false);
      if (controller.signal.aborted || response.state === "cancelled") return;
      if (isQueuePage(response)) {
        if (cursors.length && !response.submissions.length) {
          changeQueue({ cursors: [] });
          return;
        }
        const visibleDecisions = new Map(response.submissions.map((item) => [item.id, currentDecisionDraft(item)?.id]));
        setSelectedDecisions((current) => current.filter(({ submissionId, decisionId }) =>
          !visibleDecisions.has(submissionId) || visibleDecisions.get(submissionId) === decisionId));
      } else if (response.state === "denied" || response.state === "closed") {
        closeDetail();
        setSelectedDecisions([]);
        setBatch(null);
      }
      setQueueResult({ request: queueRequest, response });
    }, query.trim() ? 200 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [changeQueue, closeDetail, queueRequest, read]);

  const load = useCallback(() => {
    for (const area of SCIENCE_READ_AREAS) void readArea(area);
  }, [readArea]);
  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const reloadWindow = useCallback(() => void readArea("window"), [readArea]);
  async function open(id: string, reference: string, update = false) {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setSelection((current) => update && current?.id === id ? { ...current, refreshing: true } : { id, reference });
    const response = await read({ area: "submission", submissionId: id, signal: controller.signal }, false);
    if (controller.signal.aborted || response.state === "cancelled") return;
    setSelection({ id, reference, response: response.state === "ready" && response.submission?.id !== id ? { state: "unavailable" } : response });
  }

  function reloadSelected() {
    if (selection) void open(selection.id, selection.reference, true);
  }

  const list = queueResult?.request === queueRequest ? queueResult.response : undefined;
  const page = list && isQueuePage(list) ? list : undefined;
  const { query, stage, cursors } = queueRequest;
  const matchingPage = queueResult?.request.query === query && isQueuePage(queueResult.response) ? queueResult.response : undefined;
  const stageCounts = matchingPage?.stageCounts;
  const refreshing = list === undefined;
  const nextCursor = page?.nextCursor;
  const canGoBack = !refreshing && cursors.length > 0;
  const showPager = cursors.length > 0 || !!nextCursor || (refreshing && matchingPage && queueResult?.request.stage === stage
    && (!!matchingPage.nextCursor || queueResult.request.cursors.length > 0));
  const settings = sections.settings;
  const screeningSettings = sections["screening-settings"];
  const windowSettings = sections.window;
  const setupError = [settings, screeningSettings, windowSettings].some((section) => section && section.state !== "ready");
  const accessEnded = list?.state === "denied" || list?.state === "closed";
  const number = (value: number) => formatStaffNumber(value, locale);
  const selected = selection?.response;
  const details = selected?.state === "ready" ? selected.submission : undefined;
  const decisionIds = selectedDecisions.map(({ decisionId }) => decisionId);
  const batchCurrent = batch?.ids.every((id) => decisionIds.includes(id));

  return <div className="staff-research-workspace" data-testid="science-workspace" lang={locale} dir={locale === "ar" ? "rtl" : "ltr"}>
    <p>{text.description}</p>
    {!canManage ? <p className="staff-note">{text.oversight}</p> : null}
    {feedback}
    <section className="staff-panel" aria-labelledby="science-queue-title" aria-busy={refreshing}>
      <div className="staff-detail-head">
        <h3 id="science-queue-title" ref={queueHeading} tabIndex={-1}>{text.submissions}</h3>
        <Button size="small" variant="secondary" disabled={busy} onClick={() => changeQueue({ cursors: [] })}>{text.queueRefresh}</Button>
      </div>
      {refreshing ? <p role="status">{text.queueRefreshing}</p> : null}
      {list && !page ? <p role="alert">{errorText(list.state, locale)}</p> : null}
      {!accessEnded ? <>
        <div className="staff-research-grid">
          <Field id="science-queue-search" label={text.queueSearch} type="search" value={query} maxLength={SCIENCE_QUERY_LIMIT}
            onChange={(value) => changeQueue({ query: value, cursors: [] })} />
          <Field id="science-queue-stage" label={text.queueStage}>
            <select id="science-queue-stage" className="field-input" value={stage} onChange={(event) => changeQueue({ stage: scienceStage(event.target.value), cursors: [] })}>
              {SCIENCE_STAGES.map((value) => <option key={value} value={value}>
                {text.stages[value]}{stageCounts ? ` (${number(stageCounts[value])})` : ""}
              </option>)}
            </select>
          </Field>
        </div>
        <div className="staff-actions">
          {page ? <p role="status">{page.total
            ? text.queuePage.replace("{count}", number(page.submissions.length)).replace("{total}", number(page.total)).replace("{page}", number(cursors.length + 1))
            : text.queueEmptyPage}</p> : null}
          {query || stage !== "all" ? <Button size="small" variant="secondary" onClick={() => changeQueue({ query: "", stage: "all", cursors: [] })}>{text.queueReset}</Button> : null}
          {decisionIds.length ? <p>{text.queueSelected} <bdi>{number(decisionIds.length)}</bdi></p> : null}
        </div>
        {page && !page.submissions.length ? <p>{page.stageCounts.all || query.trim() ? text.queueNoMatches : text.empty}</p> : null}
        {page?.submissions.length ? <ul className="staff-research-queue">
          {page.submissions.map((submission) => {
            const decision = currentDecisionDraft(submission);
            const checked = !!decision && decisionIds.includes(decision.id);
            const active = selection?.id === submission.id;
            return <li key={submission.id}>
              <div>
                <p><strong lang="en" dir="ltr">{submission.title}</strong></p>
                <p><bdi>{submission.reference}</bdi> · {text.statuses[submission.status as keyof typeof text.statuses] ?? text.status}</p>
                <p>{submission.packetReady ? text.packetReady : text.packetMissing} · {screeningCopy[locale].statuses[submission.screeningStatus ?? "pending"]}</p>
                <p>{submission.requiredReviews === undefined ? text.progress : text.progressWithRequired} <bdi>{number(submission.completedCount)} / {number(submission.assignedCount)}{submission.requiredReviews === undefined ? "" : ` / ${number(submission.requiredReviews)}`}</bdi></p>
                {submission.decision?.outcome === "revise" ? <p>{text.revisionHistory}</p> : null}
                {submission.nextAction === "committee" ? null : <RecommendedAbstractBand locale={locale} band={submission.recommendedBand} />}
              </div>
              <div>
                <p>{text.nextActions[submission.nextAction]}</p>
                {canManage && decision ? <label className="staff-research-check">
                  <input type="checkbox" checked={checked} disabled={busy || !!batch || (!checked && decisionIds.length >= DECISION_BATCH_LIMIT)}
                    onChange={(event) => {
                      const included = event.currentTarget.checked;
                      setSelectedDecisions((current) => included ? [...current, { submissionId: submission.id, decisionId: decision.id }]
                        : current.filter(({ decisionId }) => decisionId !== decision.id));
                    }} />
                  <span>{text.selectDecision} <bdi>{submission.reference}</bdi></span>
                </label> : null}
                <Button size="small" variant="secondary" disabled={busy} aria-expanded={active} aria-controls={active ? "science-selected-abstract" : undefined}
                  onClick={(event) => {
                    lastOpenButton.current = event.currentTarget;
                    if (active && details) document.getElementById("science-selected-abstract")?.querySelector("h3")?.focus();
                    else void open(submission.id, submission.reference);
                  }}>{text.open}</Button>
              </div>
            </li>;
          })}
        </ul> : null}
        {showPager ? <div className="staff-actions">
          <Button size="small" variant="secondary" aria-disabled={!canGoBack} onClick={() => {
            if (canGoBack) changeQueue({ cursors: cursors.slice(0, -1) });
          }}>{text.queuePrevious}</Button>
          <Button size="small" variant="secondary" aria-disabled={!nextCursor} onClick={() => {
            if (nextCursor) changeQueue({ cursors: [...cursors, nextCursor] });
          }}>{text.queueNext}</Button>
        </div> : null}
      </> : null}
    </section>
    {!accessEnded && selection ? details ? <ScienceDetail key={details.id + "-" + details.version + "-" + selected?.packetVersion} locale={locale}
      detail={details} initialPacket={selected?.packet ?? null} reviewSummary={selected?.reviewSummary} screening={selected?.screening} recommendedBand={selected?.recommendedBand}
      reviewAssignments={selected?.reviewAssignments} eligibleReviewerIds={selected?.eligibleReviewerIds} committeeReviewRequired={selected?.committeeReviewRequired}
      reviewerRoster={sections.reviewers} canManage={canManage} busy={busy || selection.refreshing === true} act={act} onClose={() => closeDetail(true)}
      onChanged={(reviewerAssignmentsChanged) => { reloadSelected(); changeQueue(); if (reviewerAssignmentsChanged) void readArea("reviewers"); }}
      reloadReviewers={() => void readArea("reviewers")} advisoryAvailable={!request} />
      : <section id="science-selected-abstract" className="staff-panel" aria-label={text.packet}>
        <div className="staff-detail-head">
          <h3><bdi>{selection.reference}</bdi></h3>
          <Button size="small" variant="secondary" onClick={() => closeDetail(true)}>{text.close}</Button>
        </div>
        {selected ? <div className="staff-actions"><p role="alert">{errorText(selected.state, locale)}</p><Button size="small" variant="secondary" onClick={() => void open(selection.id, selection.reference)}>{text.detailRetry}</Button></div> : <p role="status">{text.detailLoading}</p>}
      </section> : null}
    {canManage && !accessEnded && (decisionIds.length || batch) ? <section className="staff-panel" aria-label={text.batches}>
      <h3>{text.batches}</h3>
      <p>{text.decisionHint}</p>
      {decisionIds.length === DECISION_BATCH_LIMIT ? <p role="status">{text.queueBatchLimit}</p> : null}
      {!batch ? <div className="staff-actions">
        <Button disabled={busy || !page} onClick={() => {
          const operationId = crypto.randomUUID();
          void act({ action: "batch", decisionIds, operationId, stage: "prepare", confirmed: true }).then((response) => {
            if (response.state === "prepared") setBatch({ response, operationId, ids: [...decisionIds] });
            else if (BATCH_RECHECK_REQUIRED.has(response.state)) changeQueue();
          });
        }}>{text.prepareBatch}</Button>
        <Button size="small" variant="secondary" disabled={busy} onClick={() => setSelectedDecisions([])}>{text.queueClearSelection}</Button>
      </div> : <>
        <p className="staff-note">{text.batchWarning}</p>
        <p>{text.batchCount.replace("{count}", number(batch.ids.length))}</p>
        {!batchCurrent ? <p role="alert">{text.errors["batch-conflict"]}</p> : null}
        <ol>{batch.response.decisions?.map((decision) => <li key={decision.id}>
          <bdi>{decision.reference}</bdi> — {text[decision.outcome]}
          <p lang="en" dir="ltr" className="staff-research-comment">{decision.instructions}</p>
          {decision.instructionsArabic ? <p lang="ar" dir="rtl" className="staff-research-comment">{decision.instructionsArabic}</p> : null}
          {decision.revisionDeadline ? <time dateTime={decision.revisionDeadline}>{new Intl.DateTimeFormat(locale === "ar" ? "ar-SA" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh", calendar: "gregory" }).format(new Date(decision.revisionDeadline))}</time> : null}
          <details className="staff-research-results">
            <summary>{text.previewDecisionEmail}</summary>
            {decision.emailPreview?.state === "ready" ? <>
              <p><strong>{text.emailSubject}</strong>{" "}<bdi>{decision.emailPreview.subject}</bdi></p>
              <h4>{text.emailEnglish}</h4>
              <p lang="en" dir="ltr" className="staff-research-comment">{decision.emailPreview.englishText}</p>
              <h4>{text.emailArabic}</h4>
              <p lang="ar" dir="rtl" className="staff-research-comment">{decision.emailPreview.arabicText}</p>
            </> : <p>{text.emailTranslationRequired}</p>}
          </details>
        </li>)}</ol>
        <div className="staff-actions">
          <Button disabled={busy || !page || !batchCurrent || batch.invalidated} onClick={() => void act({ action: "batch", decisionIds: batch.ids, operationId: batch.operationId, stage: "publish", confirmed: true }, text.batchPublished).then((response) => {
            if (response.state === "published") {
              setBatch(null);
              setSelectedDecisions([]);
              reloadSelected();
              changeQueue();
              void readArea("reviewers");
            } else if (BATCH_RECHECK_REQUIRED.has(response.state)) {
              setBatch({ ...batch, invalidated: true });
              changeQueue();
            }
          })}>{text.publishBatch}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setBatch(null)}>{text.cancelBatch}</Button>
        </div>
      </>}
    </section> : null}
    {!accessEnded ? <>
      <p className="staff-note">{text.gate}</p>
      {setupError ? <div className="staff-actions"><p role="status">{text.setupUnavailable}</p><Button size="small" variant="secondary" disabled={busy} onClick={load}>{text.retry}</Button></div> : null}
      <SubmissionWindowPanel key={"window-" + (windowSettings?.window?.version ?? "missing")} locale={locale}
        initial={windowSettings?.state === "ready" ? windowSettings.window : undefined} admin={admin} busy={busy} act={act} onSaved={reloadWindow} reload={reloadWindow} />
      {screeningSettings?.state === "ready" && screeningSettings.screeningSettings ? <ScreeningSettingsEditor key={"screening-" + screeningSettings.screeningSettings.version} locale={locale}
        initial={screeningSettings.screeningSettings} admin={admin} busy={busy} act={act}
        onSaved={() => { void readArea("screening-settings"); reloadWindow(); changeQueue(); reloadSelected(); }} /> : null}
      {settings?.state === "ready" ? <>
        <p className="staff-muted">{settings.complete ? text.complete : text.incomplete}</p>
        <SettingsEditor key={"settings-" + (settings.version ?? 0)} locale={locale} initial={settings.settings ?? emptyResearchSettings()} version={settings.version ?? 0}
          busy={busy} act={act} onSaved={() => { void readArea("settings"); reloadWindow(); changeQueue(); }} />
      </> : null}
    </> : null}
  </div>;
}

function ReviewDetail({ response, oversight, busy, act, close }: { response: ResearchResponse; oversight: boolean; busy: boolean; act: Act; close: () => void }) {
  const { packet, assignment } = response, rubric = response.rubric ?? [], text = reviewCopy;
  const [scores, setScores] = useState<Record<string, string>>(() => Object.fromEntries((response.scorecard?.scores ?? []).map((score) => [score.criterionId, String(score.value)]))), [comments, setComments] = useState(response.scorecard?.comments ?? ""), [recommendation, setRecommendation] = useState<Exclude<ResearchScorecard["recommendation"], null> | "">(response.scorecard?.recommendation ?? ""), [reason, setReason] = useState("");
  const [version, setVersion] = useState(assignment?.version ?? 0); const heading = useRef<HTMLHeadingElement>(null); useEffect(() => { heading.current?.focus(); }, []);
  if (!packet || !assignment) return null;
  const enabled = !oversight && ["assigned", "draft", "submitted", "completed"].includes(assignment.status), complete = rubric.length > 0 && rubric.every((criterion) => scores[criterion.id] !== undefined && scores[criterion.id] !== "" && Number.isInteger(Number(scores[criterion.id])) && Number(scores[criterion.id]) >= criterion.min && Number(scores[criterion.id]) <= criterion.max);
  async function save(submit: boolean) { if (!assignment || submit && !recommendation) return; const scorecard: ResearchScorecard = { scores: rubric.filter((criterion) => scores[criterion.id] !== undefined && scores[criterion.id] !== "").map((criterion) => ({ criterionId: criterion.id, value: Number(scores[criterion.id]) })), comments, recommendation: recommendation || null }; const saved = await act({ action: "scorecard", assignmentId: assignment.id, version, scorecard, submit }, submit ? text.submitted : text.saved); if (successful(saved.state)) { if (saved.assignment) setVersion(saved.assignment.version); else close(); } }
  return <section className="staff-panel staff-research-detail" aria-label={text.packet} lang="en" dir="ltr"><div className="staff-detail-head"><h3 ref={heading} tabIndex={-1}>{text.packet}</h3><Button variant="secondary" size="small" disabled={busy} onClick={close}>{text.close}</Button></div><p>{text.version}: {assignment.submissionVersion} · {text.rubricVersion}: {assignment.rubricVersion}</p>{response.reviewPolicy ? <section className="staff-note" aria-label="Assigned review policy"><p>Review lock deadline (Riyadh time): <time dateTime={response.reviewPolicy.deadline}>{new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" }).format(new Date(response.reviewPolicy.deadline))}</time></p><p>Required completed reviews: {response.reviewPolicy.requiredReviews}. {researchCopy.en.allRequired}.</p><p>Study eligibility: {response.reviewPolicy.ongoingPolicy}</p><p>{researchCopy.en.calculationHint}</p></section> : null}<article className="staff-research-packet"><h4>{packet.title}</h4><p className="staff-note">{text.noResults}</p>{bodyKeys.map((key, index) => <section key={key}><h5>{bodyLabels[index]}</h5><p>{packet.body[key] || "Not supplied"}</p></section>)}</article>
    {oversight ? <p className="staff-note">{text.oversight}</p> : <><h4>{text.scorecard}</h4><p>{text.required}</p><form onSubmit={(event) => { event.preventDefault(); void save(true); }}><fieldset disabled={busy || !enabled} className="staff-research-fields"><legend className="sr-only">{text.scorecard}</legend>{rubric.map((criterion: ResearchCriterion) => <div key={criterion.id} className="staff-research-criterion"><Field key={criterion.id} id={`score-${criterion.id}`} label={`${criterion.label} (${criterion.min}–${criterion.max}; ${text.weight.toLowerCase()} ${criterion.weight})`}><input id={`score-${criterion.id}`} className="field-input" type="number" step="1" min={criterion.min} max={criterion.max} value={scores[criterion.id] ?? ""} onChange={(event) => setScores((current) => ({ ...current, [criterion.id]: event.target.value }))} /></Field>{ABSTRACT_ANCHORS[criterion.id as AbstractCriterionId] ? <details><summary>Scoring anchors: Poor (1) to Excellent (4)</summary><ol>{ABSTRACT_ANCHORS[criterion.id as AbstractCriterionId].map((anchor, i) => <li key={i}><strong>{["Poor", "Fair", "Good", "Excellent"][i]} ({i + 1})</strong>: {anchor}</li>)}</ol></details> : null}</div>)}<p role="status">Weighted total: {abstractWeightedTotal(rubric.filter((r) => scores[r.id] !== undefined && scores[r.id] !== "").map((r) => ({ criterionId: r.id, value: Number(scores[r.id]) }))) ?? "—"} / 100</p><Field id="review-comments" label={text.comments} multiline value={comments} onChange={setComments} /><Field id="review-recommendation" label={text.recommendation}><select id="review-recommendation" className="field-input" value={recommendation} onChange={(event) => setRecommendation(event.target.value as typeof recommendation)}><option value="">{text.noDefault}</option>{(["accept", "reject", "revise"] as const).map((outcome) => <option key={outcome} value={outcome}>{researchCopy.en[outcome]}</option>)}</select></Field><div className="staff-actions"><Button type="button" variant="secondary" onClick={() => void save(false)}>{text.save}</Button><Button type="submit" disabled={!complete || !recommendation}>{text.submit}</Button></div></fieldset></form>
    <section className="staff-research-section" aria-label={text.assignmentResponse}>
      <h4>{text.assignmentResponse}</h4>
      <p>{text.responseHint}</p>
      <Field id="review-response-reason" label={text.responseReason} multiline maxLength={3000} value={reason} onChange={setReason} />
      <div className="staff-actions">{(["decline", "conflict"] as const).map((kind) => <Button key={kind} variant="secondary"
        disabled={busy || !enabled || !reason.trim()} onClick={() => {
          const feedback = kind === "conflict" ? text.conflictRecorded : text.declineRecorded;
          void act({ action: "review-response", assignmentId: assignment.id, response: kind, reason: reason.trim() }, feedback)
            .then((result) => { if (successful(result.state)) close(); });
        }}>{text[kind]}</Button>)}</div>
    </section></>}
    {!oversight ? <ReviewerAdvisory assignmentId={assignment.id} /> : null}
  </section>;
}

export function ReviewPanel({ roles }: { roles: readonly Role[] }) {
  const { read, act, busy, feedback } = useResearchWorkspace("en");
  const [assignments, setAssignments] = useState<ResearchAssignment[]>([]);
  const [affiliations, setAffiliations] = useState("");
  const [selection, setSelection] = useState<{ assignmentId: string; response?: ResearchResponse } | null>(null);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [databaseOversight, setDatabaseOversight] = useState(true);
  const queueRequest = useRef<AbortController>(null);
  const packetRequest = useRef<AbortController>(null);
  const oversight = !roles.includes("abstractReviewer") || databaseOversight, text = reviewCopy;
  const load = useCallback(async () => {
    queueRequest.current?.abort();
    packetRequest.current?.abort();
    const controller = new AbortController();
    queueRequest.current = controller;
    setSelection(null);
    setLoading(true);
    const response = await read({ area: "queue", signal: controller.signal });
    if (controller.signal.aborted || response.state === "cancelled") return;
    setReady(response.state === "ready");
    if (response.state === "ready") {
      setAssignments(response.assignments ?? []);
      setAffiliations((response.ownAffiliations ?? []).join("\n"));
      setDatabaseOversight(response.oversight !== false);
    }
    setLoading(false);
  }, [read]);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);
  async function openPacket(assignmentId: string) {
    packetRequest.current?.abort();
    const controller = new AbortController();
    packetRequest.current = controller;
    setSelection({ assignmentId });
    const response = await read({ area: "packet", assignmentId, signal: controller.signal }, false);
    if (controller.signal.aborted || response.state === "cancelled") return;
    setSelection({ assignmentId, response: response.state === "ready" && response.assignment?.id !== assignmentId ? { state: "unavailable" } : response });
  }
  const visibleAssignments = oversight ? assignments : assignments.filter(({ status }) => ["assigned", "draft", "submitted", "completed"].includes(status));
  const previousAssignments = oversight ? [] : assignments.filter(({ status }) => ["declined", "conflict", "withdrawn"].includes(status));
  return <div className="staff-research-workspace" data-testid="review-workspace" lang="en" dir="ltr"><p>{text.description}</p>{feedback}{loading ? <p role="status">{researchCopy.en.loading}</p> : !ready ? <Button variant="secondary" onClick={() => void load()}>{researchCopy.en.retry}</Button> : <>
    {oversight ? <p className="staff-note">{text.oversight}</p> : <section className="staff-panel"><h3>Conflict-of-interest declaration</h3><p>{text.affiliationHint}</p><form onSubmit={(event) => { event.preventDefault(); void act({ action: "declare-affiliations", affiliations: affiliations.split("\n").map((entry) => entry.trim()).filter(Boolean) }).then((response) => { if (successful(response.state)) void load(); }); }}><fieldset disabled={busy} className="staff-research-fields"><legend className="sr-only">Conflict-of-interest declaration</legend><Field id="review-affiliations" label={text.affiliations} multiline required value={affiliations} onChange={setAffiliations} /><Button type="submit">{text.saveAffiliations}</Button></fieldset></form></section>}
    <section className="staff-panel" aria-label={text.queue}>
      <h3>{text.queue}</h3>
      {!visibleAssignments.length ? <p>{text.empty}</p> : <ul className="staff-research-queue">
        {visibleAssignments.map((assignment) => <li key={assignment.id}>
          <div><strong>{assignment.reference}</strong><p>{assignment.title}</p><span>{text.assignmentStatuses[assignment.status as keyof typeof text.assignmentStatuses] ?? assignment.status.replaceAll("_", " ")}</span></div>
          <Button variant="secondary" size="small" disabled={busy || selection?.assignmentId === assignment.id && !selection.response} onClick={() => void openPacket(assignment.id)}>{text.open}</Button>
        </li>)}
      </ul>}
    </section>
    {previousAssignments.length ? <section className="staff-panel" aria-label={text.assignmentHistory}>
      <h3>{text.assignmentHistory}</h3>
      <ul className="staff-research-queue">{previousAssignments.map(({ id, reference, status }) => <li key={id}>
        <strong><bdi>{reference}</bdi></strong>
        <span>{text.assignmentStatuses[status as keyof typeof text.assignmentStatuses]}</span>
      </li>)}</ul>
    </section> : null}
    {selection?.response?.assignment ? <ReviewDetail key={`${selection.response.assignment.id}-${selection.response.assignment.version}`} response={selection.response} oversight={oversight} busy={busy} act={act} close={() => void load()} />
      : selection?.response ? <p role="alert">{errorText(selection.response.state, "en")}</p>
      : selection ? <p role="status">{researchCopy.en.loading}</p> : null}
  </>}{roles.includes("abstractReviewer") ? <ResearchCertificateOwner locale="en" reviewer /> : null}</div>;
}
