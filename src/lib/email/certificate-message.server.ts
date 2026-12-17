import "server-only";
import { conferenceConfig } from "@/config/conference";
import { contactConfig } from "@/config/contact";
import { siteOrigin } from "@/lib/metadata";
import { renderParticipantBody } from "./participant-message.server";

/** ENG-075 explicitly requests English for this new transactional DRAFT only. */
export const certificateNoticeTemplate = { key: "certificate_notice", version: 1, approval: "DRAFT" } as const;
export const researchCertificateNoticeVersion = 2;
type Payload = { certificate_id: string; certificate_type: string; edition: string; activity: string };
export function validCertificateNoticePayload(value: Record<string, unknown>): value is Payload {
  return Object.keys(value).sort().join(",") === "activity,certificate_id,certificate_type,edition"
    && typeof value.certificate_id === "string" && /^[a-f0-9-]{36}$/i.test(value.certificate_id)
    && ["certificate_type", "edition", "activity"].every((key) => typeof value[key] === "string"
      && (value[key] as string).trim().length > 0 && (value[key] as string).length <= 300 && !/[\u0000-\u001f\u007f]/.test(value[key] as string));
}
const escape = (value: string) => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
/** Never send a public verification secret or private download capability by email. */
export function renderCertificateNotice(payload: Payload, recipient: string) {
  const paragraphs = ["Your certificate is available in My MSRC.", `Certificate: ${payload.certificate_type}`,
    `Edition: ${payload.edition}`, `Activity: ${payload.activity}`, `Sign in to download: ${siteOrigin}/en/my-msrc/certificates`,
    `Support: ${contactConfig.recipient}`];
  return Object.freeze({ from: `MSRC ${conferenceConfig.edition} <${contactConfig.sender}>`, to: [recipient], subject: "Your MSRC certificate is available",
    text: paragraphs.join("\n\n"), html: `<html lang="en"><body><img src="${siteOrigin}/brand/email-banner.png" width="600" alt="MSRC 2027 - Medical Students Research Conference - PLACEHOLDER" />${paragraphs.map((value) => `<p>${escape(value)}</p>`).join("")}</body></html>` });
}

type ResearchCertificateNotice = { certificate_id: string; research_role: "research_presenter" | "research_reviewer" };

export function validResearchCertificateNoticePayload(value: Record<string, unknown>): value is ResearchCertificateNotice {
  return Object.keys(value).sort().join(",") === "certificate_id,research_role"
    && typeof value.certificate_id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value.certificate_id)
    && (value.research_role === "research_presenter" || value.research_role === "research_reviewer");
}

export function renderResearchCertificateNotice(payload: ResearchCertificateNotice, recipient: string) {
  const address = { from: `MSRC ${conferenceConfig.edition} <${contactConfig.sender}>`, to: [recipient] };
  if (payload.research_role === "research_presenter") {
    const en = `${siteOrigin}/en/my-msrc/research`, ar = `${siteOrigin}/ar/my-msrc/research`;
    return Object.freeze({ ...address, subject: "Your research presenter certificate | شهادة تقديم البحث",
      ...renderParticipantBody(["Your MSRC research presenter certificate is available in My MSRC.", `Sign in to download your certificate: ${en}`],
        ["شهادة تقديم البحث في المؤتمر متاحة في حسابك على My MSRC.", `سجّل الدخول لتنزيل شهادتك: ${ar}`], [en, ar]) });
  }
  const paragraphs = ["Your MSRC abstract reviewer certificate is available in your reviewer workspace.",
    `Sign in to download your certificate: ${siteOrigin}/en/staff/review`];
  return Object.freeze({ ...address, subject: "Your abstract reviewer certificate", text: paragraphs.join("\n\n"),
    html: `<html lang="en"><body>${paragraphs.map((value) => `<p>${escape(value)}</p>`).join("")}</body></html>` });
}
