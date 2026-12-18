import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// DSN-01/02, ACC-01, LOC-01/03, MED-01/04: the local visual demo must
// retain native navigation and honest pending names without photographic roster stand-ins.
for (const locale of ["en", "ar"] as const) {
  const nextName = locale === "ar" ? "التالي" : "Next";
  const previousName = locale === "ar" ? "السابق" : "Previous";

  for (const route of ["speakers"] as const) {
    test(`${locale} ${route} rail supports keyboard controls and native scrolling`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/${locale}/${route}`);
      const gallery = page.locator(".speaker-page-preview");
      const track = gallery.getByRole("region");
      const next = gallery.getByRole("button", { name: nextName, exact: true });
      const previous = gallery.getByRole("button", { name: previousName, exact: true });
      await expect(track).toHaveAttribute("tabindex", "0");
      await expect(track).toHaveAttribute("aria-label", /.+/);
      await expect(previous).toBeDisabled();
      await expect(next).toBeEnabled();
      expect(await track.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);

      await next.focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => track.evaluate((element) => Math.abs(element.scrollLeft))).toBeGreaterThan(20);
      expect(await track.evaluate((element) => Math.sign(element.scrollLeft))).toBe(locale === "ar" ? -1 : 1);
      await expect(previous).toBeEnabled();

      await previous.focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => track.evaluate((element) => Math.abs(element.scrollLeft))).toBeLessThan(2);
      await expect(previous).toBeDisabled();

      // Focusable overflow regions remain scrollable with the browser's own keys.
      await track.focus();
      await page.keyboard.press(locale === "ar" ? "ArrowLeft" : "ArrowRight");
      await expect.poll(() => track.evaluate((element) => Math.abs(element.scrollLeft))).toBeGreaterThan(2);
      await expect(track).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      if (route === "speakers") {
        await expect(page.getByTestId("speakers-empty")).toBeVisible();
        await expect(gallery.locator(".portrait-placeholder")).toHaveCount(4);
        await expect(gallery.locator("img, .portrait-provenance, .demo-chip")).toHaveCount(0);
        await expect(gallery.locator(".speaker-preview-content h3")).toHaveText(Array(4).fill(locale === "ar" ? "سيُعلن المتحدث لاحقًا" : "Speaker to be announced"));
      }
    });
  }

  test(`${locale} media archive keeps native vertical navigation through previous editions`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${locale}/media`);
    const firstEdition = page.locator('.conference-media-edition[data-edition="2026"]');
    const lastEdition = page.locator('.conference-media-edition[data-edition="2023"]');
    await firstEdition.getByRole("heading", { level: 2 }).scrollIntoViewIfNeeded();
    const start = await page.evaluate(() => window.scrollY);
    await page.keyboard.press("PageDown");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(start + 100);
    // A slow runner can drop a key press that lands while the PageDown scroll settles, so the
    // native End/Home keys are retried until the page reaches its end; the assertions are unchanged.
    await expect(async () => {
      await page.keyboard.press("End");
      expect(await page.evaluate(() => Math.abs(window.scrollY + window.innerHeight - document.documentElement.scrollHeight))).toBeLessThan(2);
    }).toPass({ timeout: 10_000 });
    expect(await lastEdition.evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
    await expect(async () => {
      await page.keyboard.press("Home");
      expect(await page.evaluate(() => window.scrollY)).toBeLessThan(2);
    }).toPass({ timeout: 10_000 });
    await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test(`${locale} homepage omits sponsor sections and offers a concise speakers overview`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${locale}`);
    await expect(page.locator("main .sponsor-belt")).toHaveCount(0);
    await expect(page.locator("main .brand-marquee, main .sponsor-tiers")).toHaveCount(0);
    const speakers = page.locator("#speakers");
    await expect(speakers.getByRole("link")).toHaveAttribute("href", `/${locale}/speakers`);
    await expect(speakers.locator(".home-speaker-portrait .portrait-placeholder")).toHaveAttribute("aria-hidden", "true");
    await expect(speakers.locator("img, .rail-track, .demo-chip, .portrait-provenance")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  for (const route of ["team", "sponsors"] as const) {
    test(`${locale} ${route} is accessible`, async ({ page }, testInfo) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const response = await page.goto(`/${locale}/${route}`);
      expect(response?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://www.msrc2027.com/${locale}/${route}`);
      await expect(page.locator(`link[rel="alternate"][hreflang="${locale === "ar" ? "en" : "ar"}"]`)).toHaveAttribute("href", `https://www.msrc2027.com/${locale === "ar" ? "en" : "ar"}/${route}`);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      const main = page.getByRole("main");
      await expect(main.locator("form, input, select, textarea")).toHaveCount(0);
      if (route === "team") {
        await page.evaluate(() => document.fonts.ready);
        // ORG-050: two conference leaders, then one row per committee lead (9 scientific, 10 organization).
        await expect(main.locator(".team-leader")).toHaveCount(2);
        await expect(main.locator(".team-committee--scientific .team-row")).toHaveCount(9);
        await expect(main.locator(".team-committee--organization .team-row")).toHaveCount(10);
        await expect(main.locator(".team-photo img")).toHaveCount(18);
        for (const image of await main.locator(".team-photo img").all()) await expect(image).toHaveAttribute("alt", "");
        await expect(main.locator(".team-leader--scientific")).toContainText(locale === "ar" ? "عبدالرحمن إسماعيل مقبول" : "Abdulrahman Ismail Maqbool");
        await expect(main.locator(".team-leader--organization")).toContainText(locale === "ar" ? "فاطمة سالم الفرحة" : "Fatima Salem Alfrhah");
        for (const link of await main.locator(".team-profile").all()) {
          await expect(link).toHaveAttribute("href", /^https:\/\/www\.linkedin\.com\/in\/[a-z0-9-]+$/);
          await expect(link).toHaveAttribute("rel", "noopener noreferrer");
        }
        // Photos open the same profile for pointer users only; the text link is the single keyboard stop.
        await expect(main.locator("a.team-photo--linked")).toHaveCount(await main.locator(".team-profile").count());
        for (const photo of await main.locator("a.team-photo--linked").all()) await expect(photo).toHaveAttribute("tabindex", "-1");
        await expect(main.locator('.people-next a')).toHaveAttribute("href", `/${locale}/participate`);
        // ORG-101: university, faculty, club, then the existing student directory.
        await expect(main.locator(".experience-intro--team .premium-hero-image img")).toHaveCount(1);
        const ar = locale === "ar";
        await expect(main.locator(".team-president h2, .team-chairs h3, #team-club h2, #team-club dd, #team-leaders h2")).toHaveText(ar
          ? ["د. طريف بن يوسف الأعمى", "د. وليد الغامدي", "د. سلطان حسن العمري", "نادي مبادئ البحث العلمي", "د. عماد خوجة", "فهد الغامدي وأرين يوسف", "قيادة المؤتمر"]
          : ["Dr. Tareef Alaama", "Dr. Waleed Alghamdi", "Dr. Sultan Hassan Alamri", "Research Principles Club", "Dr. Emad Khoja", "Fahad Alghamdi and Areen Youssef", "Conference leaders"]);
        const viceChair = main.locator(".team-chairs li").last();
        await expect(viceChair.locator("h3 + p")).toHaveText(ar
          ? "وكيل الكلية للدراسات العليا والبحث العلمي"
          : "Vice Dean of the College for Graduate Studies and Scientific Research");
        await expect(viceChair.locator("img")).toHaveAttribute("src", /sultan-hassan-alamri-v2\.png/);
        const chairFrames = main.locator(".team-chairs .team-faculty-portrait");
        await expect(chairFrames).toHaveCount(2);
        const [chair, vice] = await chairFrames.evaluateAll(frames =>
          frames.map(frame => ({ width: frame.clientWidth, height: frame.clientHeight })));
        expect(chair).toEqual(vice);
        expect(chair.width).toBe(chair.height);
        expect(chair.width).toBeLessThanOrEqual(page.viewportSize()!.width <= 640 ? 56 : 76);
        for (const frame of await chairFrames.all()) {
          await expect(frame).toHaveCSS("border-radius", "50%");
          await expect(frame).toHaveCSS("overflow", "clip");
          const portrait = frame.locator("img");
          await expect(portrait).toHaveCSS("object-fit", "cover");
          await expect(portrait).toHaveCSS("clip-path", "none");
          await expect(portrait).toHaveCSS("mask-image", "none");
          const bounds = await portrait.boundingBox();
          expect(bounds!.width).toBeCloseTo(bounds!.height, 1);
        }
        await expect(main.locator(".team-president p")).toHaveText(ar ? "رئيس جامعة الملك عبدالعزيز" : "President of King Abdulaziz University");
        await expect(main.locator(".team-chair-role")).toHaveText(ar ? ["رئيس المؤتمر", "نائب رئيس المؤتمر"] : ["Conference Chair", "Conference Vice Chair"]);
        await expect(main.locator("#team-club a")).toHaveAttribute("href", "https://x.com/Research__PC");
        await expect(main.locator("#team-club")).toContainText(ar ? "المدرسة البحثية الصيفية" : "Research Summer School");
        await expect(main.locator("#team-club")).toContainText(ar ? "نادي المجلة العلمية" : "Journal Club");
        const clubPhoto = main.locator("#team-club figure");
        await expect(clubPhoto.locator("img")).toHaveAttribute("src", /research-summer-school-2026-v1\.jpg/);
        await expect(clubPhoto.locator("figcaption")).toContainText(ar ? "المدرسة البحثية الصيفية لعام ٢٠٢٦" : "2026 Research Summer School");
        for (const id of ["team-club", "team-directory", "team-scientific", "team-organization"]) {
          await main.locator(`a[href="#${id}"]`).click();
          await expect(main.locator(`#${id}`)).toBeFocused();
        }
        const images = main.locator(".team-faculty-portrait img, #team-club img");
        await expect(images).toHaveCount(5);
        const president = await main.locator(".team-president .team-faculty-portrait").boundingBox();
        expect(president!.width).toBeCloseTo(president!.height, 0);
        for (const image of await images.all()) {
          await image.scrollIntoViewIfNeeded();
          await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
        }
        expect(await chairFrames.evaluateAll(frames => frames.map(frame => frame.scrollTop))).toEqual([0, 0]);
        const group = await clubPhoto.locator("img").boundingBox();
        expect(group!.width / group!.height).toBeCloseTo(2048 / 1365, 2);
        // Leads with a photo come first; the rest follow (owner request).
        for (const committee of ["scientific", "organization"]) {
          const hasPhoto = await main.locator(`.team-committee--${committee} .team-row`).evaluateAll((rows) => rows.map((row) => !!row.querySelector(".team-row-lead > .team-person:first-child .team-photo img")));
          expect(hasPhoto).toEqual([...hasPhoto].sort((a, b) => Number(b) - Number(a)));
        }
        await expect(main.locator(".team-row", { hasText: locale === "ar" ? "هنادي" : "Hanadi Orayf" }).locator(".team-members li")).toHaveCount(3);
      } else {
        const tiers = page.getByTestId("sponsor-tiers");
        await expect(tiers.locator(".sponsor-tier")).toHaveCount(3);
        await expect(tiers.locator(".sponsor-brand-word")).toHaveText(Array(6).fill("Brand"));
        await expect(tiers.locator("img, a")).toHaveCount(0);
        const action = main.getByRole("link", { name: locale === "ar" ? "كن راعيًا للمؤتمر" : "Become a sponsor" });
        await expect(action).toHaveAttribute("href", `/${locale}/contact`);
        const actionBox = (await action.boundingBox())!;
        const introBox = (await main.locator(".people-page-intro").boundingBox())!;
        expect(actionBox.height).toBeGreaterThanOrEqual(44);
        expect(actionBox.height).toBeLessThan(90);
        expect(actionBox.y + actionBox.height).toBeLessThanOrEqual(introBox.y + introBox.height);
      }
      await expect(main.locator(".people-demo-notice, .sponsor-demo-notice, .team-portrait-label")).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready);
      const accessibility = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      await testInfo.attach(`${locale}-${route}-accessibility`, { body: JSON.stringify({ violations: accessibility.violations, needsManualReview: accessibility.incomplete }, null, 2), contentType: "application/json" });
      expect(accessibility.violations, JSON.stringify(accessibility.violations, null, 2)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });
  }
}
