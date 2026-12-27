const path = require("node:path");
const {test, expect} = require("@playwright/test");
const {closeTestSession} = require("./fixtures/close-test-session");
const {servePublicBasemaps} = require("./fixtures/public-basemaps");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Démonstration PostgreSQL jetable requise.");
test.afterEach(closeTestSession);
test.beforeEach(async ({page,context,baseURL}) => {
  await servePublicBasemaps(page,context,baseURL);
  await context.addInitScript(() => {
    Object.defineProperty(window,"L",{configurable:true,set(leaflet) {
      Object.defineProperty(window,"L",{value:leaflet,writable:true,configurable:true});
      leaflet.Map.addInitHook(function () { window.qualificationMap = this; });
    }});
  });
});

async function connect(page, prepare) {
  await page.goto("/");
  if (prepare) await page.evaluate(prepare);
  await page.getByLabel("Identifiant PostgreSQL").fill("gestion");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
  await page.locator("#toggle-map-legend").click();
}
function drawn(page,family) {
  return page.evaluate(family => {
    const ids = new Set();
    const rendered = layer => layer.getElement?.()?.isConnected || layer.getLayers?.().some(rendered);
    window.qualificationMap.eachLayer(layer => {
      if (layer.feature?.properties.famille === family && rendered(layer))
        ids.add(layer.feature.id);
    });
    return [...ids].sort();
  },family);
}
async function excludeFirstSystem(page,family) {
  await page.locator("#toggle-heritage").click();
  const row = page.locator(".tree-row").filter({has:page.locator('.tree-name[data-object-resource="systemes"]')}).first();
  const next = page.waitForResponse(r => r.url().includes("/api/consultation/couches/"+family+"?") &&
    r.request().method()==="POST");
  await row.getByRole("checkbox").uncheck();
  const response = await next;
  expect(response.status()).toBe(200);
  return (await response.json()).features;
}
async function capture(page,name) {
  if (process.env.GEMAPI_BASE_CAPTURES)
    await page.locator("#map-legend").screenshot({path:path.join(process.env.GEMAPI_BASE_CAPTURES,name+".png")});
}

test("Prestations dessinées par statut et par périmètre patrimonial",async({page})=>{
  const statuses=["Planifié","En cours","Terminé","Annulé"];
  // Deux témoins complètent les valeurs que le référentiel de démonstration autorise.
  let features;
  await page.route(/\/api\/prestations\?/,async route=>{
    const response=await route.fetch();
    const data=await response.json();
    if (data.features.length) {
      for (const [i,statut] of [null,"Inconnu"].entries()) {
        const sample=structuredClone(data.features[0]);
        sample.id="temoin-"+i;
        sample.properties.statut=statut;
        delete sample.properties.statut_id;
        data.features.push(sample);
      }
    }
    features=data.features;
    await route.fulfill({response,json:data});
  });
  await connect(page, async () => {
    const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(location.origin+"/gestion"));
    window.sessionStorage.testPreference = "gemapi:carte:couches:"+[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,"0")).join("");
    localStorage.setItem(sessionStorage.testPreference,JSON.stringify({
      "prestations.Point":false,"prestations.LineString":true,"prestations.Polygon":false,"territoire.masque.opacite":73,
    }));
  });
  const retained = await page.evaluate(()=>JSON.parse(localStorage.getItem(sessionStorage.testPreference)));
  expect(retained).toEqual({
    "prestations.Point":false,"prestations.LineString":true,"prestations.Polygon":false,"territoire.masque.opacite":73,
  });
  await page.locator('[data-map-layer="prestations"]').check();
  const disclosure=page.getByRole("button",{name:"Afficher les catégories · Prestations"});
  await disclosure.click();
  const options=page.locator("#legend-categories-prestations");
  await expect(options.locator("label > span svg")).toHaveCount(12);
  await expect.poll(()=>features?.length || 0,{timeout:45000}).toBeGreaterThan(2);
  const ids = rows=>rows.map(f=>f.id).sort();
  await expect.poll(()=>drawn(page,"prestations"),{timeout:30000}).toEqual(ids(features));
  for (const label of statuses) await expect(options.getByLabel(label,{exact:true})).not.toBeChecked();
  const shapes = () => page.locator(".leaflet-gemapi-prestations_point-pane .charter-point-marker svg g").evaluateAll(nodes =>
    [...new Set(nodes.map(n=>n.firstElementChild.tagName))]);
  await expect.poll(shapes).toEqual(["circle"]);
  for (const label of statuses) await options.getByLabel(label,{exact:true}).check();
  await expect.poll(()=>drawn(page,"prestations")).toEqual(ids(features.filter(f=>statuses.includes(f.properties.statut))));
  await capture(page,"legende-prestations");
  await options.getByLabel("Planifié",{exact:true}).uncheck();
  const saved = await page.evaluate(()=>JSON.parse(localStorage.getItem(sessionStorage.testPreference)));
  expect(saved).toMatchObject({...retained,prestations:true,"prestations.categorie.Planifié":false});
  const visible = rows=>ids(rows.filter(f=>statuses.includes(f.properties.statut) && f.properties.statut!=="Planifié"));
  await expect.poll(()=>drawn(page,"prestations")).toEqual(visible(features));
  for (const label of statuses) await options.getByLabel(label,{exact:true}).uncheck();
  await expect.poll(()=>drawn(page,"prestations")).toEqual(ids(features));
  await expect.poll(shapes).toEqual(["circle"]);
  for (const label of statuses.slice(1)) await options.getByLabel(label,{exact:true}).check();
  const limited=await excludeFirstSystem(page,"prestations");
  await expect.poll(()=>drawn(page,"prestations"),{timeout:30000}).toEqual(visible(limited));
  await page.locator("#toggle-map-legend").click();
  await page.locator('[data-map-layer="prestations"]').uncheck();
  await expect.poll(()=>drawn(page,"prestations")).toEqual([]);

});

test("Désordres dessinés selon la dernière urgence dans le périmètre patrimonial",async({page})=>{
  const levels = ["RefUrgence:1","RefUrgence:3","RefUrgence:4","RefUrgence:99","sans-observation"];
  const key = f => f.properties.dernier_niveau_urgence_id ??
    "sans-observation";
  let features;
  await page.route(/\/api\/desordres\?/,async route=>{
    const response=await route.fetch();
    const data=await response.json();
    // Chaque niveau sur chaque famille géométrique, dans l'emprise de la démo.
    const point = data.features.find(f=>f.geometry.type==="Point");
    if (point) {
      const [x,y]=point.geometry.coordinates;
      const line=[[x,y],[x+0.001,y+0.001]];
      const polygon=[[[x,y],[x+0.001,y],[x,y+0.001],[x,y]]];
      const geometries = {Point:[x,y], MultiPoint:line, LineString:line, MultiLineString:[line],
        Polygon:polygon, MultiPolygon:[polygon]};
      for (const [type,coordinates] of Object.entries(geometries)) {
        for (const level of levels) {
          const sample=structuredClone(point);
          sample.geometry={type,coordinates};
          sample.id=type+"-"+level;
          sample.properties.derniere_observation_id=level==="sans-observation" ? null : "observation-test";
          sample.properties.dernier_niveau_urgence_id=level.startsWith("RefUrgence:") ? level : null;
          data.features.push(sample);
        }
      }
    }
    features=data.features;
    await route.fulfill({response,json:data});
  });
  await connect(page);
  const master=page.locator('[data-map-layer="desordres"]');
  await master.check();
  const expand = page.getByRole("button",{name:"Afficher les catégories · Désordres"});
  await expand.click();
  const options=page.locator("#legend-categories-desordres");
  await expect(options.locator("input")).toHaveCount(5);
  await expect(options.locator("svg")).toHaveCount(15);
  const colors = () => page.locator(".desordre-point-marker svg g").evaluateAll(nodes =>
    [...new Set(nodes.map(n=>n.getAttribute("fill")))].sort());
  await expect.poll(colors,{timeout:30000}).toEqual(["#D13531"]);
  const labels = ["Faible","Intermédiaire","Élevée","Indéfini","Sans observation"];
  for (const name of labels) await options.getByLabel(name,{exact:true}).check();
  await expect.poll(colors).toEqual(["#2e7d32","#7a7f87","#c62828","#f6c90e","#f8fafc"]);
  await page.getByRole("button",{name:"Masquer les catégories · Désordres"}).click();
  await expect(options).toBeHidden();
  await expect.poll(colors).toEqual(["#2e7d32","#7a7f87","#c62828","#f6c90e","#f8fafc"]);
  await expand.click();
  expect(new Set(features.map(f=>f.geometry.type.replace("Multi","")))).toEqual(new Set(["Point","LineString","Polygon"]));
  const enabled = new Set(levels);
  const ids = rows=>rows.filter(f=>!enabled.size || enabled.has(key(f))).map(f=>f.id).sort();
  await expect.poll(()=>drawn(page,"desordres"),{timeout:30000}).toEqual(ids(features));
  await capture(page,"legende-desordres");
  for (const [index,level] of levels.entries()) {
    await options.getByLabel(labels[index],{exact:true}).uncheck();
    enabled.delete(level);
    await expect.poll(()=>drawn(page,"desordres")).toEqual(ids(features));
  }
  await expect.poll(colors).toEqual(["#D13531"]);
  await options.getByLabel("Élevée",{exact:true}).check();
  enabled.add("RefUrgence:4");
  await master.uncheck();
  await expect.poll(()=>drawn(page,"desordres")).toEqual([]);
  await master.check();
  await expect.poll(()=>drawn(page,"desordres"),{timeout:30000}).toEqual(ids(features));
  const limited=await excludeFirstSystem(page,"desordres");
  await expect.poll(()=>drawn(page,"desordres"),{timeout:30000}).toEqual(ids(limited));

});
