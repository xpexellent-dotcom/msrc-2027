import { expect, test } from "@playwright/test";

for (const locale of ["en", "ar"] as const) {
  test(`${locale} MSRC Spark keeps the existing hackathon links on Home and Participate`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const href = `/${locale}/hackathon`;
    await page.goto(`/${locale}`);
    await expect(page.locator(`.pathway-action[href="${href}"]`)).toHaveAccessibleName("MSRC Spark™");
    await page.goto(`/${locale}/participate`);
    const path = page.locator(`.participation-path-link[href="${href}"]`);
    await expect(path.locator("h2")).toHaveText("MSRC Spark™");
    await expect(path).toContainText(locale === "en" ? "medical hackathon" : "الهاكاثون الطبي");
    await path.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page).toHaveTitle(/MSRC Spark™/);
  });

  test(`${locale} hackathon working overview keeps pending logistics and entry closed`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${locale}/hackathon`);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    const heading = page.getByRole("heading", { level: 1, name: "MSRC Spark™", exact: true });
    await expect(heading).toBeVisible();
    await expect(heading.locator("bdi")).toHaveAttribute("dir", "ltr");
    await expect(page.locator(".hackathon-hero-label")).toContainText(locale === "en" ? "MEDICAL HACKATHON" : "الهاكاثون الطبي");
    await expect(page.getByRole("link", { name: locale === "en" ? "Enter MSRC Spark" : "شارك في MSRC Spark", exact: true })).toHaveAttribute("href", "#journey-availability");
    await expect(page.locator(".participation-track h3")).toHaveText(locale === "en" ? ["Evidence to Impact", "Research Reimagined"] : ["من الدليل إلى الأثر", "البحث برؤية جديدة"]);
    for (const title of await page.locator(".participation-track h3").all()) {
      await expect(title).toHaveAttribute("lang", locale); await expect(title).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    }
    await expect(page.getByTestId("journey-closed")).toContainText(locale === "en" ? "to be confirmed" : "بانتظار التأكيد");
    await expect(page.locator(".participation-good-to-know")).toContainText(locale === "en" ? "Hackathon entry is free" : "المشاركة في الهاكاثون مجانية");
    await expect(page.locator(".participation-good-to-know")).toContainText(locale === "en" ? "does not grant conference admission" : "لا يمنح دخول المؤتمر");
    await expect(page.locator(".participation-benefits")).toContainText(locale === "en" ? "two independent blinded reviews" : "مراجعتان مستقلتان دون كشف الهوية");
    await expect(page.locator("main form, main input, main textarea")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
}
