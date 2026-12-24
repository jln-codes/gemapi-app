const {test, expect} = require("@playwright/test");
const {readFile, writeFile} = require("node:fs/promises");
const path = require("node:path");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Recette avec la démonstration PostgreSQL jetable.");
test.use({serviceWorkers:"block", trace:"off"});
test.describe.configure({timeout:300000});

test("Cartes patrimoniales indépendantes du zoom et des couches, A4 et A3", async ({page,context,baseURL}, info) => {
  await context.route("**/*",route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  try {
    await page.goto("/");
    await enterSession(page);
    const tools = page.getByRole("button",{name:"Outils",exact:true});
    await expect(tools).toBeEnabled({timeout:30000});
    const cases = await page.evaluate(async () => {
      const result = {};
      for (const family of ["systemes","ah"]) {
        const roots = await BaseAccess.json("/api/consultation/cartographie/"+family);
        result[family] = [];
        for (const root of roots) {
          const response = await BaseAccess.request("/api/consultation/cartographie/"+family+"/"+root.id);
          if (!response.ok) continue;
          const scope = await response.json();
          const bounds = L.geoJSON(scope).getBounds(), crs = L.CRS.EPSG3857;
          const sw = crs.project(bounds.getSouthWest()), ne = crs.project(bounds.getNorthEast());
          result[family].push({id:root.id,label:root.libelle,count:scope.features.length,
            orientation:ne.x-sw.x>=ne.y-sw.y?"landscape":"portrait",
            families:[...new Set(scope.features.map(f=>f.properties.famille))],
            urgencies:[...new Set(scope.features.filter(f=>f.properties.famille==="desordres")
              .map(DisorderUrgencyStyle.featureKey))]});
        }
      }
      return result;
    });
    function best(rows) { return [...rows].sort((a,b)=>b.families.length-a.families.length || b.urgencies.length-a.urgencies.length || b.count-a.count)[0]; }
    expect(cases.systemes.length).toBeGreaterThan(0);
    expect(cases.ah.length).toBeGreaterThan(0);
    const se = best(cases.systemes);
    const ah = best(cases.ah.filter(row=>row.orientation!==se.orientation)) || best(cases.ah);
    const choices = {systemes:se,ah};
    for (const row of Object.values(choices)) {
      expect(row.families).toContain("desordres");
      expect(row.families).not.toContain("troncons_virtuels");
      expect(row.families).not.toContain("prestations");
      expect(row.families).not.toContain("observations");
    }
    await page.goto("/carte?entity=systemes&id="+se.id);
    await expect(page.locator("#map-read-detail")).toBeVisible({timeout:30000});
    // Vérifier les pixels du document réel, y compris au-delà de la taille
    // de la fenêtre. La capture d'un SVG ou d'un Canvas vide pourrait sinon
    // produire un PDF valide sans toute sa géométrie.
    await page.evaluate(()=>{
      const capture=window.html2canvas;
      window.printRasters=[];
      window.html2canvas=async (composition,options)=>{
        const pageBox=composition.getBoundingClientRect();
        const mapBox=composition.querySelector(".map-print-map").getBoundingClientRect();
        const canvas=await capture(composition,options);
        const x=Math.ceil(mapBox.left-pageBox.left)+2, y=Math.ceil(mapBox.top-pageBox.top)+2;
        const width=Math.floor(mapBox.width)-4,height=Math.floor(mapBox.height)-4;
        const pixels=canvas.getContext("2d").getImageData(x,y,width,height).data;
        const {fillColor:fill,fillOpacity}=MapLayerControls.businessStyle("ah_stockage",{});
        const rgb=[1,3,5].map(i=>Math.round(parseInt(fill.slice(i,i+2),16)*fillOpacity+255*(1-fillOpacity)));
        const waterColor=CartographicStyle.pathStyle("cours_eau","Line").color;
        const water=[1,3,5].map(i=>parseInt(waterColor.slice(i,i+2),16));
        let linePixels=0,fillPixels=0,minX=width,maxX=0,minY=height,maxY=0;
        const matchesFill=i=>rgb.every((value,k)=>Math.abs(pixels[i+k]-value)<=3);
        for(let i=0;i<pixels.length;i+=4) {
          if(water.every((value,k)=>Math.abs(pixels[i+k]-value)<=3)) linePixels++;
          const column=(i/4)%width,row=Math.floor(i/4/width);
          // Une ligne hydrographique anticrénelée peut avoir ponctuellement
          // la même couleur que le remplissage : retenir l'intérieur du polygone.
          if(column>=2 && column<width-2 && row>=2 && row<height-2 &&
             matchesFill(i) && matchesFill(i-8) && matchesFill(i+8) &&
             matchesFill(i-8*width) && matchesFill(i+8*width)) {
            fillPixels++;
            minX=Math.min(minX,column);maxX=Math.max(maxX,column);
            minY=Math.min(minY,row);maxY=Math.max(maxY,row);
          }
        }
        window.printRasters.push({linePixels,fillPixels,minX,maxX,minY,maxY,width,height,
          rasterWidth:canvas.width,rasterHeight:canvas.height});
        return canvas;
      };
    });
    // Masquer toutes les couches métier du navigateur : l’instantané imprimé reste complet.
    const visibility = await page.evaluate(()=>{
      const toggles = [...document.querySelectorAll("[data-map-layer]")];
      for (const toggle of toggles) { toggle.checked=false; toggle.dispatchEvent(new Event("change")); }
      return toggles.map(t=>[t.dataset.mapLayer,t.checked]);
    });
    await tools.click();
    await page.getByRole("menuitem",{name:"Éditer une carte…"}).click();
    const modal = page.locator("#map-print-modal");
    await expect(modal).toBeVisible();
    await expect(modal.locator('[name=patrimony]')).toHaveValue(se.id,{timeout:30000});
    const proofs = [];
    for (const [family,row] of Object.entries(choices)) {
      if (process.env.GEMAPI_CARTOGRAPHIE_ONLY_FAMILY && process.env.GEMAPI_CARTOGRAPHIE_ONLY_FAMILY!==family) continue;
      await modal.locator('[name=family]').selectOption(family);
      await expect(modal.locator('[name=patrimony] option[value="'+row.id+'"]')).toHaveCount(1,{timeout:30000});
      await modal.locator('[name=patrimony]').selectOption(row.id);
      // Le banc local ne lance pas un second service renderer. Les tuiles
      // autorisées sont qualifiées séparément avec leurs réponses simulées.
      await modal.locator('[name=basemap]').selectOption("sans");
      for (const format of ["A4","A3"]) {
        await modal.locator('[name=print-format][value='+format+']').check();
        const download = page.waitForEvent("download",{timeout:90000});
        await modal.getByRole("button",{name:"Exporter PDF"}).click();
        const file = await download;
        const filename = `carte-${family==="systemes"?"se":"ah"}-${format.toLowerCase()}.pdf`;
        const destination = process.env.GEMAPI_CARTOGRAPHIE_PDFS
          ? path.join(process.env.GEMAPI_CARTOGRAPHIE_PDFS,filename) : info.outputPath(filename);
        const bytes = await readFile(await file.path());
        expect(bytes.subarray(0,5).toString()).toBe("%PDF-");
        await file.saveAs(destination);
        await expect(modal.locator("#map-print-message")).toHaveText("Document exporté.");
        await expect(page.locator(".map-print-composition")).toHaveCount(0);
        const raster=await page.evaluate(()=>window.printRasters.at(-1));
        expect(raster.linePixels).toBeGreaterThan(20);
        if (row.families.includes("ah_stockage")) {
          expect(raster.fillPixels).toBeGreaterThan(100);
          expect(raster.minX).toBeGreaterThan(4);
          expect(raster.minY).toBeGreaterThan(4);
          expect(raster.maxX).toBeLessThan(raster.width-5);
          expect(raster.maxY).toBeLessThan(raster.height-5);
        }
        const dimensions=await page.evaluate(({format,orientation})=>MapPrint.paperDimensions(format,orientation),{format,orientation:row.orientation});
        expect([raster.rasterWidth,raster.rasterHeight]).toEqual([dimensions.widthPx,dimensions.heightPx]);
        proofs.push({...row,family,format,filename,octets:bytes.length,raster});
      }
    }
    const after = await page.evaluate(()=>[...document.querySelectorAll("[data-map-layer]")].map(t=>[t.dataset.mapLayer,t.checked]));
    expect(after).toEqual(visibility);
    await modal.getByRole("button",{name:"Annuler"}).click();
    await expect(modal).toBeHidden();
    if (process.env.GEMAPI_CARTOGRAPHIE_PDFS)
      await writeFile(path.join(process.env.GEMAPI_CARTOGRAPHIE_PDFS,process.env.GEMAPI_CARTOGRAPHIE_ONLY_FAMILY
        ? `selections-${process.env.GEMAPI_CARTOGRAPHIE_ONLY_FAMILY}.json` : "selections.json"),JSON.stringify(proofs,null,2));
  } finally {
    await closeTestSession({context,baseURL});
  }
});
