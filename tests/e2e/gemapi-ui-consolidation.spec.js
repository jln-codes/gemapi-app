const {test, expect} = require('@playwright/test');
const {enterSession} = require('./fixtures/session-login');
const {closeTestSession} = require('./fixtures/close-test-session');
const {servePublicBasemaps} = require('./fixtures/public-basemaps');
const {openRelationPicker} = require('./fixtures/relation-picker');

test.skip(!process.env.GEMAPI_TEST_PASSWORD, 'PostgreSQL 911 jetable requis.');
test.beforeEach(({page})=>page.setDefaultTimeout(15000));
test.afterEach(closeTestSession);
const zone = (view, role) => view.locator(`[data-action-zone="${role}"]`);
const readId = '#map-read-detail';
const editId = '#terrain-edition';
const capture = async (info,page,name) => {
  if (process.env.GEMAPI_BROWSER_RESULTS) await page.screenshot({path:info.outputPath(name+'.png')});
};

async function editContract(view, terrain) {
  const form = view.locator('form[data-entity-form]');
  await expect(form).toHaveCount(1);
  await expect(view.locator('form form, button button')).toHaveCount(0);
  const save = zone(view,'submit').getByRole('button',{name:'Enregistrer',exact:true});
  await expect(save).toBeVisible();
  expect(await save.evaluate(el=>el.form?.hasAttribute('data-entity-form'))).toBe(true);
  await expect(view.locator('button[type=submit]')).toHaveCount(1);
  const remove = view.getByRole('button',{name:'Supprimer la fiche',exact:true});
  if (await remove.count()) await expect(zone(view,'destructive')).toContainText('Supprimer la fiche');
  if (terrain) await expect(zone(view,'navigation').getByRole('link',{name:/Voir dans Base/})).toHaveCount(0);
}

async function geometryContract(view, terrain, withShape) {
  await editContract(view,terrain);
  const block = view.locator('[data-section=geometry]');
  await expect(block).toHaveCount(1);
  const toolbar = block.locator('[data-geometry-toolbar]');
  const draw = toolbar.locator('[data-role=draw]');
  await expect(draw).toHaveText(withShape ? 'Redessiner' : 'Dessiner');
  await expect(block.locator('[name=geometry_type]')).toBeHidden();
  const adjust = toolbar.getByRole('button',{name:'Ajuster les sommets'});
  await expect(adjust).toBeVisible({visible:withShape});
  const gps = toolbar.getByRole('button',{name:'Tracé GPS',exact:true});
  await expect(gps).toBeVisible({visible:terrain});
  if (terrain) {
    await expect(toolbar.locator('.gps-geometry-tracking button[data-gps=start]')).toHaveCount(0);
    const [drawing,tracking] = await Promise.all([draw.boundingBox(),gps.boundingBox()]);
    expect(Math.abs(drawing.y-tracking.y)).toBeLessThan(3);
    expect(Math.abs(drawing.width-tracking.width)).toBeLessThan(3);
    expect(drawing.height).toBeGreaterThanOrEqual(44);
    expect(tracking.height).toBeGreaterThanOrEqual(44);
  }
  if (withShape) {
    const css = action => action.evaluate(el=>{
      const style=getComputedStyle(el);
      return [style.borderRadius,style.borderStyle,style.fontWeight,style.color];
    });
    expect(await css(draw)).toEqual(await css(adjust));
  }
}

async function open(page) {
  await page.goto('/');
  await enterSession(page,'gestion');
  await expect(page.locator('#toggle-create-menu')).toBeEnabled({timeout:45000});
  await expect(page.locator('#lidar-management-dialog:not([open])')).toBeHidden();
}
async function record(page,family,identifier) {
  await page.goto(`/carte?entity=${family}&id=${identifier}`,{waitUntil:"domcontentloaded"});
  const sheet = page.locator(readId);
  await expect(sheet.getByRole('button',{name:'Modifier',exact:true})).toBeVisible({timeout:30000});
  return sheet;
}

async function resizeContract(page) {
  const sheet = page.locator(editId);
  for (const [width,height] of [[320,680],[360,720],[390,844],[844,390]]) {
    await page.setViewportSize({width,height});
    const scroll = sheet.locator('.terrain-sheet__scroll');
    await expect.poll(()=>scroll.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    const footer=zone(sheet,'submit');
    await expect(footer.getByRole('button',{name:'Enregistrer'})).toBeInViewport();
    const [body,actions] = await Promise.all([scroll.boundingBox(),footer.boundingBox()]);
    expect(body.y+body.height).toBeLessThanOrEqual(actions.y+1);
    const remove=zone(sheet,'destructive').getByRole('button',{name:'Supprimer la fiche'});
    if (await remove.count()) {
      await remove.scrollIntoViewIfNeeded();
      const last = await remove.boundingBox();
      expect(last.y+last.height).toBeLessThanOrEqual(actions.y+1);
    }
  }
}

test("Suppression accessible depuis l’édition des familles habilitées", async ({page,context,baseURL}) => {
  const allFamilies=process.env.GEMAPI_DELETE_FAMILY_CHECK==="1";
  test.setTimeout(allFamilies?600000:240000);
  await servePublicBasemaps(page,context,baseURL);
  await open(page);
  const representatives=["digues","desordres","observations","prestations","photos"];
  const witnesses=await page.evaluate(async families => {
    const result=[];
    for (const [family,rights] of GemapiEditing.capabilities) {
      if (!rights.edition || !rights.suppression || families && !families.includes(family)) continue;
      const {items}=await GemapiEditing.send(`/api/consultation/recherche?famille=${family}&limite=1`);
      if (!items.length) throw Error("Témoin de suppression absent pour "+family);
      result.push([family,items[0].id]);
    }
    return result;
  },allFamilies?null:representatives);
  expect(witnesses.map(([family])=>family)).toEqual(expect.arrayContaining(representatives));

  async function check(family,id,confirmCancellation=false) {
    const sheet=await record(page,family,id);
    await expect(sheet).toHaveAttribute("aria-busy","false",{timeout:35000});
    await expect(zone(sheet,"operations").getByRole("button",{name:/^Supprimer/,includeHidden:true})).toHaveCount(0);
    await sheet.getByRole("button",{name:"Modifier",exact:true}).click();
    const form=page.locator(editId);
    const remove=zone(form,"destructive").getByRole("button",{name:"Supprimer la fiche",exact:true});
    await expect(remove).toBeVisible();
    if (confirmCancellation) {
      const dialog=page.waitForEvent("dialog");
      await Promise.all([remove.click(),dialog.then(async confirmation=>{
        expect(confirmation.message()).toContain("Supprimer définitivement");
        await confirmation.dismiss();
      })]);
      await expect(remove).toBeVisible();
    }
  }

  for (const [family,id] of witnesses) await test.step("Carte · "+family,()=>check(family,id));
  await page.addInitScript(() => {
    const native=window.matchMedia.bind(window);
    window.matchMedia=query=>query==="(display-mode: standalone)"
      ? {matches:true,addEventListener(){},removeEventListener(){}} : native(query);
  });
  await page.setViewportSize({width:390,height:844});
  for (const [family,id] of witnesses.filter(([family])=>["desordres","observations","prestations"].includes(family)))
    await test.step("PWA · "+family,()=>check(family,id,family==="prestations"));
});

test('Comparatif du même patrimoine et des commandes géométriques sur Carte et PWA', async ({page,context,baseURL},info) => {
  test.setTimeout(240000);
  await servePublicBasemaps(page,context,baseURL);
  await open(page);
  const witnesses = await page.evaluate(async () => {
    const result = [];
    for (const family of ['systemes','ah','digues']) {
      const {items} = await GemapiEditing.send(`/api/consultation/recherche?famille=${family}&limite=20`);
      const found = new Set();
      for (const {id} of items) {
        const {objet} = await GemapiEditing.loadForm(family,id);
        const withShape = Boolean(objet.champs.geom);
        if (!found.has(withShape)) result.push([family,id,withShape]);
        found.add(withShape);
        if (found.size===2 || (withShape && family==='digues')) break;
      }
    }
    return result;
  });
  expect(witnesses.filter(row=>row[2])).toHaveLength(3);
  expect(witnesses.some(row=>!row[2])).toBe(true);
  for (const [family,id,withShape] of witnesses) {
    const sheet = await record(page,family,id);
    const creation = sheet.getByText('+ Rattachement',{exact:true});
    if (await creation.count()) {
      await creation.click();
      await expect(zone(sheet,'contextual-create')).not.toContainText('Créer ·');
    }
    await zone(sheet,'primary').getByRole('button',{name:'Modifier'}).click();
    const view = page.locator(editId);
    await geometryContract(view,false,withShape);
    await expect(zone(view,'navigation').getByRole('link',{name:/Voir dans Base/})).toBeVisible();
    if (family==='systemes' && withShape) {
      await view.locator('[data-geometry-toolbar]').scrollIntoViewIfNeeded();
      await capture(info,page,'carte-se-emprise');
    }
  }
  await page.addInitScript(()=>{
    const original=window.matchMedia.bind(window);
    window.matchMedia=query=>query==='(display-mode: standalone)'
      ? {matches:true,addEventListener(){},removeEventListener(){}} : original(query);
  });
  await page.setViewportSize({width:390,height:844});
  for (const [family,id,withShape] of witnesses) {
    const sheet = await record(page,family,id);
    await sheet.getByRole('button',{name:'Modifier',exact:true}).click();
    const view = page.locator(editId);
    await geometryContract(view,true,withShape);
    if (family==='systemes' && withShape) {
      await view.locator('[data-geometry-toolbar]').scrollIntoViewIfNeeded();
      await capture(info,page,'pwa-se-emprise');
      await resizeContract(page);
      await page.locator('html').evaluate(el=>{el.dataset.theme='dark';});
      await view.locator('[data-geometry-toolbar]').scrollIntoViewIfNeeded();
      await capture(info,page,'pwa-se-paysage-sombre');
      await page.setViewportSize({width:390,height:844});
    }
  }
});

test('Opérations, relations et choix explicite du rattachement dans les fiches', async ({page,context,baseURL},info)=>{
  test.setTimeout(180000);
  await servePublicBasemaps(page,context,baseURL);
  await open(page);
  const id = await page.evaluate(async ()=>
    (await GemapiEditing.send('/api/consultation/recherche?famille=digues&limite=1')).items[0].id);
  for (const [route,selector] of [['carte',readId],['base','#data-entity-detail']]) {
    await page.goto(`/${route}?entity=digues&id=${id}`);
    const sheet = page.locator(selector);
    const actions = zone(sheet,'operations');
    await sheet.locator(".graphic-more").click();
    await expect(actions.getByRole('button',{name:'Découpage de la digue'})).toBeVisible({timeout:30000});
    await expect(sheet.locator('[data-spatial-read]').getByRole('button',{name:/Découpage|Reclasser|rapport/})).toHaveCount(0);
    await sheet.getByText('+ Rattachement',{exact:true}).click();
    await expect(sheet.locator('[data-section$=desordres]').getByRole('button',{name:'Désordre',exact:true})).toBeVisible();
    await capture(info,page,route+'-digue-actions');
    await sheet.locator('[data-section$=desordres]').getByRole('button',{name:'Désordre',exact:true}).click();
    await editContract(route==='base'?page.locator('#base-edit'):page.locator(editId),false);
  }
  await page.goto('/carte');
  await page.locator('#toggle-create-menu').click();
  const button = page.locator('[data-create-type=desordres]');
  await button.evaluate(el=>{el.closest('details').open=true;});
  await button.click();
  const form = page.locator(editId);
  await form.locator('[name=famille_patrimoniale]').selectOption('digue_id');
  const input = form.locator('[name=digue_id]');
  await expect(input).toBeHidden();
  const picker = await openRelationPicker(input);
  await expect(picker.getByRole('searchbox')).toBeVisible();
  await expect(input.locator('option').nth(1)).toBeAttached();
  await expect(input).toHaveValue('');
  await capture(info,page,'carte-rattachement');
  await input.selectOption({index:1});
  await expect(picker).not.toHaveAttribute('open','');
  const label = await input.locator('option:checked').textContent();
  await expect(picker.locator('summary')).toHaveText(label);
});
