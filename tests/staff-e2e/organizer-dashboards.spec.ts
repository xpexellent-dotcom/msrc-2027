import AxeBuilder from "@axe-core/playwright";
import { createCipheriv, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { BrowserContext } from "@playwright/test";
import { expect, test, type Page } from "../helpers/csp";
import { staffCopy } from "../../src/features/staff-portal/copy";
import type { OrganizerDashboardData } from "../../src/features/staff-portal/organizer-contract";
import { organizerCopy } from "../../src/features/staff-portal/organizer-copy";
import type { Role } from "../../src/lib/permissions/contract";
import { openStaffNavigation } from "./helpers/navigation";

const origin = "http://127.0.0.1:3219", provider = "http://127.0.0.1:3220";
const participantId = "fd000000-0000-4000-8000-000000000001";
type RecordedRpc = { name: string; query?: string; module_filter?: string; export_kind?: string; status_filter?: string; actor_filter?: string; action_filter?: string; from_at?: string; to_at?: string };

/** Real app session/API/CSV coverage with an isolated loopback provider, never live Auth or SQL proof. */
async function fixture(context: BrowserContext, roles: Role[], options: { missing?: boolean; overReturn?: boolean; exportFailures?: number; attendanceDays?: string[]; legacyAccounts?: boolean } = {}) {
  const suffix = randomBytes(6).toString("hex"), actorId = `fb000000-0000-4000-8000-${suffix}`, sessionId = `fc000000-0000-4000-8000-${suffix}`;
  const now = Date.now(), deadline = now + 8 * 3_600_000, superAdmin = roles.includes("superAdmin");
  const claims = { sub: actorId, session_id: sessionId, role: "authenticated", aal: superAdmin ? "aal2" : "aal1", exp: Math.floor(now / 1000) + 3600,
    amr: [{ method: "password", timestamp: Math.floor(now / 1000) }, ...(superAdmin ? [{ method: "totp", timestamp: Math.floor(now / 1000) }] : [])] };
  const accessToken = "synthetic." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".synthetic";
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", Buffer.from("b".repeat(64), "hex"), iv); cipher.setAAD(Buffer.from("msrc-staff-cookie-v1"));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify({ actorId, sessionId, accessToken, refreshToken: "synthetic", deadline, origin, challengeId: null, factorId: null, challengeExpiresAt: null }), "utf8"), cipher.final()]);
  await context.addCookies([{ name: "msrc-staff-test", value: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url"), url: origin, httpOnly: true, sameSite: "Strict" }]);
  const dashboard: OrganizerDashboardData = { suppressionThreshold: 5, modules: superAdmin || options.overReturn ? ["registrations", "accounts", "orders", "workshops", "attendance"] : ["registrations", "workshops"], cells: [
    { module: "registrations", dimension: "status", value: "pending_approval", count: 8 },
    { module: "registrations", dimension: "status", value: "approved", count: superAdmin ? 12 : 2 },
    { module: "workshops", dimension: "status", value: "confirmed", count: 9 },
    ...(superAdmin || options.overReturn ? [
      { module: "accounts", dimension: "status", value: "verified", count: 0 },
      { module: "orders", dimension: "status", value: "mock_settled", count: 3 },
      ...(options.attendanceDays ?? ["2027-04-07", "2027-04-08"]).map((day, index) => ({ module: "attendance", dimension: "day", value: day, count: 6 + index })),
    ] : []),
  ], ...(!options.legacyAccounts && (superAdmin || options.overReturn) ? { participantAccounts: { total: 30, verified: 26, pending: 3, finalizing: 1 } } : {}) };
  const response = await context.request.post(provider + "/__synthetic/organizer-fixture", { headers: { apikey: "sb_secret_staff_mock_only" }, data: { actorId, sessionId, roles, now, deadline, dashboard, missing: options.missing, exportFailures: options.exportFailures,
    matches: [{ actorId: participantId, name: "Synthetic مشارك", email: "synthetic@example.invalid", records: [{ module: "registrations", reference: "SYNTHETIC-REF", status: "approved" }] }],
    events: [{ id: "registrations:synthetic", module: "registrations", actorId, targetId: participantId, action: "request.approved", result: "approved", at: "2026-10-24T08:00:00.000Z", details: { previousStatus: "pending_approval", newStatus: "approved", reason: "Synthetic evidence" } }],
  } });
  expect(response.ok()).toBe(true);
  return {
    actorId,
    actions: async (): Promise<RecordedRpc[]> => (await (await context.request.post(provider + "/__synthetic/organizer-actions", { headers: { apikey: "sb_secret_staff_mock_only" }, data: { actorId } })).json()).actions,
    async updateDashboard(pendingCount: number, state: "ready" | "unavailable" | "denied" = "ready", participantAccounts = dashboard.participantAccounts) {
      const updated = await context.request.post(provider + "/__synthetic/organizer-dashboard", {
        headers: { apikey: "sb_secret_staff_mock_only" },
        data: { actorId, state, dashboard: { ...dashboard, participantAccounts, cells: dashboard.cells.map((cell) => cell.value === "pending_approval" ? { ...cell, count: pendingCount } : cell) } },
      });
      expect(updated.ok()).toBe(true);
    },
  };
}

async function accessible(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations).toEqual([]);
}

async function download(page: Page) {
  const file = page.waitForEvent("download"), response = page.waitForResponse((response) => response.url().endsWith("/api/staff-portal/organizer") && response.request().postDataJSON()?.action === "export");
  await page.getByTestId("organizer-export-download").click();
  const [artifact, receipt] = await Promise.all([file, response]);
  expect(receipt.status()).toBe(200); expect(receipt.headers()["cache-control"]).toContain("no-store"); expect(receipt.headers()["x-msrc-form-token"]).toBeTruthy();
  expect(receipt.headers()["content-type"]).toContain("text/csv"); expect(receipt.headers()["content-disposition"]).toContain("attachment;");
  const path = await artifact.path(); expect(path).toBeTruthy(); const bytes = await readFile(path!);
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); return bytes.toString("utf8");
}

for (const locale of ["en", "ar"] as const) {
  const copy = organizerCopy[locale];

  for (const [area, role] of [["people", "superAdmin"], ["participants", "registrationWorkshopAdministrator"]] as const) {
    test(`${locale} ${area} opens from the sidebar in one protected request`, async ({ page, context }) => {
      await fixture(context, [role]);
      const labels = staffCopy[locale];
      const overviewActivity = page.waitForResponse((response) => {
        const request = response.request();
        return new URL(response.url()).pathname === "/api/staff-portal" && request.method() === "POST"
          && request.postDataJSON()?.action === "activity";
      });
      await page.goto(`/${locale}/staff`);
      const overviewResponse = await overviewActivity;
      expect(overviewResponse.ok()).toBe(true);
      expect(overviewResponse.request().postDataJSON()).not.toHaveProperty("area");
      await expect(page.getByRole("button", { name: labels.signOut, exact: true })).toBeEnabled();
      await expect(page.getByTestId("organizer-statistics-module-registrations")).toBeVisible();
      const navigation = await openStaffNavigation(page, locale);

      const portalRequests: string[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.pathname === "/api/staff-portal") portalRequests.push(request.method() + url.search);
      });
      const areaRead = page.waitForResponse((response) => {
        const request = response.request();
        return new URL(response.url()).pathname === "/api/staff-portal" && request.method() === "POST"
          && request.postDataJSON()?.area === area;
      });
      await navigation.getByRole("link", { name: labels.areas[area], exact: true }).click();
      if (area === "people") {
        await expect(page.getByRole("rowheader", { name: "Synthetic Staff synthetic-staff@example.invalid" })).toBeVisible();
        await expect(page.getByRole("button", { name: labels.inviteSend, exact: true })).toBeEnabled();
      } else {
        await expect(page.getByRole("cell", { name: "••••••1234", exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: labels.search, exact: true })).toBeEnabled();
      }
      const response = await areaRead;
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("no-store");
      expect(response.request().postDataJSON()).toMatchObject({ action: "activity", area, formToken: expect.any(String) });
      expect(portalRequests).toEqual(["POST"]);
      if (area === "participants") {
        const labels = staffCopy[locale];
        await expect(page.getByRole("cell", { name: labels.participantStatuses.verified })).toBeVisible();
        await expect(page.getByRole("cell", { name: labels.participantStatuses.unverified })).toBeVisible();
        const refresh = page.getByRole("button", { name: labels.refreshParticipants });
        const reload = page.waitForResponse((candidate) => {
          const url = new URL(candidate.url());
          return url.pathname === "/api/staff-portal" && url.searchParams.get("area") === "participants";
        });
        await refresh.click();
        expect((await reload).ok()).toBe(true);
        await expect(refresh).toBeFocused();
      }
    });
  }

  test(`${locale} scoped dashboard and statistics download use the real staff endpoint`, async ({ page, context }, info) => {
    const f = await fixture(context, ["superAdmin"]); await page.goto(`/${locale}/staff`);
    const dashboard = page.getByTestId("organizer-dashboard");
    const pending = page.getByTestId("organizer-cell-registrations-status-pending_approval");
    await expect(dashboard).toBeVisible();
    await expect(page.getByText(locale === "ar" ? "٧–٨ أبريل ٢٠٢٧" : "7–8 April 2027", { exact: true })).toBeVisible();
    const priority = dashboard.getByRole("region", { name: copy.priorities, exact: true }).getByRole("link", { name: new RegExp(copy.registrationApprovals) });
    await expect(priority).toContainText(locale === "ar" ? "٨" : "8");
    await expect(priority).toHaveAttribute("href", `/${locale}/staff/registration?status=pending_approval`);
    const registrations = page.getByTestId("organizer-statistics-module-registrations");
    await expect(registrations).toBeVisible();
    await expect(pending).toBeHidden();
    await page.screenshot({ path: info.outputPath(`${locale}-organizer-overview.png`), fullPage: true });
    await registrations.press("Enter");
    await expect(pending).toBeVisible();
    await expect(pending).toHaveText(locale === "ar" ? "٨" : "8");
    const accounts = page.getByTestId("organizer-card-accounts");
    await expect(accounts.getByRole("heading", { name: copy.modules.accounts })).toBeVisible();
    await expect(accounts.getByRole("link", { name: copy.openAccounts })).toHaveAttribute("href", `/${locale}/staff/participants`);
    await expect(accounts.getByText(copy.accountVerified, { exact: true })).toBeVisible();
    await expect(accounts.getByText(copy.accountPending, { exact: true })).toBeVisible();
    await expect(accounts.getByText(copy.editionVerifiedAccounts, { exact: true })).toBeVisible();
    await expect(accounts.getByTestId("organizer-account-total")).toHaveText(locale === "ar" ? "٣٠" : "30");
    await expect(accounts.getByTestId("organizer-account-verified")).toHaveText(locale === "ar" ? "٢٦" : "26");
    await expect(accounts.getByTestId("organizer-account-pending")).toHaveText(locale === "ar" ? "٣" : "3");
    await expect(accounts.getByTestId("organizer-account-edition-linked")).toHaveText(locale === "ar" ? "٠" : "0");
    await expect(accounts.getByText(copy.accountFinalizing.replace("{count}", locale === "ar" ? "١" : "1"))).toBeVisible();
    await page.getByTestId("organizer-statistics-module-attendance").click();
    await expect(page.getByTestId("organizer-cell-attendance-day-2027-04-07")).toHaveText(locale === "ar" ? "٦" : "6");
    await expect(page.getByTestId("organizer-cell-attendance-day-2027-04-08")).toHaveText(locale === "ar" ? "٧" : "7");
    await expect(dashboard.getByText(locale === "ar" ? "٧ أبريل ٢٠٢٧" : "7 April 2027", { exact: true })).toBeVisible();
    await expect(page.getByText(copy.mock, { exact: true })).toBeVisible();
    await expect(page.getByTestId("organizer-attendance-date-mismatch")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    const csv = await download(page); expect(csv).toContain('"module","dimension","value","count"'); expect(csv).toContain('"registrations","status","pending_approval","8"');
    expect(csv).toContain('"accounts","status","verified","0"');
    expect(csv.split("\r\n").filter((line) => line.startsWith('"accounts",'))).toEqual(['"accounts","status","verified","0"']);
    expect((await f.actions()).some((action) => action.name === "msrc_staff_dashboard_export" && action.export_kind === "aggregate")).toBe(true);
    const statistics = page.getByRole("region", { name: copy.title, exact: true });
    const refresh = statistics.getByRole("button", { name: copy.refresh, exact: true });
    await f.updateDashboard(11, "ready", { total: 31, verified: 28, pending: 3, finalizing: 0 });
    await refresh.press("Enter");
    await expect.poll(async () => (await f.actions()).filter((action) => action.name === "msrc_staff_dashboard").length).toBe(2);
    await expect(statistics.getByRole("status")).toHaveText(copy.refreshed);
    await expect(page.getByTestId("organizer-last-refreshed")).toBeVisible();
    await expect(pending).toHaveText(locale === "ar" ? "١١" : "11");
    await expect(accounts.getByTestId("organizer-account-total")).toHaveText(locale === "ar" ? "٣١" : "31");
    await expect(accounts.getByTestId("organizer-account-verified")).toHaveText(locale === "ar" ? "٢٨" : "28");
    await expect(refresh).toBeFocused();
    expect(await download(page)).toContain('"registrations","status","pending_approval","11"');
    await accessible(page); await page.screenshot({ path: info.outputPath(`${locale}-organizer-dashboard.png`), fullPage: true });
  });

  test(`${locale} legacy reporting displays the edition account count with an unavailable platform total`, async ({ page, context }) => {
    await fixture(context, ["superAdmin"], { legacyAccounts: true });
    await page.goto(`/${locale}/staff`);
    const accounts = page.getByTestId("organizer-card-accounts");
    await expect(accounts.getByText(copy.accountReportingUnavailable)).toBeVisible();
    await expect(accounts.getByTestId("organizer-account-edition-linked")).toHaveText(locale === "ar" ? "٠" : "0");
    await expect(accounts.getByTestId("organizer-account-total")).toHaveText(copy.countUnavailable);
    await expect(accounts.getByTestId("organizer-account-pending")).toHaveText(copy.countUnavailable);
  });

  test(`${locale} dashboard flags legacy attendance dates`, async ({ page, context }) => {
    await fixture(context, ["superAdmin"], { attendanceDays: ["2027-01-27", "2027-01-28"] });
    await page.goto(`/${locale}/staff`);
    const dashboard = page.getByTestId("organizer-dashboard");
    await expect(dashboard.getByTestId("organizer-attendance-date-mismatch")).toBeVisible();
    await expect(dashboard.getByText(copy.attendanceReportNote, { exact: true })).toBeVisible();
    await expect(dashboard.getByTestId("organizer-cell-attendance-day-2027-01-27")).toHaveCount(0);
    await expect(dashboard.getByTestId("organizer-cell-attendance-day-2027-01-28")).toHaveCount(0);
    await expect(dashboard.getByTestId("organizer-cell-attendance-day-2027-04-07")).toHaveCount(0);
    await expect(dashboard.getByTestId("organizer-cell-attendance-day-2027-04-08")).toHaveCount(0);
  });

  test(`${locale} dashboard refreshes after returning and while visible, then handles failures`, async ({ page, context }) => {
    const f = await fixture(context, ["superAdmin"]);
    await page.clock.install();
    await page.goto(`/${locale}/staff`);
    const dashboard = page.getByTestId("organizer-dashboard");
    const pending = dashboard.getByTestId("organizer-cell-registrations-status-pending_approval");
    const statistics = dashboard.getByRole("region", { name: copy.title, exact: true });
    const refresh = statistics.getByRole("button", { name: copy.refresh, exact: true });
    const dashboardReads = async () => (await f.actions()).filter((action) => action.name === "msrc_staff_dashboard").length;
    const setVisibility = (state: "hidden" | "visible") => page.evaluate((visibility) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: visibility });
      Object.defineProperty(document, "hidden", { configurable: true, value: visibility === "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
    await page.getByTestId("organizer-statistics-module-registrations").click();
    await expect(pending).toHaveText(locale === "ar" ? "٨" : "8");
    await expect.poll(dashboardReads).toBe(1);
    await setVisibility("hidden");
    await f.updateDashboard(14);
    await page.clock.fastForward(5_000);
    expect(await dashboardReads()).toBe(1);
    await setVisibility("visible");
    await expect(pending).toHaveText(locale === "ar" ? "١٤" : "14");
    await expect.poll(dashboardReads).toBe(2);
    await f.updateDashboard(16);
    await page.clock.fastForward(61_000);
    await expect(pending).toHaveText(locale === "ar" ? "١٦" : "16");
    await expect.poll(dashboardReads).toBe(3);

    const timestamp = dashboard.getByTestId("organizer-last-refreshed").locator("time");
    const lastSuccess = (await timestamp.getAttribute("datetime"))!;
    const stalled = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route("**/api/staff-portal/organizer", async (route) => {
      stalled.resolve();
      await release.promise;
      await route.abort().catch(() => {});
    }, { times: 1 });
    try {
      await refresh.click();
      await stalled.promise;
      await expect(refresh).toHaveAttribute("aria-disabled", "true");
      await page.clock.fastForward(20_001);
      await expect(statistics.getByRole("alert")).toContainText(copy.stale);
      await expect(pending).toHaveText(locale === "ar" ? "١٦" : "16");
      await expect(timestamp).toHaveAttribute("datetime", lastSuccess);
      await expect(refresh).toBeEnabled();
    } finally {
      release.resolve();
    }

    await f.updateDashboard(18);
    await page.evaluate(() => { window.dispatchEvent(new Event("online")); });
    await expect(pending).toHaveText(locale === "ar" ? "١٨" : "18");
    await expect(statistics.getByRole("alert")).toHaveCount(0);
    await expect(timestamp).not.toHaveAttribute("datetime", lastSuccess);
    await expect.poll(dashboardReads).toBe(4);

    await f.updateDashboard(20, "unavailable");
    await refresh.click();
    await expect(statistics.getByRole("alert")).toContainText(copy.stale);
    await expect(pending).toHaveText(locale === "ar" ? "١٨" : "18");
    await expect(page.getByTestId("organizer-last-refreshed")).toBeVisible();
    await f.updateDashboard(20, "denied");
    await refresh.click();
    await expect(statistics.getByRole("alert")).toHaveText(copy.denied);
    await expect(pending).toHaveCount(0);
    await expect(page.getByTestId("organizer-last-refreshed")).toHaveCount(0);
    await expect(page.getByTestId("organizer-find-query")).toHaveCount(0);
    await expect(page.getByTestId("organizer-export-download")).toHaveCount(0);
  });

  test(`${locale} exact participant lookup and personal CSV preserve Arabic and neutralize formulas`, async ({ page, context }) => {
    const f = await fixture(context, ["superAdmin"]); await page.goto(`/${locale}/staff`);
    await page.getByTestId("organizer-find-query").fill("synthetic@example.invalid"); await page.getByTestId("organizer-find-submit").click();
    await expect(page.getByText("Synthetic مشارك", { exact: true })).toBeVisible(); await expect(page.getByText("SYNTHETIC-REF", { exact: true })).toBeVisible();
    expect((await f.actions()).find((action) => action.name === "msrc_staff_dashboard_find")?.query).toBe("synthetic@example.invalid");
    await page.getByTestId("organizer-find-query").fill("SYNTHETIC-REF"); await page.getByTestId("organizer-find-submit").click();
    await expect.poll(async () => (await f.actions()).filter((action) => action.name === "msrc_staff_dashboard_find").length).toBe(2);
    await page.getByTestId("organizer-export-module").selectOption("registrations"); await page.getByTestId("organizer-export-kind").selectOption("personal"); await page.getByTestId("organizer-export-status").fill("approved");
    const csv = await download(page); expect(csv).toContain('"\'=Synthetic مشارك"'); expect(csv).toContain("synthetic@example.invalid");
    expect((await f.actions()).find((action) => action.name === "msrc_staff_dashboard_export")).toMatchObject({ module_filter: "registrations", export_kind: "personal", status_filter: "approved" });
    await page.getByTestId("organizer-export-kind").selectOption("operational"); expect(await download(page)).toContain('"\'=Synthetic"');
    // A previously entered operational state cannot silently narrow final statistics.
    await page.getByTestId("organizer-export-kind").selectOption("aggregate"); await page.getByTestId("organizer-export-module").selectOption("all");
    await expect(page.getByTestId("organizer-export-status")).toHaveCount(0); await download(page);
    expect((await f.actions()).findLast((action) => action.name === "msrc_staff_dashboard_export")).toMatchObject({ module_filter: "all", export_kind: "aggregate", status_filter: "all" });
    await accessible(page);
  });

  test(`${locale} failed export shows feedback and an explicit new download succeeds`, async ({ page, context }) => {
    const f = await fixture(context, ["superAdmin"], { exportFailures: 1 }); await page.goto(`/${locale}/staff`);
    await expect(page.getByTestId("organizer-export-download")).toBeEnabled();
    const downloads: string[] = []; page.on("download", (artifact) => downloads.push(artifact.suggestedFilename()));
    const failed = page.waitForResponse((response) => response.url().endsWith("/api/staff-portal/organizer") && response.request().postDataJSON()?.action === "export");
    await page.getByTestId("organizer-export-download").click(); expect((await failed).status()).toBe(503);
    await expect(page.locator("[role=alert]:not(#__next-route-announcer__)")).toHaveText(copy.unavailable); await expect(page.getByTestId("organizer-export-download")).toBeEnabled(); expect(downloads).toEqual([]);
    await download(page); await expect(page.locator("[role=alert]:not(#__next-route-announcer__)")).toHaveCount(0); expect(downloads).toEqual(["msrc-all-aggregate.csv"]);
    expect((await f.actions()).filter((action) => action.name === "msrc_staff_dashboard_export")).toHaveLength(2); await accessible(page);
  });

  test(`${locale} operational role sees suppressed partitions and cannot request personal lookup, audit or export`, async ({ page, context }) => {
    const f = await fixture(context, ["registrationWorkshopAdministrator"], { overReturn: true });
    const dashboardResponse = page.waitForResponse((response) => response.url().endsWith("/api/staff-portal/organizer") && response.request().postDataJSON()?.action === "dashboard");
    await page.goto(`/${locale}/staff`);
    const result = (await (await dashboardResponse).json()).dashboard as OrganizerDashboardData;
    expect(result.modules).not.toContain("accounts");
    expect(result.cells.some((cell) => cell.module === "accounts")).toBe(false);
    expect(result.participantAccounts).toBeUndefined();
    await page.getByTestId("organizer-statistics-module-registrations").click();
    await page.getByTestId("organizer-statistics-module-workshops").click();
    await expect(page.getByTestId("organizer-cell-registrations-status-pending_approval")).toContainText("—"); await expect(page.getByTestId("organizer-cell-registrations-status-approved")).toContainText("—");
    await expect(page.getByTestId("organizer-cell-workshops-status-confirmed")).toContainText(locale === "ar" ? "٩" : "9");
    await expect(page.getByTestId("organizer-card-accounts")).toHaveCount(0);
    await expect(page.getByTestId("organizer-find-query")).toHaveCount(0);
    await expect(page.getByTestId("organizer-export-kind").locator('option[value="personal"]')).toHaveCount(0); await expect(page.getByText(copy.suppression, { exact: true })).toBeVisible();
    const directory = page.locator(".staff-directory");
    await expect(directory.getByRole("link", { name: staffCopy[locale].areas.workshops, exact: true })).toBeVisible();
    await expect(directory.getByRole("link", { name: staffCopy[locale].areas.audit, exact: true })).toHaveCount(0);
    const session = await context.request.get(origin + "/api/staff-portal"), token = (await session.json()).formToken;
    for (const data of [{ action: "find", query: "synthetic@example.invalid" }, { action: "audit" }, { action: "export", module: "registrations", kind: "personal" }]) {
      const response = await context.request.post(origin + "/api/staff-portal/organizer", { headers: { origin }, data: { ...data, formToken: token } }); expect(response.status()).toBe(403); expect(await response.json()).toMatchObject({ state: "denied" });
    }
    expect((await f.actions()).some((action) => ["msrc_staff_dashboard_find", "msrc_staff_dashboard_audit", "msrc_staff_dashboard_export"].includes(action.name))).toBe(false);
    await page.getByTestId("organizer-export-kind").selectOption("operational");
    const csv = await download(page); expect(csv).toContain('"\'=Synthetic"'); expect(csv).not.toContain("synthetic@example.invalid"); await accessible(page);
  });

  test(`${locale} Super Admin audit filters reach the unified read-only endpoint`, async ({ page, context }, info) => {
    const f = await fixture(context, ["superAdmin"]); await page.goto(`/${locale}/staff/audit`);
    await page.getByTestId("organizer-audit-module").selectOption("registrations"); await page.getByTestId("organizer-audit-actor").fill(f.actorId); await page.getByTestId("organizer-audit-event").fill("request.approved");
    await page.getByTestId("organizer-audit-from").fill("2026-10-23"); await page.getByTestId("organizer-audit-to").fill("2026-10-24"); await page.getByTestId("organizer-audit-filter").click();
    await expect.poll(async () => (await f.actions()).findLast((action) => action.name === "msrc_staff_dashboard_audit")?.action_filter).toBe("request.approved");
    expect((await f.actions()).findLast((action) => action.name === "msrc_staff_dashboard_audit")).toMatchObject({ module_filter: "registrations", actor_filter: f.actorId, from_at: "2026-10-22T21:00:00.000Z", to_at: "2026-10-24T21:00:00.000Z" });
    await expect(page.getByText(participantId, { exact: true })).toBeVisible(); await accessible(page); await page.screenshot({ path: info.outputPath(`${locale}-organizer-audit.png`), fullPage: true });
  });

  test(`${locale} missing organizer migration preserves the private staff session`, async ({ page, context }) => {
    await fixture(context, ["superAdmin"], { missing: true }); const before = (await context.cookies()).find((cookie) => cookie.name === "msrc-staff-test")?.value;
    await page.goto(`/${locale}/staff`);
    await expect(page.getByText(copy.missing, { exact: true })).toBeVisible();
    expect((await context.cookies()).find((cookie) => cookie.name === "msrc-staff-test")?.value).toBe(before);
    const index = page.getByRole("navigation", { name: copy.onDashboard, exact: true });
    await expect(index.getByRole("link", { name: copy.export, exact: true })).toHaveCount(0);
    await index.getByRole("link", { name: copy.areas, exact: true }).press("Enter");
    await expect(page.locator("#organizer-work-areas")).toBeFocused();
    const directory = page.locator(".staff-directory");
    await expect(directory.getByRole("link", { name: staffCopy[locale].areas.registration, exact: true })).toBeVisible();
    await accessible(page);
  });
}
