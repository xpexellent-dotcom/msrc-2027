import { describe, expect, it } from "vitest";
import { PERMISSION_RULES, ROLES } from "@/lib/permissions/contract";
import { canChangeOwnPassword, isOversightOnly, maskIdentity, STAFF_MENU, staffAreaHref, staffMenu } from "@/features/staff-portal/menu";
import { staffCopy } from "@/features/staff-portal/copy";

describe("BL-AUTH-01 and BL-RPT-01/03 navigation projection", () => {
  it.each(ROLES)("%s sees only areas projected by the permission contract", (role) => {
    const expected = STAFF_MENU.filter((entry) => !entry.ownAccount && entry.feature !== "competitions"
      && (role === "superAdmin" || (entry.roles ?? PERMISSION_RULES[entry.operation].roles).includes(role))).map((entry) => entry.key);
    expect(staffMenu([role]).map((entry) => entry.key)).toEqual(expected);
  });
  it("marks review and faculty judging as oversight-only for a Super Admin without the scoring role", () => {
    expect(isOversightOnly("review", ["superAdmin"])).toBe(true);
    expect(isOversightOnly("faculty-judging", ["superAdmin"])).toBe(true);
    expect(isOversightOnly("review", ["superAdmin", "abstractReviewer"])).toBe(false);
    expect(isOversightOnly("review", ["superAdmin", "hackathonReviewer"])).toBe(true);
    expect(isOversightOnly("competition-review", ["superAdmin", "abstractReviewer"])).toBe(true);
    expect(isOversightOnly("competition-review", ["superAdmin", "hackathonReviewer"])).toBe(false);
    expect(isOversightOnly("review", ["abstractReviewer"])).toBe(false);
    expect(isOversightOnly("people", ["superAdmin"])).toBe(false);
    expect(isOversightOnly("finance", ["superAdmin"])).toBe(false);
  });
  it("keeps competition links behind their own gate and separates assessment roles", () => {
    expect(staffMenu(["hackathonReviewer"])).toEqual([]);
    expect(staffMenu(["hackathonReviewer"], { competitions: true }).map((area) => area.key)).toEqual(["competition-review"]);
    expect(staffMenu(["threeMinuteThesisReviewer"], { competitions: true }).map((area) => area.key)).toEqual(["competition-review"]);
    expect(staffMenu(["abstractReviewer"], { competitions: true }).map((area) => area.key)).toEqual(["review"]);
    expect(staffMenu(["registrationWorkshopAdministrator"], { competitions: true }).map((area) => area.key)).toContain("competitions");
    expect(staffMenu(["facultyJudge"], { competitions: true }).map((area) => area.key)).toContain("competition-judging");
  });
  it("labels research judging as available only with its own gate and links English assessments directly", () => {
    const roles = ["scientificAdministrator", "facultyJudge"] as const;
    for (const enabled of [false, true]) {
      const judging = staffMenu(roles, { researchJudging: enabled }).filter((area) => ["judging", "faculty-judging"].includes(area.key));
      expect(judging.map((area) => [area.key, area.built])).toEqual([["judging", enabled], ["faculty-judging", enabled]]);
      expect(judging.map((area) => staffAreaHref("ar", area))).toEqual(["/ar/staff/judging", "/en/staff/faculty-judging"]);
    }
    const review = staffMenu(["hackathonReviewer"], { competitions: true });
    expect(review.map((area) => staffAreaHref("ar", area))).toEqual(["/en/reviewer/competitions"]);
  });
  it("is additive without granting a participant general staff access", () => {
    expect(staffMenu(["participant"])).toEqual([]);
    expect(staffMenu(["finance", "contentMediaEditor"]).map((entry) => entry.key)).toEqual(["finance", "content"]);
    expect(staffMenu(["checkInStaff"]).some((entry) => entry.key === "participants")).toBe(false);
  });
  it.each(ROLES)("%s sees registration settings only with Super Admin authority", (role) => {
    expect(staffMenu([role]).some((entry) => entry.key === "registration-settings")).toBe(role === "superAdmin");
    expect(staffMenu([role, "superAdmin"]).some((entry) => entry.key === "registration-settings")).toBe(true);
  });
  it.each(ROLES)("%s sees email previews only with Super Admin authority", (role) => {
    expect(staffMenu([role]).some((entry) => entry.key === "email-previews")).toBe(role === "superAdmin");
    expect(staffMenu([role, "superAdmin"]).some((entry) => entry.key === "email-previews")).toBe(true);
  });
  it.each(ROLES)("%s receives own password security only behind its separate availability gate", (role) => {
    expect(canChangeOwnPassword([role])).toBe(role === "superAdmin");
    expect(staffMenu([role]).some((entry) => entry.key === "security")).toBe(false);
    expect(staffMenu([role], { passwordChangeAvailable: false }).some((entry) => entry.key === "security")).toBe(false);
    expect(staffMenu([role], { passwordChangeAvailable: true }).some((entry) => entry.key === "security")).toBe(role === "superAdmin");
  });
  it("keeps assessment areas English only and translates every non-review area and role", () => {
    expect(STAFF_MENU.filter((entry) => entry.englishOnly).map((entry) => entry.key)).toEqual(["review", "competition-review", "faculty-judging", "competition-judging"]);
    for (const locale of ["en", "ar"] as const) {
      for (const entry of STAFF_MENU) expect(staffCopy[locale].areas[entry.key]).toBeTruthy();
      for (const role of ROLES) expect(staffCopy[locale].roleLabels[role]).toBeTruthy();
      expect(Object.keys(staffCopy[locale].states)).toEqual(Object.keys(staffCopy.en.states));
      expect(Object.keys(staffCopy[locale].recoveryStates)).toEqual(["none", "pending", "failed", "awaiting_invitation"]);
    }
  });
  it("projects only the final four identifier characters and never short identifiers", () => {
    expect(maskIdentity("SYNTHETIC1234")).toBe("••••••1234");
    expect(maskIdentity("SYN THETIC ١٢٣٤")).toBe("••••••١٢٣٤");
    expect(maskIdentity("123")).toBe("••••••");
    expect(maskIdentity(null)).toBeNull();
  });
});
