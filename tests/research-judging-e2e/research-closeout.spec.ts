import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { researchStaffCopy } from "../../src/features/research-judging/staff-copy";
import { ABSTRACT_RUBRIC } from "../../src/features/staff-portal/abstract-rubric";
import { researchCopy, reviewCopy } from "../../src/features/staff-portal/research-copy";
import { reviewPacket, reviewReference } from "../staff-e2e/helpers/blinded-review";
import { accessible, assignmentId, participantFixture, setPresenterFixtureClock, settings, staffEntry, staffFixture, submissionId } from "./fixtures";
import { syntheticMaterialPdf } from "./material-fixtures";

const staffOrigin = "http://127.0.0.1:3219";
const eventApi = `${staffOrigin}/api/staff-portal/research-event`;
const reviewApi = `${staffOrigin}/api/staff-portal/research`;
const participantOrigin = "http://127.0.0.1:3216";
const allocationId = "fa000000-0000-4000-8000-000000000061";
const reviewerAssignmentId = "fa000000-0000-4000-8000-000000000062";
const fileId = "fa000000-0000-4000-8000-000000000063";
const file = syntheticMaterialPdf("synthetic-closeout-material.pdf");
const fileUrl = `${eventApi}?assignment=${assignmentId}&file=${fileId}`;
const closeTime = "2098-12-20T07:05:00.000Z";
const reason = "The organizer confirmed that synthetic review and judging work is complete.";

async function ready(context: BrowserContext, url: string) {
  const response = await context.request.get(url);
  expect(response.status()).toBe(200);
  return await response.json();
}

async function action(context: BrowserContext, name: string, payload: Record<string, unknown>, options: { formToken?: string; operationId?: string } = {}) {
  const token = options.formToken ?? (await ready(context, `${eventApi}?view=list`)).formToken;
  return context.request.post(eventApi, { headers: { origin: staffOrigin }, data: { action: name, payload, formToken: token, operationId: options.operationId ?? randomUUID() } });
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale} one authorized closeout ends reviewer and judge access while preserving participant receipts`, async ({ page, context, browser }, info) => {
    const key = randomUUID();
    const [reviewer, faculty, committee] = await Promise.all(Array.from({ length: 3 }, () => browser.newContext({
      viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch,
    })));
    try {
      const [reviewerAccount, facultyAccount] = await Promise.all([
        staffFixture(reviewer, ["abstractReviewer"]), staffFixture(faculty, ["facultyJudge"]),
      ]);
      const reviewerAssignment = { id: reviewerAssignmentId, version: 1, status: "assigned" };
      await staffFixture(context, ["scientificAdministrator"], {
        settings, entries: [{ ...staffEntry, categoryId: "synthetic", allocation: { id: allocationId, format: "poster", published: true },
          assignments: [{ id: assignmentId, judgeId: facultyAccount.actorId, allocationId, version: 1, status: "assigned", rubric: settings.rubric,
            lockAt: settings.lockAt, categoryId: "synthetic", scorecard: null,
          }],
        }],
        presenterScenario: { key, onsite: { files: [{ id: fileId, submissionId, name: file.name, state: "clean", pdfBase64: file.buffer.toString("base64") }] },
          closeout: { reviewerId: reviewerAccount.actorId, reviewerAssignmentId,
            reviewerQueue: { state: "ready", oversight: false, ownAffiliations: [], assignments: [{ ...reviewerAssignment, reference: reviewReference, title: reviewPacket.title }] },
            reviewerPacket: { state: "ready", packet: reviewPacket, rubric: ABSTRACT_RUBRIC, scorecard: null, studyTemplate: "research",
              assignment: { ...reviewerAssignment, submissionVersion: 1, rubricVersion: 1 },
              reviewPolicy: { deadline: settings.lockAt, ongoingPolicy: "Synthetic completed studies only.", requiredReviews: 2,
                aggregationPolicy: "weighted_normalized_mean", notApplicablePolicy: "all_required" },
            },
          },
        },
      });
      await Promise.all([reviewerAccount.replace({ presenterScenario: { key } }), facultyAccount.replace({ presenterScenario: { key } }),
        staffFixture(committee, ["judgingCommittee"], { presenterScenario: { key } }),
        participantFixture(context, { presenterScenario: { key, ownerSubmissionId: submissionId } }),
      ]);
      const approval = await action(context, "share_judge_material", { submissionId, expectedVersion: 1, allocationId, fileId });
      expect(approval.status()).toBe(200);
      const before = await faculty.request.get(fileUrl);
      expect(before.status()).toBe(200);
      expect(await before.body()).toEqual(file.buffer);
      const judgeQueue = await ready(faculty, `${eventApi}?view=judge_queue`);
      expect(judgeQueue.assignments[0]).toMatchObject({ id: assignmentId, approvedFiles: [{ id: fileId }] });
      const beforeReview = await ready(reviewer, `${reviewApi}?area=packet&assignmentId=${reviewerAssignmentId}`);
      expect(beforeReview.packet).toEqual(reviewPacket);
      const reviewerPage = await reviewer.newPage();
      await reviewerPage.goto(`${staffOrigin}/${locale}/staff/review`);
      const reviewerWorkspace = reviewerPage.getByTestId("review-workspace");
      await reviewerWorkspace.getByRole("button", { name: reviewCopy.open, exact: true }).click();
      await expect(reviewerWorkspace.getByRole("heading", { name: reviewPacket.title, exact: true })).toBeVisible();
      const ownerApi = `${participantOrigin}/api/research-event?locale=${locale}`;
      const ownerBefore = (await ready(context, ownerApi)).entries;
      expect(ownerBefore[0]).toMatchObject({ id: submissionId, presentationFormat: "poster" });

      await page.goto(`/${locale}/staff/research-judging`);
      const panel = page.getByTestId("staff-research-closeout");
      const form = panel.getByRole("form");
      const button = form.getByRole("button");
      const payload = { confirmation: true, reason };
      expect((await ready(committee, `${eventApi}?view=list`)).closeout).toBeUndefined();
      const wrongRole = await action(committee, "close_research_access", payload);
      expect(wrongRole.status()).toBe(403);
      await expect(button).toBeDisabled();
      await form.getByRole("textbox").fill(reason);
      await form.getByRole("checkbox").check();
      await setPresenterFixtureClock(context, key, closeTime);
      const mutation = page.waitForResponse((response) => response.url() === eventApi && response.request().method() === "POST" && response.request().postDataJSON().action === "close_research_access");
      await button.click();
      const closed = await mutation;
      expect(closed.status()).toBe(200);
      const closeRequest = closed.request().postDataJSON();
      expect(closeRequest.payload).toEqual(payload);
      const receipt = panel.getByTestId("research-closeout-receipt");
      await expect(receipt.locator("time")).toHaveAttribute("datetime", closeTime);
      expect((await action(context, "close_research_access", closeRequest.payload, { operationId: closeRequest.operationId })).status()).toBe(200);
      const secondOperation = await action(context, "close_research_access", payload);
      expect(await secondOperation.json()).toMatchObject({ state: "locked" });
      expect((await ready(context, `${eventApi}?view=list`)).closeout).toEqual({ closedAt: closeTime });

      for (const path of ["area=queue", `area=packet&assignmentId=${reviewerAssignmentId}`]) {
        const response = await reviewer.request.get(`${reviewApi}?${path}`);
        expect(response.ok()).toBe(false);
        const result = await response.json();
        expect(result.state).toBe("closed");
        expect(result).not.toHaveProperty("packet");
        expect(result).not.toHaveProperty("assignments");
      }
      const review = await reviewer.request.post(reviewApi, { headers: { origin: staffOrigin }, data: { action: "scorecard", formToken: beforeReview.formToken,
        assignmentId: reviewerAssignmentId, version: 1, submit: true,
        scorecard: { scores: ABSTRACT_RUBRIC.map(({ id }) => ({ criterionId: id, value: 3 })), comments: "Synthetic late attempt", recommendation: "accept" },
      } });
      expect((await review.json()).state).toBe("closed");
      await reviewerPage.reload();
      await expect(reviewerWorkspace.getByText(researchCopy.en.errors.closed, { exact: true })).toBeVisible();
      await expect(reviewerWorkspace.getByRole("region", { name: reviewCopy.packet, exact: true })).toHaveCount(0);

      const closedQueue = await faculty.request.get(`${eventApi}?view=judge_queue`);
      const closedPayload = await closedQueue.json();
      expect(closedPayload).toMatchObject({ state: "closed" });
      const score = await action(faculty, "judge", { assignmentId, expectedVersion: 1, submit: true, scorecard: { scores: [{ criterionId: "synthetic", value: 3 }], comments: "Synthetic late attempt" } }, { formToken: closedPayload.formToken });
      const scorePayload = await score.json();
      expect(scorePayload.state).toBe("closed");
      const conflict = await action(faculty, "conflict", { assignmentId, expectedVersion: 1, reason }, { formToken: scorePayload.formToken });
      expect((await conflict.json()).state).toBe("closed");
      const blocked = await faculty.request.get(fileUrl);
      expect(blocked.status()).toBe(403);
      const judge = await faculty.newPage();
      await judge.goto(`${staffOrigin}/en/judge/research`);
      await expect(judge.getByText(researchStaffCopy.en.closed, { exact: true })).toBeVisible();
      await expect(judge.getByTestId("judge-approved-materials")).toHaveCount(0);

      expect((await ready(context, ownerApi)).entries).toEqual(ownerBefore);
      expect((await ready(context, `${eventApi}?view=list`)).entries[0].assignments).toHaveLength(1);
      await accessible(page);
      await info.attach(`${locale}-research-closeout-receipt`, { body: await panel.screenshot(), contentType: "image/png" });
    } finally { await Promise.all([reviewer.close(), faculty.close(), committee.close()]); }
  });
}
