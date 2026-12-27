const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");
const {servePublicBasemaps} = require("./fixtures/public-basemaps");
const {writeFile} = require("node:fs/promises");
const groups = ["Suivi du patrimoine","Prestations","Composants du patrimoine","Digues et tronçons",
  "Aménagements hydrauliques","Milieux naturels","Cours d’eau","Territoire","Fonds de carte"];

// Centres et emprises projetées de reference/montagny/scenes.json, charte v0.1.0.
const scenes = [
  ["territoire", [501695.56,5704914.41,572015.30,5752303.80]],
  ["se", [543243.78,5710395.40,551524.86,5715976.13]],
  ["ah", [544612.05,5710656.72,547926.86,5712890.62]],
  ["points", [542859.51,5714801.27,544554.39,5715943.47]],
  ["mixte", [545037.85,5711538.66,547155.83,5712965.99]],
];
test.skip(!process.env.GEMAPI_TEST_PASSWORD,"Montagny jetable requis.");
test.use({viewport:{width:1280,height:850},hasTouch:true,trace:"off"});
test.afterEach(closeTestSession);

async function frame(page, extent, requirePoint = true) {
  await page.evaluate(([xmin,ymin,xmax,ymax]) => {
    const map = window.charterMap, crs = L.CRS.EPSG3857;
    map.fitBounds(L.latLngBounds(crs.unproject(L.point(xmin,ymin)),crs.unproject(L.point(xmax,ymax))),{animate:false});
  },extent);
  await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
  if (requirePoint) await expect(page.locator(".desordre-point-marker").first()).toBeVisible({timeout:45000});
  await page.mouse.move(110,25);
  await expect.poll(()=>page.evaluate(()=>{let loading=false; charterMap.eachLayer(layer=>{if(layer instanceof L.GridLayer && layer.isLoading()) loading=true;}); return loading;}),{timeout:30000}).toBe(false);
}

test("Cinq scènes communes, classification, fonds, thèmes et PWA", async ({page,context,baseURL}, info) => {
  test.setTimeout(360000);
  await servePublicBasemaps(page,context,baseURL);
  await context.addInitScript(() => {
    Object.defineProperty(window,"L",{configurable:true,set(leaflet) {
      Object.defineProperty(window,"L",{value:leaflet,writable:true,configurable:true});
      leaflet.Map.addInitHook(function () { window.charterMap = this; });
    }});
  });
  // Qualification locale facultative sur IGN réel, limitée à 120 tuiles Plan et 40 orthophotos uniques
  // et sans transférer de cookies, en-têtes ou identifiant de session.
  const real = {enabled:process.env.GEMAPI_CHARTER_IGN==="1", plan:{success:0,failed:0,limited:0}, ortho:{success:0,failed:0,limited:0}};
  const tiles = new Map();
  await context.route("**/basemap/recette/ign-{plan,ortho}/**",async route => {
    if (!real.enabled) return route.fallback();
    const [,id,z,x,y,format] = new URL(route.request().url()).pathname.match(/recette\/(ign-(?:plan|ortho))\/(\d+)\/(\d+)\/(\d+)\.(png|jpeg)$/) || [];
    if (!id) return route.fallback();
    const metrics = id === "ign-ortho" ? real.ortho : real.plan;
    if (metrics.failed) return route.fallback();
    const key = [id,z,x,y].join("/");
    if (!tiles.has(key)) {
      if ([...tiles.keys()].filter(key=>key.startsWith(id+"/")).length >= (id==="ign-ortho"?40:120)) { metrics.limited++; return route.fallback(); }
      const ortho = id === "ign-ortho";
      const query = new URLSearchParams({SERVICE:"WMTS",VERSION:"1.0.0",REQUEST:"GetTile",STYLE:"normal",
        LAYER:ortho?"HR.ORTHOIMAGERY.ORTHOPHOTOS":"GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2",
        TILEMATRIXSET:ortho?"PM_6_19":"PM_0_19",TILEMATRIX:z,TILECOL:x,TILEROW:y,FORMAT:"image/"+format});
      tiles.set(key,(async () => {
        try {
          const response = await fetch("https://data.geopf.fr/wmts?"+query,{redirect:"error",signal:AbortSignal.timeout(6000)});
          if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) throw Error("IGN indisponible");
          const body = Buffer.from(await response.arrayBuffer());
          if (!body.length || body.length > 2000000) throw Error("Tuile invalide");
          metrics.success++; return body;
        } catch { metrics.failed++; return null; }
      })());
    }
    const body = await tiles.get(key);
    return body ? route.fulfill({body,contentType:"image/"+format}) : route.fallback();
  });
  const errors = [];
  page.on("pageerror",error => errors.push(error.message));
  await page.goto("/");
  await enterSession(page,"gestion");
  await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
  await page.locator("#toggle-map-legend").click();
  const legend=page.locator("#map-legend");
  await expect(legend.getByText("Suivi du patrimoine",{exact:true})).toBeVisible();
  expect(await legend.locator("#legend-business-layers > details > summary").allTextContents()).toEqual(
    groups);
  await expect(legend.locator(".legend-external-group details > summary")).toHaveText(["Météorologie","Hydrométrie"]);
  expect(await legend.locator("#legend-business-layers > details").evaluateAll(sections =>
    sections.map(section=>Array.from(section.querySelectorAll("input[data-map-layer], input[data-terr-visible]"))
      .map(input=>input.dataset.mapLayer || input.closest("[data-terr-layer]").dataset.terrLayer))))
    .toEqual([["desordres","observations"],["prestations"],
      ["vegetation","parties_physiques","structures_constitutives","ouvrages_particuliers","reseaux_equipements",
        "ouvrages_hydrauliques","equipements_mesure","cheminements"],
      ["digues","troncons_virtuels","systemes"],["ah_sections","ah_ouvrage","ah_stockage","ah"],["milieux_naturels"],
      ["cours_eau"],["masque","administratif","communes","bassin"],[]]);
  const componentHeading = legend.getByText("Composants du patrimoine",{exact:true});
  await componentHeading.click();
  await expect(legend.locator('[data-map-layer="vegetation"]')).toBeHidden();
  await componentHeading.click();
  await expect(legend.locator('[data-map-layer="vegetation"]')).toBeChecked();
  await expect(legend.locator('[data-map-layer="prestations"]')).not.toBeChecked();
  await legend.locator('[data-map-layer="prestations"]').check();
  await legend.getByRole("radio",{name:"PLANIGNV2 raster",exact:true}).check();
  await expect(page.locator("#map .leaflet-control-attribution")).toContainText("IGN");
  await expect(page.locator("#map .leaflet-control-attribution")).toBeVisible();
  await page.locator("#toggle-map-legend").click();
  for (const [id,extent] of scenes) {
    await frame(page,extent);
    await expect(page.locator("#map .charter-map-label > span[style*='color']")).toHaveCount(0);
    await page.screenshot({path:info.outputPath(id+".png")});
  }
  await frame(page,scenes[1][1]);
  await page.evaluate(() => {
    const pane = layer => layer.options?.pane;
    const trace = Object.values(charterMap._layers).find(layer =>
      pane(layer) === LeafletLayerOrder.paneFor("digues","LineString") && layer.getBounds);
    charterMap.setView(trace.getBounds().getCenter(),17,{animate:false});
  });
  await expect(page.locator("#map .charter-map-label [data-family='digues']").first()).toBeVisible();
  await expect(page.locator("#map .charter-map-label [data-family='troncons_virtuels']").first()).toBeVisible();
  await expect(page.locator("#map .charter-map-label > span[style*='color']")).toHaveCount(0);
  await frame(page,scenes[3][1]);
  const component = page.locator(".leaflet-gemapi-ouvrages_particuliers_point-pane .charter-point-marker").first();
  await component.hover();
  await expect(page.locator(".leaflet-tooltip-pane .leaflet-tooltip")).toBeVisible();
  await page.screenshot({path:info.outputPath("infobulle.png")});
  await page.locator("#toggle-map-legend").click();
  await legend.getByRole("button",{name:"Afficher les catégories · Désordres"}).click();
  for (const choice of await legend.locator("#legend-categories-desordres input").all()) await choice.check();
  await legend.getByRole("button",{name:"Afficher les catégories · Prestations"}).click();
  for (const choice of await legend.locator("#legend-categories-prestations input").all()) await choice.check();
  await page.screenshot({path:info.outputPath("classifications.png")});
  await legend.locator(".navigation-panel-scroll").evaluate(el=>el.scrollTop=el.scrollHeight);
  await page.screenshot({path:info.outputPath("legende-contexte.png")});
  await legend.getByRole("radio",{name:"BD ORTHO IGN",exact:true}).check();
  await expect( page.locator(".territoire-trait-bassin").first()).toHaveAttribute("stroke","#FFFFFF");
  await page.locator("#toggle-map-legend").click();
  await frame(page,scenes[4][1]);
  // Chaque tracé violet avec liseré doit être peint après celui-ci, y
  // compris dans un même pane. Le chemin blanc ne masque pas la teinte.
  const strokes = await page.evaluate(()=>{
    const paths = [...document.querySelectorAll('#map path[stroke="#8C43B5"]')];
    return paths.map(path => {
      const siblings = [...path.parentElement.children];
      const white = siblings.filter(item=>item.getAttribute("d")===path.getAttribute("d") &&
        item.getAttribute("stroke")==="#FFFFFF");
      return white.length ? white.some(item=>siblings.indexOf(item)<siblings.indexOf(path)) : null;
    }).filter(value=>value!==null);
  });
  expect(strokes.length).toBeGreaterThan(0);
  expect(strokes.every(Boolean)).toBe(true);
  await page.screenshot({path:info.outputPath("orthophoto.png")});
  await page.locator("#open-interface-settings").click();
  await page.locator("#interface-theme").selectOption("dark");
  await page.locator("#interface-settings .app-modal-close").click();
  await page.screenshot({path:info.outputPath("orthophoto-theme-sombre.png")});
  expect(errors).toEqual([]);
  await writeFile(info.outputPath("fonds.json"),JSON.stringify(real,null,2));
  if (process.env.GEMAPI_TEST_LIDAR_REQUESTS) {
    // Une fenêtre réduite au sein du RC, pour conserver des acquisitions bornées.
    await frame(page,[546000,5712000,546430,5712400],false);
    await page.locator("#toggle-map-legend").click();
    await legend.locator("#lidar-toggle").check();
    await expect(legend.locator("#lidar-range")).not.toHaveText("Aucune altitude",{timeout:90000});
    const order = await page.evaluate(()=>[charterMap.getPane("lidarRelief"),
      charterMap.getPane(LeafletLayerOrder.paneFor("prestations","Polygon")),
      charterMap.getPane(LeafletLayerOrder.paneFor("desordres","Point"))].map(p=>Number(p.style.zIndex)));
    expect(order[0]).toBeLessThan(order[1]);
    expect(order[1]).toBeLessThan(order[2]);
    await page.screenshot({path:info.outputPath("lidar-fixture.png")});
    await legend.locator("#lidar-toggle").uncheck();
    await page.locator("#toggle-map-legend").click();
  }
  const mobile = await context.newPage();
  await mobile.setViewportSize({width:390,height:844});
  await mobile.addInitScript(()=>{
    const match=window.matchMedia.bind(window);
    window.matchMedia=q=>q==="(display-mode: standalone)"?{matches:true,addEventListener(){},removeEventListener(){}}:match(q);
  });
  await mobile.goto("/carte");
  await expect(mobile.locator(".app-header")).toHaveAttribute("data-runtime","standalone");
  await expect(mobile.locator("#toggle-map-search")).toBeEnabled({timeout:60000});
  await expect(mobile.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
  await frame(mobile,scenes[3][1]);
  await mobile.screenshot({path:info.outputPath("pwa-portrait.png")});
  await mobile.locator("#toggle-map-legend").click();
  await expect(mobile.locator("#legend-business-layers > details > summary")).toHaveText(groups);
  await expect(mobile.locator("#map .charter-map-label > span[style*='color']")).toHaveCount(0);
  await expect(mobile.locator(".legend-external-group")).toBeHidden();
  await mobile.screenshot({path:info.outputPath("pwa-legende.png")});
  await mobile.close();
  await writeFile(info.outputPath("fonds.json"),JSON.stringify(real,null,2));
});
