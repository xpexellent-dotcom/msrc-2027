import { BrandIcon } from "@/components/brand/brand-icon";
import { formatIndex, type Locale } from "@/lib/i18n";
import { researchCompetitionCopy } from "./copy";
import { DecorativeNumeral } from "./decorative-numeral";
import { RoadmapReveal } from "./roadmap-reveal";

const stageIcons = ["06-publications", "25-faq", "17-education", "26-contact", "15-schedule", "11-speakers"] as const;

type RoadmapProps = {
  locale: Locale;
  currentStep?: number;
  variant?: "public" | "receipt";
};

/** The public guide and private receipt share the approved sequence. */
export function AbstractRoadmap({ locale, currentStep, variant = "receipt" }: RoadmapProps) {
  const copy = researchCompetitionCopy[locale];
  const isPublic = variant === "public";
  const list = (
    <ol className={isPublic ? "research-roadmap research-roadmap--public" : "research-roadmap"} role="list" aria-label={copy.journey}>
      {stageIcons.map((icon, index) => {
        const step = copy.steps[index];
        const order = formatIndex(index + 1, locale);
        const number = <DecorativeNumeral locale={locale} className="research-step-number" value={locale === "en" ? order.padStart(2, "0") : order} />;
        return (
          <li key={step} tabIndex={0} aria-current={currentStep === index ? "step" : undefined}>
            {isPublic
              ? <div className="research-step-marker">{number}<BrandIcon name={icon} size={64} /></div>
              : number}
            <h3>{step}</h3>
            <p className="research-step-detail">{copy.stepDetails[index]}</p>
            {currentStep === index ? <strong className="research-current-step">{copy.current}</strong> : null}
          </li>
        );
      })}
    </ol>
  );
  return isPublic ? <RoadmapReveal>{list}</RoadmapReveal> : list;
}
