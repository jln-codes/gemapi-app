const {test,expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");
const {prepare} = require("./fixtures/prepare-field");
test.skip(!process.env.GEMAPI_TEST_PASSWORD,"PostgreSQL jetable requis.");
test.afterEach(closeTestSession);
test("Préparation en ligne, modification externe et coupures répétées", async ({page,context,browser,baseURL}) => {
  test.setTimeout(300000);
  const external = await browser.newContext({baseURL});
  const office = await external.newPage();
  const elapsed = start => Date.now()-start;
  const metrics = {};
  try {
    for (const tab of [page,office]) {
      await tab.goto("/");
      await enterSession(tab,"gestion");
      await expect(tab.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
    }
    await page.bringToFront();
    await page.waitForFunction(()=>navigator.serviceWorker.controller);
    const start = Date.now();
    await prepare(page,["digues"],1);
    metrics.preparation = elapsed(start);
    const first = await page.evaluate(async () => {
      const {identity} = JSON.parse(localStorage.getItem("gemapi:projection-active"));
      const store = window.testStore = await FieldProjection.open(identity);
      const data = await store.read();
      const estimates = await navigator.storage.estimate();
      const rows = Object.values(data.records);
      const observation = rows.find(row=>row.state.champs.designation==="Visite témoin 1");
      return {id:observation.state.id,digue:observation.state.champs.digue_id,count:rows.length,
        bytes:data.pointer.manifest.estimation.octets_total,storage:estimates.usageDetails?.indexedDB,
        memory:performance.memory?.usedJSHeapSize};
    });
    expect(first.count).toBeGreaterThan(360);
    let targeted=0, full=0;
    page.on("request",r=>{
      if(!r.url().endsWith("/api/terrain/perimetre")) return;
      const body=r.postDataJSON();
      if(body.objets) targeted+=body.objets.length;
      else if(body.famille && !body.champ && !body.revisions_seules) full++;
    });
    const remote = Date.now();
    await office.evaluate(async id=>{
      const api=GemapiEditing, old=(await api.loadForm("observations",id)).objet;
      await api.mutation("observations",old,{designation:"Bureau REC-12"});
    },first.id);
    await expect.poll(()=>page.evaluate(async id=>(await testStore.get("observations",id)).champs.designation,first.id),
      {timeout:90000}).toBe("Bureau REC-12");
    metrics.remote=elapsed(remote);
    expect(targeted).toBe(1);
    expect(full).toBe(0);
    // Perdre une réponse après le COMMIT puis représenter exactement la même intention.
    const id=await page.evaluate(async digue=>{
      const send=window.fetch;
      window.attempts=[];
      window.fetch=async (url,options)=>{
        const response=await send(url,options);
        if(options?.method==="POST" && String(url)==="/api/observations" && response.ok) {
          attempts.push(options.headers.get("Operation-Id"));
          if(attempts.length===1) throw new TypeError("Réponse perdue");
        }
        return response;
      };
      const creation_id=crypto.randomUUID();
      await FieldTerrain.editor.mutation("observations",null,{designation:"Perte REC-12",
        date_observation:"2026-12-10",digue_id:digue,urgence_id:"RefUrgence:99",
        geometry:{type:"Point",coordinates:[4.8,45.6]}},{creation_id});
      return creation_id;
    },first.digue);
    await expect.poll(()=>page.evaluate(()=>attempts.length),{timeout:60000}).toBe(2);
    expect(await page.evaluate(()=>new Set(attempts).size)).toBe(1);
    await expect(page.locator("[data-count=synced]")).toHaveText("1",{timeout:60000});
    expect(await office.evaluate(async id=>(await GemapiEditing.loadForm("observations",id)).objet.champs.designation,id))
      .toBe("Perte REC-12");
    for(let i=0;i<2;i++) {
      const cut=Date.now();
      await context.setOffline(true);
      await expect(page.locator("#field-state")).toContainText("Hors connexion");
      metrics["cut"+i]=elapsed(cut);
      const value="Terrain "+i;
      await page.evaluate(async ({id,value})=>{
        const api=FieldTerrain.editor;
        const {objet}=await api.loadForm("observations",id);
        await api.mutation("observations",objet,{designation:value,geometry:value==="Terrain 0" ? {type:"Point",coordinates:[4.81,45.61]} : null},{});
      },{id,value});
      const local = await page.evaluate(async id=>(await FieldTerrain.editor.loadForm("observations",id)).objet.champs.geometry,id);
      expect(local?.type ?? null).toBe(i===0 ? "Point" : null);
      const sync=Date.now();
      await context.setOffline(false);
      await expect(page.locator("[data-count=synced]")).toHaveText(String(i+2),{timeout:90000});
      metrics["sync"+i]=elapsed(sync);
      const confirmed = await office.evaluate(async id=>(await GemapiEditing.loadForm("observations",id)).objet.champs,id);
      expect(confirmed.designation).toBe(value);
      expect(confirmed.geometry?.type ?? null).toBe(i===0 ? "Point" : null);
    }
    // La suppression confirmée disparaît aussi de la génération téléchargée.
    await expect.poll(()=>page.evaluate(async id=>(await testStore.get("observations",id))?.champs.designation,id),
      {timeout:90000}).toBe("Terrain 1");
    await page.evaluate(async id=>{
      const api=FieldTerrain.editor;
      await api.remove("observations",(await api.loadForm("observations",id)).objet);
    },id);
    await expect(page.locator("[data-count=synced]")).toHaveText("4",{timeout:60000});
    await expect.poll(()=>page.evaluate(async id=>!!(await testStore.get("observations",id)),id),
      {timeout:90000}).toBe(false);

    // L’activation de la nouvelle génération doit conserver la version locale en conflit.
    await context.setOffline(true);
    await expect(page.locator("#field-state")).toContainText("Hors connexion");
    await page.evaluate(async id=>{
      const api=FieldTerrain.editor;
      await api.mutation("observations",(await api.loadForm("observations",id)).objet,{designation:"Terrain en conflit"},{});
    },first.id);
    await office.evaluate(async id=>{
      const api=GemapiEditing;
      await api.mutation("observations",(await api.loadForm("observations",id)).objet,{designation:"Version bureau"});
    },first.id);
    await context.setOffline(false);
    await expect(page.locator("[data-count=conflict]")).toHaveText("1",{timeout:60000});
    await expect.poll(()=>page.evaluate(async id=>(await testStore.get("observations",id)).champs.designation,first.id),
      {timeout:90000}).toBe("Version bureau");
    expect(await page.evaluate(async id=>(await testStore.read()).records["observations/"+id].state.champs.designation,first.id))
      .toBe("Terrain en conflit");
    console.log("REC-12, millisecondes et octets",metrics,first.count,first.bytes,first.storage,first.memory);
  } finally {
    await context.setOffline(false);
    await closeTestSession({context:external,baseURL});
    await external.close();
  }
});

test("Reprise unique d’un ancien dossier compatible puis chaîne désordre, observations et photos", async ({page,context}) => {
  test.setTimeout(240000);
  await page.goto("/");
  await enterSession(page,"gestion");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
  const old = await page.evaluate(async () => {
    const digue = (await GemapiEditing.send("/api/digues")).features[0].id;
    const pack = await GemapiEditing.send("/api/terrain/preparation/digues/"+digue);
    const code = FieldVault.newCode();
    const vault = await FieldVault.open(code,FieldOperations.initial(pack.identite));
    await vault.update(data => FieldOperations.install(data,pack));
    const data = await vault.read();
    const editor = FieldOperations.adapter(vault,()=>data);
    const id = crypto.randomUUID();
    await editor.mutation("observations",null,{designation:"Reprise 907",digue_id:digue,
      urgence_id:"RefUrgence:99",date_observation:"2026-12-01"},{creation_id:id});
    await vault.close();
    return {code,id,digue};
  });
  await prepare(page,["digues"],0);
  await page.locator("#field-state").click();
  await page.locator("#field-legacy summary").click();
  await page.locator("#field-code").fill(old.code);
  await page.locator("#field-unlock").click();
  const recover = page.getByRole("button",{name:"Récupérer les saisies compatibles"});
  await recover.click();
  const confirmed = page.locator("[data-count=synced]");
  await expect(confirmed).toHaveText("1",{timeout:60000});
  await recover.click();
  await expect(page.locator("#offline-status")).toContainText("Saisies récupérées");
  await page.locator("#close-offline-consultation-modal").click();
  await expect(page.locator("#field-state")).not.toContainText("Synchronisation en cours",{timeout:60000});
  expect(await page.evaluate(async ({code,id}) => {
    const vault = await FieldVault.open(code);
    const prior = (await vault.read()).operations[0];
    await vault.close();
    const store = window.testStore = await FieldProjection.open(JSON.parse(localStorage.getItem("gemapi:projection-active")).identity);
    return [(await store.read()).operations.map(op => op.op),[prior.op],
      (await GemapiEditing.loadForm("observations",id)).objet.champs.designation];
  },old).then(([ops,original,title])=>[ops.length,ops[0]===original[0],title])).toEqual([1,true,"Reprise 907"]);
  await context.setOffline(true);
  await expect(page.locator("#field-state")).toContainText("Hors connexion");
  const ids = await page.evaluate(async ({image,digue}) => {
    const editor = FieldTerrain.editor;
    const disorder = await editor.mutation("desordres",null,{designation:"Visite hors connexion",date_debut:"2024-01-01",digue_id:digue,
      geometry:{type:"Point",coordinates:[2.6,50.2]}},{creation_id:crypto.randomUUID()});
    const ids = [];
    for (const n of [1,2]) {
      const file = new File([Uint8Array.from(atob(image),c=>c.charCodeAt(0))],"terrain.jpg",{type:"image/jpeg"});
      const id = crypto.randomUUID();
      await editor.saveBundle("observations",null,{designation:"Visite "+n,desordre_id:disorder.id,
        urgence_id:"RefUrgence:99",date_observation:"2026-12-0"+n},{creation_id:id},[
        {row:{id:crypto.randomUUID(),file},fields:{observation_id:id,designation:"Vue "+n}}]);
      ids.push(id);
    }
    return ids;
  },{image:require("node:fs").readFileSync("demo/photos/photo_1x1.jpg").toString("base64"),digue:old.digue});
  await expect(page.locator("[data-count=pending]")).toHaveText("5");
  await page.evaluate(()=>{
    const fetch = window.fetch;
    window.mediaAttempts = {uploads:0,receipts:0};
    window.fetch = async (url,options) => {
      const response = await fetch(url,options);
      if (String(url).includes("/medias/original/recu?")) mediaAttempts.receipts++;
      if (options?.method === "PUT" && String(url).endsWith("/medias/original") && response.ok) {
        if (++mediaAttempts.uploads === 1) throw new TypeError("Réponse photographique perdue après COMMIT");
      }
      return response;
    };
  });
  await context.setOffline(false);
  await expect(confirmed).toHaveText("6",{timeout:90000});
  expect(await page.evaluate(()=>mediaAttempts)).toEqual({uploads:2,receipts:1});
  for (const id of ids) {
    const photos = await page.evaluate(async id=>(await GemapiEditing.loadForm("observations",id)).objet.photos,id);
    expect(photos).toHaveLength(1);
    expect(photos[0].reference_fichier).toBe(true);
  }
  expect(await page.evaluate(async () => {
    const media = (await testStore.read()).operations.filter(op=>op.media);
    return (await Promise.all(media.map(op=>testStore.file(op.media)))).map(file=>file.size);
  })).toEqual(Array(2).fill(require("node:fs").statSync("demo/photos/photo_1x1.jpg").size));
});

test("Composition et découpage préparés hors ligne, confirmation après retour du réseau", async ({page,context}) => {
  test.setTimeout(240000);
  await page.goto("/");
  await enterSession(page,"gestion");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
  await page.waitForFunction(()=>navigator.serviceWorker.controller);
  const setup = await page.evaluate(async()=>{
    const api=GemapiEditing;
    const source=(await api.send("/api/prestations")).features[0].id;
    const {objet}=await api.loadForm("prestations",source);
    const fields={...objet.champs,designation:"Composition PG05"};
    const work=await api.mutation("prestations",null,fields,{creation_id:crypto.randomUUID()});
    const sourceDigue=(await api.send("/api/digues")).features[0].id;
    const digue=(await api.loadForm("digues",sourceDigue)).objet;
    const created=await api.mutation("digues",null,{...digue.champs,designation:"Découpage PG05"},{creation_id:crypto.randomUUID()});
    return {work:work.id,digue:created.id};
  });
  await prepare(page,["systemes","ah","cours_eau","milieux_naturels"],0);
  await context.setOffline(true);
  await page.goto("/carte?entity=prestations&id="+setup.work);
  await page.locator("#map-read-detail").getByRole("button",{name:"Modifier",exact:true}).click();
  const form=page.locator("#terrain-edition");
  await form.getByLabel("Origine de l’emprise").selectOption("ASSOCIATIONS");
  const disorders=form.locator("details").filter({hasText:"Ajouter · Désordres"});
  await disorders.locator("summary").click();
  await disorders.getByLabel("Filtrer par date").uncheck();
  const candidate=disorders.getByRole("button").filter({hasNotText:/Suivants|Précédents/}).first();
  await candidate.click();
  await expect(form.getByLabel("Rôle")).toHaveValue("part");
  await form.getByRole("button",{name:"Enregistrer",exact:true}).click();
  await expect(page.locator("[data-count=pending]")).toHaveText("1");
  const local=await page.evaluate(async id=>{
    const {objet}=await FieldTerrain.editor.loadForm("prestations",id);
    return {mode:objet.mode_geometrique,own:objet.champs.geom,count:objet.associations.liens.length};
  },setup.work);
  expect(local).toEqual({mode:"ASSOCIATIONS",own:null,count:1});
  const linkId=await page.evaluate(async id=>{
    const api=FieldTerrain.editor;
    const {objet}=await api.loadForm("prestations",id);
    const link=objet.associations.liens[0];
    await api.mutation("prestations",objet,{}, {composition:{origine:"PARENT",revision:objet.associations.revision,
      roles:{[link.id]:false},ajouts:[],retraits:[]}});
    return link.id;
  },setup.work);
  await page.evaluate(async digue=>{
    const api=FieldTerrain.editor;
    const form=await api.loadForm("troncons_virtuels",null);
    if (form.champs.some(field=>["date_debut","date_fin"].includes(field.name))) throw new Error("Dates de suivi des tronçons encore présentes.");
    let lastId;
    for (const debut_m of [0,20]) {
      const fields={digue_id:digue,debut_m};
      lastId=crypto.randomUUID();
      await api.mutation("troncons_virtuels",null,fields,{creation_id:lastId,...await api.division(api,null,fields)});
    }
    const last=(await api.loadForm("troncons_virtuels",lastId)).objet;
    const changes={debut_m:30,designation:"Subdivision terrain"};
    await api.mutation("troncons_virtuels",last,changes,await api.division(api,last,changes));
  },setup.digue);
  await expect(page.locator("[data-count=pending]")).toHaveText("5");
  await context.setOffline(false);
  await expect(page.locator("[data-count=synced]")).toHaveText("5",{timeout:90000});
  const confirmed=await page.evaluate(async id=>(await GemapiEditing.loadForm("prestations",id)).objet,setup.work);
  expect(confirmed.mode_geometrique).toBe("PARENT");
  expect(confirmed.champs.geom).toBeNull();
  expect(confirmed.associations.liens).toHaveLength(1);
  expect(confirmed.associations.liens[0]).toMatchObject({id:linkId,contribue_emprise:false});
  const division=await page.evaluate(async id=>(await GemapiEditing.loadForm("digues",id)).objet.decoupage,setup.digue);
  expect(division.troncons.map(t=>t.debut_m)).toEqual([0,30]);
  expect(division.troncons[1].designation).toBe("Subdivision terrain");
});

test("PARCOURS-02 · constat complet hors connexion depuis une digue", async ({page,context}) => {
  test.setTimeout(240000);
  await context.addInitScript(() => {
    const media = window.matchMedia.bind(window);
    window.matchMedia = query => query === "(display-mode: standalone)"
      ? {matches:true,addEventListener(){},removeEventListener(){}} : media(query);
  });
  await page.goto("/");
  await enterSession(page,"gestion");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
  await page.waitForFunction(()=>navigator.serviceWorker.controller);
  const digue = await page.evaluate(async ()=>(await GemapiEditing.send("/api/consultation/recherche?famille=digues")).items.at(-1).id);
  await prepare(page,["digues"],0,digue);
  await page.goto("/carte?entity=digues&id="+digue);
  await expect(page.locator("#map-read-detail")).toBeVisible({timeout:30000});
  await context.setOffline(true);
  await expect(page.locator("#field-state")).toContainText("Hors connexion");
  const group = page.locator("#map-read-detail details").filter({has:page.getByText("Ajouter au patrimoine",{exact:true})});
  await expect(group.locator("summary")).toBeVisible({timeout:30000});
  await group.locator("summary").click();
  await page.locator("#map-read-detail [data-section=desordres]").getByRole("button",{name:"Désordre",exact:true}).click();
  const form = page.locator("#terrain-edition");
  await expect(form.locator('[name=designation]')).toBeVisible();
  await expect(form.getByRole("combobox",{name:"Saisie",exact:true})).toHaveCount(0);
  await expect(form.locator('[name=valid]')).toHaveValue("false");
  await expect(form.locator('[name=valid]')).toBeHidden();
  await form.locator('[name=designation]').fill("Constat parcours terrain");
  await form.getByLabel("Ajouter une première observation",{exact:true}).check();
  await form.locator('[name=first_designation]').fill("Première observation terrain");
  await form.getByRole("button",{name:"Ajouter une photographie",exact:true}).click();
  await form.locator('.photo-editor [data-photo-field=designation]').fill("Original terrain");
  await form.locator('.photo-editor input[type=file]').setInputFiles("demo/photos/photo_1x1.jpg");
  await expect(page.locator("#field-state")).toContainText("Brouillon conservé");
  await page.reload();
  await expect(form.locator('[name=first_designation]')).toHaveValue("Première observation terrain",{timeout:45000});
  await expect(form.locator('.photo-editor [data-photo-field=designation]')).toHaveValue("Original terrain");
  await page.setViewportSize({width:390,height:844});
  await form.locator(".first-observation > strong").scrollIntoViewIfNeeded();
  if (process.env.GEMAPI_PG_CAPTURES)
    await page.screenshot({path:process.env.GEMAPI_PG_CAPTURES+"/parcours-composite-pwa.png"});
  await form.getByRole("button",{name:"Enregistrer",exact:true}).click();
  await expect(page.locator("#map-read-detail")).toContainText("Constat parcours terrain",{timeout:30000});
  const ids = await page.evaluate(async () => {
    const {identity} = JSON.parse(localStorage.getItem("gemapi:projection-active"));
    const store = await FieldProjection.open(identity);
    const data = await store.read();
    store.close();
    const desordre = data.operations.find(op=>op.family==="desordres" && op.champs.designation==="Constat parcours terrain");
    const observation = desordre.extra.observation_initiale;
    const photo = desordre.extra.photographies[0];
    const media = data.operations.find(op=>op.media && op.id===photo.creation_id);
    return {desordre:desordre.id,observation:observation.creation_id,photo:photo.creation_id,
      parent:data.records["observations/"+observation.creation_id].state.champs.desordre_id,
      photoParent:data.records["photos/"+photo.creation_id].state.champs.observation_id,
      dependencies:media.deps.includes(desordre.op) && desordre.membres.length===2 && data.operations.length===2,
      geometry:desordre.champs.geometry ?? null,context:desordre.extra.contexte};
  });
  expect(ids).toMatchObject({parent:ids.desordre,photoParent:ids.observation,dependencies:true,geometry:null,context:"terrain"});
  await context.setOffline(false);
  await expect(page.locator('[data-count=synced]')).toHaveText("2",{timeout:90000});
  const result = await page.evaluate(async ids => {
    const read=async (family,id)=>(await GemapiEditing.loadForm(family,id)).objet;
    const [d,o,p]=await Promise.all([read("desordres",ids.desordre),read("observations",ids.observation),read("photos",ids.photo)]);
    return {geometry:d.champs.geometry,valid:[d.champs.valid,o.champs.valid,p.champs.valid],photos:o.photos.length,original:p.reference_fichier};
  },ids);
  expect(result).toEqual({geometry:null,valid:[false,false,false],photos:1,original:true});
});
