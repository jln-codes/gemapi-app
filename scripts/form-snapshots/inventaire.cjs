const fs=require("node:fs");
const path=require("node:path");
const {spawnSync}=require("node:child_process");
const {options,newDirectory,withDemo}=require("./session.cjs");
const {capture}=require("./coverage.cjs");

const {pick}=require("./witness.cjs");

async function openCreate(page,key) {
  const toggle=page.locator("#toggle-create-menu");
  if(!await page.locator("#create-menu-list").isVisible()) await toggle.click();
  const entry=page.locator('[data-create-type="'+key+'"]');
  const group=page.locator("details").filter({has:entry});
  if(!await group.evaluate(e=>e.open)) await group.locator("summary").click();
  await entry.click();
}

async function main() {
  const config=options(), root=newDirectory(config.output);
  const manifest={created:new Date().toISOString(),origin:config.origin,viewport:config.viewport,scale:1,results:[],blocked:[]};
  const save=()=>fs.writeFileSync(path.join(root,"inventaire.json"),JSON.stringify(manifest,null,2));
  console.log("Destination",root);
  await withDemo(config,async(page,blocked)=>{
    manifest.blocked=blocked;
    const loading=new Set();
    let notes;
    page.on("request",r=>{if(r.url().includes("/api/edition/")) loading.add(r);});
    for(const event of ["requestfinished","requestfailed"]) page.on(event,r=>loading.delete(r));
    page.on("pageerror",()=>notes?.push("Erreur JavaScript pendant l’ouverture."));
    page.on("response",r=>{
      if(r.status()>=400 && /\/api\/(edition|consultation)\//.test(r.url()))
        notes?.push("HTTP "+r.status()+" sur "+new URL(r.url()).pathname);
    });
    async function settle() {
      await page.evaluate(()=>document.fonts.ready);
      for(let i=0;i<200;i++) {
        if(!loading.size) {
          await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
          if(!loading.size) return;
        }
        await page.waitForTimeout(50);
      }
      throw Error("Chargement du formulaire inachevé");
    }
    const read=url=>page.evaluate(u=>GemapiEditing.send(u),url);
    const catalog=await read("/api/consultation/catalogue-carte"), caps=await read("/api/edition/capacites");
    const menu=await page.locator("[data-create-type]").evaluateAll(nodes=>Object.fromEntries(nodes.map(e=>[e.dataset.createType,e.textContent])));
    const families=new Set([...Object.keys(caps),...catalog.map(c=>c.famille),...Object.keys(menu)]);
    if(config.family && !families.has(config.family)) throw Error("Famille inconnue.");
    for(const key of families) {
      if(config.family && config.family!==key) continue;
      const row={key,name:catalog.find(c=>c.famille===key)?.titre || menu[key] || key};
      manifest.results.push(row);
      for(const kind of ["creation","edition"]) {
        const mode=row[kind]={images:[],notes:[],anomalies:[]};
        notes=mode.notes;
        try {
          if(!caps[key]?.[kind]) {
            notes.push("Aucun formulaire proposé pour ce mode.");
            continue;
          }
          let selected;
          if(kind==="creation") await openCreate(page,key);
          else {
            selected=await pick(read,key,row);
            if(!selected) {mode.notes.push("Aucun objet dans cette démonstration, archives incluses.");continue;}
            await page.goto(config.origin+"/carte?entity="+key+"&id="+selected.it.id,{waitUntil:"domcontentloaded"});
            await page.locator("#map-read-detail").getByRole("button",{name:"Modifier",exact:true}).click();
          }
          if(await page.evaluate(()=>devicePixelRatio*visualViewport.scale)!==1) throw Error("Zoom différent de 100 %.");
          const folder=key+"/"+kind;
          fs.mkdirSync(path.join(root,folder),{recursive:true});
          await capture(page,root,folder,mode,settle);
          if(selected) {
            const mismatches=await page.locator("#terrain-edition").evaluate((el,{champs,objet})=>champs.flatMap(f=>{
              if(f.types) return [];
              const value=objet.champs[f.name], input=el.querySelector('[name="'+f.name+'"]');
              return value!=null && value!=="" && (!input || input.value!==String(value)) ? [f.name] : [];
            }),selected.data);
            if(mismatches.length) notes.push("Valeurs à vérifier dans les contrôles : "+mismatches.join(", "));
          }
        } catch(error) {
          mode.anomalies.push(error.message.split("Call log:")[0].slice(0,250));
        } finally {
          notes=null;save();
          console.log(key,kind,mode.images.length,"vues,",mode.anomalies.length,"anomalie(s)");
        }
      }
    }
  });
  save();
  const result=spawnSync("python3",[path.join(__dirname,"indexer.py"),root],{stdio:"inherit"});
  if(result.status!==0) throw Error("Génération de l’index inachevée.");
  if(manifest.blocked.length || manifest.results.some(r=>[r.creation,r.edition].some(m=>m.anomalies.length)))
    throw Error("Consulter les anomalies dans l’index et inventaire.json.");
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
