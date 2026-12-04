const {test, expect} = require("@playwright/test");
const path = require("node:path");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");
const {servePublicBasemaps} = require("./fixtures/public-basemaps");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Session de qualification sur PostGIS jetable");
test.use({hasTouch:true, permissions:["geolocation"], geolocation:{latitude:45.62, longitude:4.74}});
test.afterEach(closeTestSession);
test.beforeEach(async ({page,context,baseURL}) => {
  await servePublicBasemaps(page,context,baseURL);
  await page.addInitScript(() => {
    const nativeMatch = window.matchMedia.bind(window);
    window.matchMedia = query => {
      const result = nativeMatch(query);
      if (query === "(display-mode: standalone)") Object.defineProperty(result,"matches",{value:true});
      return result;
    };
  });
  await page.goto("/carte");
  await enterSession(page, "gestion");
});

for (const viewport of [{width:390,height:844}, {width:844,height:390}]) {
  test.describe(viewport.width+" px", () => {
    test.use({viewport});
    test("contraste des commandes Waze et GPS, suivi tactile", async ({page}) => {
      for (const id of ["open-directions","locate-map"]) {
        const button = page.locator("#"+id);
        await expect(button).toBeVisible();
        const stroke = button.locator("svg path").first();
        await expect(stroke).toHaveCSS("stroke", "rgb(255, 255, 255)");
        await expect(stroke).toHaveCSS("fill","none");
        await expect(stroke).toHaveCSS("opacity","1");
      }
      const locate = page.locator("#locate-map");
      await locate.tap();
      await expect(locate).toHaveAttribute("aria-pressed","true");
      await expect(page.locator(".user-position-marker")).toBeVisible();
      if (process.env.GEMAPI_HEADER_CAPTURES) await page.screenshot({
        path:path.join(process.env.GEMAPI_HEADER_CAPTURES,"gps-"+viewport.width+".png")
      });
      await locate.tap();
      await expect(locate).toHaveAttribute("aria-pressed","false");
    });
  });
}
