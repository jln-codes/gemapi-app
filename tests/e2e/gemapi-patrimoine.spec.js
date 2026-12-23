const {test,expect} = require("@playwright/test");
const password=process.env.GEMAPI_TEST_PASSWORD;
test.skip(!password || !process.env.GEMAPI_TEST_PATRIMOINE,"Données de rattachement jetables requises.");
test.use({trace:"off"});

test("Patrimoine actualise Hydrographie entre Carte et Base, y compris à la réouverture",async({page,context,baseURL})=>{
  test.setTimeout(240000);
  const origin = new URL(baseURL).origin;
  await context.route("**/*",route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
  await page.goto("/?retour=base");
  await page.getByLabel("Identifiant PostgreSQL").fill("gestion");
  await page.getByLabel("Mot de passe").fill(password);
  await page.getByRole("button",{name:"Se connecter"}).click();
  const toggle = tab=>tab.locator("#toggle-heritage");
  await expect(toggle(page)).toBeEnabled({timeout:45000});
  await toggle(page).click();
  const map=await context.newPage();
  await map.goto("/carte",{waitUntil:"domcontentloaded"});
  await expect(toggle(map)).toBeEnabled({timeout:45000});
  await toggle(map).click();
  const river = (tab,id)=>tab.locator(`#heritage-tree .tree-name[data-object-resource="cours_eau"][data-object-id="${id}"]`);
  const roots = tab=>tab.locator("#heritage-tree .heritage-branch");
  await expect(roots(page)).toHaveCount(4,{timeout:45000});
  await expect(roots(map)).toHaveCount(4,{timeout:45000});
  const a="00000000-0000-4000-8000-000000000861", b="00000000-0000-4000-8000-000000000862";
  await expect(river(page,a)).toHaveCount(0,{timeout:20000});
  await expect(river(map,b)).toHaveCount(0,{timeout:20000});
  async function edit(tab, op, {id,reference}={}) {
    return tab.evaluate(async ({op,id,reference})=>{
      const api=window.GemapiEditing, family="prestations";
      let record=id ? (await api.loadForm(family,id)).objet : null;
      if (op === "remove") {
        await api.send(`/api/prestations/${id}`,{method:"DELETE",headers:{"If-Match":`"${record.revision}"`}});
      } else {
        const champs={cours_eau_id:reference};
        if (!record) {
          const model=(await api.send("/api/consultation/recherche?famille=prestations&q=&limite=1")).items[0];
          const original=(await api.loadForm(family,model.id)).objet.champs;
          Object.assign(champs,{designation:"Rattachement de qualification",geom:{type:"Point",coordinates:[4.8,45.6]}});
          for (const field of ["type_prestation_id","prestataire_id","statut_id","technicien_id","date_debut","date_fin"])
            champs[field]=original[field];
        }
        record=await api.mutation(family,record,champs);
      }
      window.InterPageBus.publish("edition-validee",{famille:family,id:record.id});
      return record.id;
    },{op,id,reference});
  }
  const first=await edit(page,"create",{reference:a});
  await expect(river(map,a)).toHaveCount(1,{timeout:20000});
  await expect(river(map,a).locator("..").getByRole("checkbox")).toHaveCount(0);
  await expect(river(map,a).locator("..").locator(".tree-zoom")).toBeEnabled();
  const second=await edit(map,"create",{reference:a});
  await expect(river(page,a)).toHaveCount(1,{timeout:20000});
  await expect(river(page,a).locator("..").getByRole("checkbox")).toHaveCount(0);
  await expect(river(page,a).locator("..").locator(".tree-zoom")).toHaveCount(0);
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-expanded","false");
  await edit(map,"move",{id:first,reference:b});
  await toggle(page).click();
  await expect(river(page,a)).toHaveCount(1,{timeout:20000});
  await expect(river(page,b)).toHaveCount(1,{timeout:20000});
  await edit(page,"remove",{id:second});
  await expect(river(map,a)).toHaveCount(0,{timeout:20000});
  await expect(river(map,b)).toHaveCount(1,{timeout:20000});
  await edit(map,"remove",{id:first});
  await expect(river(page,b)).toHaveCount(0,{timeout:20000});
  const results=await page.evaluate(async()=>{
    const layer=await BaseAccess.json("/api/consultation/couches/cours_eau");
    const options=await GemapiEditing.send("/api/edition/prestations/options/cours_eau_id?q=Témoin");
    return {layer:layer.features.map(row=>row.id), options:options.items.map(row=>row.id)};
  });
  for (const id of [a,b]) {
    expect(results.layer).toContain(id);
    expect(results.options).toContain(id);
  }
});
