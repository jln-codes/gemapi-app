const {expectLoginOnly, enterSession} = require("./fixtures/session-login");
const {test, expect} = require("@playwright/test");
const path = require("node:path");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Qualification locale isolée");
test.use({trace:"off"});
test.afterEach(closeTestSession);
test.beforeEach(async ({context,baseURL}) => {
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
});

async function capture(page, name) {
  if (process.env.GEMAPI_HEADER_CAPTURES) await page.screenshot({
    path:path.join(process.env.GEMAPI_HEADER_CAPTURES, name + ".png"),animations:"disabled"});
}
async function header(page) {
  await expect(page.locator("#network-status")).toBeVisible();
  await expect(page.locator("#open-interface-settings")).toBeVisible();
  const metrics = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const frame = rect(".app-brand"), img = rect(".app-brand img"), gear = rect("#open-interface-settings");
    const textButtons = [...document.querySelectorAll(".main-navigation .menu-button")]
      .map(b => b.getBoundingClientRect()).filter(b => b.width && b.height)
      .map(b => [b.top, b.bottom]);
    return {height:gear.height, logo:[img.width,img.height], logoTop:frame.y, gearTop:gear.y,
      frame:[frame.top,frame.bottom], ink:[img.top + img.height*15/400,img.bottom - img.height*15/400],textButtons,
      actions:["#open-interface-settings","#network-status","#session-account"].map(s => {
        const b=rect(s); return [b.x,b.y,b.width,b.height];
      }), width:document.documentElement.clientWidth, pageWidth:document.documentElement.scrollWidth};
  });
  if (metrics.logo[0]) {
    expect(metrics.frame[1] - metrics.frame[0]).toBe(metrics.height);
    for (const edges of metrics.textButtons) expect(edges).toEqual(metrics.frame);
    for (let i=0;i<2;i++) expect(Math.abs(metrics.frame[i] - metrics.ink[i])).toBeLessThan(.02);
    expect(metrics.logo[0]/metrics.logo[1]).toBeCloseTo(3,2);
    expect(Math.abs(metrics.logoTop-metrics.gearTop)).toBeLessThan(1);
  }
  expect(metrics.textButtons.length).toBeGreaterThan(0);
  for (const [,y,w,h] of metrics.actions) {
    expect(y).toBe(metrics.gearTop); expect(w).toBe(await page.evaluate(() => matchMedia("(pointer:coarse)").matches ? 44 : 36)); expect(h).toBe(metrics.height);
  }
  expect(metrics.actions[0][0]).toBeLessThan(metrics.actions[1][0]);
  expect(metrics.actions[1][0]).toBeLessThan(metrics.actions[2][0]);
  expect(metrics.pageWidth).toBe(metrics.width);
  await expect(page.locator(".view-toggle")).toHaveCount(0);
  await expect(page.locator("#open-interface-settings .icon-tabler-settings path")).toHaveCount(3);
  return metrics.actions;
}
test("logo, alignement, modales et persistance entre Carte et Base", async ({page}) => {
  await page.setViewportSize({width:1280,height:844});
  const gear=page.getByRole("button",{name:"Paramètres",exact:true}), brand=page.locator(".app-brand");
  let release;
  const loading = new Promise(resolve => { release = resolve; });
  await page.route("**/static/js/technical-shell.js", async route => {
    await loading;
    await route.continue();
  }, {times:1});
  await page.goto("/carte",{waitUntil:"commit"});
  try {
    const mountingButton = page.locator("#open-interface-settings");
    await mountingButton.waitFor({state:"attached",timeout:30000});
    await expect(mountingButton).toBeDisabled();
  }
  finally { release(); }
  await page.waitForLoadState("load");
  await expectLoginOnly(page);
  await enterSession(page);
  await expect(gear).toBeEnabled();
  const actions=await header(page);
  await expect(brand).toHaveAttribute("title","Ouvrir Base de données");
  await capture(page,"carte-desktop");
  await gear.click();
  const dialog=page.getByRole("dialog",{name:"Paramètres de Carte"});
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#interface-theme")).toBeEnabled();
  await expect(dialog.locator("#url-content-mode")).toHaveCount(0);
  await expect(dialog.locator("#map-settings-host")).toBeHidden();
  await capture(page,"parametres-carte-desktop");
  await dialog.locator("#interface-theme").selectOption("dark");
  await capture(page,"parametres-carte-sombre");
  await dialog.locator(".app-modal-close").click();
  await expect(dialog).toBeHidden();
  await expect(gear).toBeFocused();
  const popup = page.context().waitForEvent("page");
  await brand.click();
  const basePage = await popup;
  await expect(basePage).toHaveURL(/\/base$/);
  expect(await header(basePage)).toEqual(actions);
  await basePage.locator("#open-interface-settings").click();
  const base = basePage.getByRole("dialog",{name:"Paramètres de Base"});
  await expect(base.locator("#interface-theme")).toBeVisible();
  await expect(base.locator("#open-interface-in-new-tab, #pwa-settings-form")).toHaveCount(0);
  await capture(basePage,"parametres-base-desktop");
  await basePage.keyboard.press("Escape");
  await basePage.locator(".view-switcher").click();
  expect(page.context().pages().length).toBe(2);
  await basePage.close();
  await page.setViewportSize({width:699,height:744});
  await header(page);
  await expect(brand).not.toHaveAttribute("href",/.+/);
  await page.goto("/base"); await expect(page).toHaveURL(/\/carte$/);
  await page.setViewportSize({width:700,height:744});
  await expect(brand).toHaveAttribute("href","/base");
});

test("PWA terrain, préférences GPS et Waze, cartouche masqué", async ({page,context}) => {
  await page.setViewportSize({width:390,height:844});
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({latitude:45.6,longitude:4.7,accuracy:8});
  await page.addInitScript(() => {
    const match=window.matchMedia.bind(window);
    window.matchMedia = query => {
      const result=match(query);
      if (query==="(display-mode: standalone)") Object.defineProperty(result,"matches",{value:true});
      return result;
    };
  });
  await page.goto("/base");await expect(page).toHaveURL(/\/carte$/);
  await enterSession(page);
  await header(page);
  const brand=page.locator(".app-brand");
  await expect(brand).toBeHidden();
  await expect(page).toHaveURL(/\/carte$/);
  const gear=page.locator("#open-interface-settings");
  await gear.click();
  const dialog=page.getByRole("dialog");
  await expect(dialog.locator("#open-interface-in-new-tab")).toHaveCount(0);
  await dialog.locator("#pwa-show-waze-button").uncheck();
  await dialog.locator("#pwa-show-user-position").check();
  await capture(page,"parametres-carte-pwa");
  await dialog.getByRole("button",{name:"Enregistrer"}).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#open-directions")).toBeHidden();
  await expect(page.locator(".user-position-marker")).toBeVisible();
  await gear.click();await dialog.getByRole("button",{name:"Réinitialiser"}).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#open-directions")).toBeVisible();
  await expect(page.locator(".user-position-marker")).toHaveCount(0);
  await page.locator("#toggle-heritage").click();
  const tree = page.locator("#heritage-tree");
  await expect(tree.locator(".tree-name").first()).toBeVisible();
  await capture(page,"patrimoine-pwa");
  await tree.locator(".tree-name").first().click();
  await expect(page.locator("#map-read-detail")).toBeVisible();
  await expect(page.getByRole("button",{name:"Voir dans Base",exact:true})).toHaveCount(0);
  await page.evaluate(() => {
    navigator.geolocation.watchPosition = (_, denied) => {
      queueMicrotask(() => denied({code:1}));
      return 123;
    };
  });
  await gear.click();
  await dialog.locator("#pwa-show-user-position").check();
  await dialog.getByRole("button",{name:"Enregistrer"}).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#user-position-status")).toContainText("refusé");
  await gear.click();
  await expect(dialog.locator("#pwa-show-user-position")).not.toBeChecked();
  expect(await page.evaluate(() => PwaMapSettings.loadSettings().showUserPosition)).toBe(false);
});

test("le logo respecte les modifications de Carte non enregistrées",async ({page})=>{
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill("gestion");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
  await page.locator("#toggle-create-menu").click();
  await header(page);
  const group=page.locator('details:has([data-create-type="cours_eau"])');
  await group.locator("summary").click();await group.locator("[data-create-type=cours_eau]").click();
  const field=page.locator('#editor-panel input[type="text"]:visible').first();
  await field.fill("Saisie à conserver");
  const popup = page.context().waitForEvent("page");
  await page.locator(".app-brand").click();
  const basePage = await popup;
  await basePage.close();
  await expect(field).toHaveValue("Saisie à conserver");
  expect(new URL(page.url()).pathname).toBe("/carte");
  const account = page.locator("#session-account");
  let logouts = 0;
  page.on("request", r => { if (new URL(r.url()).pathname === "/api/auth/logout") logouts++; });
  page.once("dialog", dialog => dialog.dismiss());
  await account.click();
  await expect(field).toHaveValue("Saisie à conserver");
  expect(logouts).toBe(0);
  page.once("dialog", dialog => dialog.accept());
  await account.click();
  await expect(field).toHaveValue("Saisie à conserver");
  expect(logouts).toBe(0);
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#editor-panel").getByRole("button",{name:"Annuler",exact:true}).click();
  await account.click();
  await expect(page).toHaveURL(/\/$/,{timeout:20000});
  await expectLoginOnly(page);
  expect(logouts).toBe(1);
});

for (const viewport of [{width:390,height:844}, {width:844,height:390}]) {
  test.describe("Réglages tactiles à "+viewport.width+" px", () => {
    test.use({viewport, hasTouch:true});
    test("commandes du bandeau et validation du formulaire GPS", async ({page}) => {
      await page.addInitScript(() => Object.defineProperty(navigator,"standalone",{value:true}));
      await page.goto("/carte");
      await enterSession(page,"gestion");
      const create = page.locator("#toggle-create-menu");
      await create.tap();
      await expect(create).toHaveAttribute("aria-expanded","true");
      await create.tap();
      await expect(create).toHaveAttribute("aria-expanded","false");
      const terrain = page.locator("#open-field-terrain");
      await terrain.tap();
      await expect(page.locator("#offline-consultation-modal")).toBeVisible();
      await page.locator("#close-offline-consultation-modal").tap();
      await expect(terrain).toBeFocused();
      const gear = page.locator("#open-interface-settings"), dialog = page.locator("#interface-settings");
      await gear.tap();
      await expect(dialog.locator(".interface-preferences")).toBeHidden();
      await expect(dialog.locator("input:visible")).toHaveCount(6);
      const numbers = dialog.locator('input[type="number"]');
      const boxes = await numbers.evaluateAll(inputs => inputs.map(input => {
        const field = input.getBoundingClientRect(), label = input.labels[0].getBoundingClientRect();
        return [field.right, field.width, Math.abs(field.top + field.height/2 - label.top - label.height/2)];
      }));
      for (const [right,width,delta] of boxes) {
        expect(right).toBe(boxes[0][0]); expect(width).toBe(boxes[0][1]); expect(delta).toBeLessThan(1);
      }
      await numbers.first().tap(); await numbers.first().fill("1");
      const save = dialog.getByRole("button",{name:"Enregistrer"});
      await save.tap();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator("#pwa-settings-message")).toContainText("hors limites");
      await numbers.first().fill("12.5");
      await save.tap(); await expect(dialog).toBeHidden();
      await gear.tap(); await expect(numbers.first()).toHaveValue("12.5");
      await capture(page,"parametres-tactiles-"+viewport.width);
    });
  });
}
test("Carte desktop en paysage de faible hauteur", async ({page}) => {
  await page.setViewportSize({width:1100,height:480});
  await page.goto("/carte");
  await enterSession(page,"gestion");
  await expect(page.locator(".app-brand")).toBeVisible();
  await capture(page,"carte-desktop-bas");
  await page.locator("#open-interface-settings").click();
  const dialog = page.locator("#interface-settings");
  await expect(dialog.locator("input:visible,select:visible")).toHaveCount(3);
  await capture(page,"parametres-desktop-bas");
  await dialog.getByRole("button",{name:"Enregistrer"}).click();
  await expect(dialog).toBeHidden();
});
