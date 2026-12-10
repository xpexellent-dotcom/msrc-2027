import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { researchParticipantCopy } from "../../src/features/research-judging/participant-copy";
import type { ResearchParticipantResponse } from "../../src/features/research-judging/participant-contracts";
import { presenterCopy } from "../../src/features/research-judging/presenter-copy";
import type { PresenterReply } from "../../src/features/research-judging/presenter-response";
import { researchStaffCopy } from "../../src/features/research-judging/staff-copy";
import { accessible, participantFixture, setPresenterFixtureClock, settings, staffEntry, staffFixture, submissionId } from "./fixtures";

const origin = "http://127.0.0.1:3216";
const deadlineRiyadh = "2099-03-07T09:30";
const deadlineUtc = "2099-03-07T06:30:00.000Z";
const allocationId = "fa000000-0000-4000-8000-000000000010";
const secondSubmissionId = "fa000000-0000-4000-8000-000000000011";
const secondAllocationId = "fa000000-0000-4000-8000-000000000012";
const poster = { ...staffEntry, allocation: { id: allocationId, format: "poster", published: false } };
const oral = { ...staffEntry, id: secondSubmissionId, title: "Second synthetic accepted research", reference: "SYNTHETIC-002",
  allocation: { id: secondAllocationId, format: "oral", published: true } };

function staffRow(page: Page, reference: string) {
  return page.locator("details.research-entry").filter({ has: page.getByText(reference, { exact: true }) });
}

async function showStaffRow(page: Page, reference: string) {
  const row = staffRow(page, reference);
  await expect(row).toBeVisible();
  if (await row.getAttribute("open") === null) await row.locator("summary").first().click();
  return row;
}

async function ready(context: BrowserContext, api: string) {
  const response = await context.request.get(api);
  expect(response.status()).toBe(200);
  const result: ResearchParticipantResponse = await response.json();
  if (result.state !== "ready") throw new Error("Expected a ready participant account, got " + result.state);
  return result;
}

for (const locale of ["en", "ar"] as const) {
  const participant = researchParticipantCopy[locale];
  const staff = researchStaffCopy[locale];
  const copy = presenterCopy[locale];
  const api = `${origin}/api/research-event?locale=${locale}`;
  const participantUrl = `${origin}/${locale}/my-msrc/research`;
  const staffUrl = `/${locale}/staff/research-judging`;

  async function openWindow(page: Page, reference: string) {
    const row = await showStaffRow(page, reference);
    const opening = row.getByRole("form", { name: copy.heading, exact: true });
    await opening.getByLabel(copy.deadline, { exact: true }).fill(deadlineRiyadh);
    await opening.getByRole("button", { name: copy.open, exact: true }).click();
    await expect(row.getByTestId("staff-presenter-rsvp-status")).toHaveText(copy.states.pending);
  }

  async function respond(page: Page, choice: PresenterReply) {
    const section = page.getByTestId("presenter-rsvp");
    await expect(section.getByText(copy.states.pending, { exact: true })).toBeVisible();
    await expect(section.getByRole("button", { name: copy.save, exact: true })).toBeDisabled();
    await expect(section.locator("time")).toHaveAttribute("datetime", deadlineUtc);
    await section.getByRole("radio", { name: copy[choice], exact: true }).check();
    const response = page.waitForResponse((reply) => reply.url() === api && reply.request().method() === "POST");
    await section.getByRole("button", { name: copy.save, exact: true }).click();
    return response;
  }

  test(`${locale} published presenters confirm or decline and authorized staff see their receipts`, async ({ page, context, browser }, info) => {
    const key = randomUUID();
    const operator = await staffFixture(context, ["scientificAdministrator"], { presenterScenario: { key }, settings, entries: [poster, oral] });
    await participantFixture(context, { presenterScenario: { key, ownerSubmissionId: submissionId } });
    const owner = await context.newPage();
    const secondContext = await browser.newContext({ viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch });
    try {
      await participantFixture(secondContext, { presenterScenario: { key, ownerSubmissionId: secondSubmissionId } });
      const secondOwner = await secondContext.newPage();
      await page.goto(staffUrl);
      await owner.goto(participantUrl);
      await expect(owner.getByText(participant.unpublished, { exact: true })).toBeVisible();
      await expect(owner.getByTestId("presenter-rsvp")).toHaveCount(0);
      const posterRow = await showStaffRow(page, poster.reference);
      await expect(posterRow.getByRole("button", { name: copy.open, exact: true })).toHaveCount(0);
      await posterRow.getByRole("button", { name: staff.publishAllocation, exact: true }).click();
      await expect(posterRow.getByTestId("staff-presenter-rsvp-status")).toHaveText(copy.states.not_open);

      await owner.reload();
      await expect(owner.getByText(participant.poster, { exact: true })).toBeVisible();
      await expect(owner.getByTestId("presenter-rsvp")).toHaveCount(0);
      await openWindow(page, poster.reference);
      await openWindow(page, oral.reference);
      expect((await operator.actions()).map(({ action, payload }) => ({ action, payload }))).toEqual([
        { action: "publish_allocation", payload: { submissionId, expectedVersion: 1, allocationId } },
        { action: "open_presenter_rsvp", payload: { submissionId, expectedVersion: 1, allocationId, deadline: deadlineUtc } },
        { action: "open_presenter_rsvp", payload: { submissionId: secondSubmissionId, expectedVersion: 1, allocationId: secondAllocationId, deadline: deadlineUtc } },
      ]);

      await owner.reload();
      await secondOwner.goto(participantUrl);
      await expect(owner.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      await expect(secondOwner.getByText(participant.oral, { exact: true })).toBeVisible();
      await expect(owner.getByText(oral.reference, { exact: true })).toHaveCount(0);
      await expect(secondOwner.getByText(poster.reference, { exact: true })).toHaveCount(0);

      const otherOwner = await ready(secondContext, api);
      const wrongAllocation = await secondContext.request.post(api, { headers: { origin }, data: {
        action: "presenter_rsvp", allocationId, response: "decline", operationId: randomUUID(), formToken: otherOwner.formToken,
      } });
      expect(wrongAllocation.status()).toBe(403);
      expect(await wrongAllocation.json()).toEqual({ state: "denied" });

      const confirm = await respond(owner, "confirm");
      const decline = await respond(secondOwner, "decline");
      expect(confirm.status()).toBe(200);
      expect(decline.status()).toBe(200);
      const confirmation = await confirm.json();
      const rejection = await decline.json();
      const receipt = confirmation.entries[0].presenterResponse;
      const declinedReceipt = rejection.entries[0].presenterResponse;
      expect(confirmation).toMatchObject({ state: "ready", outcome: "saved", entries: [{ id: submissionId, presenterResponse: { allocationId, deadline: deadlineUtc, state: "confirmed", respondedAt: expect.any(String) } }] });
      expect(rejection).toMatchObject({ state: "ready", outcome: "saved", entries: [{ id: secondSubmissionId, presenterResponse: { allocationId: secondAllocationId, deadline: deadlineUtc, state: "declined", respondedAt: expect.any(String) } }] });
      await expect(owner.getByRole("status").filter({ hasText: copy.saved })).toBeVisible();
      await expect(secondOwner.getByRole("status").filter({ hasText: copy.saved })).toBeVisible();

      const replay = await context.request.post(api, { headers: { origin }, data: { ...confirm.request().postDataJSON(), formToken: confirmation.formToken } });
      expect(replay.status()).toBe(200);
      expect(await replay.json()).toMatchObject({ outcome: "saved", entries: [{ presenterResponse: receipt }] });
      const change = await context.request.post(api, { headers: { origin }, data: { ...confirm.request().postDataJSON(), response: "decline", operationId: randomUUID(), formToken: confirmation.formToken } });
      expect(change.status()).toBe(409);
      expect(await change.json()).toMatchObject({ outcome: "locked", entries: [{ presenterResponse: receipt }] });

      await owner.reload();
      await secondOwner.reload();
      for (const [presenterPage, state, recordedAt] of [[owner, "confirmed", receipt.respondedAt], [secondOwner, "declined", declinedReceipt.respondedAt]] as const) {
        const reply = presenterPage.getByTestId("presenter-rsvp");
        await expect(reply.getByText(copy.states[state], { exact: true })).toBeVisible();
        await expect(reply.getByText(copy.recorded, { exact: true })).toBeVisible();
        await expect(reply.locator(`time[datetime="${recordedAt}"]`)).toBeVisible();
        await expect(reply.getByRole("button", { name: copy.save, exact: true })).toHaveCount(0);
      }

      await page.reload();
      await expect(staffRow(page, poster.reference).getByTestId("staff-presenter-rsvp-status")).toHaveText(copy.states.confirmed);
      await expect(staffRow(page, oral.reference).getByTestId("staff-presenter-rsvp-status")).toHaveText(copy.states.declined);
      const staffReceipt = await showStaffRow(page, poster.reference);
      await expect(staffReceipt.getByText(copy.recorded, { exact: true })).toBeVisible();
      await expect(staffReceipt.locator(`time[datetime="${receipt.respondedAt}"]`)).toBeVisible();
      await accessible(owner);
      await owner.screenshot({ path: info.outputPath(`${locale}-presenter-confirmed.png`), fullPage: true });
      await page.screenshot({ path: info.outputPath(`${locale}-staff-presenter-status.png`), fullPage: true });
    } finally {
      await secondContext.close();
    }
  });

  test(`${locale} presenter cannot save from a stale tab at the response deadline`, async ({ page, context }, info) => {
    const key = randomUUID();
    await staffFixture(context, ["superAdmin"], { presenterScenario: { key }, settings, entries: [{ ...poster, allocation: { ...poster.allocation, published: true } }] });
    await participantFixture(context, { presenterScenario: { key, ownerSubmissionId: submissionId } });
    const owner = await context.newPage();
    await page.goto(staffUrl);
    await openWindow(page, poster.reference);
    await owner.goto(participantUrl);
    const reply = owner.getByTestId("presenter-rsvp");
    await expect(reply.getByText(copy.states.pending, { exact: true })).toBeVisible();
    await setPresenterFixtureClock(context, key, deadlineUtc);

    const response = await respond(owner, "confirm");
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({ state: "ready", outcome: "expired", entries: [{ id: submissionId,
      presenterResponse: { allocationId, deadline: deadlineUtc, state: "expired", respondedAt: null } }] });
    await expect(reply.getByText(copy.states.expired, { exact: true })).toBeVisible();
    await expect(reply.getByText(copy.recorded, { exact: true })).toHaveCount(0);
    await expect(reply.getByRole("button", { name: copy.save, exact: true })).toHaveCount(0);

    await owner.reload();
    await expect(reply.getByText(copy.states.expired, { exact: true })).toBeVisible();
    await page.reload();
    const row = await showStaffRow(page, poster.reference);
    await expect(row.getByTestId("staff-presenter-rsvp-status")).toHaveText(copy.states.expired);
    await expect(row.getByRole("button", { name: copy.open, exact: true })).toHaveCount(0);
    await accessible(owner);
    await accessible(page);
    await owner.screenshot({ path: info.outputPath(`${locale}-presenter-response-expired.png`), fullPage: true });
  });
}
