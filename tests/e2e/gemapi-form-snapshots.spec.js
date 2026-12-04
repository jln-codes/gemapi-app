const {test,expect} = require("@playwright/test");
const fs=require("node:fs");
const path=require("node:path");
const {newDirectory}=require("../../scripts/form-snapshots/session.cjs");
const {capture}=require("../../scripts/form-snapshots/coverage.cjs");

test("capture les deux défilements, le contenu déplié et restaure le panneau",async({page})=>{
  test.setTimeout(240000);
  await page.setViewportSize({width:1440,height:1000});
  await page.setContent(`<style>
    *{box-sizing:border-box} #editor-panel{width:440px;height:520px;overflow:hidden}
    #terrain-edition{height:100%;display:flex;flex-direction:column}
    .outer{min-height:0;overflow:auto}.inner{height:135px;overflow:auto}
    label{display:block;padding:14px}header,footer{flex:none;padding:15px}
    </style><aside id="editor-panel"><form id="terrain-edition">
    <header class="entity-form__title">Objet</header><div class="outer">
    <section><h2>Caractéristiques</h2><div class="inner">
    ${Array.from({length:12},(_,i)=>'<label>Valeur <input name="interne-'+i+'"></label>').join("")}
    </div><textarea name="notes" rows="2">${"ligne de texte\n".repeat(8)}Dernière ligne</textarea>
    <select name="choix" multiple size="2">${Array.from({length:6},(_,i)=>'<option>'+i+'</option>').join("")}</select>
    </section><details><summary>Historique</summary>
    ${Array.from({length:18},(_,i)=>'<label>Mesure <input name="mesure-'+i+'"></label>').join("")}
    </details></div><footer><button type="button">Annuler</button></footer></form></aside>`);
  const root=newDirectory();
  const mode={images:[],notes:[]};
  const before=await page.locator("#editor-panel").boundingBox();
  await capture(page,root,".",mode,async()=>page.evaluate(()=>document.fonts.ready));
  expect(mode.anomalies).toEqual([]);
  expect(mode.opened).toBe(1);
  expect(mode.full.width).toBe(440);
  expect(mode.full.height).toBeGreaterThan(1100);
  expect(mode.stages.at(-1).zones.length).toBeGreaterThanOrEqual(2);
  for(const tag of ["textarea","select"]) expect(mode.stages.at(-1).zones.some(z=>z.tag===tag)).toBe(true);
  const fields=mode.stages.at(-1).fields.filter(f=>f.tag==="input");
  expect(fields).toHaveLength(30);
  expect(fields.every(f=>f.covered && f.images.length)).toBe(true);
  expect(fs.existsSync(path.join(root,mode.full.file))).toBe(true);
  expect(await page.locator("#editor-panel").boundingBox()).toEqual(before);
  expect(await page.locator("details").evaluate(el=>el.open)).toBe(false);
  expect(await page.locator(".inner").evaluate(el=>el.scrollTop)).toBe(0);
  expect(page.viewportSize()).toEqual({width:1440,height:1000});
});

test("signale un champ occulté malgré une position de défilement maximale",async({page})=>{
  await page.setContent(`<aside id="editor-panel" style="position:relative;width:440px">
    <form id="terrain-edition"><h2 class="entity-form__title">Objet</h2>
    <input name="mesure" style="width:200px">
    <span style="position:absolute;background:white;left:130px;bottom:0;width:70px;height:24px"></span>
    </form></aside>`);
  const root=newDirectory();
  const mode={images:[],notes:[]};
  await capture(page,root,".",mode,async()=>{});
  expect(mode.anomalies).toContain("initial · input · mesure");
  expect(mode.anomalies).toContain("intégrale · input · mesure");
});
