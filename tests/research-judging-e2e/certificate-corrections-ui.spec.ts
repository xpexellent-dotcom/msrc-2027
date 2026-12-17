import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { ResearchCertificateOwnerEntry } from "../../src/features/research-judging/certificate-contract";
import { researchCertificateCopy } from "../../src/features/research-judging/research-certificate-copy";
import { accessible, participantFixture, staffFixture } from "./fixtures";

for (const locale of ["en", "ar"] as const) {
  for (const reviewer of [false, true]) {
    test(`${locale} ${reviewer ? "reviewer" : "presenter"} can request a corrected certificate and retain the PDF until replacement`, async ({ page, browser, context }) => {
      const owner = await browser.newContext({ viewport: page.viewportSize() ?? undefined, isMobile: test.info().project.use.isMobile, hasTouch: test.info().project.use.hasTouch });
      try {
        await staffFixture(context, ["superAdmin"]);
        if (reviewer) await staffFixture(owner, ["abstractReviewer"]);
        else await participantFixture(owner);
        const ownerPage = await owner.newPage();
        const copy = researchCertificateCopy[locale];
        const ownerCopy = reviewer ? researchCertificateCopy.en : copy;
        const role = reviewer ? "research_reviewer" : "research_presenter";
        const endpoint = reviewer ? "/api/staff-portal/research-certificates" : "/api/research-certificates";
        const ownerOrigin = reviewer ? "http://127.0.0.1:3219" : "http://127.0.0.1:3216";
        const staffRoute = "**/api/staff-portal/research-certificates**";
        const originalId = randomUUID(), replacementId = randomUUID();
        const ownerToken = "synthetic-ui-owner", staffToken = "synthetic-ui-staff";
        const requestedName = locale === "ar" ? "اسم تجريبي مصحح" : "Synthetic Corrected Name";
        const workflow: Pick<ResearchCertificateOwnerEntry, "correction"> = { correction: null };

        const entry = (): ResearchCertificateOwnerEntry => ({
          role, eligibility: "issued", reasons: [],
          certificate: { id: workflow.correction?.status === "issued" ? replacementId : originalId, status: "issued" },
          correction: workflow.correction,
        });
        await ownerPage.route(`**${endpoint}**`, async (route) => {
          const request = route.request();
          if (request.method() === "GET") return route.fulfill({ json: { state: "ready", entries: [entry()], formToken: ownerToken } });
          expect(new URL(request.url()).search).toBe("");
          expect(request.postDataJSON()).toMatchObject({
            action: "request_correction", payload: { certificateId: originalId, requestedName }, formToken: ownerToken,
            operationId: expect.any(String),
          });
          workflow.correction = { id: randomUUID(), requestedName, status: "pending" };
          return route.fulfill({ json: { state: "saved" } });
        });
        await page.route(staffRoute, async (route) => {
          const request = route.request();
          if (request.method() === "GET") return route.fulfill({ json: {
            state: "ready", ready: true, formToken: staffToken, policies: [], batches: [], entries: [{
              ...entry(), actorId: originalId, recipientName: "Synthetic certificate owner", signOff: "signed", signOffVersion: 1,
              attendanceDays: 2, completedReviews: reviewer ? 2 : 0,
            }],
          } });
          const { action, payload, formToken } = request.postDataJSON();
          expect(formToken).toBe(staffToken);
          expect(payload).toEqual({ correctionId: workflow.correction?.id, reason: "Synthetic decision evidence" });
          expect(["approve_correction", "reject_correction"]).toContain(action);
          if (!workflow.correction) throw new Error("Missing correction request");
          const state = action === "approve_correction" ? "approved" : "rejected";
          workflow.correction = { ...workflow.correction, status: state };
          return route.fulfill({ json: { state } });
        });
        await Promise.all([
          page.goto(`/${locale}/staff/research-judging`),
          ownerPage.goto(`${ownerOrigin}/${locale}/${reviewer ? "staff/review" : "my-msrc/research"}`),
        ]);
        const staffRow = page.getByTestId("research-certificate-staff-record");
        const ownerRow = ownerPage.getByTestId("research-certificate-owner-record");
        const ownerStatus = ownerRow.getByTestId("research-certificate-correction");
        const download = ownerRow.getByRole("link", { name: ownerCopy.download });
        const requestForm = ownerRow.getByRole("form", { name: ownerCopy.correction, exact: true });
        const requestSummary = ownerRow.locator("summary").filter({ hasText: ownerCopy.correction });
        const requestCorrection = async () => {
          await requestSummary.click();
          await requestForm.getByLabel(ownerCopy.correctionName).fill(requestedName);
          await requestForm.getByRole("button", { name: ownerCopy.correctionSubmit }).click();
          await expect(ownerStatus).toHaveAttribute("data-status", "pending");
          await expect(requestSummary).toHaveCount(0);
        };
        const decide = async (button: string, status: string) => {
          await page.getByRole("button", { name: copy.refresh }).click();
          await expect(staffRow.getByText(requestedName, { exact: true })).toBeVisible();
          await staffRow.locator("summary").filter({ hasText: copy.correctionReview }).click();
          const form = staffRow.getByRole("form", { name: copy.correctionReview });
          await form.getByLabel(copy.correctionReason).fill("Synthetic decision evidence");
          await form.getByRole("button", { name: button }).click();
          await expect(staffRow.getByTestId("research-certificate-correction")).toHaveAttribute("data-status", status);
          await ownerPage.getByRole("button", { name: ownerCopy.refresh }).click();
          await expect(ownerStatus).toHaveAttribute("data-status", status);
        };

        await expect(download).toHaveAttribute("href", `${endpoint}?certificateId=${originalId}`);
        await requestCorrection();
        await decide(copy.correctionReject, "rejected");
        await requestCorrection();
        await decide(copy.correctionApprove, "approved");
        await expect(ownerRow.getByText(ownerCopy.correctionCurrentValid)).toBeVisible();
        await expect(download).toHaveAttribute("href", `${endpoint}?certificateId=${originalId}`);
        await expect(requestForm).toHaveCount(0);
        await accessible(page);
        await accessible(ownerPage);

        if (!workflow.correction) throw new Error("Missing approved correction");
        workflow.correction = { ...workflow.correction, status: "issued" };
        await ownerPage.getByRole("button", { name: ownerCopy.refresh }).click();
        await expect(ownerStatus).toHaveAttribute("data-status", "issued");
        await expect(download).toHaveAttribute("href", `${endpoint}?certificateId=${replacementId}`);
        await expect(requestSummary).toBeVisible();
      } finally {
        await owner.close();
      }
    });
  }
}
