const {test, expect} = require("@playwright/test");
const {enterSession, expectLoginOnly} = require("./fixtures/session-login");

test("session dans une PWA Chromium installée, portrait puis paysage hors ligne", async ({baseURL, playwright, browserName}) => {
  test.skip(browserName !== "chromium" || !process.env.GEMAPI_TEST_PASSWORD ||
    !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname),
    "Profil Chromium dédié à la recette PostgreSQL jetable sur boucle locale.");
  const context = await playwright.chromium.launchPersistentContext("", {
    channel:"chromium", baseURL, viewport:{width:390,height:844}, hasTouch:true,
  });
  const manifestId = new URL("/", baseURL).href;
  let installed;
  try {
    await context.route("**/*", route => new URL(route.request().url()).origin === baseURL
      ? route.continue() : route.abort());
    const installer = context.pages()[0];
    await installer.goto("/carte");
    await installer.waitForFunction(() => !!navigator.serviceWorker.controller);
    const cdp = await context.newCDPSession(installer);
    await cdp.send("PWA.install", {manifestId, installUrlOrBundleUrl:baseURL + "/carte"});
    installed = cdp;
    await cdp.send("PWA.changeAppUserSettings", {manifestId, displayMode:"standalone"});
    const opened = context.waitForEvent("page");
    await cdp.send("PWA.launch", {manifestId, url:baseURL + "/carte"});
    const app = await opened;
    await expectLoginOnly(app);
    expect(await app.evaluate(() => matchMedia("(display-mode: standalone)").matches)).toBe(true);
    await enterSession(app);
    const account = app.locator("#session-account");
    const config = await (await app.request.get("/api/config")).json();
    await expect.poll(() => app.evaluate(() => new URL(navigator.serviceWorker.controller.scriptURL).searchParams.get("v"))).toBe(config.build_id);
    await app.locator("#toggle-map-legend").tap();
    const territory = app.locator("#legend-territories");
    for (const key of ["bassin","administratif"])
      await territory.locator(`[data-terr-layer="${key}"] [data-terr-visible]`).uncheck();
    const mask = app.locator("path.territoire-masque");
    await expect(mask).toHaveCSS("pointer-events","fill");
    const outside = territory.getByRole("checkbox",{name:"Masque extérieur",exact:true});
    await outside.uncheck();
    await expect(mask).toHaveCount(0);
    await outside.check();
    await expect(mask).toHaveAttribute("fill-opacity","1");
    await app.locator("#toggle-map-legend").tap();
    await context.setOffline(true);
    await app.setViewportSize({width:844,height:390});
    await expect(account).toHaveAttribute("title","Se connecter");
    await app.locator("#toggle-header-more").tap();
    await expect(account.locator('.icon-tabler-power')).toBeVisible();
    await account.tap();
    await expectLoginOnly(app);
    await context.setOffline(false);
    await expect(account).toHaveAttribute("title","Se déconnecter",{timeout:15000});
    await app.locator("#toggle-header-more").tap();
    await expect(account.locator('.icon-tabler-power')).toBeVisible({timeout:15000});
    await account.tap();
    await expect(app).toHaveURL(/\/$/,{timeout:20000});
    await expectLoginOnly(app);
    expect((await app.request.get("/api/auth/me")).status()).toBe(401);
  } finally {
    try { if (installed) await installed.send("PWA.uninstall", {manifestId}); }
    finally { await context.close(); }
  }
});
