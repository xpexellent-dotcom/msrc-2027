"use client";
import { Suspense, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Locale } from "@/lib/i18n";
import type { Role } from "@/lib/permissions/contract";
import { SciencePanel } from "./research-panel";
import { AdvisoryPanel } from "./advisory-panel";
import { advisoryCopy } from "./advisory-copy";

function ScienceQueueEntry({ locale, roles }: { locale: Locale; roles: readonly Role[] }) {
  const stage = useSearchParams().get("stage");
  return <SciencePanel key={stage} locale={locale} roles={roles} initialStage={stage} />;
}

export function ScienceWorkspace({ locale, roles }: { locale: Locale; roles: readonly Role[] }) {
  const [selected, setSelected] = useState(0);
  const [advisoryOpened, setAdvisoryOpened] = useState(false);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const text = advisoryCopy[locale];

  function select(index: number) {
    setSelected(index);
    if (index === 1) setAdvisoryOpened(true);
  }
  return <div className="staff-science-workspace">
    <div className="staff-science-tabs" role="tablist" aria-label={text.scienceTabs} onKeyDown={(event) => {
      let next = selected;
      if (event.key === "Home") next = 0;
      else if (event.key === "End") next = 1;
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") next = 1 - selected;
      else return;
      event.preventDefault(); select(next); tabs.current[next]?.focus();
    }}>{[text.abstracts, text.advisory].map((label, index) => <button key={index} ref={(element) => { tabs.current[index] = element; }} type="button" role="tab" id={`science-tab-${index}`} aria-controls={`science-panel-${index}`} aria-selected={selected === index} tabIndex={selected === index ? 0 : -1} onClick={() => select(index)}>{label}</button>)}</div>
    <div role="tabpanel" id="science-panel-0" aria-labelledby="science-tab-0" hidden={selected !== 0} tabIndex={0}>
      <Suspense><ScienceQueueEntry locale={locale} roles={roles} /></Suspense>
    </div>
    <div role="tabpanel" id="science-panel-1" aria-labelledby="science-tab-1" hidden={selected !== 1} tabIndex={0}>
      {advisoryOpened ? <AdvisoryPanel locale={locale} roles={roles} /> : null}
    </div>
  </div>;
}
