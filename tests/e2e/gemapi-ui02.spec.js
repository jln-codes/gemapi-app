const {closeTestSession} = require("./fixtures/close-test-session");
const {expectLoginOnly} = require("./fixtures/session-login");
const { test, expect } = require("@playwright/test");
const path = require("node:path");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Recette sur base PostgreSQL jetable.");
test.use({ trace: "off" });
test.afterEach(closeTestSession);
test.beforeEach(async ({ context, baseURL }) => {
  await context.route("**/*", route => new URL(route.request().url()).origin === new URL(baseURL).origin
    ? route.continue() : route.abort());
});
async function credentials(page, login) {
  await page.getByLabel("Identifiant PostgreSQL").fill(login);
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button", {name:"Se connecter"}).click();
  await expect(page.locator("#session-account")).toHaveAttribute("aria-label",/Se déconnecter$/, {timeout:30000});
}
async function alignment(page) {
  const account = page.locator("#session-account");
  await expect(account.locator("svg:not([hidden])")).toBeVisible();
  await expect(account).toHaveAttribute("title","Se déconnecter");
  const measured = await page.evaluate(() => ["#session-account","#network-status"].map(id => {
    const element = document.querySelector(id);
    const {y,width,height} = element.getBoundingClientRect();
    const {width:iconWidth,height:iconHeight} = element.querySelector("svg:not([hidden])").getBoundingClientRect();
    return {y,width,height,iconWidth,iconHeight};
  }));
  expect(measured[0]).toEqual(measured[1]);
}
async function capture(page, browser, name) {
  if (process.env.UI02_CAPTURES)
    await page.screenshot({path:path.join(process.env.UI02_CAPTURES,browser+"-"+name+".jpg"),animations:"disabled"});
}

test("vérification retardée, retour interne et alignement de l’icône",async ({page,browserName})=>{
  test.setTimeout(300000);
  const account = page.locator("#session-account");
  await page.goto("/carte");
  await expectLoginOnly(page);
  await credentials(page,"lecteur");
  expect(new URL(page.url()).pathname).toBe("/carte");
  await alignment(page);
  await page.addInitScript(() => {
    if (location.pathname !== "/base") return;
    const fetchNow = window.fetch.bind(window);
    let resume;
    const pending = new Promise(resolve => { resume = resolve; });
    window.finishVerification = resume;
    window.fetch = async (...args) => {
      if (args[0] === "/api/auth/me") await pending;
      return fetchNow(...args);
    };
  });
  await page.goto("/base",{waitUntil:"domcontentloaded"});
  await expect(account).toBeDisabled();
  await expect(page.locator(".app-header")).toBeHidden();
  await expect(page.locator(".navigation-tabs")).toBeHidden();
  await expect(page.locator(".technical-access-status")).toBeHidden();
  await expect(page.locator("#app-workspace")).toBeHidden();
  await page.evaluate(() => window.finishVerification());
  await expect(page.locator("#show-statistics")).toBeEnabled({timeout:30000});
  await alignment(page);
  await page.locator("#open-interface-settings").click();
  await capture(page,browserName,"base-parametres");
  await page.keyboard.press("Escape");
  await account.click();
  await expectLoginOnly(page);
  await page.getByLabel("Identifiant PostgreSQL").fill("lecteur");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await page.waitForURL(url => url.pathname === "/base");
  await page.evaluate(() => window.finishVerification());
  await expect(account).toHaveAttribute("aria-label",/Se déconnecter$/);
  await account.click();
  await expectLoginOnly(page);
  await page.goto("/?retour=%2F%2Fexample.invalid");await credentials(page,"lecteur");
  expect(new URL(page.url()).pathname).toBe("/carte");
  await page.locator("#session-account").click();
});

test("familles de création, outils de présentation et préparation hors ligne",async({page,context,browserName})=>{
  test.setTimeout(420000);
  for(const role of ["gestion","prestataire","lecteur"]){
    await page.goto("/");await credentials(page,role);
    await expect(page.locator("#toggle-map-search")).toBeEnabled({timeout:30000});
    const create=page.locator("#toggle-create-menu");
    if(role==="lecteur"){await expect(create).toBeDisabled();}
    else {
      await create.click();
      const list=page.locator("#create-menu-list");
      const keys=await page.evaluate(()=>[...GemapiEditing.capabilities].filter(([,r])=>r.creation).map(([key])=>key).sort());
      expect(await list.locator("[data-create-type]").evaluateAll(items=>items.map(i=>i.dataset.createType).sort())).toEqual(keys);
      const groups = await list.locator("details").evaluateAll(rows => Object.fromEntries(rows.map(row => [
        row.querySelector("summary").textContent, [...row.querySelectorAll("button")].map(button => button.dataset.createType),
      ])));
      const interventions = {Interventions:["prestations"]};
      expect(groups).toEqual(role === "gestion" ? {
        "Systèmes d’endiguement":["systemes","digues","troncons_virtuels"],
        "Aménagements hydrauliques":["ah","ah_ouvrage","ah_stockage","ah_sections"],
        Hydrographie:["cours_eau"], "Sites terrestres":["sites_terrestres"],
        "Éléments patrimoniaux":["parties_physiques","structures_constitutives","vegetation","cheminements"],
        "Ouvrages et équipements":["ouvrages_hydrauliques","ouvrages_particuliers","equipements_mesure"],
        ...interventions, Suivi:["desordres","observations","photos"],
      } : {...interventions,Suivi:["photos"]});
      await list.locator("summary").first().focus();await page.keyboard.press("Enter");
      await expect(list.locator("details[open] [data-create-type]").first()).toBeVisible();
      if (role === "gestion") await expect(list.getByRole("menuitem",{name:"Digue",exact:true})).toBeVisible();
      await capture(page,browserName,"creer-"+role);
      await page.keyboard.press("Escape");
    }
    if(role==="gestion"){
      for(const width of [1280,390]){
        await page.setViewportSize({width,height:width===390?844:800});
        await page.locator("#toggle-map-legend").click();
        await expect(page.locator("#map-legend")).toBeVisible();
        await expect(page.getByRole("radiogroup",{name:"Fonds de carte disponibles"})).toBeVisible();
        const checkbox=page.locator('[data-map-layer="troncons_virtuels"]');
        const checked=await checkbox.isChecked();await checkbox.setChecked(!checked);await checkbox.setChecked(checked);
        await capture(page,browserName,"legende-"+width);
        await page.locator("#toggle-map-legend").click();await capture(page,browserName,"carte-"+width);
      }
    }
    await page.locator("#session-account").click();await expectLoginOnly(page);
  }
  await credentials(page,"lecteur");
  await context.setOffline(true);await page.locator("#toggle-tools-menu").click();
  await page.getByRole("menuitem",{name:"Préparer le hors ligne…"}).click();
  await expect(page.locator("#field-limit")).toBeVisible();
  await expect(page.locator("#toggle-create-menu")).toBeDisabled();
});

test("sélection, catalogue et préférences entre Base et Carte", async({page,context,browserName})=>{
  test.setTimeout(480000);
  await page.goto("/?retour=base");await credentials(page,"gestion");
  const tools=page.locator("#toggle-tools-menu"), prefs=page.locator("#open-interface-settings");
  await expect(tools).toBeEnabled({timeout:30000});
  const report=page.getByRole("dialog",{name:"Éditer un rapport"});
  const closeReport=()=>report.getByRole("button",{name:"Fermer l’éditeur"}).click();
  await tools.click();
  await page.getByRole("menuitem",{name:"Éditer un rapport",exact:true}).click();
  await expect(report.locator("[data-report-family]")).toHaveValue("prestations");
  await closeReport();
  await prefs.click();
  const sync=page.locator("#sync-heritage-selection"), newTab=page.locator("#open-interface-in-new-tab");
  await sync.uncheck();await newTab.uncheck();await page.locator("#url-content-mode").selectOption("object");
  await page.keyboard.press("Escape");await page.reload();await expect(tools).toBeEnabled({timeout:30000});
  await prefs.click();await expect(sync).not.toBeChecked();await expect(newTab).not.toBeChecked();
  await expect(page.locator("#url-content-mode")).toHaveValue("object");await sync.check();await page.keyboard.press("Escape");
  for(const resource of ["systemes","digues","parties_physiques","ah"]){
    if (!await page.locator("#heritage-panel").isVisible()) await page.locator("#toggle-heritage").click();
    const tree=page.locator("#heritage-tree");
    const target=tree.locator('[data-object-resource="'+resource+'"]').first();
    await target.waitFor({state:"attached"});
    await target.evaluate(el=>{
      const parents=[];
      for(let p=el.parentElement;p;p=p.parentElement)if(p.classList.contains("tree-node-children"))parents.unshift(p);
      for(const p of parents)if(p.hidden)p.parentElement.querySelector(":scope > .tree-row .tree-toggle").click();
    });
    await expect(target).toBeVisible({timeout:30000});
    const id=await target.getAttribute("data-object-id");await target.click();
    await expect.poll(()=>new URL(page.url()).searchParams.get("id")).toBe(id);
    const got=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/base/rapports-desordres/compter"
      && r.request().postDataJSON().filtres[resource]?.includes(id),{timeout:30000});
    await page.locator("#data-entity-detail").getByRole("button",{name:"Éditer un rapport"}).click();
    const response=await got;
    expect(response.status()).toBe(200);
    const count=(await response.json()).effectif;
    await expect(report.locator("[data-report-count]")).toHaveText(new RegExp(`^${count} désordre`));
    await closeReport();
  }
  const navigation = page.waitForRequest(request => request.isNavigationRequest() && new URL(request.url()).pathname === "/carte", {timeout:30000});
  await page.getByRole("link",{name:"Carte",exact:true}).click();
  const destination = new URL((await navigation).url());
  expect(destination.searchParams.get("entity")).toBe("ah");
  await expect(page.locator("#toggle-map-search")).toBeEnabled({timeout:45000});
  await expect(page.locator("#map-read-detail")).toBeVisible({timeout:45000});
  await expect.poll(()=>new URL(page.url()).searchParams.get("entity")).toBe("ah");
  await page.getByRole("link",{name:"Base",exact:true}).click();await expect(tools).toBeEnabled({timeout:30000});
  await prefs.click();await newTab.check();await page.keyboard.press("Escape");
  const popup=context.waitForEvent("page");
  await page.getByRole("link",{name:"Carte",exact:true}).click();
  const map=await popup;await expect(map.locator("#toggle-map-search")).toBeEnabled({timeout:30000});
  await expect(map.locator("#map-read-detail")).toContainText("Aménagement hydraulique",{timeout:30000});
  await map.locator("#toggle-heritage").click();
  const site=map.locator('[data-object-resource="sites_terrestres"]').first();
  await site.click();const id=await site.getAttribute("data-object-id");
  await expect(site).toHaveAttribute("aria-current","true",{timeout:30000});
  await expect.poll(()=>new URL(page.url()).searchParams.get("id"), {timeout:30000}).toBe(id);
  const row=site.locator("..");const extent=map.waitForResponse(r=>r.url().includes(id) && r.url().includes("emprise"));
  await row.locator(".tree-zoom").click();expect((await extent).status()).toBe(200);
  await capture(map,browserName,"focus-site");
  await page.locator("#session-account").click();
});
