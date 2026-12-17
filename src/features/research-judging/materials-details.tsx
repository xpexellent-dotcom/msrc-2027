import { formatWindowInstant } from "@/features/submissions/window-copy";
import type { Locale } from "@/lib/i18n";
import type { MaterialsEndpoint } from "./materials-client";
import type { MaterialDeliverable, MaterialFile, MaterialRequest } from "./materials-contract";
import { materialCopy } from "./materials-copy";
import "./materials.css";

const megabyte = 1_000_000;

export function materialSize(bytes: number, locale: Locale) {
  const useMegabytes = bytes >= 1000;
  const amount = new Intl.NumberFormat(locale === "ar" ? "ar-SA" : "en-GB", { maximumFractionDigits: 6 }).format(useMegabytes ? bytes / megabyte : bytes);
  return `${amount} ${useMegabytes ? (locale === "ar" ? "ميغابايت" : "MB") : (locale === "ar" ? "بايت" : "bytes")}`;
}

export function MaterialRequestHeader({ locale, request, showBoth = false }: { locale: Locale; request: MaterialRequest; showBoth?: boolean }) {
  const copy = materialCopy[locale];
  const instructions = locale === "ar" ? request.instructionsAr : request.instructionsEn;
  return (
    <>
      <dl className="research-material-facts">
        <div><dt>{copy.deadline}</dt><dd><time dateTime={request.deadline}>{formatWindowInstant(request.deadline, locale)}</time></dd></div>
      </dl>
      {showBoth ? <div className="research-material-instructions research-material-grid">
        <div><p>{copy.instructionsEn}</p><p lang="en" dir="ltr">{request.instructionsEn}</p></div>
        <div><p>{copy.instructionsAr}</p><p lang="ar" dir="rtl">{request.instructionsAr}</p></div>
      </div> : instructions ? <p className="research-material-instructions">{instructions}</p> : null}
    </>
  );
}

export function MaterialDeliverableDetails({ locale, deliverable }: { locale: Locale; deliverable: MaterialDeliverable }) {
  const copy = materialCopy[locale];
  return <dl className="research-material-facts research-material-grid">
    <div><dt>{copy.format}</dt><dd><bdi>{deliverable.formats.map((format) => format.toUpperCase()).join(" · ")}</bdi></dd></div>
    <div><dt>{copy.limit}</dt><dd>{materialSize(deliverable.maxBytes, locale)}</dd></div>
  </dl>;
}

export function MaterialFiles({ locale, deliverable, endpoint }: { locale: Locale; deliverable: MaterialDeliverable; endpoint: MaterialsEndpoint }) {
  if (!deliverable.latest && !deliverable.clean) return <p>{materialCopy[locale].noUpload}</p>;
  return <>
    {deliverable.clean ? <MaterialUploadDetails locale={locale} file={deliverable.clean} current endpoint={endpoint} /> : null}
    {deliverable.latest && deliverable.latest.id !== deliverable.clean?.id ? <MaterialUploadDetails locale={locale} file={deliverable.latest} current={false} endpoint={endpoint} /> : null}
  </>;
}

function MaterialUploadDetails({ locale, file, current, endpoint }: { locale: Locale; file: MaterialFile; current: boolean; endpoint: MaterialsEndpoint }) {
  const copy = materialCopy[locale];
  return (
    <div className="research-material-receipt" data-testid={current ? "material-active-receipt" : "material-upload-receipt"}>
      <p><strong>{current ? copy.active : copy.pending}</strong></p>
      <p><bdi>{file.name}</bdi></p>
      <dl className="research-material-facts research-material-grid">
        <div><dt>{copy.status}</dt><dd>{copy.states[file.state]}</dd></div>
        <div><dt>{copy.size}</dt><dd>{materialSize(file.size, locale)}</dd></div>
        {file.finalizedAt ? <div><dt>{copy.submitted}</dt><dd><time dateTime={file.finalizedAt}>{formatWindowInstant(file.finalizedAt, locale)}</time></dd></div> : null}
      </dl>
      {current && file.state === "clean" ? <a className="site-link" href={`${endpoint}?file=${encodeURIComponent(file.id)}`}>{copy.download}</a> : null}
    </div>
  );
}
