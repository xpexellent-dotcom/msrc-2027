"use client";
import { useCallback, useRef, useState } from "react";
import { SubmissionAdvisory } from "./submission-advisory";
import { submissionAdvisoryCopy } from "./submission-advisory-copy";
import { requestAdvisory } from "./advisory-client";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/i18n";
import { ABSTRACT_RUBRIC, SUGGESTED_ABSTRACT_BANDS, type DecisionBands, type RecommendedBand } from "./abstract-rubric";
import type { ResearchPayload, ResearchResponse, ResearchReviewSummary } from "./research-contract";
import { decodeSimilarityPolicy, type ScreeningInput, type ScreeningReview, type ScreeningSettings } from "./screening-contract";
import { screeningCopy } from "./screening-copy";
import { ABSTRACT_SPECIALTIES } from "@/content/abstract-taxonomy";

type Act = (payload: ResearchPayload, success?: string) => Promise<ResearchResponse>;
export function RecommendedAbstractBand({ locale, band }: { locale: Locale; band?: RecommendedBand }) {
  const t = screeningCopy[locale];
  return <span className="staff-screening-band"><strong>{t.bands[band ?? "settings_unset"]}</strong><small>{t.provisional}</small></span>;
}
export function FixedAbstractRubric({ locale }: { locale: Locale }) {
  const t = screeningCopy[locale];
  return <section aria-label={t.fixedRubric}><h4>{t.fixedRubric}</h4><p>{t.formula}</p><dl className="staff-screening-rubric">{ABSTRACT_RUBRIC.map((r) => <div key={r.id}><dt>{t.criteria[r.id]}</dt><dd>{r.weight}%</dd></div>)}</dl></section>;
}
export function ScreeningSettingsEditor({ locale, initial, admin, busy, act, onSaved }: { locale: Locale; initial: ScreeningSettings; admin: boolean; busy: boolean; act: Act; onSaved: () => void }) {
  const t = screeningCopy[locale], [useBands, setUseBands] = useState(initial.bands !== null);
  const [bands, setBands] = useState<Record<keyof DecisionBands, string>>({ oralMin: initial.bands ? String(initial.bands.oralMin) : "", posterMin: initial.bands ? String(initial.bands.posterMin) : "", borderlineMin: initial.bands ? String(initial.bands.borderlineMin) : "", acceptanceMin: initial.bands ? String(initial.bands.acceptanceMin) : "" });
  const [capacity, setCapacity] = useState(initial.oralCapacity === null ? "" : String(initial.oralCapacity));
  const [editPolicy, setEditPolicy] = useState(Boolean(initial.similarityPolicy));
  const [policy, setPolicy] = useState(() => ({
    at50: initial.similarityPolicy?.at50 ?? "",
    at75: initial.similarityPolicy?.at75 ?? "",
    sameEditionCorpus: initial.similarityPolicy?.sameEditionCorpus ?? "",
    includeEarlierAccepted: initial.similarityPolicy ? String(initial.similarityPolicy.includeEarlierAccepted) : "",
    comparisonPrecision: initial.similarityPolicy ? String(initial.similarityPolicy.comparisonPrecision) : "",
  }));
  const policyAvailable = initial.similarityPolicy !== undefined;
  const policyFields = [
    { key: "at50", label: t.at50, options: [["pass", t.pass], ["manual", t.manual]] },
    { key: "at75", label: t.at75, options: [["manual", t.manual], ["reject", t.rejectedAtScreening]] },
    { key: "sameEditionCorpus", label: t.sameEdition, options: [["finalized", t.finalizedOnly], ["all", t.withDrafts]] },
    { key: "includeEarlierAccepted", label: t.earlierAccepted, options: [["true", t.include], ["false", t.exclude]] },
    { key: "comparisonPrecision", label: t.precision, options: [["raw", t.rawScore], ...Array.from({ length: 7 }, (_, digits) => [String(digits), new Intl.NumberFormat(locale).format(digits)])] },
  ] as const;
  return <details className="staff-panel staff-screening-settings"><summary>{t.settings}</summary><p className="staff-note">{t.provisional}</p><p>{t.settingsHint}</p><p>{t.suggestions}</p><FixedAbstractRubric locale={locale} />
    {!policyAvailable ? <p role="status">{t.policyUnavailable}</p> : null}
    <form onSubmit={(event) => {
      event.preventDefault();
      const similarityPolicy = editPolicy && Object.values(policy).every(Boolean) ? decodeSimilarityPolicy({
        ...policy,
        includeEarlierAccepted: policy.includeEarlierAccepted === "true",
        comparisonPrecision: policy.comparisonPrecision === "raw" ? "raw" : Number(policy.comparisonPrecision),
      }) : null;
      if (!policyAvailable || editPolicy && !similarityPolicy) return;
      void act({ action: "save-screening-settings", settings: {
        version: initial.version, similarityPolicy, oralCapacity: capacity === "" ? null : Number(capacity),
        bands: useBands ? Object.fromEntries(Object.entries(bands).map(([key, value]) => [key, Number(value)])) as DecisionBands : null,
      } }).then((response) => { if (response.state === "ready") onSaved(); });
    }}>
      <fieldset disabled={!admin || busy || !policyAvailable} className="staff-research-fields"><legend>{t.settings}</legend>
        <p>{t.fixedSimilarityBands}</p>
        <label className="staff-research-check"><input type="checkbox" checked={editPolicy} onChange={(event) => setEditPolicy(event.target.checked)} />{t.configureSimilarity}</label>
        {editPolicy ? <><p>{t.policyHint}</p><div className="staff-research-grid">{policyFields.map(({ key, label, options }) => <div key={key} className="field"><label htmlFor={`screening-policy-${key}`}>{label}</label><select id={`screening-policy-${key}`} className="field-input" value={policy[key]} required onChange={(event) => setPolicy((current) => ({ ...current, [key]: event.target.value }))}><option value="">{t.choose}</option>{options.map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></div>)}</div></> : <p className="staff-note">{t.policyUnset}</p>}
        <label className="field">{t.capacity}<input className="field-input" type="number" min="0" step="1" value={capacity} onChange={(e) => setCapacity(e.target.value)} /></label><p>{t.capacityHint}</p>
        <label className="staff-research-check"><input type="checkbox" checked={useBands} onChange={(e) => setUseBands(e.target.checked)} />{t.useBands}</label>
        {useBands ? <><Button type="button" variant="secondary" size="small" onClick={() => setBands((b) => ({ ...b, ...Object.fromEntries(Object.entries(SUGGESTED_ABSTRACT_BANDS).map(([k, v]) => [k, String(v)])) }))}>{t.applySuggestions}</Button><div className="staff-research-grid">{(["oralMin", "posterMin", "borderlineMin", "acceptanceMin"] as const).map((key) => <label className="field" key={key}>{t[key]}<input className="field-input" type="number" min="0" max="100" step="any" required value={bands[key]} onChange={(e) => setBands((b) => ({ ...b, [key]: e.target.value }))} /></label>)}</div></> : null}
        {admin ? <Button type="submit">{t.saveSettings}</Button> : null}
      </fieldset>
    </form>
  </details>;
}
export function ScreeningChecklist({ locale, review, submissionId, version, busy, canRecord = true, act, onChanged }: { locale: Locale; review: ScreeningReview; submissionId: string; version: number; busy: boolean; canRecord?: boolean; act: Act; onChanged: () => void }) {
  const t = screeningCopy[locale], prior = (gate: number) => review.gates.find((g) => g.gate === gate);
  const [input, setInput] = useState<ScreeningInput>(() => ({
    ethics: { passed: prior(5)?.passed ?? null, note: review.ethicsNote },
    relevance: { passed: prior(6)?.passed ?? null, note: prior(6)?.note ?? "" },
    similarityDecision: review.similarityDecision ?? null,
    similarityReviewKey: review.similarityDecision !== null && review.similarityDecision !== undefined ? review.similarityReviewKey ?? null : null,
    similarityNote: review.similarityDecision !== null && review.similarityDecision !== undefined ? prior(7)?.note ?? "" : "",
    note: "", investigation: review.investigation, investigationNote: review.investigationNote,
  }));
  const [assistance, setAssistance] = useState<{ id: string; items: string[] } | null>(null), [advisoryMessage, setAdvisoryMessage] = useState("");
  const token = useRef<string | undefined>(undefined), advisoryBusy = useRef(false);
  const onToken = useCallback((value: string) => { token.current = value; }, []);
  const [operationId, setOperationId] = useState<string | null>(null);
  const update = <K extends keyof ScreeningInput>(key: K, value: ScreeningInput[K]) => { setInput((i) => ({ ...i, [key]: value })); setOperationId(null); };
  const band = review.similarityBand ?? "pending";
  const manualReviewKey = band === "manual" ? review.similarityReviewKey ?? null : null;
  const manualDecision = manualReviewKey && input.similarityReviewKey === manualReviewKey ? input.similarityDecision : null;
  const staleManualDecision = input.similarityDecision !== null && manualDecision === null;
  const internalPass = band === "pass" || manualDecision === true;
  const willPass = review.automatic.every((gate) => gate.passed === true) && input.ethics.passed === true && input.relevance.passed === true && internalPass && !input.investigation;
  const specialty = ABSTRACT_SPECIALTIES.find((s) => s.id === review.specialty);
  const number = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n);
  const score = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(n);
  return <section className="staff-research-section staff-screening" aria-label={t.title} data-testid="abstract-screening"><h4>{t.title}</h4><p className="staff-note" role="status" data-testid="screening-status">{t.statuses[review.status]}</p>{canRecord && review.status === "passed" && !review.current ? <p role="status">{t.stale}</p> : null}<p>{t.confidentiality}</p>
    <ol className="staff-screening-gates">{t.gates.map((label, i) => { const g = review.gates.find((g) => g.gate === i + 1), auto = review.automatic.find((g) => g.gate === i + 1); return <li key={i}><strong>G{i + 1}: {label}</strong><span>{g ? g.passed === null ? t.pending : g.passed ? t.pass : t.fail : t.pending}</span>{auto ? <small>{t.automatic}: {auto.passed ? t.pass : t.fail}</small> : null}</li>; })}</ol>
    <p>{t.specialty}: <bdi lang="en" dir="ltr">{specialty?.en ?? review.specialty}</bdi></p>
    {canRecord ? <><SubmissionAdvisory locale={locale} submissionId={submissionId} onToken={onToken} onCopy={(id, gate, observation) => { if (gate === 5 || gate === 6) { const key = gate === 5 ? "ethics" : "relevance"; update(key, { ...input[key], note: observation }); } else update("note", (input.note + " G" + gate + ": " + observation).trim().slice(0, 2700)); setAssistance(a => ({ id, items: Array.from(new Set([...(a?.id === id ? a.items : []), `G${gate}`])) })); }} />
    <p role="alert">{advisoryMessage}</p>
    <form onSubmit={(e) => { e.preventDefault(); if (advisoryBusy.current || staleManualDecision || review.similarityPolicy === undefined) return; const operation = operationId ?? crypto.randomUUID(); setOperationId(operation); advisoryBusy.current = true; void (assistance ? requestAdvisory({ action: "confirm-screening", submissionId, version, sequence: review.sequence, operationId: operation, screening: input, advisoryId: assistance.id, items: assistance.items, formToken: token.current }) : act({ action: "confirm-screening", submissionId, version, sequence: review.sequence, operationId: operation, screening: input })).then((r) => { if (r.state === "updated") onChanged(); else if (assistance) { if ("formToken" in r && typeof r.formToken === "string") token.current = r.formToken; setAdvisoryMessage(submissionAdvisoryCopy[locale].unavailable); } }).finally(() => { advisoryBusy.current = false; }); }}>
      <fieldset disabled={busy || review.similarityPolicy === undefined} className="staff-research-fields"><legend>{t.staff}</legend>
        {(["ethics", "relevance"] as const).map((key) => <div key={key} className="staff-research-grid"><label className="field">{t[key]}<select aria-label={t[key]} className="field-input" value={input[key].passed === null ? "" : String(input[key].passed)} onChange={(e) => update(key, { ...input[key], passed: e.target.value === "" ? null : e.target.value === "true" })}><option value="">{t.pending}</option><option value="true">{t.pass}</option><option value="false">{t.fail}</option></select></label><label className="field">G{key === "ethics" ? 5 : 6}: {t.note}<textarea aria-label={`G${key === "ethics" ? 5 : 6}: ${t.note}`} className="field-input" rows={2} maxLength={3000} required={input[key].passed !== null} value={input[key].note} onChange={(e) => update(key, { ...input[key], note: e.target.value })} /></label></div>)}
        <p>{t.internalHint}</p>
        <p role="status" data-testid="similarity-band"><strong>{review.similarityPolicy === undefined ? t.policyUnavailable : t.similarityBands[band]}</strong>{typeof review.similarityScore === "number" ? <> · <bdi>{score(review.similarityScore)}%</bdi></> : null}</p>
        {manualReviewKey ? <div className="field"><label htmlFor="screening-manual-decision">{t.manualDecision}</label><select id="screening-manual-decision" className="field-input" value={manualDecision === null ? "" : String(manualDecision)} onChange={(event) => {
          const decision = event.target.value === "" ? null : event.target.value === "true";
          setInput((current) => ({ ...current, similarityDecision: decision, similarityReviewKey: decision === null ? null : manualReviewKey })); setOperationId(null);
        }}><option value="">{t.pending}</option><option value="true">{t.pass}</option><option value="false">{t.fail}</option></select></div> : null}
        {staleManualDecision ? <div><p role="status">{t.manualEvidenceChanged}</p><Button type="button" variant="secondary" size="small" onClick={() => {
          setInput((current) => ({ ...current, similarityDecision: null, similarityReviewKey: null })); setOperationId(null);
        }}>{t.clearManualDecision}</Button></div> : null}
        <label className="field">{t.similarityNote}<textarea aria-label={t.similarityNote} className="field-input" rows={2} maxLength={3000} required={manualDecision !== null} value={input.similarityNote} onChange={(e) => update("similarityNote", e.target.value)} /></label>
        <label className="staff-research-check"><input type="checkbox" checked={input.investigation} onChange={(e) => update("investigation", e.target.checked)} />{t.investigation}</label><p>{t.investigationHint}</p>
        <label className="field">{t.investigationNote}<textarea aria-label={t.investigationNote} className="field-input" rows={2} maxLength={3000} required={input.investigation || review.investigation} value={input.investigationNote} onChange={(e) => update("investigationNote", e.target.value)} /></label>
        <p>{t.finalFailure}</p>
        <label className="field">{t.rationale}<textarea aria-label={t.rationale} className="field-input" rows={2} maxLength={3000} value={input.note} onChange={(e) => update("note", e.target.value)} /></label>
        <Button type="submit" disabled={staleManualDecision}>{willPass ? t.confirm : t.record}</Button>
      </fieldset>
    </form>
    <h5>{t.matches}</h5><p>{t.corpus}</p>{review.matches.length ? <ol className="staff-screening-matches">{review.matches.map((m) => <li key={m.id}><bdi>{m.reference ?? m.id}</bdi> · <span>{number(m.score)}%</span><p lang="en" dir="ltr">{m.title}</p><small><bdi>{m.edition}</bdi> · {number(m.version)}</small></li>)}</ol> : <p>{t.noMatches}</p>}</> : null}
    <details><summary>{t.history}</summary>{review.history.map((h) => <article key={h.sequence}><h5>{number(h.sequence)} · {t.statuses[h.status]}</h5><p>{t.recordedBy}: <bdi>{h.actorId}</bdi> · <time dateTime={h.at}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" }).format(new Date(h.at))}</time></p><p>{h.note}</p><ul>{h.gates.map((g) => <li key={g.gate}>G{g.gate}: {g.passed === null ? t.pending : g.passed ? t.pass : t.fail}<p dir="auto">{g.note}</p></li>)}</ul></article>)}</details>
  </section>;
}
export function CriterionDisagreement({ locale, summary }: { locale: Locale; summary: ResearchReviewSummary }) {
  const t = screeningCopy[locale]; if (summary.reviews.length < 2) return null;
  const differingRecommendations = new Set(summary.reviews.map((review) => review.scorecard.recommendation)).size > 1;
  return <section className="staff-research-section" aria-label={t.disagreement}><h5>{t.disagreement}</h5>{differingRecommendations ? <p className="staff-note">{t.reviewOpinionsDiffer}</p> : null}<dl className="staff-screening-rubric">{ABSTRACT_RUBRIC.map((r) => { const scores = summary.reviews.flatMap((v) => v.scorecard.scores.filter((s) => s.criterionId === r.id).map((s) => s.value)); return <div key={r.id}><dt>{t.criteria[r.id]}</dt><dd>{scores.length === summary.reviews.length ? Math.max(...scores) - Math.min(...scores) : "—"}</dd></div>; })}</dl></section>;
}
export function AdditionalAbstractReview({ locale, submissionId, summary, busy, act, onChanged }: { locale: Locale; submissionId: string; summary: ResearchReviewSummary; busy: boolean; act: Act; onChanged: () => void }) {
  const t = screeningCopy[locale], [required, setRequired] = useState(""), [note, setNote] = useState("");
  const [operation, setOperation] = useState<string | null>(null), current = summary.requiredReviews ?? 2;
  if (current >= 5) return null;
  return <details className="staff-research-section"><summary>{t.additional}</summary><p>{t.additionalPolicy}</p><form onSubmit={(e) => { e.preventDefault(); const operationId = operation ?? crypto.randomUUID(); setOperation(operationId); void act({ action: "request-additional-review", submissionId, expectedRequired: current, requiredReviews: Number(required), note, operationId }).then((r) => { if (r.state === "updated") onChanged(); }); }}>
    <fieldset disabled={busy} className="staff-research-fields"><legend className="sr-only">{t.additional}</legend><label className="field">{t.requiredReviews}<input className="field-input" type="number" min={current + 1} max="5" step="1" required value={required} onChange={(e) => { setRequired(e.target.value); setOperation(null); }} /></label><label className="field">{t.additionalNote}<textarea aria-label={t.additionalNote} className="field-input" rows={2} maxLength={3000} required value={note} onChange={(e) => { setNote(e.target.value); setOperation(null); }} /></label><Button type="submit">{t.additional}</Button></fieldset>
  </form></details>;
}
