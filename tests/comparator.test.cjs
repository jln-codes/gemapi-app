const {isDeepStrictEqual}=require("node:util");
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
  const followup={"followup-witness":["digues:a"],interface:"base"};
  preserveCells(baseline,current,followup);
  assert.throws(()=>preserveCells(baseline,{...current,three:undefined},followup),/hors sélection/);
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
  for (const file of ["index.html","review.js","review.css","variants.js","variants.css","followup.js","data.js",asset])
    fs.writeFileSync(path.join(root,file),file);
  packageBundle(root,[asset]);
  require("node:child_process").execFileSync("python3",["-m","zipfile","-e",path.join(root,"comparateur.zip"),unpacked]);
  assert.equal(fs.readFileSync(path.join(unpacked,asset),"utf8"),asset);
});


test("socle commun : une seule source servie, mise en cache et embarquée dans le ZIP",async t=>{
  const repo=path.resolve(__dirname,"..");
  const frontend=path.join(repo,"webapp/frontend");
  const read=file=>fs.readFileSync(file,"utf8");
  const template=path.join(repo,"scripts/form-snapshots/comparator");
  for (const ext of ["js","css"]) {
    const name="entity-graphics."+ext;
    for (const file of ["map.html","data.html","service-worker.js"])
      assert.equal(read(path.join(frontend,file)).split("/static/"+ext+"/"+name).length,2,file);
    assert.equal(read(path.join(template,"index.html")).split('"'+name+'"').length,2);
    assert.ok(!fs.existsSync(path.join(template,name)));
  }
  for (const [file,components] of [
    ["js/base-followup.js",["followupEntry","photoGallery","followupModes"]],
    ["js/pwa-followup.js",["followupEntry","photoGallery","followupModes"]],
    ["js/base-detail-view.js",["heading"]],
    [path.join(template,"followup.js"),["followupEntry","photoFiliation","followupModes"]],
    [path.join(template,"review.js"),["heading","photoGallery"]]
  ]) {
    const source=read(path.resolve(frontend,file));
    for (const component of components)
      assert.ok(source.includes("EntityGraphics."+component+"(") || source.includes("graphics."+component+"("),file+" / "+component);
  }
  assert.equal(require("../webapp/frontend/js/entity-graphics.js").urgency("Indéfini"),"Urgence indéfinie");
  // Démonstration isolée sans écrire dans les sources, les maquettes ou les références.
  const audits=path.join(repo,"audits");
  fs.mkdirSync(audits,{recursive:true});
  const copy=fs.mkdtempSync(path.join(audits,"socle-"));
  t.after(()=>fs.rmSync(copy,{recursive:true,force:true}));
  const tools=path.join(copy,"scripts/form-snapshots");
  fs.cpSync(path.dirname(template),tools,{recursive:true});
  const app=path.join(copy,"webapp/frontend");
  for (const file of ["js/entity-graphics.js","css/entity-graphics.css","vendor/proj4/proj4.js","js/entity-geometry-draft.js","js/entity-form-view.js"])
    fs.cpSync(path.join(frontend,file),path.join(app,file));
  const css=path.join(app,"css/entity-graphics.css");
  const before=read(css);
  const js=path.join(app,"js/entity-graphics.js");
  const original=read(js);
  const v1=path.join(audits,"GEMAPI-UI-SUIVI-03D/initial-830524f/GEMAPI-03D.html");
  const frozen=()=>require("node:crypto").createHash("sha256").update(fs.readFileSync(v1)).digest("hex");
  for (const change of ["dom","css"]) {
    fs.writeFileSync(css,change==="css" ? before.replace(/(\.graphic-caption \{[^}]*gap:)2px/,"$1 7px") : before);
    fs.writeFileSync(js,change==="dom" ? original.replace('"Fiche photographique"','"Photographie de contrôle"') : original);
    assert.notEqual(change==="dom" ? read(js) : read(css),change==="dom" ? original : before);
    const output=path.join(copy,"revue-"+change);
    fs.cpSync(template,output,{recursive:true});
    fs.writeFileSync(path.join(output,"data.js"),"const reviewData={};");
    require(path.join(tools,"comparator.cjs")).packageBundle(output,[]);
    const extracted=path.join(copy,"extraite-"+change);
    require("node:child_process").execFileSync("python3",["-m","zipfile","-e",path.join(output,"comparateur.zip"),extracted]);
    for (const ext of ["css","js"]) {
      const name="entity-graphics."+ext;
      assert.equal(read(path.join(extracted,name)),read(path.join(app,ext,name)));
    }
    // La cascade complète de chaque hôte doit conserver la modification témoin.
    if (!process.env.CI && !process.env.GEMAPI_FOLLOWUP_CHECK && !process.env.GEMAPI_GRAPHICS_CHECK) continue;
    const browser=await require("playwright").chromium.launch();
    t.after(()=>browser.close());
    for (const host of ["base","carte","pwa-portrait","pwa-paysage","revue"]) {
      const page=await browser.newPage({viewport:{width:({"pwa-portrait":389,"pwa-paysage":843,carte:447})[host] || 1320,height:800}});
      const archived=host==="revue";
      const styles=archived ? ["review.css","entity-graphics.css","variants.css"] :
        ["app.css","entity-forms.css",...(host==="base"?[]:["pwa-followup.css"]),"entity-graphics.css"];
      for (const name of styles) await page.addStyleTag({path:archived ? path.join(extracted,name)
        : name==="entity-graphics.css" ? css : path.join(frontend,"css",name)});
      await page.addScriptTag({path:archived ? path.join(extracted,"entity-graphics.js") : js});
      const results=await page.evaluate(host=>{
        document.body.className=host==="revue"?"followup-review b2":"";
        const sheet=document.createElement("section");
        if (host!=="revue") {
          sheet.dataset.mode="read";
          sheet.dataset.entityView=host;
        }
        if (host.startsWith("pwa")) sheet.classList.add("terrain-sheet");
        const album=document.createElement("div");
        sheet.append(album);
        document.body.append(sheet);
        const photos=[{id:"1",label:"Essai",date:"2026-03-01",owner:{family:"observations",id:"a",date:"2026-02-01"}},
          {id:"2",label:null,commentaire:"Hors légende"}];
        const gallery=EntityGraphics.photoGallery(album,{
          preview:(photo,small)=>{
            const button=document.createElement("button");
            if (photo.id==="2") EntityGraphics.unavailable(button,small);
            return button;
          },
          open(){},select:index=>gallery.update(photos,index)
        });
        gallery.update(photos,0);
        const rows=[285,365,414,445,520,570,738].map(width=>{
          album.style.width=width+"px";
          const box=selector=>album.querySelector(selector).getBoundingClientRect();
          const figure=box("figure"), controls=box(".graphic-controls");
          const caption=getComputedStyle(album.querySelector(".graphic-caption"));
          return [caption.rowGap,caption.textAlign,album.scrollWidth<=album.clientWidth+1,
            width>=570 ? controls.left>figure.right : controls.top>figure.bottom];
        });
        gallery.next.click();
        const heading = EntityGraphics.sectionHeader("Observations");
        const add = document.createElement("button");
        add.className = "read-add";
        heading.append(add);
        const list = document.createElement("div");
        for (const id of ["a", "b"]) list.appendChild(document.createElement("p")).dataset.identity = "observations:" + id;
        const modes = EntityGraphics.followupModes(heading, list, album);
        const beforeAdd = modes.nextElementSibling === add;
        return {rows,missing:album.querySelector(".graphic-preview").disabled,
          legend:album.querySelector("figcaption").textContent,thumb:album.querySelector("[aria-pressed=true]").dataset.photoId,beforeAdd};
      },host);
      assert.deepEqual(results,{rows:Array(7).fill([change==="css"?"7px":"2px","center",true,true]),missing:true,
        legend:change==="dom"?"Photographie de contrôle ↗":"Fiche photographique ↗",thumb:"2",beforeAdd:true},host);
      // S14, scénario synthétique. Chaque lien doit changer de destination avec son image.
      await page.evaluate(()=>{
        const album=document.createElement("section"),list=document.createElement("div");
        document.body.replaceChildren(album,list);
        const photos=[1,1,2,3,3,4].map((owner,index)=>({
          id:String(index),label:"Photo "+index,date:"2026-02-0"+(index+1),
          owner:{id:String(owner),family:"observations",date:"2026-01-0"+owner,
            label:owner===2?null:"Observation "+owner,disorderId:String([1,1,2,3][owner-1]),disorder:"Désordre"}
        }));
        let target;
        const gallery=EntityGraphics.photoGallery(album,{preview:()=>document.createElement("button"),
          select:index=>gallery.update(photos,index),open:(key,id)=>{target=key+":"+id;}});
        gallery.update(photos,0);
        for(const i of [0,1,2,3,4,5,4,3,2,1,0]){
          if (i!==Number(album.dataset.activePhoto)) {
            if(i===2) album.querySelector('.graphic-thumb[data-photo-id="2"]').click();
            else (i>Number(album.dataset.activePhoto)?gallery.next:gallery.previous).click();
          }
          const {id,disorderId}=photos[i].owner;
          const links=[...album.querySelectorAll("[data-destination]")];
          if(links.length!==3 || album.dataset.activePhoto!==String(i) || album.dataset.owner!==id ||
            album.querySelector("time").dateTime!==photos[i].date) throw Error("Sélection "+i);
          for(const key of ["photos:"+i,"observations:"+id,"desordres:"+disorderId]){
            target=null;
            links.find(link=>link.dataset.destination===key).click();
            if(target!==key) throw Error(key);
          }
        }
        for(let i=0;i<13;i++)list.appendChild(document.createElement("div")).dataset.identity=String(i);
        EntityGraphics.jobProgress(list);
        for(const n of [3,8,13,3]){
          if(list.querySelectorAll("[data-identity]:not([hidden])").length!==n)throw Error("Progression "+n);
          list.querySelector(".job-progress button:last-child").click();
        }
      });
      await page.close();
    }
    if (fs.existsSync(v1)) assert.equal(frozen(),"1a66030fd883c3c854ca32ab67b83ae6bdb3219f4ab198884a636f319147041e");
  }
});

test("repérage synthétique : positions, lignes, centroïdes pondérés et collection",()=>{
  const {summarizeCoordinates}=require("../scripts/form-snapshots/comparator/coordinates.cjs");
  const proj4=require("../webapp/frontend/vendor/proj4/proj4.js");
  const {projectedCRS}=require("../webapp/frontend/js/entity-geometry-draft.js");
  for (const [srid,offset] of [[2154,[840000,6515000]],[3950,[1700000,9200000]]]) {
    const ll=(x,y)=>proj4(projectedCRS[srid],"EPSG:4326",[offset[0]+x,offset[1]+y]);
    const square=(x,y,size)=>[ll(x,y),ll(x+size,y),ll(x+size,y+size),ll(x,y+size),ll(x,y)];
    const check=(geometry,labels,expected)=>{
      const result=summarizeCoordinates({geometry,srid});
      assert.deepEqual(result.map(row=>row.label),labels);
      for (const [i,row] of result.entries()) {
        assert.equal(row.crs,"EPSG:"+srid);
        assert(row.xy.every((n,j)=>Math.abs(n-offset[j]-expected[i][j])<0.001),JSON.stringify(row));
        const forward=proj4("EPSG:4326",projectedCRS[srid],row.lonlat);
        assert(forward.every((n,j)=>Math.abs(n-row.xy[j])<0.001));
      }
    };
    check({type:"Point",coordinates:ll(10,20)},["Position"],[[10,20]]);
    check({type:"MultiPoint",coordinates:[ll(0,0),ll(30,60),ll(60,0)]},["Centroïde"],[[30,20]]);
    check({type:"LineString",coordinates:[ll(0,0),ll(150,100),ll(20,30)]},["Début","Fin"],[[0,0],[20,30]]);
    check({type:"MultiLineString",coordinates:[[ll(0,0),ll(10,20)],[ll(90,80),ll(50,60)]]},
      ["Début","Fin"],[[0,0],[50,60]]);
    // Un trou orienté comme l’enveloppe doit tout de même être soustrait.
    check({type:"Polygon",coordinates:[square(0,0,100),square(0,0,20)]},
      ["Centroïde"],[[(10000*50-400*10)/9600,(10000*50-400*10)/9600]]);
    check({type:"MultiPolygon",coordinates:[[square(0,0,100)],[square(200,0,50).reverse()]]},
      ["Centroïde"],[[(10000*50+2500*225)/12500,(10000*50+2500*25)/12500]]);
    check({type:"GeometryCollection",geometries:[
      {type:"Point",coordinates:ll(0,0)},
      {type:"LineString",coordinates:[ll(100,50),ll(200,100)]},
      {type:"GeometryCollection",geometries:[{type:"Polygon",coordinates:[square(300,100,100)]}]}
    ]},["Centre"],[[200,100]]);
  }
  assert.deepEqual(summarizeCoordinates({geometry:{type:"Point",coordinates:[null,45]},srid:2154}),[]);
  assert.deepEqual(summarizeCoordinates({geometry:null,srid:2154}),[]);
  assert.deepEqual(summarizeCoordinates({geometry:{type:"Point",coordinates:[4,45]},srid:null}),
    [{label:"Position",lonlat:[4,45],xy:null,crs:null}]);
});

// Les états vides doivent garder le même traitement B que les vraies sections,
// tout en restant plus compacts. Contrôle calculé dans Chromium, sans PNG.
async function checkEmptySections(frame,cell,variant) {
  const title=cell.family+"/"+cell.interface+"/"+variant;
  const styles=await frame.locator(".consultation .quiet-category").evaluateAll(sections=>sections.map(section=>{
    const style=getComputedStyle(section);
    const probe=document.createElement("span");
    probe.style.backgroundColor="var(--tint)";
    section.append(probe);
    const tint=getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {fill:style.backgroundColor,tint,radius:parseFloat(style.borderRadius),
      border:parseFloat(style.borderTopWidth),top:parseFloat(style.paddingTop),bottom:parseFloat(style.paddingBottom)};
  }));
  for (const style of styles) {
    if (variant==="b") {
      assert.equal(style.fill,style.tint,title+" / fond de section vide");
      assert(style.fill!=="rgba(0, 0, 0, 0)" && style.radius>0 && style.border>0,title);
      assert(style.top>0 && style.top<13 && style.bottom>0 && style.bottom<13,title+" / compacité");
    } else assert.equal(style.fill,"rgba(0, 0, 0, 0)",title+" / variante inchangée");
  }
}


async function checkRelationSeparators(frame,cell,variant) {
  const groups=await frame.locator(".consultation :is([data-section=enfants],[data-section=relations]) .entity-relation-group").evaluateAll(groups=>groups.map(group=>[...group.querySelectorAll(".entity-relation-row")].map(row=>parseFloat(getComputedStyle(row).borderBottomWidth))));
  for (const widths of groups.filter(group=>group.length>1)) {
    for (const width of widths.slice(0,-1)) {
      if (variant==="b") assert.equal(width,0,cell.family+"/"+cell.interface+" / rattachements sans séparateur");
      else assert(width>0,cell.family+"/"+cell.interface+" / séparateurs inchangés");
    }
  }
}

// Vérifier le PNG réel choisi, y compris les archives antérieures sans capture PWA.
function expectedMap(manifest,cell) {
  function maps(tree) {
    if (!tree || typeof tree!=="object") return [];
    return tree.map ? [tree.map] : (tree.children || []).flatMap(maps);
  }
  if (cell.interface==="carte") return null;
  const own=maps(cell.source.tree)[0];
  if (own) return {asset:own.src,origin:cell.interface};
  if (!cell.interface.startsWith("pwa-") || !cell.source.detail.geometry) return null;
  const base=manifest.cells[[cell.family,cell.id,cell.mode,"base"].join(":")]?.source;
  if (!base || !isDeepStrictEqual(base.detail,cell.source.detail) ||
      !isDeepStrictEqual(base.capabilities,cell.source.capabilities)) return null;
  const image=maps(base.tree)[0];
  return image ? {asset:image.src,origin:"base"} : null;
}

function coordinateText(summary) {
  const format=(value,digits)=>value.toLocaleString("fr-FR",{minimumFractionDigits:digits,maximumFractionDigits:digits});
  return summary.flatMap(row=>[row.label,...(row.xy ? [row.xy.map(n=>format(n,0)).join(" / ")] : []),
    [format(row.lonlat[1],5),format(row.lonlat[0],5)].join(" / ")]);
}

async function checkGeography(frame,cell,variant,manifest) {
  const title=cell.family+"/"+cell.interface+"/"+variant;
  const expected=expectedMap(manifest,cell);
  const image=frame.locator(".consultation .snapshot-map img");
  assert.equal(await image.count(),expected ? 1 : 0,title+" / nombre d’aperçus");
  if (expected) {
    assert.equal(await image.getAttribute("src"),expected.asset,title+" / ressource IGN");
    assert.equal(await image.locator("..").getAttribute("data-map-origin"),expected.origin,title+" / provenance");
    assert(await image.isVisible(),title+" / aperçu visible sans ouvrir de volet");
    if (cell.interface.startsWith("pwa-")) {
      assert.equal(await frame.locator(".consultation .main-zone > :first-child .snapshot-map").count(),1,title+" / aperçu en haut");
      const size=await image.boundingBox();
      if (cell.interface==="pwa-paysage") assert(size.height<=140.5,title+" / hauteur paysage");
    }
  } else if (cell.interface.startsWith("pwa-") && cell.source.detail.geometry) {
    assert.equal(await frame.locator(".map-unavailable").count(),1,title+" / indisponibilité explicite");
  }
  const key=[cell.family,cell.id,cell.mode,cell.interface].join(":");
  const summary=manifest.coordinateSummaries[key];
  const positions=frame.locator(".coordinate-readout [data-coordinate-label]");
  const labels=summary.map(row=>row.label);
  const expectedLabels={Point:["Position"],LineString:["Début","Fin"],MultiLineString:["Début","Fin"],
    Polygon:["Centroïde"],MultiPolygon:["Centroïde"],MultiPoint:["Centroïde"],GeometryCollection:["Centre"]};
  if (summary.length) assert.deepEqual(labels,expectedLabels[cell.source.detail.geometry.type],title);
  assert(summary.length<=2,title+" / pas de liste de sommets");
  assert.deepEqual(await positions.evaluateAll(rows=>rows.map(row=>row.textContent)),labels,title+" / positions");
  if (summary.length) {
    const expected=coordinateText(summary);
    assert.deepEqual(await frame.locator(".coordinate-readout .pairs span").allTextContents(),expected,title+" / valeurs arrondies");
    assert.equal(await frame.locator(".coordinate-readout .pairs strong").count(),summary[0].xy ? 3 : 2);
    assert.equal(await frame.locator(".coordinate-readout[open]").count(),0,title+" / volet replié");
  }
  const compact=frame.locator(".consultation .coordinate-only");
  if (await compact.count()) {
    assert.equal(await compact.locator("details[open]").count(),0,title+" / coordonnées repliées");
    assert.equal(await compact.locator("summary").textContent(),"Coordonnées",title);
    if (variant==="b") {
      const style=await compact.evaluate(el=>{
        const css=getComputedStyle(el);
        const probe=document.createElement("span");
        probe.style.backgroundColor="var(--tint)";
        el.append(probe);
        const tint=getComputedStyle(probe).backgroundColor;
        probe.remove();
        return [css.backgroundColor,tint,parseFloat(css.borderRadius),parseFloat(css.paddingTop)];
      });
      assert.equal(style[0],style[1],title+" / fond des coordonnées");
      assert(style[2]>0 && style[3]>0 && style[3]<8,title+" / volet compact");
    }
  }
}

const reportLabels=["Éditer un rapport","Fiche PDF","Catalogue des désordres…"];
async function checkOperations(frame,cell) {
  const title=cell.family+"/"+cell.interface;
  const labels=await frame.locator("[data-section=operations] button").allTextContents();
  const rank=label=>label==="Transférer" ? 0 : label==="Reclasser" ? 1 :
    reportLabels.includes(label) ? 3 : 2;
  assert.deepEqual(labels.map(rank),labels.map(rank).sort((a,b)=>a-b),title+" / ordre des opérations");
  const terrain=cell.interface.startsWith("pwa-");
  const actual=cell.source.actions.some(action=>action.label==="Reclasser");
  const prospective=terrain && !actual && !!cell.source.capabilities?.reclassement &&
    cell.source.actions.some(action=>action.label==="Modifier") && !cell.source.detail.historique_partiel;
  assert.equal(labels.filter(label=>label==="Reclasser").length,actual || prospective ? 1 : 0,title+" / reclassement");
  assert.equal(await frame.locator('[data-proposal-command="reclassement"]').count(),prospective ? 1 : 0,title+" / provenance prospective");
  if (terrain) assert(!labels.some(label=>reportLabels.includes(label)),title+" / aucun rapport terrain");
}

async function checkHeading(frame,cell) {
  const title=cell.family+"/"+cell.interface;
  const path=frame.locator(".heading > :is(.heritage-path,.terrain-sheet__path)");
  if (!await path.count()) return;
  const breadcrumb=await path.boundingBox(),designation=await frame.locator(".heading h1").boundingBox();
  assert(breadcrumb && designation && breadcrumb.y+breadcrumb.height<=designation.y+1,
    title+" / fil d’Ariane et désignation sur des lignes distinctes");
}

async function checkValidation(frame,cell) {
  const title=cell.family+"/"+cell.interface;
  const fields=cell.source.detail.champs;
  const descriptors=[["valid","Validation de la fiche","À vérifier"],["valide","Validation du tracé","Géométrie à vérifier"]];
  const expected=descriptors.filter(([key])=>Object.hasOwn(fields,key)).map(([key,label,alert])=>({
    key,label,value:fields[key]===true ? "Validée" : fields[key]===false ? "À vérifier" : "Non renseignée",
    alert:fields[key]===false ? alert : null,
  }));
  const technical=await frame.locator(".technical [data-validation-field]").evaluateAll(rows=>rows.map(row=>({
    key:row.dataset.validationField,label:row.querySelector("dt,.entity-form__label").textContent,value:row.querySelector("dd,.entity-form__control").textContent
  })));
  assert.deepEqual(technical,expected.map(({key,label,value})=>({key,label,value})),title+" / validation technique");
  const badges=await frame.locator(".heading .states .validation").allTextContents();
  assert.deepEqual(badges,expected.flatMap(row=>row.alert ? [row.alert] : []),title+" / alertes explicites");
  assert.equal(await frame.locator("[data-validation-field]:not(.technical [data-validation-field])").count(),0,title);
  const characteristics=await frame.locator("[data-section=characteristics] dt").allTextContents();
  assert(!characteristics.some(label=>["Validé","Validée","Valide","Validation de la fiche","Validation du tracé",
    "Validation métier","Validation géométrique"].includes(label)),title+" / aucun doublon");
  assert.equal(await frame.locator(".technical[open]").count(),0,title);
}

async function checkConsultation(page,frame,cell) {
  const title=cell.family+"/"+cell.interface;
  assert.equal(await frame.locator(".heading h1").textContent(),cell.source.witness.label,title);
  const fields=cell.source.detail.champs;
  if (Number.isFinite(fields.surface_m2)) {
    const formatted=await page.evaluate(value=>area(value),fields.surface_m2);
    assert((await frame.locator("[data-section=characteristics]").textContent()).includes(formatted),title);
  }
  const links=cell.source.relations.filter(row=>row.famille==="prestations" && !row.liens.includes("Parent direct"));
  if (links.length) {
    const ids=await frame.locator('[data-identity^="prestations:"]').evaluateAll(rows=>rows.map(row=>row.dataset.identity));
    assert.deepEqual(ids.sort(),[...new Set(links.map(row=>"prestations:"+row.id))].sort(),title);
  }
  assert.equal(await frame.locator(".base-followup__carousel:not(:has(.base-followup__slide))").count(),0,title);
  assert.equal(await frame.locator(".sheet-scroll > .technical[open]").count(),0,title);
  const errors=await frame.evaluate(async root=>{
    const issues=[];
    const scroll=root.querySelector(".sheet-scroll");
    // Chromium conserve des rectangles même pour le contenu masqué des details fermés.
    const visible=element=>element.checkVisibility({visibilityProperty:true});
    const rect=element=>element.getBoundingClientRect();
    const areas=[root.querySelector("header"),scroll,root.querySelector("footer")].filter(Boolean);
    for (const [i,area] of areas.entries()) {
      if (i && rect(area).top<rect(areas[i-1]).bottom-1) issues.push("barres fixes");
    }
    const panels=[...root.querySelectorAll("details")];
    const state=panels.map(el=>el.open);
    const check=()=>{
      if (scroll.scrollWidth>scroll.clientWidth+1) issues.push("débordement");
      const buttons=[...root.querySelectorAll("button,summary")].filter(visible);
      for (const [i,button] of buttons.entries()) {
        const box=rect(button);
        if (button.scrollWidth>button.clientWidth+1 || button.scrollHeight>button.clientHeight+1)
          issues.push("commande coupée "+button.textContent);
        if (root.matches(".mobile") && (box.width<44 || box.height<44)) issues.push("cible "+button.textContent);
        if (button.textContent==="Modifier" && getComputedStyle(button).whiteSpace!=="nowrap" &&
            box.height>2*parseFloat(getComputedStyle(button).lineHeight)+10) issues.push("Modifier");
        for (const other of buttons.slice(i+1)) {
          if (scroll.contains(button)!==scroll.contains(other)) continue;
          const b=rect(other);
          if (Math.min(box.right,b.right)-Math.max(box.left,b.left)>1 &&
              Math.min(box.bottom,b.bottom)-Math.max(box.top,b.top)>1)
            issues.push("chevauchement "+button.textContent+" / "+other.textContent);
        }
      }
    };
    check();
    panels.forEach(el=>el.open=true);
    check();
    scroll.scrollTop=scroll.scrollHeight;
    const last=[...scroll.querySelectorAll("summary,button")].filter(visible).at(-1);
    if (last && rect(last).bottom>rect(scroll).bottom+1) issues.push("dernière commande");
    panels.forEach((el,i)=>el.open=state[i]);
    scroll.scrollTop=0;
    for (const image of root.querySelectorAll("img[src]")) await image.decode();
    return issues;
  });
  assert.deepEqual(errors,[],title);
  for (const [key,photos] of Object.entries(cell.source.galleries)) {
    if (!photos.length) continue;
    const album=frame.locator(key==="direct" ? ".base-followup__carousel:not([data-gallery-for])" :
      '[data-gallery-for="'+key+'"]');
    assert.equal(await album.count(),1,title+" "+key);
    for (let i=0;i<photos.length;i++) {
      if (i) await album.locator('[aria-label="Photo suivante"]').evaluate(button=>button.click());
      const photo=photos[i];
      assert.equal(await album.getAttribute("data-active-photo"),photo.id,title);
      if (photo.owner) assert.equal(await album.getAttribute("data-owner"),photo.owner.id,title);
      if (photo.src) assert.equal(await album.locator(".base-followup__slide img").getAttribute("src"),photo.src);
      if (photo.label) assert.equal(await album.locator("figcaption button").textContent(),photo.label+" ↗");
    }
    if (photos.length>1) await album.locator('[aria-label="Photo précédente"]').evaluate(button=>button.click());
  }
  const tabs=frame.locator(".base-followup__modes [aria-pressed]");
  if (await tabs.count()) {
    await tabs.first().click();
    assert(await frame.locator(".base-followup__timeline").isVisible());
    await tabs.last().click();
    assert(await frame.locator(".base-followup__carousel:not([data-gallery-for])").isVisible());
  }
  const thumbnails=frame.locator(".terrain-sheet__photos button");
  const pictures=cell.source.readings.history?.[0]?.photos || cell.source.detail.photos || [];
  if (await thumbnails.count()>1) {
    for(let i=1;i<pictures.length;i++) {
      await thumbnails.nth(i).click();
      assert.equal(await frame.locator(".terrain-photo").getAttribute("data-active-photo"),pictures[i].id,title);
    }
  }
}

// Vérifier les contenus réels des propositions compactes, sans référence PNG.
// Les commandes réservées au bureau et la position des commandes de collecte
// ne participent pas à la signature commune.
async function compactSignature(page,frame,cell) {
  const title=cell.family+"/"+cell.interface;
  const expected=await page.evaluate(key=>compactReadings(reviewData.cells[key]),
    [cell.family,cell.id,cell.mode,cell.interface].join(":"));
  const galleries=await frame.locator(".compact-gallery").evaluateAll(async hosts=>{
    const groups=[];
    for (const host of hosts) {
      const photos=[];
      const capture=async()=>{
        const image=host.querySelector(".graphic-preview img");
        if (image) {await image.decode();}
        photos.push({id:host.dataset.activePhoto,owner:host.dataset.owner,
          caption:host.querySelector(".graphic-caption").textContent,available:!!image?.naturalWidth});
      };
      const next=host.querySelector('[aria-label="Photo suivante"]');
      await capture();
      while (next && !next.disabled) {next.click();await capture();}
      const prev=host.querySelector('[aria-label="Photo précédente"]');
      while (prev && !prev.disabled) prev.click();
      groups.push({section:host.closest("[data-section]").dataset.section,photos});
    }
    return groups;
  });
  const expectedAlbums=Object.entries(expected.albums).filter(([,photos])=>photos.length);
  if (expected.complete && expected.history[0]?.photos.length)
    expectedAlbums.push(["observations",expected.history[0].photos]);
  for (const [section,photos] of expectedAlbums) {
    // Une ancienne extraction partielle de média peut garder son aperçu initial.
    if (!photos.some(photo=>photo.src)) continue;
    const gallery=galleries.find(group=>group.section===section);
    assert(gallery,title+" / galerie "+section);
    assert.deepEqual(gallery.photos.map(({id,owner})=>[id,owner]),
      photos.map(photo=>[photo.id,photo.owner?.id || ""]),title);
    for (const [index,photo] of photos.entries())
      if (photo.src) assert(gallery.photos[index].available,title+" / "+photo.id);
  }
  const action=frame.locator('[data-proposal-command="history"]');
  let history=null;
  if (expected.complete && expected.history.length) {
    assert.equal(await action.count(),1,title);
    await action.evaluate(button=>button.click());
    history=await page.locator("#demo-content").textContent();
    for (const row of expected.history) assert(history.includes(row.label),title);
    await page.keyboard.press("Escape");
  }
  const fields=await frame.locator("[data-section=characteristics] dt,.technical dt,.technical .entity-form__label")
    .evaluateAll(rows=>rows.map(label=>[label.textContent.trim(),label.nextElementSibling?.textContent.trim()])
      .sort((a,b)=>a[0].localeCompare(b[0])));
  const association=await frame.getByRole("button",{name:"Associer",exact:true}).count();
  if (cell.family==="prestations" && cell.source.capabilities?.edition &&
      cell.source.actions.some(action=>action.label==="Modifier")) assert.equal(association,1,title);
  const operations=(await frame.locator("[data-section=operations] button").allTextContents())
    .map(label=>label.trim()).filter(label=>!reportLabels.includes(label)).sort();
  return {fields,galleries,history,operations,association};
}

const output = process.env.GEMAPI_COMPARATOR_CHECK;
const followupOutput = process.env.GEMAPI_FOLLOWUP_CHECK;

test("revue B2 de Montagny : en-têtes, listes, filiations et autonomie sur les quatre interfaces", {skip:!followupOutput}, async t=>{
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gemapi-suivi-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  require("node:child_process").execFileSync("python3",["-m","zipfile","-e",
    path.join(followupOutput,"comparateur.zip"),root]);
  const manifest=JSON.parse(fs.readFileSync(path.join(root,"data.js"),"utf8").slice("const reviewData = ".length,-2));
  assert.equal(manifest.profile,"followup");
  assert.deepEqual(manifest.issues,{});
  const cells=Object.values(manifest.cells);
  const matrix=require("../demo/data/temoins_montagny.json");
  const situations=["observation-unique-sans-photo","observation-unique-avec-album","historique-long",
    "suivi-mixte","listes-longues","prestation-multi-rattachements","prestation-sans-designation"];
  const unnamed=matrix.find(row=>row.situations.includes("observation-sans-designation-avec-photo"));
  if (cells.some(cell=>cell.id===unnamed.id)) situations.push("observation-sans-designation-avec-photo");
  const dimensions={base:[1440,1000],carte:[448],"pwa-portrait":[390,844],"pwa-paysage":[844,390]};
  const witnessIds=new Set(situations.map(situation=>matrix.find(row=>row.situations.includes(situation)).id));
  for (const extra of cells.filter(cell=>!witnessIds.has(cell.id))) {
    if (extra.family==="cours_eau" && extra.id===require("../scripts/form-snapshots/comparator.config.cjs").witnesses.cours_eau) continue;
    if (matrix.some(row=>row.id===extra.id && row.famille===extra.family)) continue;
    assert.equal(extra.family,"observations");
    assert(cells.some(parent=>parent.interface===extra.interface &&
      parent.source.readings.history?.some(row=>row.id===extra.id && row.photos.length>1)));
  }
  for (const id of new Set(cells.map(cell=>cell.id)))
    assert.deepEqual(cells.filter(cell=>cell.id===id).map(cell=>cell.interface).sort(),Object.keys(dimensions).sort());
  const stored=new Map();
  for (const situation of situations) {
    const witness=matrix.find(row=>row.situations.includes(situation));
    const choices=cells.filter(cell=>cell.id===witness.id);
    assert.deepEqual(choices.map(cell=>cell.interface).sort(),Object.keys(dimensions).sort(),situation);
    for (const cell of choices) {
      assert.equal(cell.family,witness.famille);
      assert.deepEqual(cell.source.followup,choices[0].source.followup,situation);
      const {attendus}=witness;
      if (attendus.observations_avec_photo!==undefined) {
        const history=cell.source.readings.history || [];
        assert.equal(history.length,attendus.directs.observations || 0);
        assert.equal(history.filter(row=>row.photos.length).length,attendus.observations_avec_photo);
        for (const row of history) for (const photo of row.photos) {
          assert.equal(photo.owner.id,row.id);
          assert(photo.src,photo.id);
        }
      }
      for (const [identity,row] of Object.entries(cell.source.followup)) stored.set(identity,row);
    }
  }
  for (const situation of ["prestation-sans-designation","observation-sans-designation-avec-photo",
    "observation-sans-designation-sans-photo"]) {
    const row=matrix.find(row=>row.situations.includes(situation));
    const extracted=stored.get(row.famille+":"+row.id);
    assert(extracted,situation);
    assert.equal(extracted.designation,null,situation);
    assert.equal(extracted.from,row.date_reference);
  }
  for (const resource of assetsOf(manifest)) {
    const hash=createHash("sha256").update(fs.readFileSync(path.join(root,resource))).digest("hex");
    assert.equal(hash,path.basename(resource).split(".")[0]);
  }
  const {chromium}=require("playwright");
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({viewport:{width:1366,height:768},locale:"fr-FR"});
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    page.on("requestfailed",request=>errors.push(request.url()));
    await page.route(/https?:.*/,route=>{errors.push(route.request().url());return route.abort();});
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(path.join(root,"index.html")).href);
    assert.equal(await page.inputValue("#layout"),"b2");
    const seen={wide:false,narrow:false,unnamed:false,filiation:false};
    for (const cell of cells) {
      const title=cell.id+"/"+cell.interface;
      await page.selectOption("#family",cell.family);
      await page.selectOption("#object",cell.id);
      await page.selectOption("#interface",cell.interface);
      assert.equal(await page.getAttribute("#reference","href"),cell.reference,title);
      if (cell.states) {
        assert.equal(cell.states[0].file,cell.reference,title);
        assert.deepEqual(await page.locator("#state-links a").evaluateAll(links=>links.map(a=>a.getAttribute("href"))),
          cell.states.slice(1).map(state=>state.file),title);
        const media=new Map([...Object.values(cell.source.galleries),
          ...Object.values(cell.source.readings.compactAlbums || {}),
          ...(cell.source.readings.history || []).map(row=>row.photos)].flat().map(photo=>[photo.id,photo]));
        for (const {file,photos} of cell.states) {
          for (const active of photos) {
            const item=media.get(active.id);
            assert(item,title+" / photographie active non extraite");
            assert.equal(active.unavailable,!item.src,title+" / fichier photographique");
            if (active.owner) assert.equal(active.owner,item.owner?.id,title+" / propriétaire");
          }
          const content=fs.readFileSync(path.join(root,file));
          assert.equal(file,"assets/"+createHash("sha256").update(content).digest("hex")+".png",title);
          assert.deepEqual(manifest.references[file].generation,cell.generation,title);
        }
      }
      await page.locator("#reference").evaluate(async link=>{
        const image=new Image();
        image.src=link.href;
        await image.decode();
      });
      if (cell.interface==="base") {
        await page.uncheck("#native");
        assert(await page.locator(".compare-scroll").evaluate(el=>el.scrollWidth===el.clientWidth));
        await page.check("#native");
      }
      const frame=page.locator(".frame");
      await page.selectOption("#layout","b1");
      const signature=await frame.evaluate(el=>[el.textContent,
        [...el.querySelectorAll("[data-source-command]")].map(button=>button.dataset.sourceCommand)]);
      const preserved=new Set(signature[1].map(Number));
      for (const [i,action] of cell.source.actions.entries()) {
        const mustKeep=/^Ajouter une? (observation|photo)|^Fiche photographique$|^Voir la photographie$|^Historique des observations/
          .test(action.label) || ["Désordre","Observation","Prestation","Photo"].includes(action.label);
        if (mustKeep) assert(preserved.has(i),title+" / "+action.label);
      }
      if (cell.source.composition==="03D") {
        const technical=frame.locator("[data-section=technical]");
        const text=item=>typeof item==="string" ? item : (item.children || []).map(text).join("");
        const sections=item=>item.attr?.["data-section"]==="technical" ? [item] :
          (item.children || []).flatMap(sections);
        const expected=sections(cell.source.tree).map(text);
        assert.deepEqual(await technical.allTextContents(),expected,title+" / champs techniques");
        if (expected.length) {
          assert.equal(await technical.evaluate(el=>el.open),false);
          await technical.locator("summary").click();
          assert(await technical.locator("dd").first().isVisible(),title);
          await technical.locator("summary").click();
        }
      }
      const heading=frame.locator(".graphic-title, .heading h1");
      assert.equal(await heading.textContent(),cell.source.witness.label,title);
      for (const variant of ["b1","b2"]) {
        await page.selectOption("#layout",variant);
        assert.deepEqual(await frame.evaluate(el=>[el.textContent,
          [...el.querySelectorAll("[data-source-command]")].map(button=>button.dataset.sourceCommand)]),signature,title);
        assert.equal(await heading.locator(".followup-line").count(),0,title+" / désignation principale");
        const {width,height}=await frame.boundingBox();
        assert.equal(width,dimensions[cell.interface][0],title);
        if (dimensions[cell.interface][1]) assert.equal(height,dimensions[cell.interface][1],title);
        for (const dark of [false,true]) {
          await page.locator("#dark").setChecked(dark);
          const scroll=frame.locator(".sheet-scroll");
          assert(await scroll.evaluate(el=>el.scrollWidth<=el.clientWidth+1),title+"/"+variant);
          assert(await frame.locator(".followup-fallback.has-date").evaluateAll((nodes,variant)=>
            nodes.every(el=>(getComputedStyle(el).display==="none")===(variant==="b2")),variant));
          assert(await frame.locator(".followup-line:visible").evaluateAll(lines=>lines.every(line=>
            [...line.querySelector(".followup-fields").children].filter(el=>el.checkVisibility()).every(child=>{
              const outer=line.getBoundingClientRect(), inner=child.getBoundingClientRect();
              return inner.left>=outer.left-1 && inner.right<=outer.right+1;
            }))),title+"/"+variant+" / contenu suivi");
        }
      }
      for (const result of await frame.locator(".followup-line:visible").evaluateAll(lines=>lines.map(line=>{
        const fields=line.querySelector(".followup-fields");
        const name=fields.querySelector(".followup-name");
        const date=fields.querySelector(".followup-date");
        const status=fields.querySelector(".followup-states");
        const top=el=>el?.getBoundingClientRect().top;
        const rows=(getComputedStyle(fields).gridTemplateAreas.match(/"/g)?.length || 0)/2;
        return {name:Boolean(name),date:Boolean(date),status:Boolean(status),rows,
          width:line.clientWidth,wide:line.clientWidth>500,first:top(date),middle:top(name),last:top(status)};
      }))) {
        if (result.date && !result.name) {
          assert.equal(result.rows,result.width<=305 && result.status ? 0 : 1,title+" / aucun emplacement pour la désignation absente");
          seen.unnamed=true;
        }
        if (result.date && result.name && result.status) {
          if (result.width<=305) {
            assert(result.first<result.middle && result.middle<result.last,title+" / colonne étroite");
            continue;
          }
          assert(Math.abs(result.first-result.last)<=5,title+" / date et statut alignés");
          if (result.wide) {
            assert.equal(result.rows,1,title);
            assert(Math.abs(result.middle-result.first)<=5,title+" / ligne unique");
            seen.wide=true;
          } else {
            assert.equal(result.rows,2,title);
            assert(result.middle>result.first+8,title+" / désignation en seconde ligne");
            seen.narrow=true;
          }
        }
      }
      const observations=cell.source.readings.history || [];
      const observationPanel=frame.locator("[data-section=observations],[data-section=suivi]");
      if (observations.length===1) {
        assert.equal(await observationPanel.locator("[data-observation-id]:visible").count(),1,title);
        assert.equal(await observationPanel.getByText("Dernière observation",{exact:true}).count(),0,title);
        assert.equal(await observationPanel.getByRole("button",{name:/^Historique/}).count(),0,title);
        assert.equal(await observationPanel.getByRole("group",{name:"Présentation du suivi"}).count(),0,title);
        assert.equal(await observationPanel.locator("[data-active-photo]:visible").count(),
          observations[0].photos.length ? 1 : 0,title+" / album direct");
      }
      if (observations.length>1) {
        const remainder=observationPanel.locator(".read-list-remainder > summary");
        if (observations.length>5) {
          assert.equal(await observationPanel.locator("[data-observation-id]:visible").count(),5,title);
          await remainder.click();
        }
        assert.deepEqual(await observationPanel.locator("[data-observation-id]:visible").evaluateAll(nodes=>
          nodes.map(el=>el.dataset.observationId)),observations.map(row=>row.id),title+" / ordre canonique");
      }
      for (const group of await frame.locator(":is([data-section=desordres],[data-section=prestations]) .entity-relation-group").all()) {
        const identity=await group.locator(".followup-line").evaluateAll(nodes=>nodes.map(el=>el.dataset.followup));
        const chronological=[...identity].sort((a,b)=>{
          const time=key=>cell.source.followup[key].from || cell.source.followup[key].to || "";
          return time(b).localeCompare(time(a)) || (time(a) ? a.localeCompare(b) : 0);
        });
        assert.deepEqual(identity,chronological,title+" / ordre chronologique");
      }
      const modes=frame.getByRole("group",{name:"Présentation du suivi"});
      const expectedAlbum=observations.length>1 && observations.some(row=>row.photos.length);
      if (expectedAlbum)
        assert(await frame.locator("[data-section=observations],[data-section=suivi]").getByRole("group",{name:"Présentation du suivi"}).count(),title);
      for (const mode of await modes.all()) {
        assert.equal(await mode.getByRole("button",{name:"Liste",exact:true}).getAttribute("aria-pressed"),"true");
        assert(await mode.locator("..").locator("..").locator(":scope > :is(.followup-list,.read-links,.terrain-sheet__last,.base-followup__observations)").first().isVisible());
        await mode.getByRole("button",{name:/^Photographies · [1-9]\d*$/}).click();
        assert.equal(await mode.getByRole("button",{name:/^Photographies · [1-9]\d*$/}).getAttribute("aria-pressed"),"true");
        assert.equal(await page.locator("#demo-dialog[open]").count(),0,title);
      }
      assert.equal(await frame.locator(".frame > header .base-followup__modes").count(),0,title);
      const history=frame.getByRole("button",{name:/^Historique · /});
      if (await history.count()) {
        await history.click();
        assert.equal(await page.locator("#demo-content [data-followup]").count(),cell.source.readings.history.length);
        assert.equal(await page.locator("#demo-content .followup-fallback.has-date:visible").count(),0);
        await page.keyboard.press("Escape");
      }
      const album=frame.locator("[data-active-photo]:visible").first();
      if (await album.count()) {
        const id=await album.getAttribute("data-active-photo");
        const source=[...Object.values(cell.source.galleries).flat(),
          ...Object.values(cell.source.readings.compactAlbums || {}).flat(),
          ...(cell.source.readings.history || []).flatMap(row=>row.photos)].find(photo=>photo.id===id);
        const picture=album.locator(".compact-picture, .base-followup__thumbnail").first();
        assert(await picture.isVisible(),title+" / aperçu photographique");
        const image=picture.locator("img");
        if (source?.src) assert.equal(await image.getAttribute("src"),source.src,title+" / photographie active");
        if (await image.count()) assert(await image.evaluate(async el=>{await el.decode();return el.naturalWidth>0;}),title);
      }
      for (const media of await frame.locator(".graphic-gallery:visible").all()) {
        if (!await media.getAttribute("data-active-photo")) {
          assert(await media.locator(".read-empty").isVisible(),title);
          assert.equal(await media.locator(".graphic-controls:visible").count(),0,title);
          continue;
        }
        const measured=await media.evaluate(el=>{
          const rect=selector=>el.querySelector(selector).getBoundingClientRect();
          const figure=rect("figure"),caption=rect("figcaption"),photo=rect(".graphic-preview");
          const controls=rect(".graphic-controls");
          return {center:getComputedStyle(el.querySelector("figcaption")).textAlign,
            fits:el.scrollWidth<=el.clientWidth+1,below:caption.top>=photo.bottom,
            aligned:!controls.width || (el.clientWidth>=570 ? controls.left>figure.right : controls.top>figure.bottom)};
        });
        assert.deepEqual(measured,{center:"center",fits:true,below:true,aligned:true},title);
      }
      const nested=frame.locator('[data-photo-relation^="observations:"]:visible').first();
      if (await nested.count()) {
        const owner=await nested.getAttribute("data-photo-relation");
        const gallery=nested.locator("xpath=ancestor::*[@data-active-photo][1]");
        assert.equal(owner,"observations:"+await gallery.getAttribute("data-owner"),title);
        assert.match(await nested.textContent(),/\d{2}\/\d{2}\/\d{4}/,title+" / date de l’observation propriétaire");
        seen.filiation=true;
      }
      const next=album.getByRole("button",{name:"Photo suivante"});
      if (await next.isVisible() && await next.isEnabled()) {
        const first=await album.getAttribute("data-active-photo");
        await next.click();
        assert.notEqual(await album.getAttribute("data-active-photo"),first,title);
      }
      if (["carte","pwa-portrait"].includes(cell.interface)) {
        await page.selectOption("#layout","trio");
        assert.equal(await frame.count(),2);
      }
    }
    assert.deepEqual(seen,{wide:true,narrow:true,unnamed:true,filiation:true});
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

test("HTML autonome : sources, habilitations, géométrie et dimensions", {skip:!output}, async ()=>{
  const root=path.resolve(output);
  const manifest=JSON.parse(fs.readFileSync(path.join(root,"data.js"),"utf8").slice("const reviewData = ".length,-2));
  assert(Object.keys(manifest.cells).length>=2);
  const {summarizeCoordinates}=require("../scripts/form-snapshots/comparator/coordinates.cjs");
  for (const [key,cell] of Object.entries(manifest.cells)) if (cell.mode==="consultation") {
    assert.deepEqual(manifest.coordinateSummaries[key],summarizeCoordinates(cell.source.detail),key);
  }
  assert(Object.values(manifest.cells).some(cell=>cell.interface==="base" &&
    cell.source.relations.length && Object.values(cell.source.galleries).some(photos=>photos.some(photo=>photo.src))));
  for (const resource of assetsOf(manifest)) {
    const hash=createHash("sha256").update(fs.readFileSync(path.join(root,resource))).digest("hex");
    assert.equal(hash,path.basename(resource).split(".")[0]);
  }
  const {chromium}=require("playwright");
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({viewport:{width:1366,height:768}});
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    page.on("requestfailed",request=>errors.push(request.url()));
    await page.route(/https?:.*/,route=>{errors.push(route.request().url());return route.abort();});
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(path.join(root,"index.html")).href);
    const dimensions={base:[1440,1000],carte:[448],"pwa-portrait":[390,844],"pwa-paysage":[844,390]};
    assert.deepEqual(await page.evaluate(()=>[validationStates({}),validationStates({valid:null,valide:true}),
      validationStates({valid:false,valide:false}),validationStates({valid:true,valide:null})]),[
      [],[{key:"valid",label:"Validation de la fiche",value:"Non renseignée",alert:null},
        {key:"valide",label:"Validation du tracé",value:"Validée",alert:null}],
      [{key:"valid",label:"Validation de la fiche",value:"À vérifier",alert:"À vérifier"},
        {key:"valide",label:"Validation du tracé",value:"À vérifier",alert:"Géométrie à vérifier"}],
      [{key:"valid",label:"Validation de la fiche",value:"Validée",alert:null},
        {key:"valide",label:"Validation du tracé",value:"Non renseignée",alert:null}],
    ]);
    const visited=new Set();
    const compactPairs=new Map();
    assert.deepEqual(await page.evaluate(()=>[area(24005),area(2354),area(1000000),area(0.02)]),
      ["2,40 ha","2 354 m²","1,00 km²","< 1 m²"]);
    for (const cell of Object.values(manifest.cells)) {
      await page.selectOption("#family",cell.family);
      await page.selectOption("#mode",cell.mode);
      await page.selectOption("#object",cell.id??"");
      await page.selectOption("#interface",cell.interface);
      if (cell.reference) {
        assert.equal(await page.getAttribute("#reference","href"),cell.reference);
        await page.locator("#reference").evaluate(async link=>{
          const image=new Image();
          image.src=link.href;
          await image.decode();
        });
      }
      const frame=page.locator(".frame");
      if (!visited.has(cell.interface)) {
        assert.equal(await page.inputValue("#layout"),"b");
        visited.add(cell.interface);
      }
      await page.selectOption("#layout","b");
      if (cell.interface==="base") {
        await page.uncheck("#native");
        assert(await page.locator(".compare-scroll").evaluate(el=>el.scrollWidth===el.clientWidth));
        const fit=await frame.boundingBox();
        assert(fit.width<1366 && fit.width>1200 && fit.height<768);
        if (cell.mode==="consultation") await checkConsultation(page,frame,cell);
        await page.check("#native");
      }
      const expected=cell.source.actions.flatMap((action,index)=>{
        const localiser=["Localiser","Localiser sur la carte","Localiser les descendants","Localiser le rattachement"];
        return cell.mode==="consultation" && ((cell.interface!=="base" && localiser.includes(action.label)) ||
          (cell.interface.startsWith("pwa-") && reportLabels.includes(action.label))) ? [] : [index];
      });
      if (cell.mode==="consultation" && !["observations","prestations"].includes(cell.family))
        assert(!cell.source.children.includes("photos"),cell.family);
      const texts=[];
      for(const variant of ["b","a","c"]){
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
          await checkEmptySections(frame,cell,variant);
          await checkRelationSeparators(frame,cell,variant);
          await checkGeography(frame,cell,variant,manifest);
          await checkOperations(frame,cell);
          await checkValidation(frame,cell);
          await checkHeading(frame,cell);
        }
        texts.push(await frame.textContent());
        const ids=await frame.locator("[data-source-command]").evaluateAll(nodes=>nodes.map(el=>
          Number(el.getAttribute("data-source-command"))).sort((a,b)=>a-b));
        assert.deepEqual(ids,expected,cell.family+"/"+cell.interface);
        const maps=await frame.locator(".snapshot-map img").evaluateAll(async imgs=>{
          await Promise.all(imgs.map(img=>img.decode()));
          return imgs.map(img=>[img.naturalWidth,img.naturalHeight]);
        });
        for (const [width,height] of maps) {
          assert(width>0 && height>0);
          if (cell.mode==="consultation") assert(width/height>=1.75 && width/height<=2,cell.family+"/"+cell.interface);
        }
      }
      assert.equal(new Set(texts).size,1,cell.family+"/"+cell.interface);
      if (cell.mode==="consultation") {
        await page.selectOption("#layout","b");
        // Rouvrir la source pour vérifier la première photo indépendamment du mode ajusté.
        await page.dispatchEvent("#object","change");
        await checkConsultation(page,frame,cell);
        if (["carte","pwa-portrait","pwa-paysage"].includes(cell.interface)) {
          const key=[cell.family,cell.id,cell.mode].join(":");
          const signature=await compactSignature(page,frame,cell);
          // La parité ne se contrôle qu’entre lectures et capacités identiques.
          const fingerprint=JSON.stringify([cell.source.detail,cell.source.capabilities,cell.source.relations]);
          const previous=compactPairs.get(key);
          if (previous?.fingerprint===fingerprint) assert.deepEqual(signature,previous.signature,key+" / parité "+cell.interface);
          else compactPairs.set(key,{fingerprint,signature});
        }
        await page.locator("#dark").check();
        await checkEmptySections(frame,cell,"b");
        await checkRelationSeparators(frame,cell,"b");
        await checkGeography(frame,cell,"b",manifest);
        await checkOperations(frame,cell);
        await checkValidation(frame,cell);
        await checkHeading(frame,cell);
        const panels=frame.locator("details:not([hidden])");
        if (await panels.count()) await panels.last().evaluate(el=>el.open=true);
        await page.selectOption("#layout","b");
        await page.click("#metadata");
        const note=JSON.parse(await page.textContent("#demo-content pre"));
        assert.equal(note.revision,manifest.generation.revision);
        const proposed=await frame.locator('[data-proposal-command="reclassement"]').count();
        assert.equal(note.proposals[0].prospectiveCommands.filter(action=>action.role==="reclassement").length,proposed);
        const map=expectedMap(manifest,cell);
        assert.equal(note.proposals[0].mapOrigin,map?.origin);
        assert.equal(note.proposals[0].mapAsset,map?.asset);
        assert.equal(note.extraction,cell.generation.revision);
        assert.equal(note.extractionDirty,cell.generation.dirty);
        const box=await frame.boundingBox();
        assert.deepEqual(note.proposals[0].effectiveSize,[box.width,Math.round(box.height)]);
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

test("03D · dossier partiel, chronologie globale et associations limitées au sujet",async()=>{
  const scope={window:{},URL,location:{origin:"http://localhost"},
    FieldOperations:{label:r=>r.state.id,spatialDetail:()=>({})}};
  require("node:vm").runInNewContext(fs.readFileSync(path.join(__dirname,
    "../webapp/frontend/js/field-map.js"),"utf8"),scope);
  const parents={systemes:{},digues:{systeme_id:"systemes"},
    prestations:{systeme_id:"systemes",digue_id:"digues"}};
  const data={pointer:{catalogue:[],manifest:{parents},scope:{historique:false}},
    forms:Object.fromEntries(Object.keys(parents).map(k=>[k,{champs:[]}])),records:{}};
  const add=(family,id,champs={},liens=[])=>{
    data.records[family+"/"+id]={family,state:{id,champs,associations:{liens}}};
  };
  add("systemes","A");
  add("systemes","B");
  add("digues","d",{systeme_id:"A"});
  const here={famille:"systemes",objet:"A"},child={famille:"digues",objet:"d"};
  for(let i=1;i<=13;i++)add("prestations","p"+i,{
    date_debut:"2026-01-"+String(i).padStart(2,"0"),...(i===5?{systeme_id:"A"}:{digue_id:"d"})
  },[here,child,child]);
  add("prestations","externe",{systeme_id:"B"},[here]);
  add("prestations","hors",{systeme_id:"B"},[child]);
  const {items}=await scope.window.FieldMap.create(data,{}).read("/api/consultation/systemes/A/relations?chronologie=true");
  const jobs=items.filter(row=>row.famille==="prestations");
  assert.deepEqual(Array.from(jobs,row=>row.id),[...Array.from({length:13},(_,i)=>"p"+(13-i)),"externe"]);
  assert.equal(jobs[8].suivi.contexte.principal,null);
  assert.equal(jobs[0].suivi.contexte.cibles.length,1);
  assert.equal(jobs.at(-1).suivi.contexte.principal.id,"B");
});
