import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "../helpers/csp";
import { ABSTRACT_RUBRIC } from "../../src/features/staff-portal/abstract-rubric";
import { researchCopy, reviewCopy } from "../../src/features/staff-portal/research-copy";
import { screeningCopy } from "../../src/features/staff-portal/screening-copy";
import { reviewPacket, reviewPeople, reviewPrivateIdentity, reviewReference, reviewSubmissionId } from "./helpers/blinded-review";
import { createLoopbackStaffSession, staffOrigin } from "./helpers/staff-loopback";

const endpoint = staffOrigin + "/api/staff-portal/research";
const conflictReason = "Synthetic reviewer reported a previously unknown conflict.";
const firstComment = "Synthetic study assessment supports acceptance.";
const recusedComment = "Synthetic recused scorecard is excluded after the conflict.";
const replacementComment = "Synthetic study assessment supports rejection.";
const internalReason = "Synthetic committee weighed both independent assessments against the rubric.";
const publicInstructions = "Synthetic decision instructions for the applicant.";

async function reviewPayload(page: Page, query: string) {
  const response = await page.request.get(`${endpoint}?${query}`);
  expect(response.ok()).toBe(true);
  return response.json();
}

async function submitReview(page: Page, recommendation: "accept" | "reject", comment: string) {
  const workspace = page.getByTestId("review-workspace");
  await workspace.getByRole("button", { name: reviewCopy.open, exact: true }).click();
  const packet = workspace.getByRole("region", { name: reviewCopy.packet });
  await expect(packet.getByRole("heading", { name: reviewPacket.title })).toBeVisible();
  for (const { id } of ABSTRACT_RUBRIC) {
    const score = recommendation === "accept" ? "3" : id === "significance" ? "4" : "2";
    await packet.locator(`#score-${id}`).fill(score);
  }
  await packet.getByLabel(reviewCopy.comments, { exact: true }).fill(comment);
  await packet.getByLabel(reviewCopy.recommendation, { exact: true }).selectOption(recommendation);
  await packet.getByRole("button", { name: reviewCopy.submit, exact: true }).click();
  await expect(workspace.getByText(reviewCopy.submitted, { exact: true })).toBeVisible();
  await expect(workspace.getByRole("region", { name: reviewCopy.queue }).getByText(reviewCopy.assignmentStatuses.completed, { exact: true })).toBeVisible();
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale} blinded reviewer recusal leads to replacement and a split routes to committee`, async ({ page }, testInfo) => {
    const text = researchCopy[locale], context = page.context(), suffix = randomBytes(6).toString("hex");
    const ids = {
      first: `eb000001-0000-4000-8000-${suffix}`,
      recused: `eb000002-0000-4000-8000-${suffix}`,
      replacement: `eb000003-0000-4000-8000-${suffix}`,
      affiliationConflict: `eb000004-0000-4000-8000-${suffix}`,
    };
    const seed = { blindedReview: { key: suffix, ids } };
    const [science, first, recused, replacement] = await Promise.all([
      createLoopbackStaffSession(context, ["scientificAdministrator"], seed),
      createLoopbackStaffSession(context, ["abstractReviewer"], seed, ids.first),
      createLoopbackStaffSession(context, ["abstractReviewer"], seed, ids.recused),
      createLoopbackStaffSession(context, ["abstractReviewer"], seed, ids.replacement),
    ]);

    const staff = page.getByTestId("science-workspace");
    const queue = staff.getByRole("region", { name: text.submissions });
    const detail = staff.getByRole("region", { name: text.packet, exact: true });
    const assignment = detail.getByRole("region", { name: text.assignment, exact: true });
    const picker = assignment.getByLabel(text.reviewer, { exact: true });
    async function showScience(stage: "reviews" | "decision") {
      await science.activate();
      await page.goto(`/${locale}/staff/science?stage=${stage}`);
      await expect(queue.getByText(reviewReference, { exact: true })).toBeVisible();
      await queue.getByRole("button", { name: text.open, exact: true }).click();
      await expect(detail).toBeVisible();
    }
    async function showReviewer(session: Awaited<ReturnType<typeof createLoopbackStaffSession>>) {
      await session.activate();
      await page.goto(`/${locale}/staff/review`);
      const workspace = page.getByTestId("review-workspace");
      await expect(workspace.getByRole("region", { name: reviewCopy.queue })).toBeVisible();
      await expect(workspace).toHaveAttribute("lang", "en");
      await expect(workspace).toHaveAttribute("dir", "ltr");
      return workspace;
    }

    await showScience("reviews");
    await expect(picker.locator(`option[value="${ids.first}"]`)).toHaveCount(1);
    await expect(picker.locator(`option[value="${ids.affiliationConflict}"]`)).toHaveCount(0);
    await picker.selectOption(ids.first);
    await assignment.getByRole("button", { name: text.assign, exact: true }).click();
    await expect(assignment.getByText(reviewPeople.first, { exact: true })).toBeVisible();
    await expect(picker.locator(`option[value="${ids.first}"]`)).toHaveCount(0);
    await picker.selectOption(ids.recused);
    await assignment.getByRole("button", { name: text.assign, exact: true }).click();
    await expect(assignment.getByText(reviewPeople.recused, { exact: true })).toBeVisible();

    await showReviewer(first);
    await submitReview(page, "accept", firstComment);

    const review = await showReviewer(recused);
    const ownQueue = await reviewPayload(page, "area=queue");
    expect(ownQueue.assignments).toHaveLength(1);
    expect(ownQueue).not.toHaveProperty("reviewAssignments");
    expect(ownQueue).not.toHaveProperty("eligibleReviewerIds");
    const ownId = ownQueue.assignments[0].id as string;
    const ownPacket = await reviewPayload(page, `area=packet&assignmentId=${ownId}`);
    expect(ownPacket.packet).toEqual(reviewPacket);
    expect(ownPacket).not.toHaveProperty("reviewAssignments");
    expect(ownPacket).not.toHaveProperty("reviewSummary");
    expect(ownPacket).not.toHaveProperty("committeeReviewRequired");
    expect(ownPacket).not.toHaveProperty("eligibleReviewerIds");
    expect(JSON.stringify(ownPacket)).not.toContain(reviewPrivateIdentity.email);
    expect(JSON.stringify(ownPacket)).not.toContain(firstComment);
    expect((await page.request.get(`${endpoint}?area=submission&submissionId=${reviewSubmissionId}`)).status()).toBe(403);
    await submitReview(page, "reject", recusedComment);
    await review.getByRole("button", { name: reviewCopy.open, exact: true }).click();
    await expect(review.getByRole("heading", { name: reviewPacket.title })).toBeVisible();
    await expect(review.getByText(reviewPrivateIdentity.fullName, { exact: true })).toHaveCount(0);
    await review.getByLabel(reviewCopy.responseReason, { exact: true }).fill(conflictReason);
    await review.getByRole("button", { name: reviewCopy.conflict, exact: true }).click();
    await expect(review.getByText(reviewCopy.conflictRecorded, { exact: true })).toBeVisible();
    await expect(review.getByText(reviewCopy.empty, { exact: true })).toBeVisible();
    await expect(review.getByRole("region", { name: reviewCopy.packet })).toHaveCount(0);
    const history = review.getByRole("region", { name: reviewCopy.assignmentHistory, exact: true });
    await expect(history.getByText(reviewReference, { exact: true })).toBeVisible();
    await expect(history.getByText(reviewCopy.assignmentStatuses.conflict, { exact: true })).toBeVisible();
    await expect(history.getByRole("button", { name: reviewCopy.open, exact: true })).toHaveCount(0);
    await expect(history.getByText(reviewPacket.title, { exact: true })).toHaveCount(0);
    expect((await page.request.get(`${endpoint}?area=packet&assignmentId=${ownId}`)).status()).toBe(403);

    const waitingReviewer = await showReviewer(replacement);
    await expect(waitingReviewer.getByText(reviewCopy.empty, { exact: true })).toBeVisible();
    expect((await page.request.get(`${endpoint}?area=packet&assignmentId=${ownId}`)).status()).toBe(403);

    await showScience("reviews");
    await expect(assignment.getByText(text.assignmentReplacement, { exact: true })).toBeVisible();
    await expect(assignment.getByRole("listitem").filter({ hasText: reviewPeople.recused })).toContainText(text.assignmentStatuses.conflict);
    await expect(assignment.getByText(conflictReason, { exact: true })).toBeVisible();
    await expect(picker.locator(`option[value="${ids.recused}"]`)).toHaveCount(0);
    await expect(detail.getByText(text.decisionQuorum, { exact: true })).toBeVisible();
    await assignment.getByRole("button", { name: text.autoAssign, exact: true }).click();
    await expect(assignment.getByText(reviewPeople.replacement, { exact: true })).toBeVisible();
    expect(await science.actions()).toContainEqual(expect.objectContaining({ name: "msrc_staff_research_auto_assign", submission_id: reviewSubmissionId }));

    await showReviewer(replacement);
    const replacementQueue = await reviewPayload(page, "area=queue");
    const beforeReview = await reviewPayload(page, `area=packet&assignmentId=${replacementQueue.assignments[0].id}`);
    expect(beforeReview.scorecard).toBeNull();
    expect(JSON.stringify(beforeReview)).not.toContain(firstComment);
    expect(JSON.stringify(beforeReview)).not.toContain(conflictReason);
    await submitReview(page, "reject", replacementComment);

    await showScience("decision");
    await expect(queue.getByText(text.nextActions.committee, { exact: true })).toBeVisible();
    await expect(detail.getByRole("heading", { name: text.committeeDecision, exact: true })).toBeVisible();
    const results = detail.getByRole("region", { name: text.reviewResults });
    await detail.getByRole("button", { name: text.readBothReviews, exact: true }).click();
    await expect(results.getByRole("heading", { name: text.reviewResults, exact: true })).toBeFocused();
    await expect(results.getByText(firstComment, { exact: true })).toBeVisible();
    await expect(results.getByText(replacementComment, { exact: true })).toBeVisible();
    await expect(results.getByText(text.quorumComplete, { exact: true })).toBeVisible();
    await expect(detail.getByRole("button", { name: screeningCopy[locale].additional, exact: true })).toHaveCount(0);
    const detailPayload = await reviewPayload(page, `area=submission&submissionId=${reviewSubmissionId}`);
    expect(detailPayload.committeeReviewRequired).toBe(true);
    expect(detailPayload.reviewAssignments).toHaveLength(3);
    expect(detailPayload.reviewSummary.completedReviews).toBe(2);
    expect(detailPayload.reviewAssignments).toContainEqual({
      reviewerId: ids.recused, name: reviewPeople.recused, status: "conflict", reason: conflictReason,
    });
    expect(detailPayload.reviewAssignments.every((entry: { id?: string; scorecard?: unknown }) => !entry.id && !entry.scorecard)).toBe(true);
    expect(JSON.stringify(detailPayload.reviewSummary)).not.toContain(reviewPeople.first);
    expect(JSON.stringify(detailPayload.reviewSummary)).not.toContain(recusedComment);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await testInfo.attach("Committee decision and blind scorecards", { body: await detail.screenshot({ animations: "disabled" }), contentType: "image/png" });

    const extraReview = await page.request.post(endpoint, {
      headers: { origin: staffOrigin },
      data: { formToken: detailPayload.formToken, action: "request-additional-review", submissionId: reviewSubmissionId, expectedRequired: 2, requiredReviews: 3, note: "Synthetic proposed third review.", operationId: randomUUID() },
    });
    expect(extraReview.status()).toBe(409);
    expect((await extraReview.json()).state).toBe("committee-review-required");
    const save = detail.getByRole("button", { name: text.saveDecision, exact: true });
    await detail.getByLabel(text.outcome, { exact: true }).selectOption("reject");
    await detail.getByLabel(text.instructions, { exact: true }).fill(publicInstructions);
    await detail.getByLabel(text.instructionsArabic, { exact: true }).fill("راجع تعليمات القرار في حساب المشارك.");
    await expect(save).toBeDisabled();
    expect((await science.actions()).some(({ name }) => name === "msrc_staff_research_decision")).toBe(false);
    await detail.getByLabel(text.reason, { exact: true }).fill(internalReason);
    await save.click();

    await queue.getByLabel(text.queueStage, { exact: true }).selectOption("publication");
    await queue.getByRole("checkbox", { name: `${text.selectDecision} ${reviewReference}`, exact: true }).check();
    await staff.getByRole("button", { name: text.prepareBatch, exact: true }).click();
    const batch = staff.getByRole("region", { name: text.batches });
    await expect(batch.getByText(publicInstructions, { exact: true })).toBeVisible();
    const beforePublish = await science.actions();
    expect(beforePublish.some(({ name, action }) => name === "msrc_staff_research_batch" && action === "publish")).toBe(false);
    expect(beforePublish).toContainEqual(expect.objectContaining({ name: "msrc_staff_research_decision", outcome: "reject", reason: internalReason }));
    expect(beforePublish.filter(({ name }) => name === "msrc_staff_research_assign")).toHaveLength(2);
    expect(beforePublish.filter(({ name }) => name === "msrc_staff_research_auto_assign")).toHaveLength(1);
    await batch.getByRole("button", { name: text.publishBatch, exact: true }).click();
    await expect(staff.getByText(text.batchPublished, { exact: true })).toBeVisible();
  });
}
