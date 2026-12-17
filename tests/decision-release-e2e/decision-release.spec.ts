import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { SESSION_POLICY } from "../../src/config/session-policy";
import { researchCopy } from "../../src/features/staff-portal/research-copy";
import { abstractCopy } from "../../src/features/submissions/copy";
import { formatWindowInstant } from "../../src/features/submissions/window-copy";
import { createLoopbackStaffSession, staffOrigin } from "../staff-e2e/helpers/staff-loopback";
import { draftReason, publishedAt, releaseCases, reviewComment, reviewedAt, type ReleaseApplicant, type ReleaseSeed } from "./helpers/release-fixture";

const participantOrigin = "http://127.0.0.1:3216";
const staffProvider = "http://127.0.0.1:3220";
const endpoint = staffOrigin + "/api/staff-portal/research";
const providerKey = { apikey: "sb_secret_staff_mock_only" };
type ReleaseCase = typeof releaseCases[number];

function applicant(): ReleaseApplicant {
  const now = Date.now();
  return { actorId: randomUUID(), sessionId: randomUUID(), now, deadline: now + SESSION_POLICY.participantAbsoluteSeconds * 1000 };
}

function makeSeed(): ReleaseSeed { return { key: randomUUID(), owners: [applicant(), applicant()], observer: applicant() }; }

async function signInApplicant(context: BrowserContext, { actorId, sessionId, now, deadline }: ReleaseApplicant) {
  const timestamp = Math.floor(now / 1000);
  const claims = { sub: actorId, session_id: sessionId, role: "authenticated", aal: "aal1", exp: timestamp + 3600, amr: [{ method: "password", timestamp }] };
  const accessToken = "synthetic." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".synthetic";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from("a".repeat(64), "hex"), iv);
  cipher.setAAD(Buffer.from("msrc-participant-cookie-v1"));
  const cookie = { actorId, sessionId, deadline, accessToken, refreshToken: "synthetic", origin: participantOrigin };
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(cookie), "utf8"), cipher.final()]);
  await context.addCookies([{ name: "msrc-participant-test", value: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url"),
    url: participantOrigin, httpOnly: true, sameSite: "Strict" }]);
}

async function heldOutbox(context: BrowserContext, key: string) {
  const response = await context.request.post(staffProvider + "/__synthetic/decision-release-state", { headers: providerKey, data: { key } });
  expect(response.ok()).toBe(true);
  return (await response.json()).held;
}

async function staffAction(page: Page, action: Record<string, unknown>) {
  const response = await page.request.get(endpoint + "?area=list-page");
  expect(response.ok()).toBe(true);
  const { formToken } = await response.json();
  expect(formToken).toBeTruthy();
  return page.request.post(endpoint, { headers: { origin: staffOrigin }, data: { ...action, formToken } });
}

async function checkDraftVisibility(page: Page, locale: "en" | "ar", expected: ReleaseCase) {
  const response = await page.request.get(`${participantOrigin}/api/abstracts?locale=${locale}`);
  expect(response.ok()).toBe(true);
  const result = await response.json();
  expect(result.window.state).toBe("closed");
  expect(result.submissions).toHaveLength(1);
  expect(result.submissions[0]).toMatchObject({ reference: expected.reference, status: "scientific_review", decision: null });
  expect(JSON.stringify(result)).not.toContain(expected.instructions);
  expect(JSON.stringify(result)).not.toContain(expected.instructionsArabic);
}

for (const locale of ["en", "ar"] as const) {
  const text = researchCopy[locale], applicantText = abstractCopy[locale];

  test(`${locale} approved decisions stay private until exact batch publication`, async ({ page, browser }, testInfo) => {
    const seed = makeSeed();
    const science = await createLoopbackStaffSession(page.context(), ["scientificAdministrator"], { decisionRelease: seed });
    await science.activate();
    const viewport = page.viewportSize();
    const contexts = await Promise.all([...seed.owners, seed.observer].map(() => browser.newContext({ viewport, isMobile: testInfo.project.use.isMobile, hasTouch: testInfo.project.use.hasTouch })));
    try {
      const applicants = await Promise.all(contexts.map((context) => context.newPage()));
      await Promise.all(contexts.map((context, index) => signInApplicant(context, [...seed.owners, seed.observer][index])));
      const [accepted, rejected, observer] = applicants;
      const owners = [accepted, rejected];
      await Promise.all(owners.map((owner, index) => checkDraftVisibility(owner, locale, releaseCases[index])));

      await page.goto(`${staffOrigin}/${locale}/staff/science?stage=decision`);
      const staff = page.getByTestId("science-workspace");
      const queue = staff.getByRole("region", { name: text.submissions });
      const detail = staff.getByRole("region", { name: text.packet, exact: true });
      for (const record of releaseCases) {
        const row = queue.getByRole("listitem").filter({ hasText: record.reference });
        await expect(row.getByText(text.nextActions.committee, { exact: true })).toBeVisible();
        await row.getByRole("button", { name: text.open, exact: true }).click();
        await expect(detail.getByRole("heading", { name: text.committeeDecision, exact: true })).toBeVisible();
        await detail.getByLabel(text.outcome, { exact: true }).selectOption(record.outcome);
        await detail.getByLabel(text.reason, { exact: true }).fill(draftReason);
        await detail.getByLabel(text.instructions, { exact: true }).fill(record.instructions);
        const save = detail.getByRole("button", { name: text.saveDecision, exact: true });
        await expect(save).toBeDisabled();
        await detail.getByLabel(text.instructionsArabic, { exact: true }).fill(record.instructionsArabic);
        const approval = page.waitForResponse((response) => response.url() === endpoint && response.request().method() === "POST");
        await save.click();
        expect((await (await approval).json()).state).toBe("prepared");
        await expect(row).toHaveCount(0);
      }
      await queue.getByLabel(text.queueStage, { exact: true }).selectOption("publication");
      for (const record of releaseCases) await queue.getByRole("checkbox", { name: `${text.selectDecision} ${record.reference}`, exact: true }).check();

      const preparation = page.waitForResponse((response) => response.url() === endpoint && response.request().method() === "POST");
      await staff.getByRole("button", { name: text.prepareBatch, exact: true }).click();
      const preview = await (await preparation).json();
      expect(preview).toMatchObject({ state: "prepared", count: 2, emailState: "draft_held" });
      expect(preview.decisions).toHaveLength(2);
      const batch = staff.getByRole("region", { name: text.batches });
      for (const record of releaseCases) {
        const item = preview.decisions.find(({ reference }: { reference: string }) => reference === record.reference);
        expect(item).toMatchObject({ reference: record.reference, outcome: record.outcome, instructions: record.instructions, instructionsArabic: record.instructionsArabic,
          emailPreview: { state: "ready", englishText: expect.stringContaining(record.instructions), arabicText: expect.stringContaining(record.instructionsArabic) } });
        expect(item.emailPreview.englishText).toContain(record.reference);
        expect(item.emailPreview.arabicText).toContain(record.reference);
        expect(JSON.stringify(item)).not.toContain(draftReason);
        expect(JSON.stringify(item)).not.toContain(reviewComment);
        expect(JSON.stringify(item)).not.toContain("@example.invalid");
      }
      const emailDetails = batch.getByText(text.previewDecisionEmail, { exact: true });
      await expect(emailDetails).toHaveCount(2);
      for (const disclosure of await emailDetails.all()) await disclosure.click();
      await expect(batch.getByText(text.emailSubject, { exact: true })).toHaveCount(2);
      await expect(batch.getByText(text.emailEnglish, { exact: true })).toHaveCount(2);
      await expect(batch.getByText(text.emailArabic, { exact: true })).toHaveCount(2);
      await testInfo.attach("Held bilingual decision emails before publication", { body: await batch.screenshot({ animations: "disabled" }), contentType: "image/png" });

      const decisionIds: string[] = preview.decisions.map(({ id }: { id: string }) => id);
      const mismatched = await staffAction(page, { action: "batch", stage: "publish", confirmed: true, decisionIds: decisionIds.slice(0, 1), operationId: preview.batchId });
      expect(mismatched.status()).toBe(409);
      expect((await mismatched.json()).state).toBe("batch-conflict");
      await Promise.all(owners.map((owner, index) => checkDraftVisibility(owner, locale, releaseCases[index])));
      await accepted.goto(`${participantOrigin}/${locale}/my-msrc`);
      const pendingProgress = accepted.getByTestId("participant-abstract-progress");
      await expect(pendingProgress).toContainText(applicantText.status.scientific_review);
      await expect(pendingProgress.locator("time")).toHaveAttribute("datetime", reviewedAt);
      await expect(pendingProgress).not.toContainText(applicantText.status.accepted);
      expect(await heldOutbox(page.context(), seed.key)).toEqual([]);
      expect((await science.actions()).filter(({ name, action }) => name === "msrc_staff_research_batch" && action === "prepare")).toHaveLength(1);

      await batch.getByRole("button", { name: text.publishBatch, exact: true }).click();
      await expect(staff.getByText(text.batchPublished, { exact: true })).toBeVisible();
      const repeat = await staffAction(page, { action: "batch", stage: "publish", confirmed: true, decisionIds, operationId: preview.batchId });
      expect((await repeat.json())).toMatchObject({ state: "published", emailState: "draft_held", count: 2 });
      expect(await heldOutbox(page.context(), seed.key)).toEqual(releaseCases.map(({ reference, outcome, instructions, instructionsArabic }) => ({ reference, outcome, instructions, instructionsArabic })));

      for (const [index, owner] of owners.entries()) {
        const record = releaseCases[index], other = releaseCases[1 - index];
        const status = record.outcome === "accept" ? "accepted" : "rejected";
        const localizedInstructions = locale === "ar" ? record.instructionsArabic : record.instructions;
        await owner.goto(`${participantOrigin}/${locale}/my-msrc`);
        const progress = owner.getByTestId("participant-abstract-progress");
        await expect(progress).toContainText(applicantText.status[status]);
        await expect(progress).toContainText(record.reference);
        await expect(progress.locator("time")).toHaveAttribute("datetime", publishedAt);
        await expect(progress.locator("time")).toHaveText(formatWindowInstant(publishedAt, locale));
        await expect(owner.getByText(other.reference, { exact: true })).toHaveCount(0);
        await owner.getByRole("link", { name: applicantText.workspace, exact: true }).click();
        const workspace = owner.getByTestId("abstract-workspace");
        await expect(workspace.getByText(applicantText.windowClosed, { exact: true })).toBeVisible();
        await workspace.getByRole("button", { name: applicantText.viewSubmitted, exact: true }).click();
        const receipt = owner.getByTestId("abstract-editor").getByRole("complementary", { name: applicantText.status[status], exact: true });
        const instructions = receipt.getByText(localizedInstructions, { exact: true });
        await expect(instructions).toBeVisible();
        await expect(instructions).toHaveAttribute("lang", locale);
        await expect(instructions).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
        await expect(receipt.locator("time")).toHaveAttribute("datetime", publishedAt);
        await expect(owner.getByText(draftReason, { exact: true })).toHaveCount(0);
        await expect(owner.getByText(reviewComment, { exact: true })).toHaveCount(0);
        await expect(owner.getByText(other.instructionsArabic, { exact: true })).toHaveCount(0);
        await expect(owner.getByText(other.instructions, { exact: true })).toHaveCount(0);
        await expect(workspace.getByRole("button", { name: applicantText.finalize, exact: true })).toHaveCount(0);
        await testInfo.attach(`${status} owner receipt`, { body: await receipt.screenshot({ animations: "disabled" }), contentType: "image/png" });
      }

      const observerAccount = await observer.request.get(`${participantOrigin}/api/participant-accounts?locale=${locale}`);
      expect((await observerAccount.json()).state).toBe("authenticated");
      for (const view of ["", "&view=progress"]) {
        const unrelated = await observer.request.get(`${participantOrigin}/api/abstracts?locale=${locale}${view}`);
        expect(unrelated.status()).toBe(503);
        const result = await unrelated.json();
        expect(result).toMatchObject({ state: "closed", window: { state: "closed" } });
        expect(Object.keys(result).sort()).toEqual(["state", "window"]);
      }
      const forcedLookup = await observer.request.get(`${participantOrigin}/api/abstracts?locale=${locale}&submissionId=${releaseCases[0].id}`);
      expect(forcedLookup.status()).toBe(400);
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  });

  test(`${locale} an updated committee decision blocks publication from the old preview`, async ({ page }) => {
    const seed = makeSeed();
    const science = await createLoopbackStaffSession(page.context(), ["scientificAdministrator"], { decisionRelease: seed });
    await science.activate();
    const record = releaseCases[0];
    const decision = { action: "decision", submissionId: record.id, version: 1, outcome: record.outcome, reason: draftReason, instructions: record.instructions,
      instructionsArabic: record.instructionsArabic, revisionDeadline: null };
    expect((await (await staffAction(page, decision)).json()).state).toBe("prepared");
    await page.goto(`${staffOrigin}/${locale}/staff/science?stage=publication`);
    const staff = page.getByTestId("science-workspace");
    const queue = staff.getByRole("region", { name: text.submissions });
    const select = queue.getByRole("checkbox", { name: `${text.selectDecision} ${record.reference}`, exact: true });
    await select.check();
    const prepare = staff.getByRole("button", { name: text.prepareBatch, exact: true });
    const ready = page.waitForResponse((response) => response.url() === endpoint && response.request().method() === "POST");
    await prepare.click();
    expect((await (await ready).json()).state).toBe("prepared");
    const batch = staff.getByRole("region", { name: text.batches });
    const publish = batch.getByRole("button", { name: text.publishBatch, exact: true });
    await expect(publish).toBeEnabled();
    const updatedInstructions = "Updated synthetic decision instructions.";
    expect((await (await staffAction(page, { ...decision, instructions: updatedInstructions })).json()).state).toBe("prepared");
    const staleResponse = page.waitForResponse((response) => response.url() === endpoint && response.request().method() === "POST");
    await publish.click();
    const stale = await staleResponse;
    expect(stale.status()).toBe(409);
    expect((await stale.json()).state).toBe("batch-conflict");
    await expect(publish).toBeDisabled();
    expect(await heldOutbox(page.context(), seed.key)).toEqual([]);
    await signInApplicant(page.context(), seed.owners[0]);
    await checkDraftVisibility(page, locale, record);
    const progress = await page.request.get(`${participantOrigin}/api/abstracts?locale=${locale}&view=progress`);
    expect(await progress.json()).toEqual({ state: "ready", progress: { reference: record.reference, stage: "scientific_review", at: reviewedAt } });
    await batch.getByRole("button", { name: text.cancelBatch, exact: true }).click();
    await select.check();
    await prepare.click();
    await expect(batch.getByText(updatedInstructions, { exact: true })).toBeVisible();
    await expect(heldOutbox(page.context(), seed.key)).resolves.toEqual([]);
  });
}
