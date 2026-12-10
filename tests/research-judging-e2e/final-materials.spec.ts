import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { MaterialAreaRead } from "../../src/features/research-judging/materials-contract";
import { materialCopy } from "../../src/features/research-judging/materials-copy";
import { accessible, judgeAssignment, participantFixture, releaseMaterialFixtureScan, setPresenterFixtureClock, settings, staffEntry, staffFixture, submissionId } from "./fixtures";
import { syntheticMaterialPdf } from "./material-fixtures";

test.use({ timezoneId: "UTC" });

const staffOrigin = "http://127.0.0.1:3219";
const participantOrigin = "http://127.0.0.1:3216";
const staffApi = `${staffOrigin}/api/staff-portal/research-materials`;
const ownerApi = `${participantOrigin}/api/research-materials`;
const worker = `${participantOrigin}/api/jobs/research-materials/drain`;
const allocationId = "fa000000-0000-4000-8000-000000000031";
const otherSubmissionId = "fa000000-0000-4000-8000-000000000032";
const otherAllocationId = "fa000000-0000-4000-8000-000000000033";
const entries = [
  { ...staffEntry, allocation: { id: allocationId, format: "poster", published: true } },
  { ...staffEntry, id: otherSubmissionId, reference: "SYNTHETIC-002", title: "Second synthetic accepted presenter",
    allocation: { id: otherAllocationId, format: "oral", published: true } },
];
const deadlineRiyadh = "2099-03-07T09:30";
const deadlineUtc = "2099-03-07T06:30:00.000Z";
const label = { en: "Synthetic final poster", ar: "الملصق النهائي التجريبي" };
const slides = { en: "Synthetic slides", ar: "شرائح تجريبية" };
const instructions = { en: "Upload the final synthetic research material.", ar: "ارفع المادة النهائية التجريبية للعرض البحثي." };
const maxBytes = 10_000;

async function readArea(context: BrowserContext, api: string) {
  const response = await context.request.get(api);
  expect(response.status()).toBe(200);
  const body = await response.json() as MaterialAreaRead;
  expect(body.state).toBe("ready");
  return body;
}

async function mutate(context: BrowserContext, api: string, formToken: string, action: string, payload: Record<string, unknown>, origin = new URL(api).origin) {
  return context.request.post(api, { headers: { origin }, data: { action, payload, formToken, operationId: randomUUID() } });
}

async function readFile(context: BrowserContext, api: string, fileId: string) {
  return context.request.get(`${api}?file=${fileId}`, { maxRedirects: 0 });
}

async function expectPrivateDownload(context: BrowserContext, api: string, fileId: string, bytes: Buffer) {
  const redirect = await readFile(context, api, fileId);
  expect(redirect.status()).toBe(303);
  expect(redirect.headers()["cache-control"]).toContain("no-store");
  const path = new URL(redirect.headers().location);
  expect(path.href).toContain("/storage/v1/object/sign/msrc-research-final-materials/");
  const signed = await context.request.get(path.href);
  expect(signed.status()).toBe(200);
  expect(signed.headers()["content-type"]).toBe("application/pdf");
  expect(await signed.body()).toEqual(bytes);
  path.search = "";
  expect((await context.request.get(path.href)).status()).toBe(403);
}

async function operateScanner(context: BrowserContext, key: string, fileId: string) {
  const settled = await releaseMaterialFixtureScan(context, key, fileId);
  const response = await context.request.post(worker, { headers: { authorization: `Bearer ${"z".repeat(64)}` } });
  expect(response.ok()).toBe(true);
  await settled();
}

for (const locale of ["en", "ar"] as const) {
  const copy = materialCopy[locale];
  const staffUrl = `/${locale}/staff/research-judging`;
  const ownerUrl = `${participantOrigin}/${locale}/my-msrc/research`;

  async function startScenario(context: BrowserContext, page: Page) {
    const key = randomUUID();
    await staffFixture(context, ["scientificAdministrator"], { settings, entries, presenterScenario: { key, withMaterials: true } });
    await participantFixture(context, { presenterScenario: { key, ownerSubmissionId: submissionId } });
    await page.goto(staffUrl);
    const row = page.locator("details.research-entry").filter({ has: page.getByText(staffEntry.reference, { exact: true }) });
    await row.locator("summary").first().click();
    return { key, row, owner: await context.newPage() };
  }

  function staffSave(page: Page, action: string) {
    return page.waitForResponse((response) => response.url() === staffApi && response.request().method() === "POST" && response.request().postDataJSON().action === action);
  }

  async function configureDraft(page: Page, context: BrowserContext, multiple = false) {
    const modules = page.getByTestId("staff-final-materials");
    const form = modules.getByRole("form", { name: copy.prepare, exact: true });
    await form.getByLabel(copy.deadlineInput, { exact: true }).fill(deadlineRiyadh);
    await form.getByLabel(copy.instructionsEn, { exact: true }).fill(instructions.en);
    await form.getByLabel(copy.instructionsAr, { exact: true }).fill(instructions.ar);
    await form.getByLabel(copy.titleEn, { exact: true }).first().fill(label.en);
    await form.getByLabel(copy.titleAr, { exact: true }).first().fill(label.ar);
    await form.getByLabel(copy.limitInput, { exact: true }).first().fill("0.01");
    await form.getByRole("checkbox", { name: "PDF", exact: true }).first().check();
    if (multiple) {
      await form.getByRole("button", { name: copy.add, exact: true }).click();
      await form.getByLabel(copy.titleEn, { exact: true }).last().fill(slides.en);
      await form.getByLabel(copy.titleAr, { exact: true }).last().fill(slides.ar);
      await form.getByLabel(copy.limitInput, { exact: true }).last().fill("1");
      await form.getByRole("checkbox", { name: "PPTX", exact: true }).last().check();
    }
    const saved = staffSave(page, "prepare_request");
    await form.getByRole("button", { name: copy.prepare, exact: true }).click();
    const response = await saved;
    expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON().payload).toMatchObject({ submissionId, expectedVersion: 1, allocationId, deadline: deadlineUtc,
      instructionsEn: instructions.en, instructionsAr: instructions.ar,
      deliverables: [
        { labelEn: label.en, labelAr: label.ar, formats: ["pdf"], maxBytes },
        ...(multiple ? [{ labelEn: slides.en, labelAr: slides.ar, formats: ["pptx"], maxBytes: 1_000_000 }] : []),
      ],
    });
    await expect(modules.getByText(copy.draft, { exact: true })).toBeVisible();
    const row = (await readArea(context, staffApi)).entries.find((entry) => entry.submissionId === submissionId);
    if (!row?.draft) throw new Error("Prepared request missing from staff projection");
    return row.draft;
  }

  async function publishRequest(page: Page, requestId: string) {
    const modules = page.getByTestId("staff-final-materials");
    const saved = staffSave(page, "publish_request");
    await modules.getByRole("button", { name: copy.publish, exact: true }).click();
    const response = await saved;
    expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON().payload).toEqual({ submissionId, expectedVersion: 1, allocationId, requestId });
    await expect(modules.getByText(copy.published, { exact: true })).toBeVisible();
  }

  async function card(page: Page) {
    const target = page.getByTestId("material-request").filter({ has: page.getByRole("heading", { name: label[locale], exact: true }) });
    await expect(target).toBeVisible();
    return target;
  }

  async function submitFile(page: Page, file: ReturnType<typeof syntheticMaterialPdf> | null, expectFinalize = true) {
    const request = await card(page);
    const form = request.getByRole("form", { name: label[locale], exact: true });
    if (file) await form.locator('input[type="file"]').setInputFiles(file);
    const reservation = page.waitForResponse((response) => response.url() === ownerApi && response.request().method() === "POST" && response.request().postDataJSON().action === "reserve");
    const finalization = expectFinalize ? page.waitForResponse((response) => response.url() === ownerApi && response.request().method() === "POST" && response.request().postDataJSON().action === "finalize") : null;
    await form.getByRole("button", { name: new RegExp(`^(${copy.submit}|${copy.replace})$`) }).click();
    const reserved = await reservation;
    expect(reserved.ok()).toBe(true);
    const { fileId, version } = await reserved.json() as { fileId: string; version: number };
    expect(typeof fileId).toBe("string");
    return { fileId, version, finalized: finalization ? await finalization : null };
  }

  async function refresh(page: Page) {
    await page.getByRole("button", { name: copy.refresh, exact: true }).click();
  }

  test(`${locale} staff publish an exact private request to its presenter`, async ({ page, context, browser }, info) => {
    const { owner, key } = await startScenario(context, page);
    const draft = await configureDraft(page, context, true);
    expect(draft.open).toBe(false);
    await owner.goto(ownerUrl);
    expect((await readArea(context, ownerApi)).entries).toEqual([]);
    await expect(owner.getByTestId("participant-final-materials")).toHaveCount(0);

    await publishRequest(page, draft.id);
    await owner.reload();
    const panel = owner.getByTestId("participant-final-materials");
    await expect(panel.getByText(instructions[locale], { exact: true })).toBeVisible();
    await expect(panel.locator("time")).toHaveAttribute("datetime", deadlineUtc);
    await expect(panel.getByRole("heading", { name: slides[locale], exact: true })).toBeVisible();
    await expect(panel.getByTestId("material-request")).toHaveCount(2);
    await expect(owner.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    const ownerState = await readArea(context, ownerApi);
    expect(ownerState.entries).toMatchObject([{ submissionId, allocationId, request: { id: draft.id, deadline: deadlineUtc, open: true } }]);
    expect(ownerState.entries[0]).not.toHaveProperty("draft");

    const outsider = await browser.newContext();
    try {
      await participantFixture(outsider, { presenterScenario: { key, ownerSubmissionId: otherSubmissionId } });
      const other = await readArea(outsider, ownerApi);
      expect(other.entries).toEqual([]);
      const file = syntheticMaterialPdf("wrong-owner.pdf");
      const reserve = { requestId: draft.id, deliverableKey: draft.deliverables[0].key, expectedVersion: 0, name: file.name, size: file.buffer.length, mime: file.mimeType };
      expect((await mutate(outsider, ownerApi, other.formToken, "reserve", reserve)).status()).toBe(403);
      expect((await mutate(context, ownerApi, ownerState.formToken, "reserve", reserve, "http://127.0.0.1:3219")).status()).toBe(400);
    } finally {
      await outsider.close();
    }
    await accessible(owner);
    await info.attach(`${locale}-published-material-request`, { body: await panel.screenshot(), contentType: "image/png" });
  });

  test(`${locale} only an approved clean upload replaces the current private file`, async ({ page, context, browser }, info) => {
    const { owner, key } = await startScenario(context, page);
    const draft = await configureDraft(page, context);
    await publishRequest(page, draft.id);
    await owner.goto(ownerUrl);
    const request = await card(owner);
    const active = request.getByTestId("material-active-receipt");
    const latest = request.getByTestId("material-upload-receipt");

    const initial = syntheticMaterialPdf("approved-initial.pdf");
    const first = await submitFile(owner, initial);
    expect(first.finalized?.ok()).toBe(true);
    expect(await first.finalized?.json()).toMatchObject({ state: "submitted" });
    await expect(latest.getByText(copy.states.pending, { exact: true })).toBeVisible();
    await expect(request.getByRole("link", { name: copy.download, exact: true })).toHaveCount(0);
    expect((await readFile(context, ownerApi, first.fileId)).status()).toBe(403);
    expect((await readFile(context, staffApi, first.fileId)).status()).toBe(403);
    await operateScanner(context, key, first.fileId);
    await refresh(owner);
    await expect(active.getByText(initial.name, { exact: true })).toBeVisible();
    await expect(active.getByText(copy.states.clean, { exact: true })).toBeVisible();
    await expectPrivateDownload(context, ownerApi, first.fileId, initial.buffer);
    await expectPrivateDownload(context, staffApi, first.fileId, initial.buffer);

    const denied = await browser.newContext();
    try {
      const unauthenticated = await readFile(denied, ownerApi, first.fileId);
      expect(unauthenticated.status()).toBe(401);
      await participantFixture(denied, { presenterScenario: { key, ownerSubmissionId: otherSubmissionId } });
      expect((await readFile(denied, ownerApi, first.fileId)).status()).toBe(403);
      await staffFixture(denied, ["judgingCommittee"], { presenterScenario: { key } });
      expect((await readFile(denied, staffApi, first.fileId)).status()).toBe(403);
      await staffFixture(denied, ["facultyJudge"], { assignments: [judgeAssignment], presenterScenario: { key } });
      expect((await readFile(denied, staffApi, first.fileId)).status()).toBe(403);
      const judge = await denied.request.get(`${staffOrigin}/api/staff-portal/research-event?view=judge_queue`);
      expect(judge.status()).toBe(200);
      expect(await judge.text()).not.toContain(initial.name);
    } finally {
      await denied.close();
    }

    const blocked = await submitFile(owner, syntheticMaterialPdf("scan-rejected-replacement.pdf", "blocked"));
    expect(blocked.finalized?.ok()).toBe(true);
    await expect(latest.getByText(copy.states.pending, { exact: true })).toBeVisible();
    await expect(active.getByText(initial.name, { exact: true })).toBeVisible();
    await operateScanner(context, key, blocked.fileId);
    await refresh(owner);
    await expect(latest.getByText(copy.states.rejected, { exact: true })).toBeVisible();
    expect((await readFile(context, ownerApi, blocked.fileId)).status()).toBe(403);
    expect((await readFile(context, staffApi, blocked.fileId)).status()).toBe(403);
    await expectPrivateDownload(context, ownerApi, first.fileId, initial.buffer);

    const unavailable = await submitFile(owner, syntheticMaterialPdf("scanner-unavailable-replacement.pdf", "failure"));
    expect(unavailable.finalized?.ok()).toBe(true);
    await operateScanner(context, key, unavailable.fileId);
    await refresh(owner);
    await expect(latest.getByText(copy.states.pending, { exact: true })).toBeVisible();
    for (let retry = 0; retry < 2; retry++) await operateScanner(context, key, unavailable.fileId);
    await refresh(owner);
    await expect(latest.getByText(copy.states.failed, { exact: true })).toBeVisible();
    expect((await readFile(context, ownerApi, unavailable.fileId)).status()).toBe(403);
    await expect(active.getByText(initial.name, { exact: true })).toBeVisible();

    const failure = await submitFile(owner, syntheticMaterialPdf("transfer-failed-replacement.pdf", "transferFailure"), false);
    await expect(request.getByRole("status").filter({ hasText: copy.uploadError })).toBeVisible();
    await owner.reload();
    await expect(active.getByText(initial.name, { exact: true })).toBeVisible();
    expect((await readFile(context, ownerApi, failure.fileId)).status()).toBe(403);

    const replacement = syntheticMaterialPdf("approved-replacement.pdf");
    const transferResults: number[] = [];
    await owner.route("**/storage/v1/object/upload/sign/**", async (route) => {
      if (route.request().method() !== "PUT") { await route.continue(); return; }
      const transferred = await route.fetch();
      transferResults.push(transferred.status());
      if (transferResults.length === 1 && transferred.ok()) await route.abort();
      else await route.fulfill({ response: transferred });
    });
    const lostResponse = await submitFile(owner, replacement, false);
    await expect(request.getByRole("status").filter({ hasText: copy.uploadError })).toBeVisible();
    await expect(active.getByText(initial.name, { exact: true })).toBeVisible();
    const next = await submitFile(owner, null);
    expect(next.finalized?.ok()).toBe(true);
    expect({ fileId: next.fileId, version: next.version }).toEqual({ fileId: lostResponse.fileId, version: lostResponse.version });
    expect(transferResults).toEqual([200, 400]);
    await operateScanner(context, key, next.fileId);
    await refresh(owner);
    await expect(active.getByText(replacement.name, { exact: true })).toBeVisible();
    await expect(latest).toHaveCount(0);
    await expectPrivateDownload(context, ownerApi, next.fileId, replacement.buffer);
    expect((await readFile(context, ownerApi, first.fileId)).status()).toBe(403);
    await accessible(owner);
    await info.attach(`${locale}-clean-material-receipt`, { body: await active.screenshot(), contentType: "image/png" });
  });

  test(`${locale} wrong files and a finalization at the exact deadline are refused`, async ({ page, context }, info) => {
    const { owner, key } = await startScenario(context, page);
    const draft = await configureDraft(page, context);
    await publishRequest(page, draft.id);
    await owner.goto(ownerUrl);
    const request = await card(owner);
    const form = request.getByRole("form", { name: label[locale], exact: true });
    const picker = form.locator('input[type="file"]');

    await picker.setInputFiles({ name: "unsupported.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic text") });
    await form.getByRole("button", { name: copy.submit, exact: true }).click();
    await expect(form.getByRole("status")).toHaveText(copy.invalidFile);
    await picker.setInputFiles({ name: "oversized.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(maxBytes + 1, 32) });
    await form.getByRole("button", { name: copy.submit, exact: true }).click();
    await expect(form.getByRole("status")).toHaveText(copy.invalidFile);
    const area = await readArea(context, ownerApi);
    const slot = area.entries[0].request?.deliverables[0];
    expect(slot).toMatchObject({ version: 0, latest: null, clean: null });

    const reserve = { requestId: draft.id, deliverableKey: draft.deliverables[0].key, expectedVersion: 0, name: "oversized.pdf", size: maxBytes + 1, mime: "application/pdf" };
    const invalid = await mutate(context, ownerApi, area.formToken, "reserve", reserve);
    expect(invalid.ok()).toBe(false);
    expect(await invalid.json()).toMatchObject({ state: "invalid" });

    await setPresenterFixtureClock(context, key, "2099-03-07T06:29:59.000Z");
    await owner.route("**/storage/v1/object/upload/sign/**", async (route) => {
      if (route.request().method() !== "PUT") { await route.continue(); return; }
      const uploaded = await route.fetch();
      if (uploaded.ok()) await setPresenterFixtureClock(context, key, deadlineUtc);
      await route.fulfill({ response: uploaded });
    });
    const late = await submitFile(owner, syntheticMaterialPdf("late-finalization.pdf"));
    expect(late.finalized?.ok()).toBe(false);
    expect(await late.finalized?.json()).toMatchObject({ state: "expired" });
    const panel = owner.getByTestId("participant-final-materials");
    await expect(panel.getByText(copy.closed, { exact: true })).toBeVisible();
    await expect(panel.locator('input[type="file"]')).toHaveCount(0);
    await expect(panel.getByRole("link", { name: copy.download, exact: true })).toHaveCount(0);
    const closed = await readArea(context, ownerApi);
    expect(closed.entries[0].request).toMatchObject({ open: false, deliverables: [{ latest: { id: late.fileId, state: "reserved", finalizedAt: null }, clean: null }] });
    expect((await readFile(context, ownerApi, late.fileId)).status()).toBe(403);
    await info.attach(`${locale}-material-deadline`, { body: await panel.screenshot(), contentType: "image/png" });
  });
}
