const {test, expect} = require("@playwright/test");

test("démo distribuée, Carte, fond, JPEG protégé et Base", async ({page, context, baseURL}) => {
  test.skip(!process.env.GEMAPI_TEST_DISTRIBUTION, "Démonstration jetable du parcours de distribution requise.");
  const photoId = "1152e948-40b5-5e58-98c1-e49578a17d46";
  const photoPath = `/api/photos/${photoId}/content`;
  const initialTiles = [];
  page.on("request", item => {
    const path = new URL(item.url()).pathname;
    if (path.startsWith("/basemap/") && path.includes("/tiles/")) initialTiles.push(path);
  });
  await page.goto("/");
  expect(await page.evaluate(async path => (await fetch(path)).status, photoPath)).toBe(401);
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
  expect(initialTiles.some(path => /\/6\/\d+\/\d+\./.test(path))).toBe(false);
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
  await form.locator("[name=q]").fill(photoId);
  await form.getByRole("button", {name: "Rechercher", exact: true}).click();
  await form.locator("#map-results button").filter({hasText: "Vue de contexte"}).click();
  const media = page.waitForResponse(response => new URL(response.url()).pathname === photoPath);
  await page.getByRole("button", {name: "Voir la photographie", exact: true}).first().click();
  const jpeg = await media;
  expect(jpeg.status()).toBe(200);
  expect(jpeg.headers()["content-type"]).toBe("image/jpeg");
  const photo = page.locator("#lightbox-image");
  await expect(photo).toBeVisible({timeout: 30000});
  await expect.poll(() => photo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await page.locator("#close-lightbox").click();
  expect(failedSessionReads).toEqual([]);
  const statisticsResponse = page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/base/statistiques");
  await page.goto("/base");
  const response = await statisticsResponse;
  expect(response.ok()).toBe(true);
  const bilan = await response.json();
  const statistics = page.locator("#family-statistics");
  await expect(statistics.locator(".stat-inventory > section > h2")).toHaveText([
    "Territoire et hydrographie", "Endiguement",
    "Aménagements hydrauliques", "Milieux naturels", "Patrimoines secondaires et équipements",
  ], {timeout: 15000});
  const distributions = [
    "desordres.urgence_actuelle", "desordres.categorie_desordre", "desordres.type_desordre",
    "observations.localisation", "prestations.statut", "prestations.annee", "prestations.type_prestation",
  ];
  expect(Object.keys(bilan.repartitions).sort()).toEqual([...distributions].sort());
  for (const key of distributions) {
    expect(bilan.repartitions[key].length).toBeGreaterThan(0);
    await expect(statistics.locator(`[data-distribution="${key}"]`)).toBeVisible();
  }
  for (const key of ["digues", "desordres", "observations", "prestations", "photos"]) {
    expect(bilan.effectifs[key]).toBeGreaterThan(0);
    await expect(statistics.locator(`.base-summary-item[data-metric="${key}"] .statistics-value`))
      .toHaveText(new Intl.NumberFormat("fr-FR").format(bilan.effectifs[key]));
  }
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
