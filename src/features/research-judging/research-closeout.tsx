"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { formatWindowInstant } from "@/features/submissions/window-copy";
import type { Locale } from "@/lib/i18n";

const en = {
  heading: "Research closeout",
  hint: "Close assignment and file access for research reviewers and faculty judges when their work is finished. Organizers retain the research history and participants can still see their published receipts.",
  reason: "Reason for closing access",
  reasonRequired: "Enter the reason for closing research assignment access.",
  confirm: "I confirm this is the final closure of research reviewer and faculty judge access.",
  submit: "Close research assignment access",
  closed: "Research assignment access closed",
  closedAt: "Closed at",
};

export const researchCloseoutCopy = {
  en,
  ar: {
    heading: "إغلاق مسار الأبحاث",
    hint: "أغلق الوصول إلى التكليفات والملفات لمراجعي الأبحاث ومحكّمي هيئة التدريس بعد انتهاء عملهم. يبقى سجل الأبحاث متاحًا للمنظمين والإيصالات المنشورة متاحة للمشاركين.",
    reason: "سبب إغلاق الوصول",
    reasonRequired: "أدخل سبب إغلاق الوصول إلى تكليفات الأبحاث.",
    confirm: "أؤكد أن هذا هو الإغلاق النهائي لوصول مراجعي الأبحاث ومحكّمي هيئة التدريس.",
    submit: "إغلاق الوصول إلى تكليفات الأبحاث",
    closed: "أُغلق الوصول إلى تكليفات الأبحاث",
    closedAt: "وقت الإغلاق",
  },
} satisfies Record<Locale, typeof en>;

export function ResearchCloseout({ locale, closedAt, busy, act }: {
  locale: Locale;
  closedAt: string | null;
  busy: boolean;
  act: (action: string, payload: Record<string, unknown>) => Promise<void>;
}) {
  const copy = researchCloseoutCopy[locale];
  const [confirmed, setConfirmed] = useState(false);
  const [empty, setEmpty] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    if (!reason) { setEmpty(true); return; }
    if (confirmed && !busy && !closedAt) void act("close_research_access", { reason, confirmation: true });
  }

  return <section className="staff-panel research-closeout" data-testid="staff-research-closeout" aria-labelledby="research-closeout-heading">
    <h2 id="research-closeout-heading">{copy.heading}</h2>
    {closedAt ? <div data-testid="research-closeout-receipt">
      <p>{copy.closed}</p>
      <dl className="research-award-facts"><div><dt>{copy.closedAt}</dt><dd><time dateTime={closedAt}>{formatWindowInstant(closedAt, locale)}</time></dd></div></dl>
    </div> : <form aria-label={copy.submit} onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend className="sr-only">{copy.submit}</legend>
        <p id="research-closeout-hint">{copy.hint}</p>
        <label className="field field-label">{copy.reason}
          <textarea className="field-input" name="reason" rows={3} maxLength={3000} required onChange={() => setEmpty(false)} />
        </label>
        {empty ? <p role="alert">{copy.reasonRequired}</p> : null}
        <label className="choice-label" aria-describedby="research-closeout-hint">
          <input className="choice-input" type="checkbox" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          <span>{copy.confirm}</span>
        </label>
        <Button type="submit" size="small" disabled={!confirmed}>{copy.submit}</Button>
      </fieldset>
    </form>}
  </section>;
}
