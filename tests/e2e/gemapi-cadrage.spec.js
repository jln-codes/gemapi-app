const {expectLoginOnly} = require("./fixtures/session-login");
const {test, expect} = require("@playwright/test");
const path = require("node:path");
const {servePublicBasemaps,tilePrefix} = require("./fixtures/public-basemaps");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_CADRAGE || !process.env.GEMAPI_TEST_PASSWORD, "Base de cadrage jetable requise.");
test.use({trace:"off"});

test.afterEach(closeTestSession);
test.beforeEach(async ({context, baseURL}) => {
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await context.addInitScript(() => {
    Object.defineProperty(window, "L", {
      configurable:true,
      set(leaflet) {
        Object.defineProperty(window, "L", {value:leaflet, writable:true, configurable:true});
        const createMap = leaflet.map;
        leaflet.map = (...args) => {
          const map = createMap(...args);
          map.options.inertia = false;
          return window.qualificationMap = map;
        };
      },
    });
  });
});

const center = page => page.evaluate(() => {
  const {lat, lng} = window.qualificationMap.getCenter();
  return [lat, lng].map(value => Math.round(value * 1000) / 1000);
});

async function expectCenter(page, lat, lon, tolerance = 0.003) {
  await expect.poll(async () => {
    const [actualLat, actualLon] = await center(page);
    return Math.hypot(actualLat-lat,actualLon-lon);
  },{timeout:30000}).toBeLessThan(tolerance);
}

async function connect(page, destination = "/") {
  if (destination) await page.goto(destination);
  await page.getByLabel("Identifiant PostgreSQL").fill("lecteur");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await expect(page.locator("#toggle-map-search")).toBeEnabled({timeout:45000});
}

async function openTerritoryLegend(page) {
  await page.getByRole("button",{name:"Légende",exact:true}).click();
  await expect(page.locator("#map-legend")).toBeVisible();
  const collapsedContext = page.locator("#legend-territories:not([open]) > summary");
  if (await collapsedContext.isVisible()) await collapsedContext.click();
  return page.locator("#legend-territories");
}

async function capture(page, filename) {
  if (process.env.GEMAPI_CADRAGE_CAPTURES)
    await page.screenshot({path:path.join(process.env.GEMAPI_CADRAGE_CAPTURES, filename + ".png")});
}

async function territoryPixels(page, locations = {
  superposition:[48.23,2.28], bassinSeul:[48.25,2.43],
  trouBassin:[48.20,2.25], trouAdministratif:[48.16,2.16], ilotBassin:[48.255,2.48],
  ilotAdministratif:[48.15,2.55], administratifSeul:[48.28,2.06], exterieur:[48.29,2.51],
}, withTiles = false, withForeground = false) {
  // Un fond uniforme permet de mesurer l'opacité réellement affichée sous les contours.
  const image = await page.screenshot({scale:"css", style:`
    #map { background: rgb(0, 80, 160) }
    #map :is(${withTiles ? "" : ".leaflet-tile-pane,"}
        ${withForeground ? "" : ".leaflet-overlay-pane, .leaflet-marker-pane, [class*='leaflet-gemapi-'],"}
        .leaflet-control-container), .map-crosshair, #map-legend, .navigation-tabs { visibility: hidden }
  `});
  return page.evaluate(async ({png,locations}) => {
    const image = new Image();
    image.src = "data:image/png;base64," + png;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image,0,0);
    const map = window.qualificationMap;
    const {x,y} = map.getContainer().getBoundingClientRect();
    return Object.fromEntries(Object.entries(locations).map(([key,coords]) => {
      const point = map.latLngToContainerPoint(coords);
      return [key,[...ctx.getImageData(Math.round(x+point.x),Math.round(y+point.y),1,1).data].slice(0,3)];
    }));
  },{png:image.toString("base64"),locations});
}

test("priorité administrative, masque multipartie et focus hors des contours", async ({page}) => {
  test.setTimeout(180000);
  const bounds = page.waitForResponse(r => new URL(r.url()).pathname === "/api/consultation/emprise-initiale");
  await connect(page);
  expect((await (await bounds).json()).source).toBe("administratif");
  await expect.poll(async () => (await center(page))[1]).toBeCloseTo(2.3, 1);
  const mask = page.locator("#map path.territoire-masque");
  await expect(mask).toBeAttached();
  await openTerritoryLegend(page);
  const coverage = await mask.evaluate((element) => {
    const map = window.qualificationMap;
    const clip = document.querySelector(element.getAttribute("clip-path").slice(4,-1) + " path");
    return [[48.26,2.25], [48.15,2.55], [48.15,2.15], [48.35,2.46]].map(latLng => {
      const point = map.latLngToLayerPoint(latLng);
      return [element,clip].every(path => path.isPointInFill(new DOMPoint(point.x,point.y)));
    });
  });
  expect(coverage).toEqual([false,false,true,true]);
  await capture(page,"masque-ilots-et-trou");
  await expect(page.locator("[data-terr-locate]")).toHaveCount(0);
  await page.locator('[data-terr-layer="administratif"] [data-terr-visible]').check();
  await expect(page.locator(".territoire-trait-administratif")).toBeAttached();
  await page.locator('[data-terr-layer="bassin"] [data-terr-visible]').check();
  await page.evaluate(() => window.qualificationMap.setView([45.6,4.7], 10, {animate:false}));
  await expect.poll(async () => (await center(page))[1]).toBeCloseTo(4.7, 1);
  await expect.poll(() => page.evaluate(() => Boolean(window.qualificationMap.options.maxBounds))).toBe(false);
  await capture(page,"bassin-hors-contour");
  await page.reload({waitUntil:"domcontentloaded"});
  await expect(page.getByRole("button",{name:"Légende",exact:true})).toBeEnabled({timeout:45000});
  await expect(mask).toBeAttached({timeout:45000});
  await page.getByRole("button",{name:/Se déconnecter$/}).click();
  await expect(mask).toHaveCount(0);
});

test("adresse explicite conservée à la connexion, focus d'objet et lien invalide", async ({page}) => {
  test.setTimeout(240000);
  const address = "/carte?lat=44.123&lon=-2.456&zoom=9";
  await page.goto(address,{waitUntil:"domcontentloaded"});
  await expectLoginOnly(page);
  await connect(page, null);
  await expectCenter(page,44.123,-2.456);
  await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});

  const river = await page.evaluate(async () => {
    const auth = await (await fetch("/api/auth/me")).json();
    const data = await (await fetch("/api/consultation/recherche?famille=cours_eau&q=T%C3%A9moin%20hors%20contour",
      {headers:{"X-Gemapi-Context":auth.context}})).json();
    return data.items[0].id;
  });
  const objectExtent = page.waitForResponse(r => new URL(r.url()).pathname ===
    "/api/consultation/cours_eau/" + river + "/emprise",{timeout:45000});
  await page.goto(address + "&entity=cours_eau&id=" + river,{waitUntil:"domcontentloaded"});
  expect((await objectExtent).status()).toBe(200);
  await expect(page.locator("#map-read-detail")).toContainText("Témoin hors contour");
  await expectCenter(page,47.005,-0.99,0.02);
  await capture(page,"objet-hors-contour");
  const fallback = page.waitForResponse("**/api/consultation/emprise-initiale",{timeout:45000});
  await page.goto("/carte?lat=99&lon=0&zoom=12&entity=cours_eau&id=00000000-0000-4000-8000-000000000000",
    {waitUntil:"domcontentloaded"});
  expect((await (await fallback).json()).source).toBe("administratif");
  await expect.poll(async () => (await center(page))[1],{timeout:30000}).toBeCloseTo(2.3, 1);
});

test("une réponse initiale retardée respecte le déplacement manuel et le GPS", async ({page,context}) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({latitude:46.23,longitude:-1.5,accuracy:10});
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = query => {
      const result = original(query);
      if (query === "(display-mode: standalone)") Object.defineProperty(result,"matches",{value:true});
      return result;
    };
  });
  let release;
  let delayed = new Promise(resolve => { release = resolve; });
  await page.route("**/api/consultation/emprise-initiale",async route => {
    const response = await route.fetch();
    await delayed;
    await route.fulfill({response});
  });
  const pendingPan = page.waitForRequest("**/api/consultation/emprise-initiale");
  await connect(page);
  await pendingPan;
  const map = await page.locator("#map").boundingBox();
  const x = map.x + map.width / 2, y = map.y + map.height / 2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+150,y+80,{steps:8});
  await page.mouse.up();
  const dragged = await center(page);
  expect(dragged).not.toEqual([46.8,2.5]);
  const landed = page.waitForResponse("**/api/consultation/emprise-initiale");
  release();
  expect((await landed).status()).toBe(200);
  await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
  expect(await center(page)).toEqual(dragged);

  delayed = new Promise(resolve => { release = resolve; });
  const pendingGps = page.waitForRequest("**/api/consultation/emprise-initiale");
  await page.goto("/carte");
  await pendingGps;
  await expect(page.locator("#toggle-map-search")).toBeEnabled();
  await page.locator("#locate-map").click();
  await expectCenter(page,46.23,-1.5);
  const gpsResponse = page.waitForResponse("**/api/consultation/emprise-initiale");
  release();
  expect((await gpsResponse).status()).toBe(200);
  await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
  await expectCenter(page,46.23,-1.5);
});

test("la PWA hors ligne lit l'adresse et ne restitue aucun contour privé", async ({page,context}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", {value:true});
  });
  await page.setViewportSize({width:390,height:844});
  await connect(page);
  const legend = await openTerritoryLegend(page);
  await expect(page.locator(".app-header")).toHaveAttribute("data-runtime","standalone");
  for (const [key,opacity] of [["masque","100"], ["bassin","0"], ["administratif","0"]]) {
    const control = legend.locator(`[data-terr-layer="${key}"]`);
    await expect(control.locator("[data-terr-visible]")).toBeChecked();
    await expect(control.locator("[data-terr-opacity]")).toHaveValue(opacity);
  }
  await expect(page.locator("#map path.territoire-masque")).toBeAttached();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {timeout:45000}).toBe(true);
  const cached = await page.evaluate(async () => {
    const entries = await Promise.all((await caches.keys()).map(async key => (await caches.open(key)).keys()));
    return entries.flat().some(request => new URL(request.url).pathname.startsWith("/api/territoires/"));
  });
  expect(cached).toBe(false);
  await page.close();
  await context.setOffline(true);
  const offline = await context.newPage();
  await offline.goto("/carte?lat=45.5&lon=4.25&zoom=10");
  await expectCenter(offline,45.5,4.25);
  await expect(offline.locator("#map path.territoire-masque")).toHaveCount(0);
  await expect(offline.locator("#toggle-map-search")).toBeDisabled();
  await capture(offline,"coordonnees-hors-ligne");
  await offline.goto("/carte");
  await expectCenter(offline,46.8,2.5);
});

test("opacités indépendantes, contours superposés et légende PWA", async ({page,context,baseURL}) => {
  test.setTimeout(360000);
  await servePublicBasemaps(page,context,baseURL);
  let geometryReads = 0;
  page.on("request", request => {
    if (new URL(request.url()).searchParams.get("geometrie") === "true") geometryReads++;
  });
  await page.route("**/api/territoires/administratif?geometrie=true",route => route.fulfill({json:{
    effectif:1,features:[{type:"Feature",properties:{},geometry:{type:"MultiPolygon",coordinates:[
      [[[2,48],[2.4,48],[2.4,48.4],[2,48.4],[2,48]],
       [[2.1,48.1],[2.1,48.2],[2.2,48.2],[2.2,48.1],[2.1,48.1]]],
      [[[2.5,48.1],[2.6,48.1],[2.6,48.2],[2.5,48.2],[2.5,48.1]]],
    ]}}],
  }}));
  await page.route("**/api/territoires/bassin?geometrie=true", route => route.fulfill({json:{
    effectif:1,features:[{type:"Feature",geometry:{type:"MultiPolygon",coordinates:[
      [
        [[2.12,48.13],[2.46,48.13],[2.46,48.28],[2.40,48.28],[2.40,48.32],[2.12,48.32],[2.12,48.13]],
        [[2.24,48.19],[2.24,48.22],[2.27,48.22],[2.27,48.19],[2.24,48.19]],
      ],
      [[[2.47,48.24],[2.49,48.24],[2.49,48.27],[2.47,48.27],[2.47,48.24]]],
    ]},properties:{}}],
  }}));
  await page.route("**/api/consultation/couches/communes?*", route => route.fulfill({json:{
    type:"FeatureCollection",features:[{type:"Feature",id:"00000000-0000-4000-8000-000000000850",
      properties:{libelle:"Commune de qualification"},geometry:{type:"Polygon",coordinates:[
        [[2.26,48.18],[2.33,48.18],[2.33,48.26],[2.26,48.26],[2.26,48.18]],
      ]}}],suite:null,
  }}));
  await connect(page);
  const legend = await openTerritoryLegend(page);
  await expect(legend.locator('label:has(> input[type="checkbox"])')).toHaveText([
    "Masque extérieur", "Bassin versant", "Contour administratif", "Communes", "LiDAR HD 2026",
  ]);
  const layers = [
    ["masque", ".territoire-masque"],
    ["administratif", ".territoire-aplat-administratif"],
    ["bassin", ".territoire-aplat-bassin"],
  ];
  for (const [key,selector] of layers) {
    const opacity = key === "masque" ? 100 : 0;
    const control = legend.locator(`[data-terr-layer="${key}"]`);
    await expect(control.locator("[data-terr-visible]")).toBeChecked();
    await expect(control.locator("[data-terr-opacity]")).toHaveValue(String(opacity));
    await expect(page.locator(selector)).toHaveAttribute("fill-opacity",String(opacity / 100),{timeout:30000});
  }
  expect(geometryReads).toBe(2);
  await expect(page.locator("#map [class*='leaflet-gemapi-'] path").first()).toBeAttached({timeout:45000});

  async function setOpacity(key,value) {
    await legend.locator(`[data-terr-layer="${key}"] input[type=range]`).evaluate((slider,value) => {
      slider.value = String(value);
      slider.dispatchEvent(new Event("input",{bubbles:true}));
      slider.dispatchEvent(new Event("change",{bubbles:true}));
    },value);
    await expect(legend.locator(`[data-terr-layer="${key}"] output`)).toHaveText(value + " %");
  }

  const fond = [0,80,160], blanc = [255,255,255];
  await page.evaluate(() => window.qualificationMap.setView([48.23,2.30],11,{animate:false}));
  const contourCommun = {trait:[48.30,2.40]};
  async function expectRedOutline() {
    const {trait:[red,green,blue]} = await territoryPixels(page,contourCommun);
    // Tolérer l'anticrénelage là où les deux contours sont confondus.
    expect(red).toBeGreaterThan(Math.max(125, 2 * green, 2 * blue));
  }
  await expectRedOutline();
  await setOpacity("masque",0);
  const transparent = {superposition:fond, bassinSeul:fond, trouBassin:fond, trouAdministratif:fond,
    ilotBassin:fond, ilotAdministratif:fond, administratifSeul:fond, exterieur:fond};
  expect(await territoryPixels(page)).toEqual(transparent);

  await setOpacity("bassin",50);
  const at50 = await territoryPixels(page);
  const demi = at50.bassinSeul;
  expect(demi).not.toEqual(fond);
  expect(demi).not.toEqual(blanc);
  expect(at50).toEqual({...transparent, bassinSeul:demi, ilotBassin:demi, trouAdministratif:demi});
  await setOpacity("administratif",100);
  const admin = {superposition:blanc, trouBassin:blanc, administratifSeul:blanc, ilotAdministratif:blanc};
  expect(await territoryPixels(page)).toEqual({...at50, ...admin});
  await setOpacity("masque",100);
  const all = {...at50, ...admin, exterieur:blanc};
  expect(await territoryPixels(page)).toEqual(all);

  await setOpacity("bassin",0);
  expect(await territoryPixels(page)).toEqual({...transparent, ...admin, exterieur:blanc});
  await setOpacity("bassin",50);
  const adminToggle = legend.getByRole("checkbox",{name:"Contour administratif",exact:true});
  await adminToggle.uncheck();
  await expect(page.locator(".territoire-aplat-administratif")).toHaveCount(0);
  expect(await territoryPixels(page)).toEqual({...at50, trouBassin:blanc, administratifSeul:blanc, ilotAdministratif:blanc, exterieur:blanc});
  expect(Math.max(...(await territoryPixels(page,contourCommun)).trait)).toBeLessThan(75);
  await adminToggle.check();
  await expect(page.locator(".territoire-aplat-administratif")).toBeAttached();
  expect(await territoryPixels(page)).toEqual(all);

  const basinToggle = legend.getByRole("checkbox",{name:"Bassin versant",exact:true});
  await basinToggle.uncheck();
  await expect(page.locator(".territoire-aplat-bassin")).toHaveCount(0);
  const toutBlanc = Object.fromEntries(Object.keys(transparent).map(key => [key,blanc]));
  expect(await territoryPixels(page)).toEqual(toutBlanc);
  await setOpacity("administratif",0);
  expect(await territoryPixels(page)).toEqual({...toutBlanc, ...Object.fromEntries(Object.keys(admin).map(key => [key,fond]))});
  const maskToggle = legend.getByRole("checkbox",{name:"Masque extérieur",exact:true});
  for (const basin of [false,true]) {
    await basinToggle.setChecked(basin);
    for (const administrative of [false,true]) {
      await adminToggle.setChecked(administrative);
      await setOpacity("bassin",0);
      const visible = new Set([
        ...(basin ? ["bassinSeul","ilotBassin","trouAdministratif","superposition"] : []),
        ...(administrative ? Object.keys(admin) : []),
      ]);
      for (const opacity of [0,50,100]) {
        await setOpacity("masque",opacity);
        const outside = [fond,demi,blanc][opacity / 50];
        expect(await territoryPixels(page)).toEqual(Object.fromEntries(
          Object.keys(transparent).map(key => [key,visible.has(key) ? fond : outside])));
      }
      await maskToggle.uncheck();
      expect(await territoryPixels(page)).toEqual(transparent);
      await maskToggle.check();
    }
  }
  await expectCenter(page,48.23,2.30);
  await setOpacity("bassin",50);
  await setOpacity("administratif",100);
  await basinToggle.check();
  await expect(page.locator(".territoire-aplat-bassin")).toBeAttached();
  expect(await territoryPixels(page)).toEqual(all);
  await expectRedOutline();

  for (const [key,selector] of layers) {
    for (const value of [0,50,100]) {
      await setOpacity(key,value);
      await expect(page.locator(selector)).toHaveAttribute("fill-opacity",String(value / 100));
    }
    await setOpacity(key,0);
  }
  for (const value of [0,50,100]) {
    for (const [key] of layers) await setOpacity(key,value);
    for (const [,selector] of layers)
      await expect(page.locator(selector)).toHaveAttribute("fill-opacity",String(value / 100));
    await capture(page,"superposition-"+value);
  }
  expect(geometryReads).toBe(2);
  for (const [key,color] of [["administratif","#c52222"],["bassin","#000000"]]) {
    const outline = page.locator(".territoire-trait-"+key);
    await expect(outline).toHaveAttribute("stroke",color);
    expect(Number(await outline.getAttribute("stroke-width"))).toBeCloseTo(await page.evaluate(key=>CartographicStyle.pathStyle(key==="administratif"?"contour_administratif":"bassin_hydrographique","Polygon").weight,key));
  }
  const communes = legend.getByRole("checkbox",{name:"Communes",exact:true});
  await communes.check();
  await expect(page.locator(".leaflet-territory-communes-pane path")).toBeAttached();
  const order = await page.evaluate(() => {
    const map = window.qualificationMap;
    return ["tilePane","territory-communes","territory-mask","territory-fill","territory-outline","territory-admin-outline",
      LeafletLayerOrder.paneFor("cours_eau","LineString"),"overlayPane","markerPane"]
      .map(key => Number(map.getPane(key).style.zIndex));
  });
  expect(order).toEqual([...new Set(order)].sort((a,b) => a-b));
  const zoom = await page.evaluate(() => window.qualificationMap.getZoom());
  await page.getByRole("button",{name:"Zoom in"}).click();
  await expect.poll(() => page.evaluate(() => window.qualificationMap.getZoom())).toBe(zoom+1);
  await expect(page.locator(".territoire-trait-administratif")).toBeAttached();

  const savedOpacities = {masque:0, administratif:75, bassin:25};
  for (const [key] of layers) await setOpacity(key,savedOpacities[key]);
  await basinToggle.uncheck();
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = query => {
      const result = original(query);
      if (query === "(display-mode: standalone)") Object.defineProperty(result,"matches",{value:true});
      return result;
    };
  });
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await expect(page.locator("#locate-map")).toBeVisible();
  await expect(page.locator(".app-header")).toHaveAttribute("data-runtime","standalone");
  await expect(page.getByRole("button",{name:"Légende",exact:true})).toBeEnabled({timeout:45000});
  await openTerritoryLegend(page);
  await expect(legend.locator("[data-terr-layer] input[type=range]")).toHaveCount(3);
  await expect(legend.locator("#lidar-opacity")).toHaveCount(1);
  for (const [key,selector] of layers) {
    const control = legend.locator(`[data-terr-layer="${key}"]`);
    await expect(control.locator("[data-terr-visible]")).toBeChecked({checked:key !== "bassin"});
    await expect(control.locator("[data-terr-opacity]")).toHaveValue(String(savedOpacities[key]));
    if (key === "bassin") {
      await expect(page.locator(selector)).toHaveCount(0);
      await basinToggle.check();
    }
    await expect(page.locator(selector)).toHaveAttribute("fill-opacity",String(savedOpacities[key] / 100));
  }
  await expect(page.locator("[data-map-layer]")).toHaveCount(17);
  await expect(page.locator('[data-map-layer="communes"]')).toBeAttached();
  await capture(page,"legende-pwa-390");
  await page.setViewportSize({width:844,height:390});
  await expect(legend.locator("summary")).toBeVisible();
  await capture(page,"legende-pwa-844");
});


test("contour absent et trois fonds IGN sous le masque",async({page,context,baseURL}) => {
  const {catalogue,calls} = await servePublicBasemaps(page,context,baseURL);
  let contours = ["bassin"];
  const polygon = {type:"Polygon",coordinates:[[[2,48],[2.5,48],[2.5,48.5],[2,48.5],[2,48]]]};
  await page.route(/\/api\/territoires\/(bassin|administratif)\?geometrie=true$/,route => {
    const present = contours.includes(new URL(route.request().url()).pathname.split("/").pop());
    return route.fulfill({json:{features:present ? [{type:"Feature",properties:{},geometry:polygon}] : []}});
  });
  await connect(page,"/carte?lat=48.2&lon=2.2&zoom=11");
  const legend = await openTerritoryLegend(page);
  const mask = legend.getByRole("checkbox",{name:"Masque extérieur",exact:true});
  const point = {centre:[48.2,2.2]};
  await expect(page.locator(".territoire-masque")).toBeAttached();
  const radios = page.locator("#legend-basemaps input[name=basemap-choice]");
  await expect(radios).toHaveCount(3);
  for (const [index,{id}] of catalogue.basemaps.entries()) {
    await page.locator(`#legend-basemaps input[name=basemap-choice][value="${id}"]`).check();
    await expect(page.locator(`img.leaflet-tile-loaded[src*="${tilePrefix(id)}"]`).first()).toBeVisible();
    const basin = legend.getByRole("checkbox",{name:"Bassin versant",exact:true});
    await expect(page.locator("img.leaflet-tile:not(.leaflet-tile-loaded)")).toHaveCount(0);
    const expected = [[229,230,229],[235,233,227],[223,226,219]][index];
    await expect.poll(async () => {
      const {centre} = await territoryPixels(page,point,true);
      return Math.max(...centre.map((v,i) => Math.abs(v - expected[i])));
    }).toBeLessThan(5);
    const visible = await territoryPixels(page,point,true);
    const requests = calls.get(id);
    await basin.uncheck();
    await expect(page.locator(".territoire-masque")).toHaveCount(0);
    expect(await territoryPixels(page,point,true)).toEqual(visible);
    await mask.uncheck();
    expect(await territoryPixels(page,point,true)).toEqual(visible);
    await mask.check();
    await basin.check();
    expect(calls.get(id)).toBe(requests);
  }
  const samples = {relief:[48.2,2.2],metier:[48.24,2.22],gps:[48.24,2.26],saisie:[48.18,2.28]};
  await page.evaluate(samples => {
    const map = window.qualificationMap;
    const relief = LidarCanvas.createOverlay(map,L);
    const ctx = relief.canvas.getContext("2d");
    ctx.fillStyle = "#187984";
    ctx.fillRect(0,0,relief.canvas.width,relief.canvas.height);
    for (const [key,pane] of [["metier","overlayPane"],["gps","user-position"],["saisie","map-candidate"]])
      L.circleMarker(samples[key],{pane,radius:8,stroke:false,fillColor:"#780bad",fillOpacity:1}).addTo(map);
  },samples);
  const violet=[120,11,173];
  const foreground={metier:violet,gps:violet,saisie:violet};
  expect(await territoryPixels(page,samples,true,true)).toEqual({relief:[24,121,132],...foreground});
  await legend.getByRole("checkbox",{name:"Bassin versant",exact:true}).uncheck();
  await expect(page.locator(".territoire-masque")).toHaveCount(0);
  expect(await territoryPixels(page,samples,true,true)).toEqual({relief:[24,121,132],...foreground});
  await legend.getByRole("checkbox",{name:"Bassin versant",exact:true}).check();
  contours = ["administratif"];
  await page.reload();
  await expect(page.locator(".territoire-masque")).toBeAttached({timeout:30000});
  expect((await territoryPixels(page,point)).centre).toEqual([0,80,160]);
  const wrapped = await page.evaluate(() => {
    const map = window.qualificationMap;
    map.setView([0,400],2,{animate:false});
    const sample = map.containerPointToLatLng(map.getSize().divideBy(2).add([40,40]));
    return [sample.lat,sample.lng];
  });
  expect(wrapped[1]).toBeGreaterThan(180);
  await expect.poll(async () => (await territoryPixels(page,{copieDuMonde:wrapped})).copieDuMonde)
    .toEqual([255,255,255]);
  contours = [];
  await page.goto("/carte?lat=48.2&lon=2.2&zoom=11");
  await expect(page.locator("#map img.leaflet-tile-loaded").first()).toBeVisible();
  await expect(page.locator(".territoire-masque")).toHaveCount(0);
  expect((await territoryPixels(page,point)).centre).toEqual([0,80,160]);
});
