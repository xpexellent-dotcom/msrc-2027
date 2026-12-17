import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";
import { researchParticipantCopy } from "../../src/features/research-judging/participant-copy";
import { presenterCopy } from "../../src/features/research-judging/presenter-copy";
import { scheduleCopy } from "../../src/features/research-judging/schedule-copy";
import { researchStaffCopy } from "../../src/features/research-judging/staff-copy";
import { accessible, participantFixture, settings, staffEntry, staffFixture, submissionId } from "./fixtures";

test.use({ timezoneId: "UTC" });

const staffOrigin = "http://127.0.0.1:3219";
const participantOrigin = "http://127.0.0.1:3216";
const staffApi = `${staffOrigin}/api/staff-portal/research-event`;
const allocationId = "fa000000-0000-4000-8000-000000000021";
const secondId = "fa000000-0000-4000-8000-000000000022";
const secondAllocationId = "fa000000-0000-4000-8000-000000000023";
const firstEntry = { ...staffEntry, allocation: { id: allocationId, format: "oral", published: true } };
const secondEntry = { ...staffEntry, id: secondId, reference: "SYNTHETIC-002", title: "Second synthetic presenter", allocation: { id: secondAllocationId, format: "oral", published: false } };

const oral = { format: "oral", titleEn: "Synthetic Oral Session", titleAr: "جلسة شفهية تجريبية", roomEn: "Synthetic Room", roomAr: "قاعة تجريبية",
  startsAt: "2099-04-07T06:30:00.000Z", endsAt: "2099-04-07T07:00:00.000Z", capacity: 1 } as const;
const poster = { ...oral, format: "poster", titleEn: "Synthetic Poster Session", titleAr: "جلسة ملصقات تجريبية",
  startsAt: "2099-04-07T07:00:00.000Z", endsAt: "2099-04-07T07:30:00.000Z", capacity: 2 } as const;
const overlap = { ...oral, titleEn: "Synthetic Overlap", titleAr: "جلسة متداخلة تجريبية", startsAt: "2099-04-07T06:45:00.000Z" } as const;
type Session = typeof oral | typeof poster | typeof overlap;

function riyadhInput(instant: string) {
  return new Date(Date.parse(instant) + 3 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

function staffMutation(page: Page, action: string): Promise<Response> {
  return page.waitForResponse((reply) => reply.url() === staffApi && reply.request().method() === "POST" && reply.request().postDataJSON().action === action);
}

async function staffList(context: BrowserContext) {
  const response = await context.request.get(`${staffApi}?view=list`);
  expect(response.status()).toBe(200);
  return response.json();
}

async function staffAction(context: BrowserContext, action: string, payload: Record<string, unknown>) {
  const { formToken } = await staffList(context);
  return context.request.post(staffApi, { headers: { origin: staffOrigin }, data: { action, payload, formToken, operationId: randomUUID() } });
}

function staffEntryLocator(page: Page, reference: string) {
  return page.locator("details.research-entry").filter({ has: page.getByText(reference, { exact: true }) });
}

async function showEntry(page: Page, reference: string) {
  const row = staffEntryLocator(page, reference);
  await expect(row).toBeVisible();
  if (await row.getAttribute("open") === null) await row.locator("summary").first().click();
  return row;
}

for (const locale of ["en", "ar"] as const) {
  const copy = scheduleCopy[locale];
  const staff = researchStaffCopy[locale];
  const participant = researchParticipantCopy[locale];
  const rsvp = presenterCopy[locale];
  const staffUrl = `/${locale}/staff/research-judging`;
  const participantUrl = `${participantOrigin}/${locale}/my-msrc/research`;
  const participantApi = `${participantOrigin}/api/research-event?locale=${locale}`;
  const titleKey = locale === "ar" ? "titleAr" : "titleEn";
  const roomKey = locale === "ar" ? "roomAr" : "roomEn";

  async function createSession(page: Page, session: Session) {
    const form = page.getByRole("form", { name: copy.create, exact: true });
    await form.getByRole("combobox", { name: staff.format, exact: true }).selectOption(session.format);
    await form.getByLabel(copy.titleEn, { exact: true }).fill(session.titleEn);
    await form.getByLabel(copy.titleAr, { exact: true }).fill(session.titleAr);
    await form.getByLabel(copy.roomEn, { exact: true }).fill(session.roomEn);
    await form.getByLabel(copy.roomAr, { exact: true }).fill(session.roomAr);
    await form.getByLabel(copy.start, { exact: true }).fill(riyadhInput(session.startsAt));
    await form.getByLabel(copy.end, { exact: true }).fill(riyadhInput(session.endsAt));
    await form.getByLabel(copy.capacity, { exact: true }).fill(String(session.capacity));
    const response = staffMutation(page, "save_presentation_session");
    await form.getByRole("button", { name: copy.create, exact: true }).click();
    return response;
  }

  function sessionCard(page: Page, session: Session) {
    return page.getByTestId("presentation-session").filter({ hasText: session[titleKey] });
  }

  async function prepareSchedule(page: Page, reference: string, sessionId: string) {
    const row = await showEntry(page, reference);
    const form = row.getByRole("form", { name: copy.prepare, exact: true });
    await form.getByRole("combobox", { name: copy.choose, exact: true }).selectOption(sessionId);
    const response = staffMutation(page, "prepare_presentation_slot");
    await form.getByRole("button", { name: copy.prepare, exact: true }).click();
    expect((await response).status()).toBe(200);
    await expect(row.getByText(copy.draft, { exact: true })).toBeVisible();
  }

  async function publishSchedule(page: Page, reference: string) {
    const row = await showEntry(page, reference);
    const response = staffMutation(page, "publish_presentation_slot");
    await row.getByRole("button", { name: copy.publish, exact: true }).click();
    return response;
  }

  test(`${locale} staff attach published times and room to an accepted presenter's existing RSVP`, async ({ page, context, browser }, info) => {
    const key = randomUUID();
    await staffFixture(context, ["scientificAdministrator"], { settings, entries: [firstEntry, secondEntry], presenterScenario: { key, withSchedule: true } });
    await participantFixture(context, { presenterScenario: { key, ownerSubmissionId: submissionId } });
    const owner = await context.newPage();
    await page.goto(staffUrl);
    await expect(page.getByTestId("presentation-sessions").getByText(copy.empty, { exact: true })).toBeVisible();

    const row = await showEntry(page, firstEntry.reference);
    const invitation = row.getByRole("form", { name: rsvp.heading, exact: true });
    await invitation.getByLabel(rsvp.deadline, { exact: true }).fill("2099-03-06T09:30");
    await invitation.getByRole("button", { name: rsvp.open, exact: true }).click();
    await expect(row.getByTestId("staff-presenter-rsvp-status")).toHaveText(rsvp.states.pending);
    await owner.goto(participantUrl);
    const receipt = owner.getByTestId("presenter-rsvp");
    await receipt.getByRole("radio", { name: rsvp.confirm, exact: true }).check();
    await receipt.getByRole("button", { name: rsvp.save, exact: true }).click();
    await expect(receipt.getByText(rsvp.states.confirmed, { exact: true })).toBeVisible();
    const recordedAt = await receipt.locator("time").last().getAttribute("datetime");
    expect(recordedAt).toBeTruthy();

    const saved = await createSession(page, oral);
    expect(saved.status()).toBe(200);
    expect(saved.request().postDataJSON().payload).toEqual(oral);
    await expect(sessionCard(page, oral)).toBeVisible();
    expect((await createSession(page, overlap)).status()).toBe(409);
    await expect(page.getByRole("status").filter({ hasText: copy.overlap })).toBeVisible();
    expect((await createSession(page, poster)).status()).toBe(200);
    await expect(sessionCard(page, poster)).toBeVisible();
    await expect(sessionCard(page, overlap)).toHaveCount(0);

    const replacement = (await showEntry(page, firstEntry.reference)).getByRole("form", { name: staff.allocation, exact: true });
    await replacement.getByRole("combobox", { name: staff.format, exact: true }).selectOption("poster");
    const preparedReplacement = staffMutation(page, "allocate");
    await replacement.getByRole("button", { name: staff.allocate, exact: true }).click();
    expect((await preparedReplacement).status()).toBe(200);

    const list = await staffList(context);
    const session = list.presentationSessions.find((item: Session) => item.format === "oral");
    const mixed = list.entries.find((item: { id: string }) => item.id === submissionId);
    expect(mixed).toMatchObject({ allocation: { format: "poster", published: false }, publishedAllocation: { id: allocationId, format: "oral" } });
    await expect(row.getByTestId("staff-presenter-rsvp-status")).toHaveText(rsvp.states.confirmed);
    const target = row.getByRole("combobox", { name: copy.allocationTarget, exact: true });
    await expect(target.getByRole("option", { name: `${copy.draftAllocation} · ${staff.poster}`, exact: true })).toHaveAttribute("value", mixed.allocation.id);
    await expect(target.getByRole("option", { name: `${copy.currentAllocation} · ${staff.oral}`, exact: true })).toHaveAttribute("value", allocationId);
    await target.selectOption(mixed.allocation.id);
    const scheduleSession = row.getByRole("combobox", { name: copy.choose, exact: true });
    await expect(scheduleSession.getByRole("option").filter({ hasText: poster[titleKey] })).toHaveCount(1);
    await expect(scheduleSession.getByRole("option").filter({ hasText: oral[titleKey] })).toHaveCount(0);
    await target.selectOption(allocationId);
    await expect(scheduleSession.getByRole("option").filter({ hasText: oral[titleKey] })).toHaveCount(1);
    await expect(scheduleSession.getByRole("option").filter({ hasText: poster[titleKey] })).toHaveCount(0);
    await prepareSchedule(page, firstEntry.reference, session.id);
    const prepared = await staffList(context);
    const entry = prepared.entries.find((item: { id: string }) => item.id === submissionId);
    expect(entry.presentationSchedule).toMatchObject({ draft: { allocationId, sessionId: session.id, sessionVersion: 1 }, published: null });
    expect(prepared.presentationSessions.find((item: { id: string }) => item.id === session.id).publishedCount).toBe(0);

    await owner.reload();
    await expect(owner.getByText(participant.oral, { exact: true })).toBeVisible();
    await expect(owner.getByTestId("presentation-schedule").getByText(copy.pending, { exact: true })).toBeVisible();
    await expect(owner.getByText(oral[titleKey], { exact: true })).toHaveCount(0);
    const before = await (await context.request.get(participantApi)).json();
    expect(before.entries[0].presentationSchedule).toBeNull();

    const published = await publishSchedule(page, firstEntry.reference);
    expect(published.status()).toBe(200);
    expect(published.request().postDataJSON().payload).toEqual({ submissionId, expectedVersion: 1, allocationId, scheduleId: entry.presentationSchedule.draft.id });
    const after = await staffList(context);
    expect(after.entries.find((item: { id: string }) => item.id === submissionId)).toMatchObject({
      allocation: { id: mixed.allocation.id, format: "poster", published: false },
      publishedAllocation: { id: allocationId, format: "oral" },
      presentationSchedule: { draft: null, published: { id: entry.presentationSchedule.draft.id, sessionId: session.id } },
    });
    expect(after.presentationSessions).toMatchObject([{ format: "oral", publishedCount: 1 }, { format: "poster", publishedCount: 0 }]);
    await owner.reload();
    await expect(owner.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await expect(owner.getByText(participant.oral, { exact: true })).toBeVisible();
    await expect(owner.getByText(participant.poster, { exact: true })).toHaveCount(0);
    const timetable = owner.getByTestId("presentation-schedule");
    await expect(timetable.getByText(oral[titleKey], { exact: true })).toBeVisible();
    await expect(timetable.getByText(oral[roomKey], { exact: true })).toBeVisible();
    await expect(timetable.locator("time").first()).toHaveAttribute("datetime", oral.startsAt);
    await expect(timetable.locator("time").last()).toHaveAttribute("datetime", oral.endsAt);
    await expect(timetable).toContainText(locale === "ar" ? "توقيت الرياض" : "Riyadh time");
    await expect(receipt.getByText(rsvp.states.confirmed, { exact: true })).toBeVisible();
    await expect(receipt.locator("time").last()).toHaveAttribute("datetime", recordedAt!);
    await expect(row.getByTestId("staff-presenter-rsvp-status")).toHaveText(rsvp.states.confirmed);
    const publicPage = await context.request.get(`${participantOrigin}/${locale}/program`);
    expect(publicPage.status()).toBe(200);
    expect(await publicPage.text()).not.toContain(oral[titleKey]);

    const otherContext = await browser.newContext({ viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch });
    try {
      await participantFixture(otherContext, { presenterScenario: { key, ownerSubmissionId: secondId } });
      const other = await (await otherContext.request.get(participantApi)).json();
      expect(other.entries).toMatchObject([{ id: secondId, presentationSchedule: null }]);
      const otherOwner = await otherContext.newPage();
      await otherOwner.goto(participantUrl);
      await expect(otherOwner.getByText(participant.unpublished, { exact: true })).toBeVisible();
      await expect(otherOwner.getByTestId("presentation-schedule")).toHaveCount(0);
    } finally {
      await otherContext.close();
    }
    await accessible(owner);
    await info.attach(`${locale}-participant-schedule`, { body: await timetable.screenshot(), contentType: "image/png" });
    await info.attach(`${locale}-staff-session-capacity`, { body: await page.getByTestId("presentation-sessions").screenshot(), contentType: "image/png" });
  });

  test(`${locale} the final seat cannot be overbooked and committee viewers cannot edit`, async ({ page, context, browser }) => {
    const key = randomUUID();
    const first = { ...firstEntry, allocation: { ...firstEntry.allocation, published: false } };
    await staffFixture(context, ["superAdmin"], { settings, entries: [first, secondEntry], presenterScenario: { key, withSchedule: true } });
    await page.goto(staffUrl);
    expect((await createSession(page, oral)).status()).toBe(200);
    await expect(sessionCard(page, oral)).toBeVisible();
    const session = (await staffList(context)).presentationSessions[0];

    const legacy = await staffAction(context, "publish_allocation", { submissionId, expectedVersion: 1, allocationId });
    expect(legacy.status()).toBe(409);
    expect(await legacy.json()).toMatchObject({ state: "schedule-required" });

    const committee = await browser.newContext();
    try {
      await staffFixture(committee, ["judgingCommittee"], { presenterScenario: { key } });
      const readOnly = await committee.newPage();
      await readOnly.goto(`${staffOrigin}${staffUrl}`);
      await expect(sessionCard(readOnly, oral)).toBeVisible();
      await expect(readOnly.getByRole("form", { name: copy.create, exact: true })).toHaveCount(0);
      const denied = await staffAction(committee, "save_presentation_session", poster);
      expect(denied.status()).toBe(403);
      expect(await denied.json()).toMatchObject({ state: "denied" });
    } finally {
      await committee.close();
    }

    await prepareSchedule(page, firstEntry.reference, session.id);
    await prepareSchedule(page, secondEntry.reference, session.id);
    const stale = await context.newPage();
    await stale.goto(`${staffOrigin}${staffUrl}`);
    const staleRow = await showEntry(stale, secondEntry.reference);
    await expect(staleRow.getByRole("button", { name: copy.publish, exact: true })).toBeEnabled();

    expect((await publishSchedule(page, firstEntry.reference)).status()).toBe(200);
    const refused = await publishSchedule(stale, secondEntry.reference);
    expect(refused.status()).toBe(409);
    expect(await refused.json()).toMatchObject({ state: "full" });
    await expect(stale.getByRole("status").filter({ hasText: copy.full })).toBeVisible();
    const list = await staffList(context);
    expect(list.presentationSessions).toMatchObject([{ id: session.id, capacity: 1, publishedCount: 1 }]);
    expect(list.entries).toMatchObject([
      { id: submissionId, allocation: { id: allocationId, published: true }, presentationSchedule: { published: { sessionId: session.id } } },
      { id: secondId, allocation: { id: secondAllocationId, published: false }, presentationSchedule: { draft: { sessionId: session.id }, published: null } },
    ]);
    const updated = await showEntry(stale, secondEntry.reference);
    await expect(updated.getByRole("combobox", { name: copy.choose, exact: true }).getByRole("option").filter({ hasText: copy.fullLabel })).toHaveCount(1);
    await expect(sessionCard(stale, oral).getByText(copy.edit, { exact: true })).toHaveCount(0);
    const locked = await staffAction(context, "save_presentation_session", { ...oral, sessionId: session.id, expectedVersion: session.version, capacity: 2 });
    expect(locked.status()).toBe(409);
    expect(await locked.json()).toMatchObject({ state: "locked" });
    await accessible(stale);
  });
}
