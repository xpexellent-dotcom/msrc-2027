import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { awardCopy } from "../../src/features/research-judging/award-copy";
import { researchParticipantCopy } from "../../src/features/research-judging/participant-copy";
import type { ResearchParticipantResponse } from "../../src/features/research-judging/participant-contracts";
import { researchStaffCopy } from "../../src/features/research-judging/staff-copy";
import type { ResearchAwardReconciliation, ResearchResponse } from "../../src/features/research-judging/staff-contract";
import { accessible, assignmentId, judgeId, participantFixture, setPresenterFixtureClock, settings, staffEntry, staffFixture, submissionId } from "./fixtures";

const staffOrigin = "http://127.0.0.1:3219";
const ownerOrigin = "http://127.0.0.1:3216";
const staffApi = `${staffOrigin}/api/staff-portal/research-event`;
const secondId = "fa000000-0000-4000-8000-000000000052";
const secondReference = "SYNTHETIC-AWARD-002";
const originalAllocation = "fa000000-0000-4000-8000-000000000051";
const secondAllocation = "fa000000-0000-4000-8000-000000000053";
const secondAssignment = "fa000000-0000-4000-8000-000000000054";
const conflictedAssignment = "fa000000-0000-4000-8000-000000000055";
const tiedExplanation = "The committee applied the configured tie rule to the equal completed scores.";
const selectionReason = "The committee reviewed the frozen event scorecards and documented its selection.";
const verificationReason = "The award administrator checked the winner’s supervisor confirmation against the required evidence.";
const supervisor = { name: "Synthetic Award Supervisor", affiliation: "Synthetic Research Institution", email: "award-supervisor@example.invalid", confirmed: true };
const atAward = "2099-01-02T08:00:00.000Z";
const atPublication = "2099-01-03T09:30:00.000Z";

function scorecard(value: number, comments = "Synthetic eligible event score") {
  return { scores: [{ criterionId: "synthetic", value }], comments };
}

function assignment(id: string, allocationId: string, staffId: string, value: number, status: "completed" | "draft" | "conflict" = "completed") {
  return { id, judgeId: staffId, allocationId, status, scorecard: scorecard(value), version: 2,
    categoryId: "synthetic", lockAt: settings.lockAt, rubric: settings.rubric,
  };
}

function candidates(primaryScore: number, competitorScore: number, otherJudge = judgeId, competitorStartsDraft = false) {
  return [
    { ...staffEntry, categoryId: "synthetic", allocation: { id: originalAllocation, published: true, format: "poster" }, assignments: [
      assignment(assignmentId, originalAllocation, judgeId, primaryScore),
      assignment(conflictedAssignment, originalAllocation, randomUUID(), 7, "conflict"),
    ] },
    { ...staffEntry, id: secondId, reference: secondReference, title: "Second synthetic award candidate", categoryId: "synthetic",
      allocation: { id: secondAllocation, published: true, format: "poster" },
      assignments: [assignment(secondAssignment, secondAllocation, otherJudge, competitorScore, competitorStartsDraft ? "draft" : "completed")],
    },
  ];
}

function browserContext(browser: Browser, info: TestInfo) {
  return browser.newContext({ viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch });
}

async function staffList(context: BrowserContext) {
  const response = await context.request.get(`${staffApi}?view=list`);
  expect(response.status()).toBe(200);
  return await response.json() as ResearchResponse;
}

async function participantRead(context: BrowserContext, endpoint: string) {
  const response = await context.request.get(endpoint);
  expect(response.status()).toBe(200);
  const body = await response.json() as ResearchParticipantResponse;
  if (body.state !== "ready") throw new Error("Applicant research receipt was unavailable");
  return body;
}

async function staffMutation(context: BrowserContext, action: string, payload: Record<string, unknown>, operationId = randomUUID()) {
  const { formToken } = await staffList(context);
  return context.request.post(staffApi, { headers: { origin: staffOrigin }, data: { action, payload, operationId, formToken } });
}

function awaitMutation(page: Page, endpoint: string, action: string) {
  return page.waitForResponse((response) => response.url() === endpoint && response.request().method() === "POST" && response.request().postDataJSON().action === action);
}

function reconciliation(list: ResearchResponse): ResearchAwardReconciliation {
  const category = list.awardReconciliation?.find(({ categoryId }) => categoryId === "synthetic");
  if (!category) throw new Error("Synthetic award category reconciliation missing");
  return category;
}

function entry(page: Page, reference: string) {
  return page.locator("details.research-entry").filter({ has: page.getByText(reference, { exact: true }) });
}

async function showEntry(page: Page, reference: string) {
  const row = entry(page, reference);
  await expect(row).toBeVisible();
  if (await row.getAttribute("open") === null) await row.locator("summary").first().click();
  return row;
}

for (const locale of ["en", "ar"] as const) {
  const staff = researchStaffCopy[locale];
  const ownerCopy = researchParticipantCopy[locale];
  const copy = awardCopy[locale];
  const staffPath = `/${locale}/staff/research-judging`;
  const ownerPath = `${ownerOrigin}/${locale}/my-msrc/research`;
  const ownerApi = `${ownerOrigin}/api/research-event?locale=${locale}`;

  async function prepare(page: Page, reference: string, tie: string) {
    const row = await showEntry(page, reference);
    const form = row.getByRole("form", { name: staff.prepareAward, exact: true });
    await form.getByRole("combobox", { name: staff.category, exact: true }).selectOption("synthetic");
    await form.getByLabel(staff.reason, { exact: true }).fill(selectionReason);
    if (tie) await form.getByLabel(staff.tieResolution, { exact: true }).fill(tie);
    else await expect(form.getByLabel(staff.tieResolution, { exact: true })).toHaveCount(0);
    const outgoing = awaitMutation(page, staffApi, "prepare_award");
    await form.getByRole("button", { name: staff.prepareAward, exact: true }).click();
    const result = await outgoing;
    expect(result.status()).toBe(200);
    await expect(row.getByText(staff.supervisorPending, { exact: true })).toBeVisible();
    return result.request().postDataJSON().payload;
  }

  async function submitSupervisor(page: Page, details = supervisor) {
    await expect(page.getByRole("heading", { name: ownerCopy.supervisor, exact: true })).toBeVisible();
    await page.getByLabel(ownerCopy.name, { exact: true }).fill(details.name);
    await page.getByLabel(ownerCopy.affiliation, { exact: true }).fill(details.affiliation);
    await page.getByLabel(ownerCopy.email, { exact: true }).fill(details.email);
    await page.getByRole("checkbox", { name: ownerCopy.confirmation, exact: true }).check();
    const sent = awaitMutation(page, ownerApi, "supervisor");
    await page.getByRole("button", { name: ownerCopy.submit, exact: true }).click();
    expect((await sent).status()).toBe(200);
    await expect(page.getByRole("status").filter({ hasText: ownerCopy.saved })).toBeVisible();
  }

  test(`${locale} a reconciled tie needs explicit selection, exact supervisor validation and authorized award publication`, async ({ page, context, browser }, info) => {
    const key = randomUUID();
    await staffFixture(context, ["judgingCommittee"], { settings, entries: candidates(5, 5), presenterScenario: { key, withAwards: true } });
    await participantFixture(context, { presenterScenario: { key, ownerSubmissionId: secondId } });
    await setPresenterFixtureClock(context, key, atAward);
    const [scientific, other] = await Promise.all([browserContext(browser, info), browserContext(browser, info)]);
    try {
      await staffFixture(scientific, ["scientificAdministrator"], { presenterScenario: { key } });
      await participantFixture(other, { presenterScenario: { key, ownerSubmissionId: submissionId } });
      await page.goto(staffPath);
      const board = page.getByTestId("award-reconciliation");
      await expect(board.getByText(settings.tieRule, { exact: true })).toBeVisible();
      await expect(board.getByText(copy.tied, { exact: true })).toHaveCount(2);
      await expect(board.getByTestId("award-candidate")).toHaveCount(2);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      const initial = await staffList(context);
      const tied = reconciliation(initial);
      expect(tied).toMatchObject({ state: "ready", entries: [
        { submissionId, total: "5", rank: 1, completed: 1, required: 1, tied: true },
        { submissionId: secondId, total: "5", rank: 1, completed: 1, required: 1, tied: true },
      ] });
      expect(initial.entries?.map(({ award }) => award)).toEqual([null, null]);
      const winner = await context.newPage();
      await winner.goto(ownerPath);
      expect((await participantRead(context, ownerApi)).entries[0]).toMatchObject({ award: null, supervisorRequest: null });

      const target = { submissionId: secondId, expectedVersion: 1 };
      const noTie = await staffMutation(context, "prepare_award", { ...target, categoryId: "synthetic", basisDigest: tied.basisDigest, reason: selectionReason, tieResolution: "" });
      expect(noTie.status()).toBe(409);
      expect(await noTie.json()).toMatchObject({ state: "tie-resolution-required" });
      const prepared = await prepare(page, secondReference, tiedExplanation);
      expect(prepared).toEqual({ ...target, categoryId: "synthetic", basisDigest: tied.basisDigest, reason: selectionReason, tieResolution: tiedExplanation });

      await winner.reload();
      const privateResult = (await participantRead(context, ownerApi)).entries[0];
      expect(privateResult.award).toBeNull();
      expect(privateResult.supervisorRequest).toMatchObject({ editable: true, details: null });
      const awardId = privateResult.supervisorRequest!.awardId;
      const otherResult = await participantRead(other, ownerApi);
      expect(otherResult.entries[0]).toMatchObject({ award: null, supervisorRequest: null });
      const stolen = await other.request.post(ownerApi, { headers: { origin: ownerOrigin }, data: {
        action: "supervisor", operationId: randomUUID(), formToken: otherResult.formToken, awardId, details: supervisor,
      } });
      expect(stolen.status()).toBe(403);
      const tooEarly = await staffMutation(scientific, "publish_award", { ...target, awardId });
      expect(tooEarly.status()).toBe(409);
      expect(await tooEarly.json()).toMatchObject({ state: "confirmation-required" });
      await submitSupervisor(winner, { ...supervisor, affiliation: "Synthetic Initial Institution" });
      const initialSupervisor = (await staffList(scientific)).entries?.find(({ id }) => id === secondId)?.award?.supervisor;
      expect(initialSupervisor?.id).toEqual(expect.any(String));
      await submitSupervisor(winner);
      await expect(winner.getByTestId("research-published-award")).toHaveCount(0);

      const committee = await staffList(context);
      expect(committee.entries?.find(({ id }) => id === secondId)?.award).toMatchObject({ supervisorReady: true });
      expect(JSON.stringify(committee)).not.toContain(supervisor.email);
      const limited = await staffMutation(context, "confirm_award", { ...target, awardId, supervisorId: randomUUID(), validationReason: verificationReason });
      expect(limited.status()).toBe(403);

      const sealedSupervisor = (await staffList(scientific)).entries?.find(({ id }) => id === secondId)?.award?.supervisor;
      expect(sealedSupervisor).toMatchObject({ ...supervisor, id: expect.any(String) });
      expect(sealedSupervisor?.id).not.toBe(initialSupervisor?.id);
      const wrongVersion = await staffMutation(scientific, "confirm_award", { ...target, awardId, supervisorId: initialSupervisor?.id, validationReason: verificationReason });
      expect(wrongVersion.status()).toBe(409);
      expect(await wrongVersion.json()).toMatchObject({ state: "conflict" });
      const admin = await scientific.newPage();
      await admin.goto(`${staffOrigin}${staffPath}`);
      const row = await showEntry(admin, secondReference);
      const form = row.getByRole("form", { name: staff.confirmAward, exact: true });
      await expect(row.getByText(supervisor.email, { exact: true })).toBeVisible();
      await form.getByLabel(staff.validationReason, { exact: true }).fill(verificationReason);
      const confirmation = awaitMutation(admin, staffApi, "confirm_award");
      await form.getByRole("button", { name: staff.confirmAward, exact: true }).click();
      const verified = await confirmation;
      expect(verified.status()).toBe(200);
      expect(verified.request().postDataJSON().payload).toEqual({ ...target, awardId, supervisorId: sealedSupervisor?.id, validationReason: verificationReason });
      await winner.reload();
      await expect(winner.getByTestId("research-published-award")).toHaveCount(0);
      await expect(winner.getByTestId("research-supervisor-receipt")).toBeVisible();

      await setPresenterFixtureClock(context, key, atPublication);
      const sent = awaitMutation(admin, staffApi, "publish_award");
      await row.getByRole("button", { name: staff.publishAward, exact: true }).click();
      const published = await sent;
      expect(published.status()).toBe(200);
      const executed = published.request().postDataJSON();
      const replay = await staffMutation(scientific, "publish_award", executed.payload, executed.operationId);
      expect(replay.status()).toBe(200);
      expect(await replay.json()).toMatchObject({ state: "published" });
      const duplicate = await staffMutation(scientific, "publish_award", executed.payload);
      expect(duplicate.status()).toBe(409);
      expect(await duplicate.json()).toMatchObject({ state: "locked" });

      await winner.reload();
      const receipt = winner.getByTestId("research-published-award");
      await expect(receipt).toContainText(settings.categories[0].label);
      await expect(receipt.locator("time")).toHaveAttribute("datetime", atPublication);
      expect(JSON.stringify((await participantRead(context, ownerApi)).entries[0].award)).not.toContain(selectionReason);
      expect((await participantRead(other, ownerApi)).entries[0]).toMatchObject({ award: null, supervisorRequest: null });
      await accessible(winner);
      await info.attach(`${locale}-award-reconciliation`, { body: await board.screenshot(), contentType: "image/png" });
      await info.attach(`${locale}-published-winner-award`, { body: await receipt.screenshot(), contentType: "image/png" });
    } finally { await Promise.all([scientific.close(), other.close()]); }
  });

  test(`${locale} incomplete and subsequently stale judging basis cannot release an award`, async ({ page, context, browser }, info) => {
    const key = randomUUID();
    const faculty = await browserContext(browser, info);
    try {
      const judge = await staffFixture(faculty, ["facultyJudge"]);
      await staffFixture(context, ["scientificAdministrator"], { settings, entries: candidates(6, 3, judge.actorId, true), presenterScenario: { key, withAwards: true } });
      await judge.replace({ presenterScenario: { key } });
      await participantFixture(context, { presenterScenario: { key, ownerSubmissionId: submissionId } });
      await page.goto(staffPath);
      const board = page.getByTestId("award-reconciliation");
      const initial = reconciliation(await staffList(context));
      expect(initial).toMatchObject({ state: "incomplete", basisDigest: null, entries: [{ submissionId, completed: 1, total: null }, { submissionId: secondId, completed: 0, total: null }] });
      await expect(board.getByText(copy.incomplete, { exact: true })).toBeVisible();
      const row = await showEntry(page, staffEntry.reference);
      await expect(row.getByRole("button", { name: staff.prepareAward, exact: true })).toBeDisabled();

      const judgePage = await faculty.newPage();
      await judgePage.goto(`${staffOrigin}/en/judge/research`);
      const judgeLabels = researchStaffCopy.en;
      await expect(judgePage.getByLabel("Synthetic criterion (0–7)", { exact: true })).toHaveValue("3");
      const scored = awaitMutation(judgePage, staffApi, "judge");
      await judgePage.getByRole("button", { name: judgeLabels.submit, exact: true }).click();
      expect((await scored).status()).toBe(200);
      await setPresenterFixtureClock(context, key, atAward);
      await page.reload();
      const ready = reconciliation(await staffList(context));
      expect(ready).toMatchObject({ state: "ready", entries: [{ submissionId, rank: 1, total: "6", tied: false }, { submissionId: secondId, rank: 2, total: "3", tied: false }] });
      expect(await prepare(page, staffEntry.reference, "")).toMatchObject({ basisDigest: ready.basisDigest, tieResolution: "" });
      const winner = await context.newPage();
      await winner.goto(ownerPath);
      await submitSupervisor(winner);
      const award = (await staffList(context)).entries?.find(({ id }) => id === submissionId)?.award;
      if (!award?.supervisor?.id) throw new Error("Winner confirmation evidence was not present");
      const target = { submissionId, expectedVersion: 1, awardId: award.id };
      const confirmed = await staffMutation(context, "confirm_award", { ...target, supervisorId: award.supervisor.id, validationReason: verificationReason });
      expect(confirmed.status()).toBe(200);
      await page.reload();
      await showEntry(page, staffEntry.reference);
      const release = row.getByRole("button", { name: staff.publishAward, exact: true });
      await expect(release).toBeEnabled();

      await judgePage.reload();
      await judgePage.getByLabel(judgeLabels.conflictReason, { exact: true }).fill("Synthetic late-discovered conflict");
      const recusal = awaitMutation(judgePage, staffApi, "conflict");
      await judgePage.getByRole("button", { name: judgeLabels.conflict, exact: true }).click();
      expect((await recusal).status()).toBe(200);
      const attemptedRelease = awaitMutation(page, staffApi, "publish_award");
      await release.click();
      const failedRelease = await attemptedRelease;
      expect(failedRelease.status()).toBe(409);
      expect(await failedRelease.json()).toMatchObject({ state: "reviews-incomplete" });
      await expect(row.getByText(copy.staleBasis, { exact: true })).toBeVisible();
      await expect(release).toBeDisabled();
      await winner.reload();
      await expect(winner.getByTestId("research-published-award")).toHaveCount(0);
      await expect(winner.getByTestId("research-supervisor-receipt")).toBeVisible();
      await expect(winner.getByRole("button", { name: ownerCopy.submit, exact: true })).toHaveCount(0);
      expect((await participantRead(context, ownerApi)).entries[0]).toMatchObject({ award: null, supervisorRequest: { editable: false } });
      await info.attach(`${locale}-award-stale-basis`, { body: await row.getByTestId("staff-award-record").screenshot(), contentType: "image/png" });

      const withdrawalReason = "The category evidence changed after a judge’s recusal.";
      const committee = await browserContext(browser, info);
      try {
        await staffFixture(committee, ["judgingCommittee"], { presenterScenario: { key } });
        const denied = await staffMutation(committee, "withdraw_award", { ...target, reason: withdrawalReason });
        expect(denied.status()).toBe(409);
        expect(await denied.json()).toMatchObject({ state: "locked" });
      } finally { await committee.close(); }
      const withdrawal = row.getByRole("form", { name: staff.withdrawAward, exact: true });
      await withdrawal.getByLabel(staff.reason, { exact: true }).fill(withdrawalReason);
      const removed = awaitMutation(page, staffApi, "withdraw_award");
      await withdrawal.getByRole("button", { name: staff.withdrawAward, exact: true }).click();
      expect((await removed).status()).toBe(200);
      expect((await participantRead(context, ownerApi)).entries[0]).toMatchObject({ award: null, supervisorRequest: null });
    } finally { await faculty.close(); }
  });
}
