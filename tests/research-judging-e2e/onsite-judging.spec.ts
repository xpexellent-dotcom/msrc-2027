import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { onsiteCopy } from "../../src/features/research-judging/onsite-copy";
import type { ResearchResponse } from "../../src/features/research-judging/staff-contract";
import { researchStaffCopy } from "../../src/features/research-judging/staff-copy";
import type { Role } from "../../src/lib/permissions/contract";
import { accessible, setPresenterFixtureClock, settings, staffEntry, staffFixture, submissionId } from "./fixtures";
import { syntheticMaterialPdf } from "./material-fixtures";

const staffOrigin = "http://127.0.0.1:3219";
const api = `${staffOrigin}/api/staff-portal/research-event`;
const allocationId = "fa000000-0000-4000-8000-000000000041";
const posterSubmissionId = "fa000000-0000-4000-8000-000000000042";
const posterAllocationId = "fa000000-0000-4000-8000-000000000043";
const posterReference = "SYNTHETIC-ONSITE-002";
const acceptedOral = { ...staffEntry, allocation: { id: allocationId, format: "oral", published: true } };
const acceptedPoster = { ...staffEntry, id: posterSubmissionId, reference: posterReference, title: "Second synthetic accepted presentation", allocation: { id: posterAllocationId, format: "poster", published: true } };
const piEvidence = "Verified independently against a synthetic institutional research record.";
const judge = researchStaffCopy.en;

function material(id: string, submissionId: string, name: string, state: "clean" | "pending" = "clean") {
  const { buffer } = syntheticMaterialPdf(name);
  return { seed: { id, submissionId, name, state, pdfBase64: buffer.toString("base64") }, buffer };
}

const released = material("fa000000-0000-4000-8000-000000000044", submissionId, "approved-oral-material.pdf");
const unapproved = material("fa000000-0000-4000-8000-000000000045", submissionId, "unapproved-oral-material.pdf");
const pending = material("fa000000-0000-4000-8000-000000000046", submissionId, "pending-oral-upload.pdf", "pending");
const posterFile = material("fa000000-0000-4000-8000-000000000047", posterSubmissionId, "approved-poster-material.pdf");

async function read(context: BrowserContext, view: "list" | "judge_queue") {
  const response = await context.request.get(`${api}?view=${view}`);
  expect(response.status()).toBe(200);
  const data = await response.json() as ResearchResponse;
  expect(data.state).toBe("ready");
  return data;
}

async function mutate(context: BrowserContext, view: "list" | "judge_queue", action: string, payload: Record<string, unknown>) {
  const { formToken } = await read(context, view);
  return context.request.post(api, { data: { action, payload, formToken, operationId: randomUUID() }, headers: { origin: staffOrigin } });
}

function mutation(page: Page, action: string) {
  return page.waitForResponse((response) => response.url() === api && response.request().method() === "POST" && response.request().postDataJSON().action === action);
}

function materialUrl(assignmentId: string, fileId: string) {
  return `${api}?assignment=${assignmentId}&file=${fileId}`;
}

async function denied(context: BrowserContext, url: string) {
  const response = await context.request.get(url, { maxRedirects: 0 });
  expect(response.status()).toBe(403);
  expect(response.headers().location).toBeUndefined();
  expect(await response.json()).toMatchObject({ state: "denied" });
}

async function readable(context: BrowserContext, url: string, file: ReturnType<typeof material>) {
  const response = await context.request.get(url, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers().location).toBeUndefined();
  expect(response.headers()["content-type"]).toBe("application/pdf");
  expect(response.headers()["content-disposition"]).toContain("attachment");
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.body()).toEqual(file.buffer);
}

async function createAccount(browser: Browser, info: TestInfo, key: string, name: string, roles: Role[] = ["facultyJudge"]) {
  const context = await browser.newContext({ viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch });
  const staff = await staffFixture(context, roles, { name, presenterScenario: { key } });
  return { context, actorId: staff.actorId };
}

async function assignmentFor(context: BrowserContext, id: string) {
  const assignment = (await read(context, "judge_queue")).assignments?.find((row) => row.submissionId === id);
  if (!assignment) throw new Error("Assigned judge did not receive the expected scorecard");
  return assignment;
}

function entryFor(page: Page, reference: string) {
  return page.locator("details.research-entry").filter({ has: page.getByText(reference, { exact: true }) });
}

for (const locale of ["en", "ar"] as const) {
  const staff = researchStaffCopy[locale];
  const copy = onsiteCopy[locale];
  const staffPage = `/${locale}/staff/research-judging`;

  test(`${locale} verified PI and assignment control private faculty material access through recusal`, async ({ page, context, browser }, info) => {
    const key = randomUUID();
    await staffFixture(context, ["scientificAdministrator"], { settings, entries: [acceptedOral, acceptedPoster],
      presenterScenario: { key, onsite: { files: [released.seed, unapproved.seed, pending.seed, posterFile.seed] } },
    });
    const [pi, first, replacement, regular] = await Promise.all([
      createAccount(browser, info, key, "Synthetic Principal Investigator"),
      createAccount(browser, info, key, "Synthetic Assigned Judge"),
      createAccount(browser, info, key, "Synthetic Replacement Judge"),
      createAccount(browser, info, key, "Synthetic Check-In Staff", ["checkInStaff"]),
    ]);
    try {
      await page.goto(staffPage);
      const entry = entryFor(page, staffEntry.reference);
      await entry.locator("summary").first().click();
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      const piForm = entry.getByRole("form", { name: copy.pi, exact: true });
      await expect(entry.getByText(copy.piStatus.required, { exact: true })).toBeVisible();
      const oralTarget = { submissionId, expectedVersion: 1, allocationId };
      const judgeTarget = { submissionId, expectedVersion: 1, categoryId: "synthetic" };
      const beforePi = await mutate(context, "list", "assign", { ...judgeTarget, judgeId: first.actorId });
      expect(beforePi.status()).toBe(409);
      expect(await beforePi.json()).toMatchObject({ state: "pi-required" });
      await piForm.getByRole("radio", { name: copy.matchPi, exact: true }).check();
      await piForm.getByLabel(copy.piAccount, { exact: true }).fill(pi.actorId);
      await piForm.getByLabel(copy.piNote, { exact: true }).fill(piEvidence);
      const verification = mutation(page, "verify_oral_pi");
      await piForm.getByRole("button", { name: copy.recordPi, exact: true }).click();
      const recorded = await verification;
      expect(recorded.status()).toBe(200);
      expect(recorded.request().postDataJSON().payload).toEqual({ ...oralTarget, expectedPiVersion: 0, piActorId: pi.actorId, evidence: piEvidence });
      await expect(entry.getByText(copy.piStatus.matched, { exact: true })).toBeVisible();

      const piAttempt = await mutate(context, "list", "assign", { ...judgeTarget, judgeId: pi.actorId });
      expect(piAttempt.status()).toBe(409);
      expect(await piAttempt.json()).toMatchObject({ state: "coi" });
      expect((await read(pi.context, "judge_queue")).assignments).toEqual([]);
      const assignForm = entry.getByRole("form", { name: staff.assign, exact: true });
      await assignForm.getByRole("combobox", { name: staff.category, exact: true }).selectOption("synthetic");
      await assignForm.getByLabel(staff.judgeId, { exact: true }).fill(first.actorId);
      const assigned = mutation(page, "assign");
      await assignForm.getByRole("button", { name: staff.assign, exact: true }).click();
      expect((await assigned).status()).toBe(200);

      const other = await mutate(context, "list", "assign", { submissionId: posterSubmissionId, expectedVersion: 1, categoryId: "synthetic", judgeId: replacement.actorId });
      expect(other.status()).toBe(200);
      const posterShare = await mutate(context, "list", "share_judge_material", { submissionId: posterSubmissionId, expectedVersion: 1, allocationId: posterAllocationId, fileId: posterFile.seed.id });
      expect(posterShare.status()).toBe(200);
      const firstAssignment = await assignmentFor(first.context, submissionId);
      const posterAssignment = await assignmentFor(replacement.context, posterSubmissionId);
      const firstUrl = materialUrl(firstAssignment.id, released.seed.id);
      expect(firstAssignment.approvedFiles).toEqual([]);
      await denied(first.context, firstUrl);

      const materials = entry.getByTestId("staff-judge-materials");
      await expect(materials.getByText(pending.seed.name, { exact: true })).toHaveCount(0);
      const unsafe = await mutate(context, "list", "share_judge_material", { ...oralTarget, fileId: pending.seed.id });
      expect(unsafe.ok()).toBe(false);
      const item = materials.getByTestId("staff-judge-material").filter({ has: page.getByText(released.seed.name, { exact: true }) });
      const sharing = mutation(page, "share_judge_material");
      await item.getByRole("button", { name: copy.release, exact: true }).click();
      expect((await sharing).status()).toBe(200);
      await expect(item.getByText(copy.released, { exact: true })).toBeVisible();

      const judgePage = await first.context.newPage();
      await judgePage.goto(`${staffOrigin}/${locale}/judge/research`);
      await expect(judgePage).toHaveURL(`${staffOrigin}/en/judge/research`);
      await expect(judgePage.locator("html")).toHaveAttribute("dir", "ltr");
      const judgeFiles = judgePage.getByTestId("judge-approved-materials");
      await expect(judgeFiles.getByRole("link", { name: `${onsiteCopy.en.fileDownload} ${released.seed.name}`, exact: true })).toHaveAttribute("href", new URL(firstUrl).pathname + new URL(firstUrl).search);
      await expect(judgeFiles).not.toContainText(unapproved.seed.name);
      await expect(judgeFiles).not.toContainText(pending.seed.name);
      const visible = await read(first.context, "judge_queue");
      expect(JSON.stringify(visible)).not.toContain(piEvidence);
      expect(JSON.stringify(visible)).not.toContain(pi.actorId);
      expect(JSON.stringify(visible)).not.toContain("SYNTHETIC PRIVATE PRE-EVENT SCORE");
      await readable(first.context, firstUrl, released);
      await denied(pi.context, firstUrl);
      await denied(regular.context, firstUrl);
      await denied(replacement.context, firstUrl);
      await denied(replacement.context, materialUrl(posterAssignment.id, released.seed.id));
      await denied(first.context, materialUrl(firstAssignment.id, unapproved.seed.id));
      await denied(first.context, materialUrl(firstAssignment.id, pending.seed.id));
      await denied(first.context, materialUrl(firstAssignment.id, posterFile.seed.id));
      await info.attach(`${locale}-faculty-approved-material`, { body: await judgeFiles.screenshot(), contentType: "image/png" });

      await judgePage.getByLabel(judge.conflictReason, { exact: true }).fill("Synthetic newly discovered conflict");
      const recusal = mutation(judgePage, "conflict");
      await judgePage.getByRole("button", { name: judge.conflict, exact: true }).click();
      expect((await recusal).status()).toBe(200);
      await expect(judgePage.getByText(judge.noAssignments, { exact: true })).toBeVisible();
      await expect(judgeFiles).toHaveCount(0);
      await denied(first.context, firstUrl);

      await page.reload();
      await entry.locator("summary").first().click();
      const reassign = entry.getByRole("form", { name: staff.reassign, exact: true });
      await reassign.getByLabel(staff.replacement, { exact: true }).fill(replacement.actorId);
      const switched = mutation(page, "reassign");
      await reassign.getByRole("button", { name: staff.reassign, exact: true }).click();
      expect((await switched).status()).toBe(200);
      const next = await assignmentFor(replacement.context, submissionId);
      expect(next.id).not.toBe(firstAssignment.id);
      expect(next.approvedFiles).toMatchObject([{ id: released.seed.id, name: released.seed.name }]);
      const nextUrl = materialUrl(next.id, released.seed.id);
      await readable(replacement.context, nextUrl, released);
      await denied(first.context, nextUrl);
      const revocation = mutation(page, "unshare_judge_material");
      await item.getByRole("button", { name: copy.revoke, exact: true }).click();
      expect((await revocation).status()).toBe(200);
      await denied(replacement.context, nextUrl);
    } finally {
      await Promise.all([pi.context.close(), first.context.close(), replacement.context.close(), regular.context.close()]);
    }
  });

  test(`${locale} faculty drafts and completed evidence survive an exact scorecard cutoff`, async ({ page, context, browser }, info) => {
    const key = randomUUID();
    await staffFixture(context, ["judgingCommittee"], { settings, entries: [acceptedPoster], presenterScenario: { key, onsite: { files: [] } } });
    const faculty = await createAccount(browser, info, key, "Synthetic Scorecard Judge");
    try {
      const assigned = await mutate(context, "list", "assign", { submissionId: posterSubmissionId, expectedVersion: 1, categoryId: "synthetic", judgeId: faculty.actorId });
      expect(assigned.status()).toBe(200);
      const judgePage = await faculty.context.newPage();
      await judgePage.goto(`${staffOrigin}/en/judge/research`);
      const score = judgePage.getByLabel("Synthetic criterion (0–7)", { exact: true });
      const comments = judgePage.getByLabel(judge.comments, { exact: true });
      await score.fill("0");
      await comments.fill("Synthetic private event score draft");
      const drafted = mutation(judgePage, "judge");
      await judgePage.getByRole("button", { name: judge.saveDraft, exact: true }).click();
      expect((await drafted).status()).toBe(200);
      expect(await assignmentFor(faculty.context, posterSubmissionId)).toMatchObject({ version: 2, status: "draft", scoreLocked: false });
      expect((await read(context, "list")).entries?.[0].judgingBasis).toEqual([]);

      await judgePage.reload();
      await expect(score).toHaveValue("0");
      await expect(comments).toHaveValue("Synthetic private event score draft");
      await score.fill("7");
      await comments.fill("Synthetic completed onsite evidence");
      const submitted = mutation(judgePage, "judge");
      await judgePage.getByRole("button", { name: judge.submit, exact: true }).click();
      expect((await submitted).status()).toBe(200);
      const saved = await assignmentFor(faculty.context, posterSubmissionId);
      expect(saved).toMatchObject({ version: 3, status: "completed", scoreLocked: false, scorecard: { scores: [{ criterionId: "synthetic", value: 7 }], comments: "Synthetic completed onsite evidence" } });
      const result = (await read(context, "list")).entries?.[0].judgingBasis;
      expect(result).toMatchObject([{ assignmentId: saved.id, judgeId: faculty.actorId, scorecard: saved.scorecard }]);

      await setPresenterFixtureClock(context, key, settings.lockAt);
      const refused = await mutate(faculty.context, "judge_queue", "judge", { assignmentId: saved.id, expectedVersion: 3, scorecard: { scores: [{ criterionId: "synthetic", value: 1 }], comments: "Late attempt" }, submit: true });
      expect(refused.status()).toBe(409);
      expect(await refused.json()).toMatchObject({ state: "locked" });
      expect(await assignmentFor(faculty.context, posterSubmissionId)).toMatchObject({ ...saved, scoreLocked: true });
      expect((await read(context, "list")).entries?.[0].judgingBasis).toEqual(result);

      await judgePage.reload();
      await expect(judgePage.getByText(onsiteCopy.en.scoresLocked, { exact: true })).toBeVisible();
      await expect(score).toHaveValue("7");
      await expect(score).toBeDisabled();
      await expect(judgePage.getByRole("button", { name: judge.saveDraft, exact: true })).toBeDisabled();
      await expect(judgePage.getByRole("button", { name: judge.submit, exact: true })).toBeDisabled();
      await expect(judgePage.getByRole("button", { name: judge.conflict, exact: true })).toBeEnabled();

      await page.goto(staffPage);
      const entry = entryFor(page, posterReference);
      await entry.locator("summary").first().click();
      await entry.locator("details > summary").filter({ hasText: staff.scoreBasis }).click();
      await expect(entry.getByText("Synthetic completed onsite evidence", { exact: true })).toBeVisible();
      await accessible(judgePage);
      await info.attach(`${locale}-locked-onsite-scorecard`, { body: await judgePage.locator("article.staff-panel").screenshot(), contentType: "image/png" });
    } finally { await faculty.context.close(); }
  });
}
