import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const locale of ["en", "ar"] as const) {
  const arabic = locale === "ar";
  const path = `/${locale}/awards`;
  const title = arabic ? "جوائز MSRC" : "MSRC Awards";
  const other = arabic ? "en" : "ar";

  test(`${locale} Participate opens the awards information page with localized links and no entry form`, async ({ page, isMobile }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${locale}/participate`);
    await expect(page.locator(".axiom-header")).toHaveAttribute("data-header-ready", "true");
    await expect(page.locator(`.participation-path-link[href="${path}"] h2`)).toHaveText(title);
    const menu = page.locator(isMobile ? ".mobile-nav-children" : ".header-dropdown");
    await page.locator(isMobile ? ".menu-toggle" : ".header-dropdown-toggle").click();
    await expect(menu.getByRole("link", { name: "MSRC Spark™" })).toHaveAttribute("href", `/${locale}/hackathon`);
    await menu.getByRole("link", { name: title }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page).toHaveTitle(`${title} | MSRC 2027`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(page.locator(".awards-intro p")).toContainText(arabic ? "إسهاماتهم" : "contributions");
    await expect(page.locator(".awards-details p")).toContainText(arabic ? "سنعلن هنا فئات الجوائز وشروط الترشّح" : "We’ll announce the award categories and eligibility");
    await expect(page.locator("main form, main input, main a[href*='/entries']")).toHaveCount(0);
    await expect(page.locator(".awards-details a")).toHaveAttribute("href", `/${locale}/contact`);
    await expect(page.locator("main figcaption")).toContainText(arabic ? "٢٠٢٦" : "2026");
    await expect(page.locator("main figure img")).toHaveJSProperty("complete", true);
    expect(await page.locator("main figure img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator(".footer-directory a[href$='/awards']")).toHaveAttribute("href", path);
    await expect(page.locator(".footer-directory a[href$='/hackathon']")).toContainText("MSRC Spark™");
    await expect(page.locator(".brand-word sup")).toHaveText(["©", "©"]);
    await expect(page.locator(".footer-copyright")).toContainText("MSRC’27 ©");
    await expect(page.locator("link[rel=canonical]")).toHaveAttribute("href", `https://www.msrc2027.com${path}`);
    await expect(page.locator("html")).toHaveAttribute("dir", arabic ? "rtl" : "ltr");
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations, JSON.stringify(axe.violations)).toEqual([]);
    await page.locator(".language-switch:visible").click();
    await expect(page).toHaveURL(new RegExp(`/${other}/awards$`));
    await page.locator("main figcaption a").click();
    await expect(page).toHaveURL(new RegExp(`/${other}/media#media-edition-2026$`));
    await expect(page.locator("#media-edition-2026")).toBeInViewport();
  });

  test(`${locale} awards and the marked wordmark fit narrow screens and enlarged text`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 280, height: 800 });
    await page.goto(path);
    await expect(page.locator(".axiom-header")).toHaveAttribute("data-header-ready", "true");
    await page.evaluate(() => document.fonts.ready);
    const brand = await page.locator(".wordmark").boundingBox();
    const menu = await page.locator(".menu-toggle").boundingBox();
    expect(Math.abs(brand!.y - menu!.y)).toBeLessThan(5);
    for (const [width, percent] of [[280, 100], [280, 200], [810, 100], [810, 200]]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(size => { document.documentElement.style.fontSize = size + "%"; }, percent);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      // The acronym and the award name may stack but should each fit one line.
      const lines = await page.locator("h1").evaluate(heading => {
        const name = getComputedStyle(heading.querySelector("span, bdi")!);
        const gap = name.display === "block" ? parseFloat(name.marginBlockStart) : 0;
        return (heading.getBoundingClientRect().height - gap) / parseFloat(getComputedStyle(heading).lineHeight);
      });
      expect(lines).toBeLessThan(2.1);
      await expect(page.locator(".footer-copyright")).toBeVisible();
    }
  });
}
