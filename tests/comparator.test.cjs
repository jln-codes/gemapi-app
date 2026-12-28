const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {createHash} = require("node:crypto");
const {assetsOf,packageBundle,preserveCells} = require("../scripts/form-snapshots/comparator.cjs");

test("actualisation ciblée : hors sélection et autres témoins préservés",()=>{
  const base={family:"digues",id:"a",mode:"consultation",interface:"base",value:0};
  const pwa={...base,interface:"pwa-portrait",value:false};
  const other={...base,id:"b",value:null};
  const baseline={one:base,two:pwa,three:other};
  const filters={family:"digues",mode:"consultation",interface:"base",witness:"a"};
  const current={...baseline,one:{...base,value:null}};
  preserveCells(baseline,current,filters);
  assert.throws(()=>preserveCells(baseline,{...current,two:{...pwa,value:null}},filters),/hors sélection/);
  assert.throws(()=>preserveCells(baseline,{...current,three:undefined},filters),/hors sélection/);
});

test("dépôt de ressources : un chemin local vérifiable par empreinte",()=>{
  const asset="assets/"+"a".repeat(64)+".png";
  assert.deepEqual([...assetsOf({cell:[{reference:asset},{map:{src:asset}},null]})],[asset]);
  assert.equal(assetsOf(["../"+asset,"https://example.net/"+asset]).size,0);
});

test("archive autonome : chemins des ressources conservés à l’extraction",t=>{
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gemapi-maquettes-"));
  const unpacked=path.join(root,"extraite");
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const asset="assets/"+"a".repeat(64)+".png";
  fs.mkdirSync(path.join(root,"assets"));
  for (const file of ["index.html","review.js","review.css","variants.js","variants.css","data.js",asset])
    fs.writeFileSync(path.join(root,file),file);
  packageBundle(root,[asset]);
  require("node:child_process").execFileSync("python3",["-m","zipfile","-e",path.join(root,"comparateur.zip"),unpacked]);
  assert.equal(fs.readFileSync(path.join(unpacked,asset),"utf8"),asset);
});

const output = process.env.GEMAPI_COMPARATOR_CHECK;
test("HTML autonome : sources, habilitations, géométrie et dimensions", {skip:!output}, async ()=>{
  const root=path.resolve(output);
  const manifest=JSON.parse(fs.readFileSync(path.join(root,"data.js"),"utf8").slice("const reviewData = ".length,-2));
  assert(Object.keys(manifest.cells).length>=2);
  assert(Object.values(manifest.cells).some(cell=>cell.interface==="base" &&
    cell.source.relations.length && Object.values(cell.source.galleries).some(photos=>photos.some(photo=>photo.src))));
  for (const resource of assetsOf(manifest)) {
    const hash=createHash("sha256").update(fs.readFileSync(path.join(root,resource))).digest("hex");
    assert.equal(hash,path.basename(resource).split(".")[0]);
  }
  const {chromium}=require("playwright");
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({viewport:{width:1600,height:1000}});
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    page.on("requestfailed",request=>errors.push(request.url()));
    await page.route(/https?:.*/,route=>{errors.push(route.request().url());return route.abort();});
    await page.goto(pathToFileURL(path.join(root,"index.html")).href);
    const dimensions={base:[1440,1000],carte:[448],"pwa-portrait":[390,844],"pwa-paysage":[844,390]};
    for (const cell of Object.values(manifest.cells)) {
      await page.selectOption("#family",cell.family);
      await page.selectOption("#mode",cell.mode);
      await page.selectOption("#object",cell.id??"");
      await page.selectOption("#interface",cell.interface);
      if (cell.reference) assert.equal(await page.getAttribute("#reference","href"),cell.reference);
      const frame=page.locator(".frame");
      const expected=cell.source.actions.flatMap((action,index)=>{
        const localiser=["Localiser","Localiser sur la carte","Localiser les descendants","Localiser le rattachement"];
        return cell.mode==="consultation" && cell.interface!=="base" && localiser.includes(action.label) ? [] : [index];
      });
      if (cell.mode==="consultation" && !["observations","prestations"].includes(cell.family))
        assert(!cell.source.children.includes("photos"),cell.family);
      const texts=[];
      for(const variant of ["a","b","c"]){
        await page.selectOption("#layout",variant);
        assert.equal(await frame.count(),1);
        const box=await frame.boundingBox();
        const [width,height]=dimensions[cell.interface];
        assert.equal(box.width,width);
        if (height) assert.equal(box.height,height);
        const scroll=frame.locator(".sheet-scroll");
        assert(await scroll.evaluate(el=>el.scrollWidth<=el.clientWidth+1),cell.family+"/"+cell.interface);
        if (cell.mode==="consultation") {
          assert.equal(await frame.locator(".technical[open]").count(),0);
          const expectedMaps=cell.interface==="base" ? cell.source.transformations.filter(row=>row.image).length : 0;
          assert.equal(await frame.locator(".snapshot-map img:visible").count(),expectedMaps);
        }
        texts.push(await frame.textContent());
        const ids=await frame.locator("[data-source-command]").evaluateAll(nodes=>nodes.map(el=>
          Number(el.getAttribute("data-source-command"))).sort((a,b)=>a-b));
        assert.deepEqual(ids,expected,cell.family+"/"+cell.interface);
        if (cell.interface!=="base" && cell.mode==="consultation") assert.equal(await frame.locator(".snapshot-map").count(),0);
        const maps=await frame.locator(".snapshot-map img").evaluateAll(async imgs=>{
          await Promise.all(imgs.map(img=>img.decode()));
          return imgs.map(img=>[img.naturalWidth,img.naturalHeight]);
        });
        for (const [width,height] of maps) assert(width>0 && height>0);
      }
      assert.equal(new Set(texts).size,1,cell.family+"/"+cell.interface);
      if (cell.mode==="consultation") {
        await page.locator("#dark").check();
        const panels=frame.locator("details:not([hidden])");
        if (await panels.count()) await panels.last().evaluate(el=>el.open=true);
        await page.selectOption("#layout","b");
        await page.click("#metadata");
        const note=JSON.parse(await page.textContent("#demo-content pre"));
        assert.equal(note.revision,manifest.generation.revision);
        assert.equal(note.extraction,cell.generation.revision);
        assert.deepEqual([note.family,note.id,note.mode,note.interface,note.theme],
          [cell.family,cell.id,cell.mode,cell.interface,"dark"]);
        assert.deepEqual([note.width,note.height], [dimensions[cell.interface][0],dimensions[cell.interface][1]??null]);
        assert.deepEqual(note.proposals.map(item=>item.variant),["b"]);
        if (await panels.count()) assert(note.proposals[0].sections.at(-1).open);
        await page.keyboard.press("Escape");
        await page.locator("#dark").uncheck();
      }
      if (["carte","pwa-portrait"].includes(cell.interface)){
        await page.selectOption("#layout","trio");
        assert.equal(await frame.count(),3);
      }
    }
    await page.setViewportSize({width:320,height:820});
    assert(await page.locator(".compare-scroll").evaluate(el=>el.scrollWidth>el.clientWidth));
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
