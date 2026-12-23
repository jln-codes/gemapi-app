const {closeTestSession} = require("./fixtures/close-test-session");
const {expectLoginOnly} = require("./fixtures/session-login");
const { test, expect } = require("@playwright/test");
const path = require("node:path");
test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Session PostgreSQL jetable requise");
test.use({ trace: "off" });
test.afterEach(closeTestSession);
test.beforeEach(async ({ context, baseURL }) => {
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(baseURL).origin ? route.continue() : route.abort(),
  );
});
async function login(page) {
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill("gestion");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.waitForURL("**/carte");
  await expect(page.locator("#toggle-map-search")).toBeEnabled({ timeout: 30000 });
  await expect(page.locator("#map")).toHaveAttribute("aria-busy", "false", { timeout: 30000 });
}
async function capture(page, name) {
  if (process.env.UI_CAPTURES)
    await page.screenshot({
      path: path.join(process.env.UI_CAPTURES, name + ".jpg"),
      animations: "disabled",
    });
}
async function layout(page) {
  return page.locator(".app-header").evaluate((header) => {
    const viewport = header.querySelector(".app-navigation-viewport");
    return Array.from(
      header.querySelectorAll(
        ".main-navigation > *, .header-actions > *, .app-brand, #toggle-heritage, #show-statistics, #toggle-views, #toggle-queries, #toggle-tools-menu",
      ),
      (el) => {
        const r = el.getBoundingClientRect();
        return [
          el.id.startsWith("session-") ? "compte" : el.id || el.className,
          Math.round(r.x + (viewport.contains(el) ? viewport.scrollLeft : 0)),
          Math.round(r.y),
          Math.round(r.width),
          Math.round(r.height),
        ];
      },
    ).filter((row) => row[3] && row[4]);
  });
}
async function menu(page, trigger, list, name) {
  const command = page.locator(trigger),
    popup = page.locator(list);
  await command.click();
  await expect(popup).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        ([t, l]) => {
          const r = document.querySelector(t).getBoundingClientRect(),
            m = document.querySelector(l).getBoundingClientRect();
          const top = document.querySelector(".app-header").getBoundingClientRect().bottom,
            w = document.documentElement.clientWidth;
          const portrait = matchMedia("(orientation:portrait) and (max-width:1024px)").matches;
          const left = portrait ? 0 : Math.min(Math.max(8, r.left), Math.max(8, w - m.width - 8));
          return Math.abs(m.left - left) <= 1 && Math.abs(m.top - top) <= 1 && m.right <= w + 1;
        },
        [trigger, list],
      ),
    )
    .toBe(true);
  await capture(page, name);
  await command.click();
  await expect(popup).toBeHidden();
}
for (const [view, width, height] of [
  ["carte", 1280, 800],
  ["base", 1280, 800],
  ["carte", 390, 844],
  ["base", 768, 1024],
]) {
  test("structure " + view + " " + width, async ({ page, context }) => {
    test.setTimeout(180000);
    const name = "apres-" + view + "-" + width;
    await page.setViewportSize({ width, height });
    if (width === 390)
      await page.addInitScript(() => {
        const match = window.matchMedia.bind(window);
        window.matchMedia = (q) =>
          q === "(display-mode: standalone)" ? { matches: true, addEventListener() {} } : match(q);
      });
    await page.goto("/" + view);
    await expectLoginOnly(page);
    const priv = page.locator(view === "carte" ? "#toggle-map-search" : "#show-statistics");
    await expect(priv).toBeDisabled();
    await capture(page, name + "-public");
    await login(page);
    if (view === "base") await page.goto("/base");
    await expect(priv).toBeEnabled({ timeout: 25000 });
    if (width === 390) await page.locator("#toggle-header-more").click();
    await expect(page.getByRole("button", {name:/Se déconnecter$/})).toBeVisible();
    if (width === 390) await page.locator("#toggle-header-more").click();
    const original = await layout(page);
    await capture(page, name + "-connecte");
    await menu(page, "#toggle-tools-menu", "#tools-menu-list", name + "-outils");
    if (width === 390) await page.locator("#toggle-header-more").click();
    await page.locator("#open-interface-settings").click();
    const preferences = page.getByRole("dialog",{name:width === 390 ? "Paramètres terrain" : "Paramètres de " + (view === "base" ? "Base" : "Carte")});
    await expect(preferences).toBeVisible();
    await capture(page,name + "-preferences");
    await preferences.getByRole("button",{name:"Fermer les paramètres"}).click();
    await expect(page.locator(width === 390 ? "#toggle-header-more" : "#open-interface-settings")).toBeFocused();
    if (view === "carte") {
      await menu(page, "#toggle-create-menu", "#create-menu-list", name + "-creer");
      await page.locator("#toggle-map-search").click();
      await expect(page.locator("#map-search")).toBeVisible();
      await page.locator("#toggle-map-search").click();
    }
    if (view === "carte") {
      await require("./fixtures/prepare-field").panel(page);
      await expect(page.locator("#field-limit")).toHaveValue("0");
      await expect(page.locator("#field-code")).toBeHidden();
      await page.locator("#close-offline-consultation-modal").click();
      expect(await layout(page)).toEqual(original);
    }
    if (width === 390) await page.locator("#toggle-header-more").click();
    await page.getByRole("button", {name:/Se déconnecter$/}).click();
    await expect(page).toHaveURL(/\/$/,{timeout:20000});
    await expectLoginOnly(page);
    await capture(page, name + "-deconnecte");
    await page.goto("/"+view);
    await expectLoginOnly(page);
    await expect(priv).toBeDisabled();
    let baseTab;
    if (view === "carte" && width === 1280) {
      baseTab = await context.newPage();
      await baseTab.goto("/base");
    }
    await context.setOffline(true);
    await expectLoginOnly(page);
    await capture(page, name + "-hors-ligne");
    if (view === "carte") {
      await expect(page.locator("#field-state")).toBeHidden();
      await expect(page.locator("#field-selection")).toBeEmpty();
      if (baseTab) {
        await expectLoginOnly(baseTab);
        await expect(baseTab.locator("#show-statistics")).toBeDisabled();
        await expect(baseTab.locator("#app-workspace")).toBeHidden();
      }
    }
  });
}
test("expiration PostgreSQL et en-tête", async ({ page, context }) => {
  test.setTimeout(190000);
  test.skip(!process.env.GEMAPI_TEST_ABSOLUTE_SECONDS, "Recette dédiée à durée absolue courte");
  await page.addInitScript(() => Object.defineProperty(navigator,"standalone",{value:true}));
  await page.setViewportSize({width:390,height:844});
  await login(page);
  const base = await context.newPage();
  await base.goto("/base");
  await expect(base.locator("#show-statistics")).toBeEnabled({ timeout: 25000 });

  await expect
    .poll(async () => (await context.request.get("/api/auth/me")).status(), {
      timeout: 120000,
      intervals: [1000],
    })
    .toBe(401);
  for (const [i, tab] of [page, base].entries()) {
    await tab.bringToFront();
    await tab.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await expectLoginOnly(tab);
    await expect(tab.locator(i ? "#show-statistics" : "#toggle-map-search")).toBeDisabled();
    const view = i ? "base" : "carte";
    await capture(tab, "expiration-" + view);
    await tab.setViewportSize(i ? { width: 768, height: 1024 } : { width: 390, height: 844 });
    await capture(tab, "expiration-" + view + "-portrait");
  }
});

test("une vérification obsolète ne rouvre pas la session après déconnexion", async ({page}) => {
  await login(page);
  let release, received;
  const delayed = new Promise(resolve => { release = resolve; });
  const captured = new Promise(resolve => { received = resolve; });
  await page.route("**/api/auth/me", async route => {
    const response = await route.fetch();
    received(response.status());
    await delayed;
    await route.fulfill({response});
  }, {times:1});
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
  expect(await captured).toBe(200);
  // Déconnecter depuis un second onglet pour laisser la réponse obsolète arriver au premier.
  const second = await page.context().newPage();
  await second.goto("/base");
  await expect(second.locator("#session-account")).toHaveAttribute("title","Se déconnecter");
  const lateResponse = page.waitForResponse(r => new URL(r.url()).pathname === "/api/auth/me" && r.status() === 200);
  try {
    await second.locator("#session-account").click();
    await expect(second).toHaveURL(/\/$/,{timeout:20000});
    await expectLoginOnly(page);
  } finally { release(); }
  await (await lateResponse).finished();
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
  await expectLoginOnly(page);
});

test("serveur indisponible en session terrain puis retour de PostgreSQL", async ({page}) => {
  await login(page);
  const account = page.locator("#session-account");
  await expect(account.locator('.icon-tabler-power')).toBeVisible();
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await page.route("**/api/auth/me", route => route.fulfill({status:503}));
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
  await expect(account).toHaveAttribute("title", "Se connecter");
  await expect(account.locator('.icon-tabler-power')).toBeVisible();
  await account.click();
  await expectLoginOnly(page);
  await page.unroute("**/api/auth/me");
  await expect(account).toHaveAttribute("title", "Se déconnecter", {timeout:15000});
  await expect(account.locator('.icon-tabler-power')).toBeVisible();
  await expect(page.locator("#session-login")).toBeHidden();
  await account.click();
  await expectLoginOnly(page);
});
