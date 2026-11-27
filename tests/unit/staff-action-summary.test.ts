import { describe, expect, it } from "vitest";
import { staffActionSummary, staffCopy } from "@/features/staff-portal/copy";
import { staffMenu } from "@/features/staff-portal/menu";
import { ROLES } from "@/lib/permissions/contract";

describe("Current staff tool guidance", () => {
  it.each(["en", "ar"] as const)("%s has an action phrase for every built tool", (locale) => {
    const workingAreas = staffMenu(["superAdmin"], { passwordChangeAvailable: true, competitions: true, researchJudging: true }).filter((entry) => entry.built);
    expect(Object.keys(staffCopy[locale].toolActions).sort()).toEqual(workingAreas.map((entry) => entry.key).sort());
  });
  it("describes Super Admin tools without implying future module access", () => {
    const summary = staffActionSummary("en", ["superAdmin"]);
    expect(summary).toContain("Manage staff access");
    expect(summary).toContain(staffCopy.en.toolActions.review);
    expect(summary).not.toContain(staffCopy.en.toolActions.judging);
    expect(summary).not.toContain(staffCopy.en.toolActions.competitions);
    expect(staffActionSummary("en", ["superAdmin"], { passwordChangeAvailable: true })).toContain("Change your password");
  });
  it.each(ROLES)("%s describes only its current built menu tools in both locales", (role) => {
    for (const locale of ["en", "ar"] as const) {
      for (const options of [{}, { passwordChangeAvailable: true, competitions: true, researchJudging: true }]) {
        const menu = staffMenu([role], options), summary = staffActionSummary(locale, [role], options);
        if (!menu.some((entry) => entry.built)) expect(summary).toBe(staffCopy[locale].toolsSoon);
        for (const [key, phrase] of Object.entries(staffCopy[locale].toolActions)) {
          const contained = summary!.toLocaleLowerCase(locale).includes(phrase.toLocaleLowerCase(locale));
          expect(contained).toBe(menu.some((entry) => entry.built && entry.key === key));
        }
      }
    }
  });
  it("describes the participant list and seat requests for the registration administrator (ORG-055)", () => {
    expect(staffActionSummary("en", ["registrationWorkshopAdministrator"])).toBe("View participant accounts, review seat requests, manage workshop bookings and completion evidence, and manage surveys and certificates.");
    expect(staffActionSummary("ar", ["registrationWorkshopAdministrator"])).toBe(new Intl.ListFormat("ar", { style: "long", type: "conjunction" }).format(["عرض حسابات المشاركين", "مراجعة طلبات المقاعد", "إدارة حجوزات الورش وأدلة الإكمال", staffCopy.ar.toolActions.certificates]) + ".");
  });
  it("keeps multi-role guidance additive and does not duplicate tools", () => {
    expect(staffActionSummary("en", ["finance", "registrationWorkshopAdministrator", "contentMediaEditor"])).toBe("View participant accounts, review seat requests, manage workshop bookings and completion evidence, manage surveys and certificates, and edit public content and manage site images.");
    expect(staffActionSummary("en", ["superAdmin", "registrationWorkshopAdministrator", "superAdmin"])).toBe(staffActionSummary("en", ["superAdmin"]));
  });
  it("does not invent guidance when no current role exists", () => {
    expect(staffActionSummary("en", [])).toBeNull(); expect(staffActionSummary("ar", [])).toBeNull();
  });
});
