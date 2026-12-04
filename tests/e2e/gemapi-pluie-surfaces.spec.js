const {test,expect} = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");
const {servePublicBasemaps} = require("./fixtures/public-basemaps");

test.skip(!process.env.GEMAPI_RAIN_REFERENCE,"Cache jetable préparé avec la référence de Montagny.");
test.afterEach(closeTestSession);
const captures = process.env.GEMAPI_RAIN_CAPTURES;
for (const [name,width,height] of [["desktop",1280,800],["pwa",390,844],["pwa-paysage",844,390]]) {
  test.describe(name,()=>{
    test.use({viewport:{width,height},hasTouch:name!=="desktop"});
    test("stations, découpage et raster sur l’image distribuée",async({page,context,baseURL,browserName})=>{
      const errors=[], calls=[], times={};
      const capture = async label=>{
        if(captures) await page.screenshot({path:path.join(captures,label+"-"+name+".png")});
      };
      page.on("pageerror", e=>errors.push(e.message));
      page.on("request",r=>{if(r.url().includes("/api/environnement/pluviometrie")) calls.push(r.url());});
      await servePublicBasemaps(page,context,baseURL);
      if(name!=="desktop") await page.addInitScript(()=>{
        const original=matchMedia.bind(window);
        window.matchMedia=q=>{
          const m=original(q);
          if(q==="(display-mode: standalone)") Object.defineProperty(m,"matches",{value:true});
          return m;
        };
      });
      await page.goto("/carte?lat=45.61&lon=4.75&zoom=10");
      await enterSession(page);
      await expect(page).toHaveTitle("Carte — gemapi.app");
      const menu=page.locator("#toggle-map-legend"), method=page.getByRole("combobox",{name:"Méthode",exact:true});
      const toggle=page.locator("#rain-stations"), scale=page.locator("#rain-scale");
      const surfaceResponse=(m,n)=>page.waitForResponse(r=>r.url().endsWith("/pluviometrie/surface?method="+m+"&days="+n));
      await menu.click();
      const stationResponse=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/environnement/pluviometrie");
      const first=surfaceResponse("thiessen",1);
      await toggle.check();
      const data=await (await stationResponse).json();
      await first;
      expect(data.status).toBe("ok");
      expect(data.stale).toBe(false);
      expect(data.stations).toHaveLength(16);
      expect(data.stations.find(s=>s.id==="000SP").periods["15"].mm).toBe(39.2);
      await expect(method).toHaveValue("thiessen");
      expect(await method.locator("option").allTextContents()).toEqual(["Thiessen","Interpolation IDW"]);
      const duration=page.locator("#rain-duration");
      const second=surfaceResponse("thiessen",15);
      await duration.selectOption("15");
      const thiessen=await (await second).json();
      expect(thiessen.sites).toHaveLength(16);
      await expect(scale).toContainText("Complétude < 80 %");
      expect(thiessen.features.some(f=>f.properties.mm===null)).toBeTruthy();
      await expect(page.locator(".rain-marker.unavailable")).toHaveCount(data.stations.filter(s=>s.periods["15"].valid*5<4*360).length);
      expect(await scale.locator(".rain-attribution").innerText()).toMatch(/Infoclimat · .*CC BY/);
      expect(await scale.locator("a").count()).toBeGreaterThan(0);
      const selectors=await page.locator(".rain-selectors").evaluate(row=>{
        const labels=[...row.querySelectorAll("label")].map(el=>el.getBoundingClientRect());
        const panel=row.closest(".navigation-panel-scroll");
        return {offset:Math.abs(labels[0].y-labels[1].y),overflow:panel.scrollWidth-panel.clientWidth};
      });
      expect(selectors.offset).toBeLessThan(3);
      expect(selectors.overflow).toBeLessThanOrEqual(1);
      await scale.evaluate(el=>el.scrollIntoView({block:"end"}));
      await capture("legende-thiessen");
      await menu.click();
      await capture("thiessen");
      await menu.click();
      const third=surfaceResponse("idw",15);
      const start=Date.now();
      await method.selectOption("idw");
      const idw=await (await third).json();
      expect(idw.classes).toEqual(thiessen.classes);
      expect(idw.features).toEqual([]);
      expect(idw.sites).toHaveLength(13);
      const image=page.locator("img.rain-raster");
      await expect(image).toBeVisible();
      await image.evaluate(el=>el.decode());
      times.chargement_idw_ms=Date.now()-start;
      await scale.evaluate(el=>el.scrollIntoView({block:"end"}));
      await capture("legende-idw");
      await menu.click();
      await capture("idw");
      for (let i=0;i<2;++i) {
        const before=Date.now();
        const previous=await image.boundingBox();
        if (name==="desktop") {
          await page.locator(".leaflet-control-zoom-in").click();
        } else {
          const box=await page.locator("#map").boundingBox();
          const x=Math.round(box.x+box.width/2), y=Math.round(box.y+box.height/2);
          if (browserName==="chromium") {
            const touch=await context.newCDPSession(page);
            for (const spread of [28,32,38,44,50,56]) {
              await touch.send("Input.dispatchTouchEvent", {type:spread===28?"touchStart":"touchMove",
                touchPoints:[{x:x-spread,y,id:1},{x:x+spread,y,id:2}]});
              await page.evaluate(()=>new Promise(requestAnimationFrame));
            }
            await touch.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
            await touch.detach();
          } else {
            await page.mouse.move(x,y);
            await page.mouse.wheel(0,-120);
          }
        }
        await expect.poll(async()=> (await image.boundingBox()).width).toBeGreaterThan(previous.width*1.9);
        times["zoom_"+(i+1)+"_ms"]=Date.now()-before;
      }
      await capture("idw-detail");
      const pixel=await image.evaluate((img,grid)=>{
        const box=img.getBoundingClientRect(), bytes=Uint8Array.from(atob(grid.values),c=>c.charCodeAt(0));
        const values=new DataView(bytes.buffer);
        for(let row=1;row<grid.height-1;row+=2) for(let col=1;col<grid.width-1;col+=2) {
          const value=values.getFloat32((row*grid.width+col)*4,true);
          const x=box.left+box.width*(col+.5)/grid.width, y=box.top+box.height*(row+.5)/grid.height;
          if(Number.isFinite(value) && Number.isFinite(values.getFloat32(((row-1)*grid.width+col)*4,true))
             && document.elementFromPoint(x,y)?.id==="map") return {x,y,value};
        }
      },idw.grid);
      expect(pixel).toBeTruthy();
      if (name==="desktop") await page.mouse.click(pixel.x,pixel.y);
      else await page.touchscreen.tap(pixel.x,pixel.y);
      await expect(page.locator(".leaflet-popup-content")).toContainText(/Interpolation IDW · [\d,]+ mm/);
      await page.locator(".leaflet-popup-close-button").click();
      await menu.click();
      await toggle.uncheck();
      await expect(image).toHaveCount(0);
      await expect(page.locator(".rain-marker")).toHaveCount(0);
      await toggle.check();
      await expect(image).toBeVisible();
      await method.selectOption("thiessen");
      await expect(image).toHaveCount(0);
      if(name==="desktop") {
        await context.route("**/api/meteo/precipitations/echances",r=>r.fulfill({json:{forecast_steps:[]}}));
        const forecast=page.locator('[data-layer-toggle="precipitations"]');
        await forecast.check();
        await expect(toggle).not.toBeChecked();
        await toggle.check();
        await expect(forecast).not.toBeChecked();
      }
      expect(calls).toHaveLength(4);
      expect(errors).toEqual([]);
      if(captures) fs.writeFileSync(path.join(captures,"rendu-"+name+".json"),JSON.stringify(times));
    });
  });
}
