import type { Locale } from "@/lib/i18n";
import { awardCopy } from "./award-copy";
import type { ResearchEntry, ResearchResponse, ResearchSettings } from "./staff-contract";

export type CategoryReconciliation = NonNullable<ResearchResponse["awardReconciliation"]>[number];

export function AwardReconciliation({ locale, categories, entries, settings }: {
  locale: Locale;
  categories: readonly CategoryReconciliation[];
  entries: readonly ResearchEntry[];
  settings?: ResearchSettings;
}) {
  const copy = awardCopy[locale];
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const labels = new Map(settings?.categories.map(({ id, label }) => [id, label]));
  const number = new Intl.NumberFormat(locale === "ar" ? "ar-SA" : "en-GB");
  return (
    <section className="staff-panel research-award-reconciliation" data-testid="award-reconciliation" aria-labelledby="award-reconciliation-heading">
      <h2 id="award-reconciliation-heading">{copy.reconciliation}</h2>
      <dl className="research-award-facts"><div><dt>{copy.rule}</dt><dd dir="auto">{settings?.tieRule ?? copy.noRule}</dd></div></dl>
      {!categories.length ? <p>{copy.empty}</p> : null}
      {categories.map((category) => (
        <section className="research-award-category" key={category.categoryId} data-testid="award-category">
          <h3><bdi>{labels.get(category.categoryId) ?? category.categoryId}</bdi></h3>
          <p>{copy[category.state]}</p>
          <ul className="research-award-candidates" aria-label={copy.candidates}>
            {category.entries.map((candidate) => {
              const entry = byId.get(candidate.submissionId);
              if (!entry) return null;
              return <li key={entry.id} data-testid="award-candidate">
                <h4 lang="en" dir="ltr">{entry.title}</h4>
                <p id={`award-reference-${entry.id}`}><bdi>{entry.reference}</bdi></p>
                <dl className="research-award-facts">
                  <div><dt>{copy.scorecards}</dt><dd><bdi>{number.format(candidate.completed)} / {number.format(candidate.required)}</bdi></dd></div>
                  {category.state === "ready" && candidate.total !== null ? <div><dt>{copy.compare}</dt><dd><bdi dir="ltr">{candidate.total}</bdi></dd></div> : null}
                  {category.state === "ready" && candidate.rank !== null ? <div><dt>{copy.rank}</dt><dd>{number.format(candidate.rank)}</dd></div> : null}
                </dl>
                {category.state === "ready" && candidate.tied ? <p>{copy.tied}</p> : null}
                <a className="site-link" href={`#research-award-${entry.id}`} aria-describedby={`award-reference-${entry.id}`}>{copy.review}</a>
              </li>;
            })}
          </ul>
        </section>
      ))}
    </section>
  );
}
