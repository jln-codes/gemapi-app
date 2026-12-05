const {test, expect} = require("@playwright/test");

test("démo distribuée, Carte, fond, JPEG protégé et Base", async ({page, context, baseURL}) => {
  test.skip(!process.env.GEMAPI_TEST_DISTRIBUTION, "Démonstration jetable du parcours de distribution requise.");
  await page.goto("/");
  await expect(page.getByLabel("Identifiant PostgreSQL")).toHaveValue("gemapi_demo_montagny_web");
  await page.getByRole("button", {name: "Se connecter"}).click();
  await page.waitForURL(url => url.pathname === "/carte");
  const failedSessionReads = [];
  page.on("requestfailed", request => {
    if (new URL(request.url()).pathname === "/api/auth/me") {
      failedSessionReads.push(request.failure()?.errorText);
    }
  });
  await expect(page.locator("#map")).toHaveAttribute("aria-busy", "false", {timeout: 60000});
  await expect.poll(() => page.locator("img.leaflet-tile-loaded").evaluateAll(
    tiles => tiles.filter(tile => tile.naturalWidth > 0 && tile.src.includes("/basemap/")).length
  ), {timeout: 90000}).toBeGreaterThan(0);
  if (baseURL === "https://gemapi.dev") {
    const session = (await context.cookies()).find(c => c.name === "__Host-gemapi_session");
    expect(Boolean(session && session.secure && session.httpOnly && session.sameSite === "Strict"
      && session.path === "/" && session.domain === "gemapi.dev")).toBe(true);
    await page.waitForFunction(() => window.isSecureContext && navigator.serviceWorker.controller);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)).toBe(baseURL + "/");
    const status = await page.evaluate(async () => (await fetch("/api/auth/activity", {method:"POST"})).status);
    expect(status).toBe(403);
  }
  const form = page.locator("#map-search");
  await page.locator("#toggle-map-search").click();
  await form.locator("[name=family]").selectOption("photos");
  await form.getByRole("button", {name: "Rechercher", exact: true}).click();
  await form.locator("#map-results button").first().click();
  await page.getByRole("button", {name: "Voir la photographie", exact: true}).first().click();
  const photo = page.locator("#lightbox-image");
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await page.locator("#close-lightbox").click();
  expect(failedSessionReads).toEqual([]);
  await page.goto("/base");
  await expect(page.locator("#family-statistics section")).toHaveCount(8);
  await page.getByRole("button", {name:/Se déconnecter$/}).click();
  await expect(page.getByRole("heading", {name:"Connexion"})).toBeVisible();
  if (baseURL === "https://gemapi.dev") {
    await context.setOffline(true);
    const shell = await page.goto("/carte");
    expect(shell.fromServiceWorker() && shell.ok()).toBe(true);
    const manifest = await page.evaluate(async () => {
      const response = await fetch(document.querySelector('link[rel="manifest"]').href);
      return response.json();
    });
    expect(manifest).toMatchObject({name:"gemapi.app", short_name:"gemapi.app", display:"standalone", scope:"/"});
    expect(manifest.icons.some(icon => icon.sizes === "512x512")).toBe(true);
  }
});

test("le catalogue public est disponible et les diagnostics restent internes", async ({page}) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const catalogue = await fetch("/api/basemaps");
    const paths = ["/caches", "/diagnostics", "/admin-assets/basemap-caches.js",
      "/internal/cache-admin", "/basemap/internal/cache-admin", "/api/admin/basemap-caches"];
    const statuses = {};
    for (const path of paths) {
      const response = await fetch(path);
      statuses[path] = response.status;
      if (path === "/api/admin/basemap-caches") statuses.cacheControl = response.headers.get("cache-control");
    }
    return {catalogue: catalogue.status, fonds: (await catalogue.json()).basemaps.map(fond => fond.id), statuses};
  });
  expect(result.catalogue).toBe(200);
  expect(result.fonds).toContain("ign-plan");
  expect(result.statuses).toEqual({
    "/caches": 404, "/diagnostics": 404, "/admin-assets/basemap-caches.js": 404,
    "/internal/cache-admin": 404, "/basemap/internal/cache-admin": 404,
    "/api/admin/basemap-caches": 403, cacheControl: "no-store",
  });
});
