import { expect, test, type Page } from "../helpers/csp";
import type { ResearchPacket, ResearchSubmission } from "../../src/features/staff-portal/research-contract";
import { researchCopy } from "../../src/features/staff-portal/research-copy";

const actorId = "77000000-0000-4000-8000-000000000001";
const formToken = "synthetic-science-token";
const packet: ResearchPacket = {
  title: "Synthetic research",
  specialtyId: "internal_medicine",
  studyTypeId: "cross_sectional",
  studyTypeOther: "",
  analysisComplete: true,
  body: { background: "Synthetic background", objectives: "Synthetic objective", methods: "Synthetic method", results: "Synthetic result", limitations: "Synthetic limit", conclusion: "Synthetic conclusion" },
};
const submissions: ResearchSubmission[] = Array.from({ length: 26 }, (_, index) => ({
  id: "78000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
  reference: "SYNTHETIC-" + String(index + 1).padStart(3, "0"),
  title: index === 12 ? "Distinct synthetic immunology" : "Synthetic research " + (index + 1),
  version: 1,
  status: index < 13 ? "submitted" : "scientific_review",
  wordCount: 30,
  packetReady: index >= 13,
  screeningStatus: index === 12 ? "failed_final" : index < 13 ? "pending" : "passed",
  ...(index === 12 ? { recommendedBand: "screening_required" as const } : {}),
  assignedCount: index < 13 ? 0 : 2,
  completedCount: 0,
  decision: index === 12 ? { id: actorId, outcome: "reject", reason: "Synthetic stale comparison", instructions: "Synthetic draft", revisionDeadline: null, state: "draft" } : null,
}));

async function mockScience(page: Page, beforeDetail?: (id: string) => Promise<void>, afterDetail?: (id: string) => void) {
  await page.route("**/api/staff-portal**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/api/staff-portal/research") {
      return route.fulfill({ json: { state: "authenticated", profile: { actorId, name: "Synthetic Scientist", roles: ["scientificAdministrator"] }, formToken } });
    }
    if (url.searchParams.get("area") === "list") return route.fulfill({ json: { state: "ready", submissions, formToken } });
    if (url.searchParams.get("area") === "submission") {
      const submission = submissions.find((item) => item.id === url.searchParams.get("submissionId"))!;
      await beforeDetail?.(submission.id);
      return route.fulfill({ json: { state: "ready", submission: { ...submission, document: packet }, formToken } }).catch((error: unknown) => {
        // Revoked requests can be discarded by the browser once another record is selected.
        if (!(error instanceof Error) || !/aborted|target closed|route is already handled/i.test(error.message)) throw error;
      }).finally(() => afterDetail?.(submission.id));
    }
    if (url.searchParams.get("area") === "reviewers") return route.fulfill({ json: { state: "ready", reviewers: [], formToken } });
    return route.fulfill({ status: 503, json: { state: "area-not-ready", formToken } });
  });
}

for (const locale of ["en", "ar"] as const) {
  const text = researchCopy[locale];

  test(`${locale} scientific queue remains usable when setup fails`, async ({ page }) => {
    await mockScience(page);
    await page.goto(`/${locale}/staff/science?stage=screening`);
    const workspace = page.getByTestId("science-workspace");
    const queue = workspace.getByRole("region", { name: text.submissions });
    const openButtons = queue.getByRole("button", { name: text.open, exact: true });
    await expect(workspace.getByText(text.setupUnavailable, { exact: true })).toBeVisible();
    await expect(queue.getByLabel(text.queueStage, { exact: true })).toHaveValue("screening");
    await expect(openButtons).toHaveCount(12);
    await queue.getByRole("button", { name: text.queueNext, exact: true }).click();
    await expect(openButtons).toHaveCount(1);
    await expect(queue.getByText(submissions[12].reference, { exact: true })).toBeVisible();
    await expect(queue.getByText(text.nextActions.screening, { exact: true })).toBeVisible();
    await expect(queue.getByRole("checkbox")).toHaveCount(0);
    await queue.getByRole("searchbox", { name: text.queueSearch }).fill("IMMUNOLOGY");
    await expect(openButtons).toHaveCount(1);
    await queue.getByLabel(text.queueStage, { exact: true }).selectOption("reviews");
    await expect(queue.getByText(text.queueNoMatches, { exact: true })).toBeVisible();
    await queue.getByRole("button", { name: text.queueReset, exact: true }).click();
    await queue.getByRole("searchbox", { name: text.queueSearch }).fill(submissions[21].reference.toLowerCase());
    await expect(openButtons).toHaveCount(1);
    await expect(queue.getByText(submissions[21].reference, { exact: true })).toBeVisible();
    await expect(queue.getByText(text.nextActions.reviews, { exact: true })).toBeVisible();
  });

  test(`${locale} scientific detail ignores superseded and closed reads`, async ({ page }) => {
    const held = new Map([0, 2].map((index) => {
      const gate = Promise.withResolvers<void>();
      const requested = Promise.withResolvers<void>();
      const finished = Promise.withResolvers<void>();
      return [submissions[index].id, { gate, requested, finished }] as const;
    }));
    await mockScience(page, async (id) => {
      const wait = held.get(id);
      wait?.requested.resolve();
      await wait?.gate.promise;
    }, (id) => held.get(id)?.finished.resolve());
    await page.goto(`/${locale}/staff/science`);
    const workspace = page.getByTestId("science-workspace");
    const queue = workspace.getByRole("region", { name: text.submissions });
    const detail = workspace.getByRole("region", { name: text.packet, exact: true });
    const open = (index: number) => queue.getByRole("listitem").filter({ hasText: submissions[index].reference }).getByRole("button", { name: text.open });
    try {
      await open(0).click();
      await held.get(submissions[0].id)!.requested.promise;
      await expect(detail.getByText(text.detailLoading, { exact: true })).toBeVisible();
      await open(1).click();
      await expect(detail.getByRole("heading", { name: submissions[1].reference, exact: true })).toBeFocused();
      held.get(submissions[0].id)!.gate.resolve();
      await held.get(submissions[0].id)!.finished.promise;
      await expect(detail.getByRole("heading", { name: submissions[1].reference, exact: true })).toBeVisible();
      await open(2).click();
      await held.get(submissions[2].id)!.requested.promise;
      await detail.getByRole("button", { name: text.close, exact: true }).click();
      held.get(submissions[2].id)!.gate.resolve();
      await held.get(submissions[2].id)!.finished.promise;
      await expect(open(2)).toBeFocused();
      await expect(detail).toHaveCount(0);
    } finally {
      for (const wait of held.values()) wait.gate.resolve();
    }
  });
}
