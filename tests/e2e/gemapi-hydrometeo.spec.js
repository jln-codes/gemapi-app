const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");
const fs=require("node:fs");
const dest="audits/GEMAPI-HYDROMETEO-05/";
const evidence=process.env.GEMAPI_HYDRO_PROOFS==="1";
test.skip(!process.env.GEMAPI_TEST_PASSWORD,"Démonstration jetable requise");
test.use({hasTouch:true,trace:"off"});
test.afterEach(closeTestSession);
const H=3600, now=Date.UTC(2026,9,25,10)/1000, run=now-12*H;
const active=["arome","arpege","radar","hubeau","infoclimat","vigicrues"];

async function prepare(page,context,baseURL,pwa=false) {
  const calls={provider:0, local:[], enabled:active, delay:0};
  await context.route("**/*",route=>new URL(route.request().url()).origin===baseURL ? route.continue():route.abort());
  if (pwa) await context.addInitScript(()=>{
    const match=window.matchMedia.bind(window);
    window.matchMedia=q=>q==="(display-mode: standalone)"?{matches:true,addEventListener(){},removeEventListener(){}}:match(q);
  });
  page.on("pageerror",error=>console.error("Page",error.message));
  await page.route(/\/api\/(meteo|hydrometrie|environnement)\//,route=>{
    calls.provider++;
    const site={code_site:"TEST",name:"Site simulé",watercourse:{name:"Rivière test"},stations:[]};
    return route.fulfill({json:route.request().url().endsWith("/sites")?
      {type:"FeatureCollection",features:[{type:"Feature",geometry:{type:"Point",coordinates:[4.75,45.68]},properties:site}]}:
      {sites:{TEST:{latest:{height:{source_time:new Date(now*1000).toISOString(),value:1.04}}}}}});
  });
  await page.route("**/api/hydrometeo/**",async route=>{
    const url=new URL(route.request().url()), q=Object.fromEntries(url.searchParams);
    if(url.pathname.endsWith("/catalogue")) return route.fulfill({json:{now,at:Number(q.at||now),area:"fixture",ready:true,
      active:calls.enabled,basin:{name:"Bassin simulé",km2:16.5},
      gauges:{G:{name:"Pluviomètre simulé",coordinates:[4.74,45.68]}},
      stations:{A:{site:"TEST",name:"Station simulée",river:"Rivière test"},B:{site:"B",name:"Hauteur seule"}},
      runs:[{source:"arome",run,first:run+H,last:run+48*H,product:"PT1H"},
        ...["H","Q"].map(product=>({source:"vigicrues",station:"A",product,run}))]}});
    if(url.pathname.endsWith("/radar")) return route.fulfill({json:{state:"ancienne",start:now-300,end:now,
      bounds:[[45.6,4.7],[45.7,4.8]],png:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}});
    calls.local.push(q);
    expect(Number(q.end)-Number(q.start)).toBeLessThanOrEqual(86400);
    if(q.source==="radar" && calls.delay) await new Promise(resolve=>setTimeout(resolve,calls.delay));
    const points=[],totals=[];
    for(let t=Number(q.start)+H;t<=Number(q.end);t+=H) {
      if((q.run&&t<=Number(q.run))||(q.station==="B"&&q.product==="Q")) continue;
      const i=(t-now)/H, peak=Math.exp(-((i+6)**2)/14);
      const value=q.product==="Q"?5+peak*9:q.product==="H"?.83+peak:peak*(q.source==="radar"?3.8:5);
      const p={end:t,start:q.product?null:t-H,known:now,version:1,value:i===-4?null:value};
      if(q.source==="vigicrues") Object.assign(p,{low:value*.8,high:value*1.3});
      points.push(p);
      if(!q.product) totals.push({...p,start:t-q.hours*H,value:i===-4?null:value*2});
    }
    await route.fulfill({json:{points,totals,unit:q.product==="Q"?"m³/s":q.product?"m":"mm",
      export:!(q.source==="infoclimat"&&calls.restricted),attribution:"Simulation sans données réelles"}});
  });
  await page.goto("/carte");
  await enterSession(page,"gestion");
  await expect(page.locator("#hydro-open")).toBeEnabled({timeout:30000});
  await page.locator("#toggle-map-legend").tap();
  return calls;
}
async function shot(page,name) {
  if(evidence) await page.screenshot({path:dest+"simulation-"+name+".png"});
}
async function fits(page) {
  const box=await page.locator("#ha-close").boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y+box.height).toBeLessThanOrEqual(page.viewportSize().height);
  expect(await page.locator(".ha-scroll").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
}

test("Analyse progressive, supports, curseur, exports et retour Carte", async ({page,context,baseURL})=>{
  await page.setViewportSize({width:1400,height:986});
  const calls=await prepare(page,context,baseURL);
  await page.locator("#hydro-radar").check();
  await expect(page.locator("#hydro-radar-status")).toContainText("ancienne");
  await page.locator("#hydro-radar-status").scrollIntoViewIfNeeded();
  await shot(page,"legende");
  calls.delay=2500;
  const start=Date.now();
  await page.locator("#hydro-open").click();
  await expect(page.locator("#hydro-analysis")).toBeVisible();
  const open=Date.now()-start;
  await expect(page.locator("#ha-summary")).toContainText("Hub’Eau H");
  const river=Date.now()-start;
  await expect(page.locator("#ha-info")).toContainText("Chargement");
  await expect(page.locator("#ha-summary")).toContainText("Pluviomètre");
  const gauge=Date.now()-start;
  await expect(page.locator("#ha-summary")).toContainText("Radar estimé",{timeout:12000});
  console.log("Ouverture et premiers rendus en ms", {open,river,gauge,radar:Date.now()-start});
  calls.delay=0;
  await expect(page.locator("#ha-charts svg")).toHaveCount(4);
  await fits(page);await shot(page,"surveillance");
  const count=calls.local.filter(q=>q.product).length;
  await page.locator('[data-support="basin"]').click();
  await expect(page.locator("#ha-method")).toContainText("Thiessen");
  await expect(page.locator("#ha-station")).toHaveValue("A");
  await expect(page.locator("#ha-csv")).toBeEnabled();
  expect(calls.local.filter(q=>q.product).length).toBe(count);
  await page.locator('[data-mode="ahead"]').click();
  await expect(page.locator("#ha-charts polygon").first()).toBeVisible();
  await expect(page.locator("#ha-svg")).toBeEnabled();
  await page.locator("#ha-charts svg").first().hover();
  await page.locator("#ha-charts svg").last().tap();
  await page.locator("#ha-range").press("ArrowLeft");
  await page.locator("#ha-pin").click();
  const pinned=await page.locator("#ha-time").innerText();
  await page.locator("#ha-charts svg").first().hover({position:{x:50,y:15}});
  await expect(page.locator("#ha-time")).toHaveText(pinned);
  await shot(page,"anticipation-bassin");
  for(const kind of ["csv","svg"]) {
    const download=page.waitForEvent("download");
    await page.locator("#ha-"+kind).click();
    const file=await download;
    const body=fs.readFileSync(await file.path(),"utf8");
    expect(body).toContain("Simulation");
    expect(body).toContain(kind==="csv"?"production_utc":"<polygon");
    if(evidence) await file.saveAs(dest+"simulation."+kind);
  }
  await page.locator('[data-mode="past"]').click();
  await page.locator("#ha-at").fill("2026-10-25T09:00");
  await page.locator("#ha-at").press("Tab");
  await expect(page.locator("#ha-svg")).toBeEnabled();
  await shot(page,"retrospective");
  calls.delay=2500;
  await page.locator("#ha-duration").selectOption("720");
  await expect(page.locator("#ha-info")).toContainText("Chargement");
  await shot(page,"30-jours");
  calls.delay=0;
  calls.restricted=true;
  await page.locator('[data-support="point"]').click();
  await page.locator("#ha-duration").selectOption("12");
  await page.locator("#ha-station").selectOption("B");
  await expect(page.locator("#ha-restriction")).toContainText("restreinte");
  await expect(page.locator("#ha-csv")).toBeDisabled();
  await expect(page.locator("#ha-charts section").last()).toContainText("Pas de valeur");
  await shot(page,"partiel");
  await page.keyboard.press("Escape");
  await expect(page.locator("#hydro-open")).toBeFocused();
  await expect(page.locator("#hydro-radar")).toBeChecked();
  expect(calls.provider).toBe(0);
  calls.enabled=[];
  await page.locator("#hydro-open").click();
  await expect(page.locator("#ha-info")).toContainText("désactivées");
  await expect(page.locator("#ha-csv")).toBeDisabled();
  await page.locator("#ha-close").click();
  await page.locator('[data-layer-toggle="vigicrues"]').check();
  await page.locator("#toggle-map-legend").click();
  await page.locator(".vigicrues-station-marker").first().dispatchEvent("click");
  await expect(page.locator(".hydro-popup .leaflet-popup-close-button")).toBeInViewport();
  await shot(page,"station");
  calls.enabled=["hubeau"];
  await page.locator(".hydro-popup button").first().click();
  await expect(page.locator("#ha-station")).toHaveValue("A");
  await expect(page.locator("#ha-summary")).toContainText("Hub’Eau");
  await page.locator("#ha-close").click();
});

test("Analyse en PWA portrait et paysage",async({page,context,baseURL})=>{
  await page.setViewportSize({width:390,height:844});
  const calls=await prepare(page,context,baseURL,true);
  await page.locator("#hydro-open").tap();
  await expect(page.locator("#ha-svg")).toBeEnabled();
  await fits(page);await shot(page,"portrait");
  await page.locator('[data-mode="ahead"]').tap();
  await page.locator('[data-support="basin"]').tap();
  await expect(page.locator("#ha-svg")).toBeEnabled();
  for(const [width,height] of [[320,640],[844,390]]) {
    await page.setViewportSize({width,height});
    await page.locator("#ha-charts svg").last().tap();
    await fits(page);
    await shot(page,"pwa-"+width);
  }
  await page.evaluate(()=>document.documentElement.dataset.theme="dark");
  await page.locator('[data-mode="past"]').tap();
  await expect(page.locator("#ha-svg")).toBeEnabled();
  await fits(page);
  await shot(page,"sombre");
  await page.locator("#ha-close").tap();
  expect(calls.provider).toBe(0);
});

test("Fenêtres longues et échec isolé, sans nouvelle acquisition",async({page,context,baseURL})=>{
  const calls=await prepare(page,context,baseURL);
  calls.enabled=["hubeau","radar"];
  await page.route("**/api/hydrometeo/serie?*",route=>{
    const params=new URL(route.request().url()).searchParams;
    if(params.get("source")==="radar") return route.fulfill({status:503,json:{}});
    return route.fallback();
  });
  await page.locator("#hydro-open").click();
  await expect(page.locator("#ha-csv")).toBeEnabled();
  await page.locator("#ha-quantity").selectOption("H");
  for (const days of [7,15,30]) {
    const start=Date.now();
    await page.locator("#ha-duration").selectOption(String(days*24));
    await expect(page.locator("#ha-quality")).toContainText((days*24-1)+" mesures",{timeout:30000});
    await expect(page.locator("#ha-quality")).toContainText("Erreur de lecture");
    console.log("H seule",days,"jours",Date.now()-start,"ms");
  }
  await page.setViewportSize({width:1024,height:475});
  await fits(page);
  await page.locator("#ha-close").click();
  expect(calls.provider).toBe(0);
});
