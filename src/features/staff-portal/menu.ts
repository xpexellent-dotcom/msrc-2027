import { PERMISSION_RULES, ROLES, type Operation, type Role } from "@/lib/permissions/contract";
import type { StaffArea } from "./ui-contract";

export const STAFF_ROLES = ROLES.filter((role) => role !== "participant");
export type StaffMenuKey = Exclude<StaffArea, "summary" | "registration-detail" | "registration-export" | "registration-confirmation-preview"> | "security" | "finance" | "check-in" | "review" | "science" | "judging" | "faculty-judging" | "content" | "sponsorship" | "announcements" | "workshops" | "certificates" | "competitions" | "competition-review" | "competition-judging";
export type StaffMenuOptions = { passwordChangeAvailable?: boolean; researchJudging?: boolean; competitions?: boolean };
type MenuDefinition = {
  key: StaffMenuKey;
  built: boolean;
  englishOnly?: boolean;
  path?: string;
  feature?: "researchJudging" | "competitions";
} & ({ operation: Operation; roles?: readonly Role[]; ownAccount?: never } | { key: "security"; ownAccount: true; operation?: never });
export const STAFF_MENU: readonly MenuDefinition[] = [
  { key: "security", ownAccount: true, built: true },
  { key: "people", operation: "security.grant.manage", built: true },
  { key: "audit", operation: "security.audit.read", built: true },
  { key: "priority", operation: "security.grant.manage", built: true },
  { key: "early-access", operation: "security.grant.manage", built: true },
  { key: "registration-settings", operation: "security.grant.manage", built: true },
  { key: "email-previews", operation: "security.grant.manage", built: true },
  { key: "announcements", operation: "security.grant.manage", built: true },
  { key: "launch-readiness", operation: "security.grant.manage", built: true },
  { key: "participants", operation: "operations.registration.manage", built: true },
  { key: "registration", operation: "operations.registration.manage", built: true },
  { key: "workshops", operation: "operations.workshop.read", built: true },
  { key: "certificates", operation: "operations.registration.manage", built: true },
  { key: "finance", operation: "finance.reconciliation.read", built: false },
  { key: "check-in", operation: "checkIn.entitlement.read", built: true },
  { key: "science", operation: "science.assignment.manage", built: true },
  { key: "review", operation: "review.packet.read", roles: ["abstractReviewer"], built: true, englishOnly: true },
  { key: "competitions", operation: "science.assignment.manage", roles: ["scientificAdministrator", "judgingCommittee", "registrationWorkshopAdministrator"], built: true, feature: "competitions" },
  { key: "competition-review", operation: "review.packet.read", roles: ["hackathonReviewer", "threeMinuteThesisReviewer"], built: true, feature: "competitions", englishOnly: true, path: "reviewer/competitions" },
  { key: "judging", operation: "judging.readiness.manage", roles: ["scientificAdministrator", "judgingCommittee"], built: false, feature: "researchJudging" },
  { key: "faculty-judging", operation: "judging.material.read", built: false, feature: "researchJudging", englishOnly: true },
  { key: "competition-judging", operation: "judging.material.read", built: true, feature: "competitions", englishOnly: true, path: "judge/competitions" },
  { key: "content", operation: "media.library.manage", built: true },
  { key: "sponsorship", operation: "sponsorship.inquiry.manage", built: false },
];

/**
 * Navigation projection only. APIs and RLS independently recheck current scoped grants.
 * ORG-055: each role sees its own areas; Super Admin sees every area. Review and faculty
 * judging stay oversight-only for a Super Admin without the scoring role (blind review).
 */
export function staffMenu(roles: readonly Role[], options: StaffMenuOptions = {}) {
  return STAFF_MENU.filter((item) => {
    if (item.feature === "competitions" && !options.competitions) return false;
    if (item.ownAccount) return options.passwordChangeAvailable === true && canChangeOwnPassword(roles);
    return roles.includes("superAdmin") || (item.roles ?? PERMISSION_RULES[item.operation].roles).some((role) => roles.includes(role));
  }).map((item) => item.feature === "researchJudging" && options.researchJudging ? { ...item, built: true } : item);
}

export function staffAreaHref(locale: "en" | "ar", entry: MenuDefinition): string {
  return `/${entry.englishOnly ? "en" : locale}/${entry.path ?? `staff/${entry.key}`}`;
}

/** Blind scoring areas: a Super Admin without the scoring role gets read-only oversight. */
const SCORING_AREAS = new Set<StaffMenuKey>(["review", "faculty-judging", "competition-review", "competition-judging"]);
export function isOversightOnly(key: StaffMenuKey, roles: readonly Role[]): boolean {
  const item = STAFF_MENU.find((entry) => entry.key === key);
  if (!item || item.ownAccount || !SCORING_AREAS.has(key) || !roles.includes("superAdmin")) return false;
  return !(item.roles ?? PERMISSION_RULES[item.operation].roles).some((role) => roles.includes(role));
}

/** Areas whose working tools are not built yet open a landing page instead of a tool. */
export const STAFF_LANDING_KEYS = STAFF_MENU.filter((item) => !item.built).map((item) => item.key);

/** Own-account navigation only; password mutation rechecks the native owner and fresh proof. */
export function canChangeOwnPassword(roles: readonly Role[]): boolean { return roles.includes("superAdmin"); }

/** Registration list identifiers stay masked; full identity belongs only in authorized request detail. */
export function maskIdentity(value: string | null | undefined): string | null {
  if (!value) return null;
  const compact = value.replace(/\s/g, "");
  return compact.length >= 4 ? `••••••${compact.slice(-4)}` : "••••••";
}
