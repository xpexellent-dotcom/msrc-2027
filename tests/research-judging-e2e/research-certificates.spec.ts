import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import type { ResearchCertificateRole, ResearchCertificateStaffResponse } from "../../src/features/research-judging/certificate-contract";
import { researchCertificateCopy } from "../../src/features/research-judging/research-certificate-copy";
import { accessible, participantFixture, settings, staffEntry, staffFixture, submissionId } from "./fixtures";

const staffOrigin = "http://127.0.0.1:3219";
const participantOrigin = "http://127.0.0.1:3216";
const staffApi = `${staffOrigin}/api/staff-portal/research-certificates`;
const eventApi = `${staffOrigin}/api/staff-portal/research-event`;
const participantApi = `${participantOrigin}/api/research-certificates`;
const allocationId = "fa000000-0000-4000-8000-000000000064";
const secondSubmissionId = "fa000000-0000-4000-8000-000000000065";
const secondAllocationId = "fa000000-0000-4000-8000-000000000066";
const reviewerAssignmentId = "fa000000-0000-4000-8000-000000000067";
const ownerName = "Synthetic eligible researcher";
const otherName = "Synthetic incomplete researcher";
const signature = "Synthetic organizer signature";
const completionEvidence = "Organizer checked exact completed role evidence in the synthetic edition.";
type Copy = (typeof researchCertificateCopy)["en" | "ar"];

async function staffList(context: BrowserContext) {
  const response = await context.request.get(staffApi);
  expect(response.status(), await response.text()).toBe(200);
  return await response.json() as ResearchCertificateStaffResponse;
}

async function staffAction(context: BrowserContext, action: string, payload: Record<string, unknown>, operationId = randomUUID()) {
  const { formToken } = await staffList(context);
  return context.request.post(staffApi, { headers: { origin: staffOrigin }, data: { action, payload, formToken, operationId } });
}

async function uiAction(page: Page, control: Locator, action: string) {
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => candidate.url() === staffApi && candidate.request().method() === "POST" && candidate.request().postDataJSON().action === action),
    control.click(),
  ]);
  expect(response.status(), await response.text()).toBe(200);
  return { result: await response.json(), input: response.request().postDataJSON() };
}

async function recordSignOff(page: Page, row: Locator, copy: Copy, approval = true) {
  const label = approval ? copy.recordSignoff : copy.revokeSignoff;
  const details = row.locator("details");
  if (await details.getAttribute("open") === null) await details.locator("summary").click();
  const form = row.getByRole("form", { name: copy.signoff, exact: true });
  await form.getByLabel(copy.signoffNote, { exact: true }).fill(completionEvidence);
  return uiAction(page, form.getByRole("button", { name: label, exact: true }), approval ? "sign_off" : "revoke_sign_off");
}

for (const locale of ["en", "ar"] as const) {
  const copy = researchCertificateCopy[locale];
  for (const role of ["research_presenter", "research_reviewer"] as const satisfies readonly ResearchCertificateRole[]) {
    const reviewer = role === "research_reviewer";
    test(`${locale} ${role} certificate requires exact evidence, authorized preview and release, then a private PDF receipt`, async ({ page, context, browser }, info) => {
      const key = randomUUID();
      const [owner, other, science] = await Promise.all(Array.from({ length: 3 }, () => browser.newContext({
        viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch,
      })));
      try {
        const account = (recipient: BrowserContext) => reviewer ? staffFixture(recipient, ["abstractReviewer"]) : participantFixture(recipient);
        const [ownerAccount, otherAccount] = await Promise.all([account(owner), account(other)]);
        const evidence = (actorId: string, primary: boolean) => ({ role, actorId, recipientName: primary ? ownerName : otherName,
          submissionId: reviewer ? null : primary ? submissionId : secondSubmissionId,
          expectedVersion: reviewer ? null : 1,
          allocationId: reviewer ? null : primary ? allocationId : secondAllocationId,
          completedReviews: reviewer ? primary ? 2 : 1 : 0,
          attendanceDays: reviewer ? 0 : primary ? 2 : 1,
        });
        await staffFixture(context, ["superAdmin"], {
          settings, entries: reviewer ? [] : [
            { ...staffEntry, allocation: { id: allocationId, format: "poster", published: true } },
            { ...staffEntry, id: secondSubmissionId, reference: "SYNTHETIC-002", allocation: { id: secondAllocationId, format: "oral", published: true } },
          ],
          presenterScenario: { key, certificates: [evidence(ownerAccount.actorId, true), evidence(otherAccount.actorId, false)],
            ...(reviewer ? { closeout: { reviewerId: ownerAccount.actorId, reviewerAssignmentId,
              reviewerQueue: { state: "ready", oversight: false, ownAffiliations: [], assignments: [] }, reviewerPacket: null,
            } } : {}),
          },
        });
        await Promise.all([ownerAccount.replace({ presenterScenario: { key, ownerSubmissionId: submissionId } }),
          otherAccount.replace({ presenterScenario: { key, ownerSubmissionId: secondSubmissionId } }),
          staffFixture(science, ["scientificAdministrator"], { presenterScenario: { key } }),
        ]);
        const ownerOrigin = reviewer ? staffOrigin : participantOrigin;
        const ownerApi = reviewer ? staffApi : participantApi;
        const ownerListUrl = reviewer ? `${staffApi}?view=me` : participantApi;
        const ownerCopy = reviewer ? researchCertificateCopy.en : copy;
        const ownerPage = await owner.newPage();
        await Promise.all([ownerPage.goto(`${ownerOrigin}/${locale}/${reviewer ? "staff/review" : "my-msrc/research"}`), page.goto(`/${locale}/staff/research-judging`)]);
        const ownerPanel = ownerPage.getByTestId(reviewer ? "reviewer-research-certificates" : "participant-research-certificates");
        await expect(ownerPanel.getByText(ownerCopy.reasons.policy_required, { exact: true })).toBeVisible();
        await expect(ownerPanel.getByRole("link", { name: ownerCopy.download })).toHaveCount(0);
        const panel = page.getByTestId("staff-research-certificates");
        const rolePanel = panel.locator(`[data-testid="research-certificate-role"][data-role="${role}"]`);
        const staffRow = (name: string) => rolePanel.getByTestId("research-certificate-staff-record").filter({ hasText: name });
        const ownerRow = staffRow(ownerName), otherRow = staffRow(otherName);
        const previewButton = rolePanel.getByRole("button", { name: copy.preview, exact: true });
        await expect(previewButton).toBeDisabled();
        expect((await staffList(context)).policies).toEqual(expect.arrayContaining([expect.objectContaining({ role, version: 0, template: null })]));
        expect((await other.request.get(staffApi)).status()).toBe(403);

        const policy = rolePanel.getByRole("form", { name: copy.policy, exact: true });
        const attendanceRule = reviewer ? "none_required" : "both_days";
        await policy.getByLabel(copy.attendanceRule).selectOption(attendanceRule);
        if (reviewer) await policy.getByLabel(copy.requiredReviews).fill("2");
        const { input: savedPolicy } = await uiAction(page, policy.getByRole("button", { name: copy.savePolicy, exact: true }), "save_policy");
        expect(savedPolicy.payload).toEqual({ role, expectedVersion: 0, attendanceRule, requiredReviews: reviewer ? 2 : null });
        const blockedReason = reviewer ? "review_count_required" : "attendance_required";
        await expect(otherRow.getByText(copy.reasons[blockedReason], { exact: true })).toBeVisible();
        await expect(policy).toHaveCount(1);
        await expect(otherRow.getByRole("checkbox", { name: copy.select })).toHaveCount(0);
        await expect(otherRow.locator("summary")).toHaveCount(0);
        const failedSignOff = await staffAction(context, "sign_off", { role, actorId: otherAccount.actorId, expectedSignOffVersion: 0,
          submissionId: reviewer ? null : secondSubmissionId, expectedVersion: reviewer ? null : 1,
          allocationId: reviewer ? null : secondAllocationId, evidence: completionEvidence,
        });
        expect(failedSignOff.status()).toBe(409);
        expect(await failedSignOff.json()).toMatchObject({ state: "ineligible" });

        const template = rolePanel.getByRole("form", { name: copy.template, exact: true });
        const titleEn = reviewer ? "Synthetic research review certificate" : "Synthetic research presentation certificate";
        const titleAr = reviewer ? "شهادة مراجعة بحث تجريبية" : "شهادة عرض بحث تجريبية";
        await template.getByLabel(copy.titleEn).fill(titleEn);
        await template.getByLabel(copy.titleAr).fill(titleAr);
        await template.getByLabel(copy.signature).fill(signature);
        await uiAction(page, template.getByRole("button", { name: copy.saveTemplate, exact: true }), "save_template");
        const templatePreview = rolePanel.getByTestId("research-certificate-template-preview");
        await expect(templatePreview.getByText(copy.templateUnapproved, { exact: true })).toBeVisible();
        await expect(template).toHaveCount(1);
        await expect(policy).toHaveCount(1);
        await expect(templatePreview.getByText(titleEn, { exact: true })).toBeVisible();
        await expect(templatePreview.getByText(titleAr, { exact: true })).toBeVisible();
        await uiAction(page, templatePreview.getByRole("button", { name: copy.approveTemplate, exact: true }), "approve_template");
        await expect(templatePreview.getByText(copy.templateApproved, { exact: true })).toBeVisible();
        await expect(ownerRow.getByText(copy.reasons.signoff_required, { exact: true })).toBeVisible();
        const { input: signOff } = await recordSignOff(page, ownerRow, copy);
        expect(signOff.payload).toEqual({ role, actorId: ownerAccount.actorId, expectedSignOffVersion: 0, submissionId: reviewer ? null : submissionId,
          expectedVersion: reviewer ? null : 1, allocationId: reviewer ? null : allocationId, evidence: completionEvidence,
        });
        await expect(ownerRow.getByText(copy.status.eligible, { exact: true })).toBeVisible();
        const checked = ownerRow.getByRole("checkbox", { name: copy.select, exact: true });
        const choose = async () => {
          await checked.check();
          const { input, result } = await uiAction(page, previewButton, "prepare_batch");
          expect(input.payload).toEqual({ role, actorIds: [ownerAccount.actorId], policyVersion: 1, templateVersion: 1 });
          expect(result).toMatchObject({ state: "prepared", count: 1 });
          return result.batchId as string;
        };
        let batchId = await choose();
        const batchPanel = rolePanel.getByTestId("research-certificate-batch");
        const prepared = batchPanel.filter({ hasText: copy.batchStates.prepared });
        await expect(prepared.getByText(ownerName, { exact: true })).toBeVisible();
        await expect(prepared.getByText(otherName, { exact: true })).toHaveCount(0);
        const forbidden = await staffAction(science, "release_batch", { batchId });
        expect(forbidden.status()).toBe(403);
        if (reviewer) {
          await recordSignOff(page, ownerRow, copy, false);
          const stale = batchPanel.filter({ hasText: copy.batchStates.stale });
          await expect(stale.getByText(ownerName, { exact: true })).toBeVisible();
          await expect(stale.getByRole("button", { name: copy.release, exact: true })).toHaveCount(0);
          const blocked = await staffAction(context, "release_batch", { batchId });
          expect(blocked.status()).toBe(409);
          expect(await blocked.json()).toMatchObject({ state: "conflict" });
          await recordSignOff(page, ownerRow, copy);
          const nextBatchId = await choose();
          expect(nextBatchId).not.toBe(batchId);
          batchId = nextBatchId;
        }

        const ownerStatus = async () => {
          const result = await owner.request.get(ownerListUrl);
          expect(result.status(), await result.text()).toBe(200);
          expect(result.headers()["cache-control"]).toContain("no-store");
          const { entries } = await result.json();
          expect(entries).toHaveLength(1);
          expect(Object.keys(entries[0]).sort()).toEqual(["certificate", "eligibility", "reasons", "role"]);
          return entries[0];
        };
        expect(await ownerStatus()).toEqual({ role, eligibility: "eligible", reasons: [], certificate: null });
        await ownerPanel.getByRole("button", { name: ownerCopy.refresh, exact: true }).click();
        await expect(ownerPanel.getByText(ownerCopy.status.eligible, { exact: true })).toBeVisible();
        await expect(ownerPanel.getByRole("link", { name: ownerCopy.download })).toHaveCount(0);
        await info.attach(`${locale}-${role}-release-preview`, { body: await prepared.screenshot(), contentType: "image/png" });

        const { input: releaseInput, result: release } = await uiAction(page, prepared.getByRole("button", { name: copy.release, exact: true }), "release_batch");
        expect(releaseInput.payload).toEqual({ batchId });
        expect(release).toMatchObject({ state: "released", batchId, count: 1 });
        await expect(batchPanel.getByText(copy.batchStates.released, { exact: true })).toBeVisible();
        const replay = await staffAction(context, "release_batch", { batchId }, releaseInput.operationId);
        expect(replay.status()).toBe(200);
        expect(await replay.json()).toMatchObject({ state: "released", batchId, count: 1 });
        const duplicate = await staffAction(context, "release_batch", { batchId });
        expect(duplicate.status()).toBe(409);
        expect(await duplicate.json()).toMatchObject({ state: "locked" });
        await expect.poll(async () => (await ownerStatus()).certificate?.status).toBe("issued");
        const { certificate } = await ownerStatus();
        const fileUrl = `${ownerApi}?certificateId=${certificate.id}`;
        await ownerPanel.getByRole("button", { name: ownerCopy.refresh, exact: true }).click();
        const receipt = ownerPanel.getByTestId("research-certificate-receipt");
        await expect(receipt.getByRole("link", { name: ownerCopy.download, exact: true })).toHaveAttribute("href", new URL(fileUrl).pathname + new URL(fileUrl).search);
        const pdf = await owner.request.get(fileUrl, { maxRedirects: 0 });
        expect(pdf.status()).toBe(200);
        expect(pdf.headers()["content-type"]).toBe("application/pdf");
        expect(pdf.headers()["cache-control"]).toContain("no-store");
        expect(pdf.headers()["content-disposition"]).toMatch(/^attachment;/);
        const bytes = await pdf.body();
        expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
        expect(bytes.byteLength).toBeGreaterThan(1000);
        await info.attach(`${locale}-${role}-synthetic-certificate`, { body: bytes, contentType: "application/pdf" });
        expect((await other.request.get(fileUrl, { maxRedirects: 0 })).status()).toBe(404);
        const otherList = await other.request.get(ownerListUrl);
        expect(otherList.status()).toBe(200);
        const otherResponse = await otherList.json();
        expect(otherResponse.entries).toEqual([expect.objectContaining({ role, eligibility: "blocked", certificate: null, reasons: expect.arrayContaining([blockedReason]) })]);
        if (reviewer) {
          const { formToken } = await (await context.request.get(`${eventApi}?view=list`)).json();
          const closed = await context.request.post(eventApi, { headers: { origin: staffOrigin }, data: {
            action: "close_research_access", payload: { reason: completionEvidence, confirmation: true }, operationId: randomUUID(), formToken,
          } });
          expect(closed.status(), await closed.text()).toBe(200);
          const assignmentQueue = await owner.request.get(`${staffOrigin}/api/staff-portal/research?area=queue`);
          expect(await assignmentQueue.json()).toMatchObject({ state: "closed" });
          expect(await (await owner.request.get(fileUrl)).body()).toEqual(bytes);
          await ownerPage.reload();
          await expect(receipt.getByRole("link", { name: ownerCopy.download })).toBeVisible();
        }
        await accessible(page);
        await accessible(ownerPage);
        await info.attach(`${locale}-${role}-owner-certificate-receipt`, { body: await ownerPanel.screenshot(), contentType: "image/png" });
      } finally { await Promise.all([owner.close(), other.close(), science.close()]); }
    });
  }
}
