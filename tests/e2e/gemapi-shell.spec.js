const {enterSession, expectLoginOnly} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");
const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

test.afterEach(closeTestSession);

test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL).origin;
  // Qualification sur réseau local, y compris quand le fond de secours est choisi.
  await context.route("**/*", route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
});

test("Carte, Base et branding depuis le proxy", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  await expect(page).toHaveTitle("Connexion · gemapi.app");
  await expect(page.getByRole("img", { name: "gemapi.app" })).toBeVisible();
  await page.goto("/carte");
  await expect(page).toHaveTitle("Carte — gemapi.app");
  await expect(page.locator('meta[name="application-name"]')).toHaveAttribute("content", "gemapi.app");
  await expect(page.getByRole("img", { name: "gemapi.app" })).toBeVisible();
  await expectLoginOnly(page);
  await enterSession(page);
  await expect(page.locator(".leaflet-container")).toBeVisible();
  await page.getByRole("button", { name: "Légende" }).click();
  await expect(page.locator("#legend-territories > summary").filter({hasText: "Contexte"})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Légende" })).toBeFocused();
  await page.locator("#open-interface-settings").click();
  await page.locator("#open-interface-in-new-tab").uncheck();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Base", exact: true }).click();
  await expect(page).toHaveURL(/\/base$/);
  await expect(page).toHaveTitle("Base — gemapi.app");
  await expect(page.getByRole("img", { name: "gemapi.app" })).toBeVisible();
  await expect(page.locator("#session-account")).toBeVisible();
  await expect(page.getByRole("link", { name: "Carte", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator("#session-account")).toBeVisible();
  await expect(page).toHaveTitle("Base — gemapi.app");
  await page.goBack();
  await expect(page).toHaveURL(url=>url.pathname==="/carte");
  await expect(page).toHaveTitle("Carte — gemapi.app");
  expect(pageErrors).toEqual([]);
});

test("Le manifeste affiche le nom et les ressources graphiques conservent leurs octets", async ({ request }) => {
  const manifestResponse = await request.get("/branding/site.webmanifest");
  expect(manifestResponse.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await manifestResponse.json();
  expect(manifest).toMatchObject({ name: "gemapi.app", short_name: "gemapi.app", id: "/", start_url: "/", scope: "/", display: "standalone" });
  expect(manifest.icons.map(icon => [icon.sizes, icon.purpose])).toEqual([
    ["192x192", "any"], ["512x512", "any"], ["192x192", "maskable"], ["512x512", "maskable"],
  ]);
  for (const relative of ["cartouche.png", "favicon.ico", "favicon-16x16.png",
    "favicon-32x32.png", "apple-touch-icon.png", ...manifest.icons.map(icon => icon.src)]) {
    const response = await request.get("/branding/" + relative);
    expect(response.status()).toBe(200);
    const bytes = await response.body();
    expect(bytes.equals(readFileSync(resolve("branding", relative))), relative).toBe(true);
  }
});

test("Le shell et le cartouche s’ouvrent hors ligne en vue étroite", async ({ context, page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/carte");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const image = page.getByRole("img", { name: "gemapi.app" });
  await expect(image).toBeVisible();
  const bounds = await image.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(360);
  expect(bounds.width / bounds.height).toBeCloseTo(3, 1);
  await expect(page.getByRole("link", { name: "Base", exact: true })).toBeHidden();

  await context.setOffline(true);
  const offline = await context.newPage();
  await offline.goto("/");
  await expect(offline.getByRole("img", { name: "gemapi.app" })).toBeVisible();
  const cartouche = readFileSync(resolve("branding", "cartouche.png"));
  const offlineLogo = offline.getByRole("img", { name: "gemapi.app" });
  // Largeur et hauteur du bloc IHDR du PNG approuvé.
  await expect.poll(() => offlineLogo.evaluate(img => [img.naturalWidth, img.naturalHeight]))
    .toEqual([cartouche.readUInt32BE(16), cartouche.readUInt32BE(20)]);
  await expectLoginOnly(offline);
  await expect(offline.evaluate(() => fetch("/api/base-summary").then(() => false, () => true)))
    .resolves.toBe(true);
});

test("Le suivi GPS local s’arrête sur demande, hors connexion", async ({ context, page }) => {
  await context.addInitScript(() => {
    const matchMedia = window.matchMedia.bind(window);
    window.matchMedia = query => query === "(display-mode: standalone)"
      ? { matches: true, addEventListener() {} } : matchMedia(query);
    navigator.geolocation.watchPosition = success => {
      queueMicrotask(() => success({
        coords: { latitude: 46.8, longitude: 2.5, accuracy: 8 }, timestamp: Date.now(),
      }));
      return 21;
    };
    navigator.geolocation.clearWatch = id => { window.clearedWatch = id; };
  });
  await page.goto("/carte");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await enterSession(page);
  await context.setOffline(true);
  const gps = page.getByRole("button", { name: "Suivre ma position" });
  await gps.click();
  await expect(page.locator(".user-position-marker")).toBeVisible();
  await expect(gps).toHaveAttribute("aria-pressed", "true");
  await gps.click();
  await expect(page.locator(".user-position-marker")).toHaveCount(0);
  expect(await page.evaluate(() => window.clearedWatch)).toBe(21);
});

test("Le proxy garde les services internes et le métier fermés", async ({ request }) => {
  for (const path of ["/internal/cache-admin", "/basemap/internal/cache-admin",
    "/api/bases/autre/troncons", "/api/auth/databases"]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
  for (const path of ["/api/base-summary", "/api/photos/123/content", "/api/resource-events/stream"]) {
    const response = await request.get(path);
    const consultation = path !== "/api/resource-events/stream";
    expect(response.status(), path).toBe(consultation ? 401 : 403);
    expect(response.headers()["cache-control"]).toBe(consultation ? "private, no-store" : "no-store");
  }
});

test("Un refus GPS ferme le suivi et reste visible", async ({ context, page }) => {
  await context.addInitScript(() => {
    const matchMedia = window.matchMedia.bind(window);
    window.matchMedia = query => query === "(display-mode: standalone)"
      ? { matches: true, addEventListener() {} } : matchMedia(query);
    navigator.geolocation.watchPosition = (_success, failure) => {
      queueMicrotask(() => failure({ code: 1 }));
      return 23;
    };
    navigator.geolocation.clearWatch = id => { window.clearedWatch = id; };
  });
  await page.goto("/carte");
  await enterSession(page);
  const gps = page.getByRole("button", { name: "Suivre ma position" });
  await gps.click();
  await expect(page.locator("#user-position-status")).toHaveText("Accès à la position refusé.");
  await expect(gps).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".user-position-marker")).toHaveCount(0);
  expect(await page.evaluate(() => window.clearedWatch)).toBe(23);
});

test("Leaflet.Editable annule un polygone synthétique", async ({ page }) => {
  await page.goto("/carte");
  const result = await page.evaluate(() => {
    const container = document.createElement("div");
    container.style.cssText = "width: 420px; height: 320px;";
    document.body.append(container);
    const map = L.map(container, { editable: true }).setView([46.8, 2.5], 12);
    let cancelled = 0;
    map.on("editable:drawing:cancel", () => { cancelled++; });
    map.editTools.startPolygon(map.getCenter());
    const drawing = map.editTools.drawing();
    map.editTools.stopDrawing();
    const result = { drawing, cancelled, drawingAfter: Boolean(map.editTools.drawing()) };
    map.remove();
    container.remove();
    return result;
  });
  expect(result).toEqual({ drawing: true, cancelled: 1, drawingAfter: false });
});

test("Le bus transmet une invalidation synthétique entre Carte et Base", async ({ context, page }) => {
  await page.goto("/carte");
  const base = await context.newPage();
  await base.goto("/base");
  const identity = {
    instance_id: "10000000-0000-4000-8000-000000000001",
    user_id: "20000000-0000-4000-8000-000000000001",
    data_epoch: "30000000-0000-4000-8000-000000000001",
    permissions: ["business.read"],
  };
  for (const [tab, source] of [[page, "map"], [base, "data"]]) {
    await tab.addScriptTag({ url: "/static/js/business-context.js" });
    await tab.evaluate(async ({ identity, source }) => {
      window.BusinessRuntime = BusinessContext.createRuntime({ context: identity, origin: location.origin });
      const script = document.createElement("script");
      script.src = "/static/js/inter-page-bus.js";
      script.dataset.source = source;
      await new Promise((resolve, reject) => {
        script.onload = resolve;
        script.onerror = reject;
        document.body.append(script);
      });
    }, { identity, source });
  }
  await base.evaluate(() => {
    window.invalidation = null;
    InterPageBus.subscribe("qualification:invalidation", (payload, message) => {
      window.invalidation = { payload, source: message.source };
    });
  });
  await page.evaluate(() => InterPageBus.publish("qualification:invalidation", { id: "synthétique" }));
  await expect.poll(() => base.evaluate(() => window.invalidation)).toEqual({
    payload: { id: "synthétique" }, source: "map",
  });
});

test("Outils reste ancré lors du défilement et du redimensionnement de l’en-tête", async ({ page }) => {
  await page.setViewportSize({ width: 699, height: 390 });
  await page.goto("/base");
  await expect(page).toHaveURL(/\/carte$/);
  await enterSession(page);
  const trigger = page.locator("#toggle-tools-menu");
  const menu = page.locator("#tools-menu-list");
  await trigger.click();
  await expect(menu.getByRole("menuitem", { name: "Préparer le hors ligne…" })).toBeVisible();
  const viewport = page.locator(".app-navigation-viewport");
  await viewport.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  async function aligned() {
    const anchor = await trigger.boundingBox(), box = await menu.boundingBox();
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    return Math.abs(box.x - Math.min(Math.max(8, anchor.x), width - box.width - 8)) <= 1;
  }
  await expect.poll(aligned).toBe(true);
  await page.setViewportSize({ width: 850, height: 410 });
  await expect.poll(aligned).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});
