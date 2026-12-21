const {test,expect} = require("@playwright/test");
const {servePublicBasemaps} = require("./fixtures/public-basemaps");
const {closeTestSession} = require("./fixtures/close-test-session");
test.skip(!process.env.GEMAPI_TEST_PASSWORD,"Session de qualification sur un cluster jetable.");
test.use({timezoneId:"Europe/Paris"});
test.afterEach(closeTestSession);

test("services sur demande, changement d’échéance, popup et effacement à la déconnexion", async ({page,context,baseURL}) => {
  await servePublicBasemaps(page,context,baseURL);
  const errors=[], calls=[];
  const day="2026-11-30T18:00:00Z", tomorrow="2026-12-01T18:00:00Z";
  page.on("pageerror", e=>errors.push(e.message));
  await context.route("**/*", async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==baseURL) return route.abort();
    const path=u.pathname;
    if (path === "/api/lidar/blocks/v1/plan") return route.fulfill({status:503,json:{detail:"IGN indisponible"}});
    let body;
    if(path==="/api/meteo/precipitations/echances"){
      body={forecast_steps:[day,tomorrow].map((valid_time,i)=>({valid_time,model:i?"ARPEGE":"AROME",label:"J+"+i}))};
    } else if(path==="/api/meteo/precipitations"){
      const time=u.searchParams.get("valid_time");
      body={valid_time:time, model:time===day?"AROME":"ARPEGE",cells:[{bounds:[[45.61,4.73],[45.62,4.75]],value_mm:8}]};
    } else if(path==="/api/hydrometrie/sites"){
      body={type:"FeatureCollection",territory_fingerprint:"essai",features:[{type:"Feature",geometry:{type:"Point",coordinates:[4.74,45.62]},
        properties:{name:"Site de qualification",code_site:"TEMOIN",stations:[]}}]};
    } else if(path==="/api/hydrometrie/mesures"){
      body={territory_fingerprint:"essai",next_offset:null,sites:{TEMOIN:{latest:{height:{value:1.4,source_time:day}},series_resolution:{}}}};
    } else if(path==="/api/hydrometrie/series"){
      body={source:"Vigicrues",series:[{unit:"m",points:[{forecast_time:tomorrow,value:1.5}]}]};
    } else if(path==="/api/ai/chat"){
      body={answer:"Deux digues fictives.",topics:["digues"],executed_queries:["SELECT count(*) FROM digues"]};
    } else return route.fallback();
    expect(route.request().headers()["x-gemapi-context"]).toBeTruthy();
    calls.push(path);
    return route.fulfill({json:body});
  });
  await page.goto("/carte?lat=45.62&lon=4.74&zoom=13");
  await page.getByLabel("Identifiant PostgreSQL").fill("lecteur");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await expect(page.locator("#toggle-heritage")).toBeEnabled({timeout:30000});
  await page.locator("#toggle-map-legend").click();
  const rain=page.locator('[data-layer-toggle="precipitations"]'), hydro=page.locator('[data-layer-toggle="vigicrues"]');
  await expect(rain).toHaveAccessibleName("Prévisions Météo-France");
  await expect(hydro).toHaveAccessibleName("Stations Hub'Eau");
  await expect(page.locator("#lidar-toggle")).toHaveAccessibleName("LiDAR HD 2026");
  await expect(page.locator('.legend-external-group [role="status"]:empty:visible')).toHaveCount(0);
  const spacing = await page.evaluate(() => {
    const top = selector => document.querySelector(selector).getBoundingClientRect().top;
    const hydro = top('[data-layer-toggle="vigicrues"]'), rain = top('[data-layer-toggle="precipitations"]');
    return [rain-hydro, top("#lidar-toggle")-rain,
      top('[data-map-layer="equipements_mesure"]')-top('[data-map-layer="ouvrages_particuliers"]')];
  });
  expect(spacing[2]).toBeGreaterThan(0);
  for (const step of spacing.slice(0,2)) expect(Math.abs(step-spacing[2])).toBeLessThan(2);
  await expect(rain).toBeVisible();
  expect(calls).toEqual([]);
  await rain.check();
  await expect(page.locator("#weather-timeline-provenance")).toHaveText("AROME · cumul 24 h · 30/11/2026 à 19:00");
  await page.locator("#weather-timeline-range").fill("1");
  await expect(page.locator("#weather-timeline-provenance")).toHaveText("ARPEGE · cumul 24 h · 01/12/2026 à 19:00");
  await hydro.check();
  await expect(page.locator(".vigicrues-station-marker")).toHaveCount(1);
  await expect.poll(()=>calls.includes("/api/hydrometrie/mesures")).toBe(true);
  await page.locator("#toggle-map-legend").click();
  const station = page.locator(".vigicrues-station-marker");
  async function toggleTerritory(name, checked) {
    await page.locator("#toggle-map-legend").click();
    await page.locator(`[data-terr-layer="${name}"] [data-terr-visible]`).setChecked(checked);
    await page.locator("#toggle-map-legend").click();
  }
  const before = [...calls];
  await toggleTerritory("bassin",false);
  await toggleTerritory("administratif",false);
  const position = await station.boundingBox();
  const x = position.x + position.width / 2, y = position.y + position.height / 2;
  await expect.poll(() => page.evaluate(([x,y]) =>
    document.elementFromPoint(x,y)?.matches(".territoire-masque"),[x,y])).toBe(true);
  await page.mouse.click(x,y);
  await station.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".leaflet-popup-content")).toHaveCount(0);
  await toggleTerritory("masque",false);
  expect(calls).toEqual(before);
  await station.click();
  const popup = page.locator(".leaflet-popup-content");
  await expect(popup).toContainText("30/11/2026 à 19:00");
  await popup.getByRole("button",{name:"Prévisions Vigicrues"}).click();
  await expect(popup).toContainText("01/12/2026 à 19:00 · 1.5 · m");
  await toggleTerritory("masque",true);
  await expect(popup).toHaveCount(0);
  await page.locator("#toggle-map-legend").click();
  await expect(page.locator("#lidar-toggle")).toBeVisible();
  const decoder = page.locator('script[src="/static/vendor/geotiff/geotiff.js"]');
  await expect(decoder).toHaveCount(0);
  expect(await page.evaluate(() => typeof window.proj4)).toBe("function");
  await page.locator("#lidar-toggle").check();
  await expect(decoder).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => typeof window.GeoTIFF?.fromArrayBuffer)).toBe("function");
  await expect(page.locator("#lidar-status")).toContainText(/503|Aucun SE\/AH/, {timeout:20000});
  await page.locator("#lidar-toggle").uncheck();
  await page.locator("#toggle-map-legend").click();
  await page.locator("#toggle-integrations").click();
  await page.locator("#toggle-ai").click();
  await page.locator("#ai-message").fill("Combien de digues ?");
  await page.locator("#ai-send").click();
  await expect(page.locator(".ai-message-assistant")).toContainText("Deux digues fictives.");
  await page.locator("#session-account").click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/carte");
  await expect(page.getByLabel("Identifiant PostgreSQL")).toBeVisible();
  await expect(page.locator("#toggle-ai")).toBeDisabled();
  await expect(page.locator(".ai-message-assistant")).toHaveCount(0);
  await expect(page.locator(".vigicrues-station-marker")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Hub’Eau réel, délai des premiers marqueurs et de la première page de mesures", async ({page, context, baseURL}) => {
  test.skip(process.env.GEMAPI_TEST_HYDRO_LIVE !== "1", "Recette explicite du fournisseur sur la démonstration jetable");
  test.setTimeout(180000);
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill("lecteur");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await expect(page.locator("#toggle-heritage")).toBeEnabled({timeout:30000});
  await page.locator("#toggle-map-legend").click();
  const hydro = page.locator('[data-layer-toggle="vigicrues"]');
  await hydro.evaluate(input => {
    input.addEventListener("change", () => performance.mark("hydro-start"), {once:true});
    const observer = new MutationObserver(() => {
      if (document.querySelector(".vigicrues-station-marker")) {
        performance.mark("hydro-markers");
        observer.disconnect();
      }
    });
    observer.observe(document.querySelector(".leaflet-marker-pane").parentElement, {subtree:true, childList:true});
  });
  const sites = page.waitForResponse(response => new URL(response.url()).pathname === "/api/hydrometrie/sites", {timeout:90000});
  const measurements = page.waitForResponse(response => new URL(response.url()).pathname === "/api/hydrometrie/mesures", {timeout:120000});
  // Une défaillance du catalogue termine le test avant la réception des mesures.
  measurements.catch(() => {});
  await hydro.check();
  const catalogue = await sites;
  expect(catalogue.status()).toBe(200);
  expect((await catalogue.json()).features.length).toBeGreaterThan(0);
  await expect(page.locator(".vigicrues-station-marker").first()).toBeVisible({timeout:90000});
  const response = await measurements;
  expect(response.status()).toBe(200);
  const data = await response.json();
  const metrics = await page.evaluate(() => {
    const start = performance.getEntriesByName("hydro-start")[0].startTime;
    return {marqueurs:document.querySelectorAll(".vigicrues-station-marker").length,
      premier_marqueur_ms:Math.round(performance.getEntriesByName("hydro-markers")[0].startTime-start),
      premiere_page_lue_ms:Math.round(performance.now()-start)};
  });
  expect(metrics.marqueurs).toBeGreaterThan(0);
  expect(metrics.premiere_page_lue_ms).toBeGreaterThanOrEqual(metrics.premier_marqueur_ms);
  console.info("Recette Hub’Eau", JSON.stringify({...metrics, sites_interroges:Object.keys(data.sites).length}));
});
