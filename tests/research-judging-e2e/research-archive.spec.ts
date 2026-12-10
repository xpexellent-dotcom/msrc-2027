import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { archiveCopy } from "../../src/features/research-archive/copy";
import { accessible, participantFixture, staffFixture } from "./fixtures";

const ownerOrigin = "http://127.0.0.1:3216";
const staffOrigin = "http://127.0.0.1:3219";

for (const locale of ["en", "ar"] as const) {
  const copy = archiveCopy[locale];

  test(`${locale} only consented, published archive records are public, and owners can withdraw permission`, async ({ page, context, browser }, info) => {
    const key = randomUUID();
    const displayName = `Synthetic archive winner ${key.slice(0, 8)}`;
    const awardLabel = "Synthetic scientific presentation award";
    const owner = await participantFixture(context, { archiveScenario: { key } });
    const awardId = randomUUID();
    await staffFixture(context, ["scientificAdministrator"], { archiveScenario: { key, award: { awardId, ownerId: owner.actorId, displayName, awardLabel } } });
    const options = { viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch };
    const outsider = await browser.newContext(options);
    const visitor = await browser.newContext(options);
    try {
      await staffFixture(outsider, ["judgingCommittee"], { archiveScenario: { key } });
      await participantFixture(outsider, { archiveScenario: { key } });
      const ownerPage = await context.newPage();
      const publicPage = await visitor.newPage();
      const openPublic = async () => {
        const response = await publicPage.goto(`${ownerOrigin}/${locale}/archive/2027`);
        expect(response?.status()).toBe(200);
        expect(response?.headers()["cache-control"]).toContain("no-store");
        await expect(publicPage.getByRole("heading", { name: copy.title, exact: true })).toBeVisible();
      };

      expect((await outsider.request.get(`${staffOrigin}/api/staff-portal/research-archive`)).status()).toBe(403);
      const deniedPage = await outsider.newPage();
      expect((await deniedPage.goto(`${staffOrigin}/${locale}/staff/research-archive`))?.status()).toBe(404);
      await openPublic();
      await expect(publicPage.getByText(displayName, { exact: true })).toHaveCount(0);

      await page.goto(`${staffOrigin}/${locale}/staff/research-archive`);
      const staff = page.getByTestId("staff-research-archive");
      await staff.getByRole("button", { name: copy.prepare, exact: true }).click();
      const staffRecord = staff.getByTestId("research-archive-record");
      await expect(staffRecord.getByText(copy.states.pending, { exact: true })).toBeVisible();
      await expect(staffRecord.getByRole("button", { name: copy.publish, exact: true })).toHaveCount(0);
      await ownerPage.goto(`${ownerOrigin}/${locale}/my-msrc/research`);
      const ownerRecord = ownerPage.getByTestId("participant-research-archive").getByTestId("research-archive-record");
      await expect(ownerRecord.getByText(displayName, { exact: true })).toBeVisible();
      await expect(ownerRecord.getByText(awardLabel, { exact: true })).toBeVisible();
      const ownerView = await (await context.request.get(`${ownerOrigin}/api/research-archive`)).json();
      const otherView = await (await outsider.request.get(`${ownerOrigin}/api/research-archive`)).json();
      expect(otherView.records).toEqual([]);
      const unauthorized = await outsider.request.post(`${ownerOrigin}/api/research-archive`, {
        headers: { origin: ownerOrigin }, data: { action: "consent", operationId: randomUUID(), formToken: otherView.formToken,
          payload: { recordId: ownerView.records[0].id, expectedVersion: 0, granted: true } },
      });
      expect(unauthorized.status()).toBe(403);

      const grant = ownerRecord.getByRole("button", { name: copy.grant, exact: true });
      await expect(grant).toBeDisabled();
      await ownerRecord.getByRole("checkbox", { name: copy.consent, exact: true }).check();
      await grant.click();
      await expect(ownerRecord.getByText(copy.states.consented, { exact: true })).toBeVisible();
      await openPublic();
      await expect(publicPage.getByText(displayName, { exact: true })).toHaveCount(0);

      await staff.getByRole("button", { name: copy.refresh, exact: true }).click();
      await staffRecord.getByRole("button", { name: copy.publish, exact: true }).click();
      await expect(staffRecord.getByText(copy.states.published, { exact: true })).toBeVisible();
      await openPublic();
      const card = publicPage.getByRole("listitem").filter({ hasText: displayName });
      await expect(card).toBeVisible();
      expect(await card.locator(":scope > *").allTextContents()).toEqual([displayName, awardLabel]);
      expect(await publicPage.content()).not.toContain(awardId);
      expect(await publicPage.content()).not.toContain(owner.actorId);
      expect(await publicPage.content()).not.toContain(ownerView.records[0].id);
      await expect(publicPage.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      await accessible(publicPage);
      await publicPage.screenshot({ path: info.outputPath(`${locale}-approved-winner-archive.png`), fullPage: true });

      await ownerRecord.getByRole("button", { name: copy.revoke, exact: true }).click();
      await expect(ownerRecord.getByText(copy.states.revoked, { exact: true })).toBeVisible();
      await openPublic();
      await expect(publicPage.getByText(displayName, { exact: true })).toHaveCount(0);
      await ownerRecord.getByRole("checkbox", { name: copy.consent, exact: true }).check();
      await grant.click();
      await expect(ownerRecord.getByText(copy.states.consented, { exact: true })).toBeVisible();
      await openPublic();
      await expect(publicPage.getByText(displayName, { exact: true })).toHaveCount(0);
      await accessible(ownerPage);
    } finally {
      await Promise.all([outsider.close(), visitor.close()]);
    }
  });
}
