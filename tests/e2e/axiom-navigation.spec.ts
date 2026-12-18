import { expect, test, type Page, type Request } from "@playwright/test";

// DSN-01/02, ACC-01, LOC-01/03: the expressive header keeps native access.
async function settle(page: Page) {
  await page.evaluate(async () => { await document.fonts.ready; });
  await expect(page.locator(".axiom-header")).toHaveAttribute("data-header-ready", "true");
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale} desktop navigation prefetches visible links and waits for the participation submenu to open`, async ({ page, isMobile }) => {
    test.skip(isMobile, "The desktop submenu remains mounted while closed.");
    await page.setViewportSize({ width: 1440, height: 900 });
    const prefetched: string[] = [];
    const isPrefetch = (request: Request) => {
      const headers = request.headers();
      return "next-router-prefetch" in headers || "next-router-segment-prefetch" in headers;
    };
    page.on("request", request => {
      if (isPrefetch(request)) prefetched.push(new URL(request.url()).pathname);
    });
    const visiblePrefetch = page.waitForRequest(request => isPrefetch(request) && new URL(request.url()).pathname === `/${locale}/sponsors`);
    await page.goto(`/${locale}/team`);
    await settle(page);
    await visiblePrefetch;
    const toggle = page.locator(`[data-dropdown-toggle="/${locale}/participate"]`);
    const child = `/${locale}/3mt`;
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(prefetched).not.toContain(child);

    const childPrefetch = page.waitForRequest(request => isPrefetch(request) && new URL(request.url()).pathname === child);
    await toggle.press("Space");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await childPrefetch;
  });

  test(`${locale} desktop header splits on scroll and restores the tone-aware bar on keyboard focus`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Fine-pointer desktop behavior.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${locale}`);
    await settle(page);
    const header = page.locator(".axiom-header");
    const logo = header.locator(".wordmark");
    const reserve = header.locator(".header-primary-action");
    const initial = await logo.boundingBox();
    const initialReserve = await reserve.boundingBox();
    await expect(header).toHaveAttribute("data-header-tone", "dark");
    await page.locator("#participate").evaluate(element => window.scrollTo({ top: element.getBoundingClientRect().top + scrollY + 100, behavior: "instant" }));
    await expect(header).toHaveAttribute("data-header-tone", "light");
    await expect(header).toHaveAttribute("data-compact", "true");
    await expect(header.locator(".header-middle")).toHaveCSS("opacity", "0");
    await expect(header.locator(".site-header-inner")).toHaveCSS("pointer-events", "none");
    const inlineDirection = locale === "en" ? 1 : -1;
    await expect.poll(async () => (initial!.x - (await logo.boundingBox())!.x) * inlineDirection).toBeGreaterThan(70);
    await expect.poll(async () => ((await reserve.boundingBox())!.x - initialReserve!.x) * inlineDirection).toBeGreaterThan(70);
    await page.mouse.move(720, 40);
    await expect(header).toHaveAttribute("data-compact", "true");
    await reserve.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(reserve).toBeFocused();
    await logo.focus();
    await page.keyboard.press("Tab");
    await expect(header.locator(`.desktop-nav a[href="/${locale}/participate"]`)).toBeFocused();
    await expect(header).not.toHaveAttribute("data-compact");
    await expect(header.locator(".header-middle")).toHaveCSS("opacity", "1");
    expect(Math.abs((await logo.boundingBox())!.x - initial!.x)).toBeLessThan(1);
    await page.locator("#legacy").evaluate(element => window.scrollTo({ top: element.getBoundingClientRect().top + scrollY + 100, behavior: "instant" }));
    await expect(header).toHaveAttribute("data-header-tone", "dark");
  });

  test(`${locale} interior navigation splits on downward scroll and restores for upward scroll and keyboard focus`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Fine-pointer desktop behavior.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const route of ["program", "abstracts"] as const) {
      await page.goto(`/${locale}/${route}`);
      const header = page.locator(".axiom-header");
      const middle = header.locator(".header-middle");
      await expect(header).toHaveAttribute("data-header-ready", "true");
      await expect(middle).toHaveCSS("opacity", "1");
      await page.mouse.move(720, 400);
      await page.evaluate(() => window.scrollTo({ top: 650, behavior: "instant" }));
      await expect(header).toHaveAttribute("data-compact", "true");
      await expect(middle).toHaveCSS("opacity", "0");
      await expect(header.locator(".site-header-inner")).toHaveCSS("pointer-events", "none");

      await page.mouse.wheel(0, -150);
      await expect(header).not.toHaveAttribute("data-compact");
      await expect(middle).toHaveCSS("opacity", "1");
      await page.mouse.wheel(0, 150);
      await expect(header).toHaveAttribute("data-compact", "true");

      await header.locator(".wordmark").focus();
      await page.keyboard.press("Tab");
      await expect(header.locator(`.desktop-nav a[href="/${locale}/participate"]`)).toBeFocused();
      await expect(header).not.toHaveAttribute("data-compact");
      await expect(middle).toHaveCSS("opacity", "1");
    }
  });

  test(`${locale} keyboard-expanded navigation keeps its target when switching to a pointer click`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Fine-pointer desktop modality handoff.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`/${locale}`);
    await settle(page);
    const header = page.locator(".axiom-header");
    const program = header.locator(`.desktop-nav > .header-nav-item > a[href="/${locale}/program"]`);
    const speakers = header.locator(`.desktop-nav > .header-nav-item > a[href="/${locale}/speakers"]`);
    await page.mouse.move(700, 650);
    await page.evaluate(() => window.scrollTo({ top: 1400, behavior: "instant" }));
    await expect(header).toHaveAttribute("data-compact", "true");
    await header.locator(".wordmark").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    await expect(program).toBeFocused();
    await expect(header).not.toHaveAttribute("data-compact");
    await expect(header.locator(".header-middle")).toHaveCSS("opacity", "1");

    const box = (await speakers.boundingBox())!;
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await expect(speakers).toBeFocused();
    // Switching input methods must not compact the bar between press and release.
    await expect(header).not.toHaveAttribute("data-compact");
    expect(await speakers.evaluate((element, position) =>
      element.contains(document.elementFromPoint(position.x, position.y)), point),
    "the pressed link remains the pointer target until release").toBe(true);
    await page.mouse.up();
    await expect(page).toHaveURL(new RegExp(`/${locale}/speakers$`));
    await expect(page.getByRole("main")).toBeFocused();
  });

  test(`${locale} Participate navigation revealed by upward scroll stays open through the gap and every option`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Fine-pointer dropdown travel.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`/${locale}`);
    await settle(page);
    const header = page.locator(".axiom-header");
    const participation = header.locator(`.desktop-nav > .header-nav-item > a[href="/${locale}/participate"]`);
    const toggle = header.locator(`[data-dropdown-toggle="/${locale}/participate"]`);
    const dropdown = header.locator(".header-dropdown");
    const options = dropdown.locator("a");
    await page.mouse.move(700, 650);
    await page.evaluate(() => window.scrollTo({ top: 1400, behavior: "instant" }));
    await expect(header).toHaveAttribute("data-compact", "true");
    await page.mouse.wheel(0, -150);
    await expect(header).not.toHaveAttribute("data-compact");
    await expect(header.locator(".header-middle")).toHaveCSS("opacity", "1");

    for (let visit = 0; visit < 2; visit++) {
      if (visit) {
        await page.mouse.wheel(0, -150);
        await expect(header).not.toHaveAttribute("data-compact");
        await expect(header.locator(".header-middle")).toHaveCSS("opacity", "1");
      }
      await participation.hover();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(dropdown).toHaveCSS("opacity", "1");
      const triggerBox = (await participation.boundingBox())!;
      const panelBox = (await dropdown.boundingBox())!;
      const travelX = triggerBox.x + triggerBox.width / 2;
      // Rest in the actual 12px visual gap, rather than teleporting to a link.
      await page.mouse.move(travelX, (triggerBox.y + triggerBox.height + panelBox.y) / 2, { steps: 6 });
      await expect.poll(() => dropdown.evaluate((element) => element.matches(":hover"))).toBe(true);
      await expect(header).not.toHaveAttribute("data-compact");
      for (let index = 0; index < await options.count(); index++) {
        const option = options.nth(index);
        const box = (await option.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await expect(header).not.toHaveAttribute("data-compact");
        expect(await option.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        }), "every option remains a real pointer target").toBe(true);
      }
      if (visit === 0) {
        await page.mouse.move(700, 650, { steps: 8 });
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(header).not.toHaveAttribute("data-compact");
        await page.mouse.wheel(0, 150);
        await expect(header).toHaveAttribute("data-compact", "true");
      }
    }
    await options.last().click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/awards$`));
    await expect(page.getByRole("main")).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  test(`${locale} Participate dropdown supports hover, keyboard and Escape while Program is a direct page link`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Desktop dropdown behavior.");
    await page.goto(`/${locale}/speakers`);
    await settle(page);
    const participation = page.locator(`.desktop-nav > .header-nav-item > a[href="/${locale}/participate"]`);
    const toggle = page.locator(`[data-dropdown-toggle="/${locale}/participate"]`);
    const attend = page.locator(`.header-dropdown a[href="/${locale}/registration"]`);
    const research = page.locator(`.header-dropdown a[href="/${locale}/abstracts"]`);
    await participation.hover();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(research).toBeVisible();
    // The sixth menu item now covers the centre of the Speakers heading.
    // Click the exposed inline-start edge of the heading to dismiss the menu.
    const heading = page.getByRole("heading", { level: 1 });
    const bounds = (await heading.boundingBox())!;
    await heading.click({ position: { x: locale === "en" ? 10 : bounds.width - 10, y: 10 } });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await participation.hover();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.mouse.move(600, 600);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    // Hovering opens the menu; the click that follows keeps it open, a second click closes it.
    await toggle.hover();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(research).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.mouse.move(600, 600);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await participation.focus();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("ArrowDown");
    await expect(attend).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(attend).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(`[data-dropdown-toggle="/${locale}/program"]`)).toHaveCount(0);
    await page.locator(`.desktop-nav > .header-nav-item > a[href="/${locale}/program"]`).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/program$`));
    await expect(page.getByRole("main")).toBeFocused();
  });

  test(`${locale} navigation lists the five paths and MSRC Awards under Participate`, async ({ page, isMobile }) => {
    await page.goto(`/${locale}`);
    await settle(page);
    await expect(page.locator(".header-primary-action")).toHaveAttribute("aria-haspopup", "dialog");
    await expect(page.locator(".header-primary-action")).toHaveText(locale === "en" ? "Reserve your seat" : "احجز مقعدك");
    const order = ["participate", "program", "speakers", "sponsors", "dates-venue", "team", "contact"];
    const topLinks = page.locator(".desktop-nav > .header-nav-item > a");
    expect(await topLinks.evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(order.map((route) => `/${locale}/${route}`));
    const expected = ["/registration", "/abstracts", "/workshops", "/hackathon", "/3mt", "/awards"];
    if (isMobile) {
      await page.locator(".menu-toggle").click();
      const close = page.locator(".menu-toggle[aria-expanded=true]");
      await expect.poll(() => close.evaluate(button => getComputedStyle(button).color !== getComputedStyle(button).backgroundColor)).toBe(true);
      for (const href of expected) await expect(page.locator(`.mobile-nav-children a[href="/${locale}${href}"]`)).toBeVisible();
      await expect(page.locator(`.mobile-menu a[href="/${locale}/team"]`)).toBeVisible();
      await expect(page.locator(".header-mobile-language .language-switch")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".menu-toggle")).toBeFocused();
    } else {
      await page.locator(`.desktop-nav > .header-nav-item > a[href="/${locale}/participate"]`).hover();
      for (const href of expected) await expect(page.locator(`.header-dropdown a[href="/${locale}${href}"]`)).toBeVisible();
      await expect(page.locator(`.desktop-nav a[href="/${locale}/team"]`)).toBeVisible();
    }
  });

  test(`${locale} home wordmark performs a document navigation including on home itself`, async ({ page }) => {
    await page.goto(`/${locale}/participate`);
    await settle(page);
    for (let attempt = 0; attempt < 2; attempt++) {
      const previousOrigin = await page.evaluate(() => performance.timeOrigin);
      await Promise.all([
        page.waitForResponse((response) => response.request().isNavigationRequest() && response.request().frame() === page.mainFrame() && new URL(response.url()).pathname === `/${locale}`),
        page.locator(".axiom-header .wordmark").click(),
      ]);
      await expect(page).toHaveURL(new RegExp(`/${locale}$`));
      await expect.poll(() => page.evaluate(() => performance.timeOrigin)).toBeGreaterThan(previousOrigin);
    }
  });

  test(`${locale} phone globe changes language directly while preserving the current query and fragment`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "Direct touch language control.");
    await page.goto(`/${locale}/program?day=day2&view=phone#main-content`);
    await settle(page);
    const nextLocale = locale === "en" ? "ar" : "en";
    const language = page.getByRole("link", { name: nextLocale === "ar" ? "View this page in Arabic" : "View this page in English", exact: true });
    await expect(language).toHaveCount(1);
    await expect(language).toBeInViewport();
    await expect(language.locator("svg")).toBeVisible();
    const target = await language.boundingBox();
    expect(target!.width).toBeGreaterThanOrEqual(48);
    expect(target!.height).toBeGreaterThanOrEqual(48);
    await expect(page.locator(".menu-toggle")).toHaveAttribute("aria-expanded", "false");
    await language.tap();
    await expect(page).toHaveURL(new RegExp(`/${nextLocale}/program\\?day=day2&view=phone#main-content$`));
    await expect(page.locator("html")).toHaveAttribute("dir", nextLocale === "ar" ? "rtl" : "ltr");
    await expect(page.locator(".mobile-menu")).toHaveCount(0);
    await expect(page.locator("meta[name='viewport']")).toHaveAttribute("content", /viewport-fit=cover/);

    // Switching while the disclosure is open must not leave its overlay on the translated page.
    await page.locator(".menu-toggle").tap();
    await expect(page.locator(".mobile-menu")).toBeVisible();
    const backLanguage = page.getByRole("link", { name: locale === "ar" ? "View this page in Arabic" : "View this page in English", exact: true });
    await expect(backLanguage).toHaveCount(1);
    await backLanguage.tap();
    await expect(page).toHaveURL(new RegExp(`/${locale}/program\\?day=day2&view=phone#main-content$`));
    await expect(page.locator(".mobile-menu")).toHaveCount(0);
    await expect(page.locator(".menu-toggle")).toHaveAttribute("aria-expanded", "false");
  });

  test(`${locale} touch scrolling keeps the bypass hidden while keyboard navigation reveals and activates it`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "Touch and keyboard bypass regression.");
    await page.goto(`/${locale}`);
    await settle(page);
    await page.touchscreen.tap(180, 220);
    const skip = page.locator(".skip-link");
    // Simulate the lingering non-keyboard focus some touch browsers retain.
    await skip.evaluate((element: HTMLAnchorElement) => element.focus({ preventScroll: true }));
    await expect(skip).toBeFocused();
    expect(await skip.evaluate((element) => element.matches(":focus-visible"))).toBe(false);
    await page.mouse.wheel(0, 900);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    const concealed = await skip.boundingBox();
    expect(concealed!.width).toBeLessThanOrEqual(1);
    expect(concealed!.height).toBeLessThanOrEqual(1);
    await expect(skip).not.toBeInViewport();

    await page.goto(`/${locale}/participate?input=keyboard`);
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    const visible = await skip.boundingBox();
    expect(visible!.width).toBeGreaterThan(80);
    expect(visible!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await expect(skip).not.toBeInViewport();
  });

  test(`${locale} reduced motion settles the navigation and enlarged phone menu fits`, async ({ page, isMobile }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${locale}`);
    await settle(page);
    if (!isMobile) {
      await page.setViewportSize({ width: 1440, height: 900 });
      const header = page.locator(".axiom-header");
      await page.evaluate(() => window.scrollTo({ top: 1400, behavior: "instant" }));
      await expect(header).toHaveAttribute("data-compact", "true");
      await expect(page.locator(".header-middle")).toHaveCSS("transition-duration", "0s");
      await expect(page.locator(".header-middle")).toHaveCSS("opacity", "0");
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await expect(header).not.toHaveAttribute("data-compact");
      await expect(header.locator(".menu-toggle")).toBeInViewport();
      await page.evaluate(() => {
        document.documentElement.style.removeProperty("font-size");
        window.scrollTo({ top: 0, behavior: "instant" });
      });
      await expect(header).not.toHaveAttribute("data-compact");
      await page.locator(`.desktop-nav > .header-nav-item > a[href="/${locale}/participate"]`).hover();
      await expect(page.locator(".header-dropdown").first()).toHaveCSS("transition-duration", "0s");
    } else {
      await page.setViewportSize({ width: 280, height: 640 });
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await expect(page.locator(".menu-toggle")).toBeInViewport();
      await page.locator(".menu-toggle").click();
      const menu = page.locator(".mobile-menu");
      await expect(menu).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(280);
      const menuWidth = await menu.evaluate((element) => ({ content: element.scrollWidth, visible: element.clientWidth }));
      expect(menuWidth.content, "enlarged menu does not scroll horizontally").toBeLessThanOrEqual(menuWidth.visible);
      const box = await menu.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(640);
      const last = menu.locator("nav a").last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
    }
  });
}
