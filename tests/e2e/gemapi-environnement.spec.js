const {test, expect} = require("@playwright/test");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "La démonstration PostgreSQL jetable est requise.");
test.afterEach(closeTestSession);

test("légende de pluie et états des fournisseurs sur données simulées", async ({page,context,baseURL}) => {
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const end = "2026-12-10T00:00:00Z";
  const start = "2026-12-09T00:00:00Z";
  const marker = (id, x, percent, state, mm) => ({id, name:id, coordinates:[x,45.68], license:{code:0}, sources:[],
    periods:{1:{start,end,percent,valid:percent === 80 ? 20 : 19,expected:24,state,mm}}});
  const stations = [marker("Station nulle",4.74,80,"partiel",0), marker("Station insuffisante",4.75,79,"insuffisant",5)];
  const cell = (x, site, mm) => ({type:"Feature",geometry:{type:"Polygon",coordinates:[[
    [x,45.675],[x+.009,45.675],[x+.009,45.685],[x,45.685],[x,45.675],
  ]]},properties:{site,mm,partial:site===0}});
  let observed = {status:"configuration",stale:true,stations:[]}, surfaceReads = 0;
  await page.route("**/api/environnement/pluviometrie", route => route.fulfill({json:observed}));
  await page.route("**/api/environnement/pluviometrie/surface?*", route => {
    surfaceReads++;
    const idw = new URL(route.request().url()).searchParams.get("method") === "idw";
    return route.fulfill({json:{type:"FeatureCollection",sites:[],classes:[{max:0,color:"#e0f1fc"}],grid:null,
      features:idw ? [] : [cell(4.735,0,0),cell(4.745,1,null)],
      reason:idw ? "Interpolation indisponible · trois sites admissibles non alignés requis." : ""}});
  });
  await page.route("**/api/meteo/precipitations/echances", route => route.fulfill({status:503,json:{detail:{code:"authentification"}}}));
  await page.route("**/api/hydrometrie/sites", route => route.fulfill({json:{type:"FeatureCollection",features:[]}}));
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill("gestion");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await page.getByRole("button",{name:"Légende",exact:true}).click();
  await page.locator("#rain-stations").check();
  const status = page.locator("#rain-status");
  await expect(status).toHaveText("Configuration manquante.");
  await expect(status).toHaveAttribute("data-warning", "");
  await expect(page.locator("#rain-method")).toHaveValue("thiessen");
  expect(surfaceReads).toBe(0);
  const sameLine = await page.locator(".rain-selectors>label").evaluateAll(nodes =>
    nodes[0].getBoundingClientRect().top === nodes[1].getBoundingClientRect().top);
  expect(sameLine).toBe(true);

  observed = {status:"indisponible",stale:true,stations};
  await page.evaluate(() => dispatchEvent(new Event("gemapi:territoire-service")));
  await expect(status).toHaveText("Données non actualisées.");
  await expect(status).not.toHaveAttribute("data-warning", "");
  await expect(page.locator(".rain-marker:not(.unavailable)")).toHaveCount(1);
  await expect(page.locator(".rain-marker.unavailable")).toHaveCount(1);
  await expect(page.locator('#map path[fill="#e0f1fc"]')).toBeAttached();
  await expect(page.locator('#map path[fill="#acb4ba"]')).toBeAttached();
  await expect(page.locator("#rain-scale")).toContainText("0 mm");
  await page.locator("#rain-method").selectOption("idw");
  await expect(page.locator("#rain-scale")).toContainText("trois sites admissibles");
  await expect(page.locator('#map path[fill="#acb4ba"]')).toHaveCount(0);
  await page.locator("#rain-stations").uncheck();
  await page.locator("#rain-stations").check();
  await expect(page.locator("#rain-method")).toHaveValue("thiessen");

  await page.locator('[data-layer-toggle="precipitations"]').check();
  const weather = page.locator("#weather-status");
  await expect(weather).toHaveText("Accès refusé.");
  await expect(weather).toHaveAttribute("data-warning", "");
  await expect(page.locator("#rain-stations")).not.toBeChecked();
  await page.locator('[data-layer-toggle="vigicrues"]').check();
  const hydro = page.locator("#hydro-status");
  await expect(hydro).toHaveText("Aucune donnée disponible.");
  await expect(hydro).not.toHaveAttribute("data-warning", "");
  expect(await weather.evaluate(node => getComputedStyle(node).fontSize))
    .toBe(await hydro.evaluate(node => getComputedStyle(node).fontSize));

  const layer = page.locator('[data-layer-toggle="vigicrues"]');
  await layer.uncheck();
  await page.route("**/api/hydrometrie/sites", route => route.fulfill({json:{
    type:"FeatureCollection",features:[{type:"Feature",geometry:{type:"Point",coordinates:[4.74,45.68]},
      properties:{name:"Site témoin",code_site:"TEST"}}]}}));
  await page.route("**/api/hydrometrie/mesures", route => route.fulfill({json:{sites:{TEST:{latest:{}}}}}));
  await page.route("**/api/hydrometrie/series?*", route => route.fulfill({json:{
    source:"Vigicrues",series:[{unit:"m",points:[{forecast_time:end,minimum:0,mean:1,maximum:2}]}]}}));
  await Promise.all([page.waitForResponse("**/api/hydrometrie/mesures"),layer.check()]);
  await page.locator(".vigicrues-station-marker").dispatchEvent("click");
  await page.getByRole("button",{name:"Prévisions Vigicrues"}).click();
  await expect(page.locator(".leaflet-popup-content")).toContainText("Min 0 · Moy 1 · Max 2 · m");
});
