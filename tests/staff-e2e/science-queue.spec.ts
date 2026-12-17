import { expect, test, type Page } from "../helpers/csp";
import type { ResearchPacket, ResearchPayload } from "../../src/features/staff-portal/research-contract";
import { researchCopy } from "../../src/features/staff-portal/research-copy";
import { fixtureFinalizedAt, fixtureQueuePage, publicationRows, scienceRows as submissions } from "./helpers/science-queue";
import { useLoopbackStaffSession } from "./helpers/staff-loopback";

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
type ScienceFixtureOptions = {
  rows?: typeof submissions;
  beforeDetail?: (id: string) => Promise<void>;
  afterDetail?: (id: string) => void;
  beforeQueue?: (query: string) => Promise<void>;
  afterQueue?: (query: string) => void;
  failQuery?: string;
};

function allowDiscardedRequest(error: unknown) {
  if (!(error instanceof Error) || !/aborted|target closed|route is already handled/i.test(error.message)) throw error;
}

async function mockScience(page: Page, options: ScienceFixtureOptions = {}) {
  const rows = options.rows ?? submissions.slice(0, 26);
  const actions: ResearchPayload[] = [];
  let failed = false;
  await page.route("**/api/staff-portal**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/api/staff-portal/research") {
      return route.fulfill({ json: { state: "authenticated", profile: { actorId, name: "Synthetic Scientist", roles: ["scientificAdministrator"] }, formToken } });
    }
    if (route.request().method() === "POST") {
      const payload = route.request().postDataJSON() as ResearchPayload;
      actions.push(payload);
      if (payload.action === "batch" && payload.stage === "prepare") {
        const decisions = payload.decisionIds.map((id) => {
          const row = rows.find(({ decision }) => decision?.id === id)!;
          return { id, reference: row.reference, outcome: row.decision!.outcome, instructions: row.decision!.instructions, revisionDeadline: null };
        });
        return route.fulfill({ json: { state: "prepared", batchId: actorId, count: decisions.length, decisions, formToken } });
      }
      return route.fulfill({ status: 409, json: { state: "batch-conflict", formToken } });
    }
    if (url.searchParams.get("area") === "list-page") {
      const query = url.searchParams.get("query") ?? "";
      await options.beforeQueue?.(query);
      if (options.failQuery === query && !failed) {
        failed = true;
        return route.fulfill({ status: 503, json: { state: "area-not-ready", formToken } });
      }
      const page = fixtureQueuePage(rows, url.searchParams.get("stage") ?? "all", query, url.searchParams.get("afterSubmissionId"));
      return route.fulfill({ json: { ...page, formToken } }).catch(allowDiscardedRequest).finally(() => options.afterQueue?.(query));
    }
    if (url.searchParams.get("area") === "submission") {
      const submission = rows.find((item) => item.id === url.searchParams.get("submissionId"))!;
      await options.beforeDetail?.(submission.id);
      return route.fulfill({ json: { state: "ready", submission: { ...submission, document: packet }, formToken } }).catch(allowDiscardedRequest).finally(() => options.afterDetail?.(submission.id));
    }
    if (url.searchParams.get("area") === "reviewers") return route.fulfill({ json: { state: "ready", reviewers: [], formToken } });
    return route.fulfill({ status: 503, json: { state: "area-not-ready", formToken } });
  });
  return actions;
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

  test(`${locale} real staff endpoint pages and searches the full scientific queue`, async ({ page }) => {
    const rpcCalls = await useLoopbackStaffSession(page.context(), ["scientificAdministrator"], { scienceQueue: true });
    const researchRequests: URL[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/staff-portal/research") researchRequests.push(url);
    });
    await page.goto(`/${locale}/staff/science?stage=screening`);
    const workspace = page.getByTestId("science-workspace");
    const queue = workspace.getByRole("region", { name: text.submissions });
    const workStage = queue.getByLabel(text.queueStage, { exact: true });
    const open = queue.getByRole("button", { name: text.open, exact: true });
    const count = (value: number) => new Intl.NumberFormat(locale === "ar" ? "ar-SA" : "en-GB").format(value);
    const stageCount = (stage: keyof typeof text.stages, expected: number) =>
      expect(workStage.locator(`option[value="${stage}"]`)).toHaveText(`${text.stages[stage]} (${count(expected)})`);

    await expect(workStage).toHaveValue("screening");
    await expect(open).toHaveCount(12);
    await stageCount("all", 5_013);
    await stageCount("screening", 13);
    await stageCount("reviews", 13);
    await stageCount("closed", 4_987);
    await queue.getByRole("button", { name: text.queueNext, exact: true }).click();
    await expect(open).toHaveCount(1);
    await expect(queue.getByText(submissions[12].reference, { exact: true })).toBeVisible();
    await expect(queue.getByRole("button", { name: text.queueNext, exact: true })).toBeDisabled();
    await queue.getByRole("button", { name: text.queuePrevious, exact: true }).click();
    await expect(open).toHaveCount(12);
    await expect(queue.getByText(submissions[0].reference, { exact: true })).toBeVisible();

    await queue.getByRole("searchbox", { name: text.queueSearch }).fill("CARDIOLOGY");
    await expect(queue.getByText(text.queueNoMatches, { exact: true })).toBeVisible();
    await stageCount("all", 1);
    await stageCount("screening", 0);
    await stageCount("closed", 1);
    await workStage.selectOption("closed");
    await expect(open).toHaveCount(1);
    await expect(queue.getByText(submissions[5_012].reference, { exact: true })).toBeVisible();
    await expect(queue.getByText(text.nextActions.closed, { exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    const calls = await rpcCalls();
    expect(calls).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "msrc_staff_research_list_page", edition_key: "synthetic-staff-2027", page_size: 12, work_stage: "screening", after_submission_id: submissions[11].id, after_finalized_at: fixtureFinalizedAt }),
      expect.objectContaining({ name: "msrc_staff_research_list_page", edition_key: "synthetic-staff-2027", page_size: 12, work_stage: "closed", after_submission_id: null, search_query: expect.stringMatching(/^cardiology$/i) }),
    ]));
    expect(researchRequests.map((request) => request.searchParams.get("area"))).not.toContain("list");
  });

  test(`${locale} scientific queue ignores a superseded search and retries a failed read`, async ({ page }) => {
    const gate = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    const early = submissions[0].reference;
    const later = submissions[21].reference;
    const failedSearch = "IMMUNOLOGY";
    await mockScience(page, {
      failQuery: failedSearch,
      beforeQueue: async (query) => {
        if (query !== early) return;
        requested.resolve();
        await gate.promise;
      },
      afterQueue: (query) => { if (query === early) finished.resolve(); },
    });
    await page.goto(`/${locale}/staff/science`);
    const workspace = page.getByTestId("science-workspace");
    const queue = workspace.getByRole("region", { name: text.submissions });
    const search = queue.getByRole("searchbox", { name: text.queueSearch });
    const matching = queue.getByText(later, { exact: true });
    try {
      await search.fill(early);
      await requested.promise;
      await search.fill(later);
      await expect(matching).toBeVisible();
      gate.resolve();
      await finished.promise;
      await expect(matching).toBeVisible();
      await expect(queue.getByText(early, { exact: true })).toHaveCount(0);
      await search.fill(failedSearch);
      await expect(queue.getByRole("alert")).toHaveText(text.errors["area-not-ready"]);
      await expect(page.getByTestId("staff-name")).toContainText("Synthetic Scientist");
      await queue.getByRole("button", { name: text.queueRefresh, exact: true }).click();
      await expect(queue.getByRole("alert")).toHaveCount(0);
      await expect(search).toHaveValue(failedSearch);
      await expect(queue.getByText(submissions[12].reference, { exact: true })).toBeVisible();
    } finally {
      gate.resolve();
    }
  });

  test(`${locale} scientific publication uses the exact decisions selected across pages`, async ({ page }) => {
    const actions = await mockScience(page, { rows: publicationRows });
    await page.goto(`/${locale}/staff/science?stage=publication`);
    const workspace = page.getByTestId("science-workspace");
    const queue = workspace.getByRole("region", { name: text.submissions });
    const batch = workspace.getByRole("region", { name: text.batches, exact: true });
    const decisionFor = (index: number) => queue.getByRole("checkbox", { name: `${text.selectDecision} ${publicationRows[index].reference}`, exact: true });
    await decisionFor(0).check();
    await queue.getByRole("button", { name: text.queueNext, exact: true }).click();
    await decisionFor(12).check();
    await expect(decisionFor(0)).toHaveCount(0);
    await queue.getByRole("button", { name: text.queuePrevious, exact: true }).click();
    await expect(decisionFor(0)).toBeChecked();
    await batch.getByRole("button", { name: text.prepareBatch, exact: true }).click();
    for (const index of [0, 12]) await expect(batch.getByText(publicationRows[index].reference, { exact: true })).toBeVisible();
    const expectedIds = [publicationRows[0].decision!.id, publicationRows[12].decision!.id];
    expect(actions).toEqual([expect.objectContaining({ action: "batch", stage: "prepare", decisionIds: expectedIds })]);
    await batch.getByRole("button", { name: text.publishBatch, exact: true }).click();
    await expect(workspace.getByRole("alert").filter({ hasText: text.errors["batch-conflict"] }).first()).toBeVisible();
    expect(actions).toEqual([
      expect.objectContaining({ action: "batch", stage: "prepare", decisionIds: expectedIds }),
      expect.objectContaining({ action: "batch", stage: "publish", decisionIds: expectedIds, operationId: (actions[0] as Extract<ResearchPayload, { action: "batch" }>).operationId }),
    ]);
    await expect(batch.getByRole("button", { name: text.cancelBatch, exact: true })).toBeVisible();
  });

  test(`${locale} scientific detail ignores superseded and closed reads`, async ({ page }) => {
    const held = new Map([0, 2].map((index) => {
      const gate = Promise.withResolvers<void>();
      const requested = Promise.withResolvers<void>();
      const finished = Promise.withResolvers<void>();
      return [submissions[index].id, { gate, requested, finished }] as const;
    }));
    await mockScience(page, {
      beforeDetail: async (id) => {
        const wait = held.get(id);
        wait?.requested.resolve();
        await wait?.gate.promise;
      },
      afterDetail: (id) => held.get(id)?.finished.resolve(),
    });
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
