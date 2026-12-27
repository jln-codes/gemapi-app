const {test, expect} = require('@playwright/test');
const {enterSession} = require('./fixtures/session-login');
const {closeTestSession} = require('./fixtures/close-test-session');
const {prepare} = require('./fixtures/prepare-field');

test.skip(!process.env.GEMAPI_TEST_PASSWORD, 'Recette PostgreSQL jetable requise.');
test.use({trace:'off'});
test.afterEach(async ({context,baseURL}) => {
  await context.setOffline(false);
  await closeTestSession({context,baseURL});
});

test('Emprise SE multiparti au bureau, modification hors ligne et création facultative dans la PWA', async ({page,context,baseURL}, info) => {
  test.setTimeout(360000);
  await context.route('**/*',route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  page.on('pageerror',error=>console.log('Page error',error.message));
  await page.setViewportSize({width:1280,height:850});
  await page.goto('/');
  await enterSession(page,'gestion');
  await expect(page.locator('#toggle-create-menu')).toBeEnabled({timeout:60000});
  const open = async (target,family) => {
    await target.locator('#toggle-create-menu').click();
    const entry = target.locator(`[data-create-type=${family}]`);
    await entry.evaluate(button=>button.closest('details').open=true);
    await entry.click();
  };
  await open(page,'systemes');
  const form = page.locator('#terrain-edition');
  await form.locator('[name=designation]').fill('SE témoin multiparti');
  await form.locator('[name=date_debut]').fill('2026-01-01');
  await expect(form.locator('[name=geometry_type]')).toHaveValue('Polygon');
  const map = page.locator('#map');
  await form.locator('[data-role=draw]').click();
  for (const [x,y] of [[150,180],[240,185],[200,260]]) await map.click({position:{x,y}});
  await page.locator('#finish-editor-map-interaction').click();
  await form.getByRole('button',{name:'Ajouter une partie'}).click();
  for (const [x,y] of [[330,180],[410,185],[380,260]]) await map.click({position:{x,y}});
  await page.locator('#finish-editor-map-interaction').click();
  await page.screenshot({path:info.outputPath('emprise-carte-dessin.png')});
  const saved = page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/systemes-endiguement');
  await form.getByRole('button',{name:'Enregistrer',exact:true}).click();
  const result = await saved;
  expect(result.status()).toBe(201);
  const row = await result.json();
  expect(row.champs.geom.type).toBe('MultiPolygon');
  expect(row.champs.geom.coordinates).toHaveLength(2);
  await expect(page.locator('#map-read-detail')).toContainText('SE témoin multiparti',{timeout:30000});
  await page.screenshot({path:info.outputPath('emprise-carte-consultation.png')});
  // Recharger le contexte terrain après la création en ligne.
  await page.reload();
  await expect(page.locator('#toggle-create-menu')).toBeEnabled({timeout:60000});
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
  await prepare(page,['systemes'],0,row.id);
  await context.setOffline(true);
  const mobile = await context.newPage();
  await mobile.setViewportSize({width:390,height:844});
  await mobile.addInitScript(()=>{
    const original = window.matchMedia.bind(window);
    window.matchMedia = query=>query==='(display-mode: standalone)' ? {matches:true,addEventListener(){},removeEventListener(){}} : original(query);
  });
  await mobile.goto(`/carte?entity=systemes&id=${row.id}`);
  await expect(mobile.locator('#map-read-detail')).toContainText('SE témoin multiparti',{timeout:45000});
  const stored = await mobile.evaluate(async id=> (await FieldTerrain.editor.loadForm('systemes',id)).objet.champs.geom,row.id);
  expect(stored).toEqual(row.champs.geom);
  await mobile.locator('#map-read-detail').getByRole('button',{name:'Modifier',exact:true}).click();
  const compact = mobile.locator('#terrain-edition');
  await expect(compact.locator('[name=geometry_type]')).toHaveValue('Polygon');
  await expect(compact.locator('[name=designation]')).toHaveValue('SE témoin multiparti');
  await mobile.screenshot({path:info.outputPath('emprise-pwa-hors-ligne.png')});
  const mm = mobile.locator('#map');
  await expect(compact.getByRole('button',{name:'Ajouter une partie'})).toBeVisible();
  mobile.once('dialog',dialog=>dialog.accept());
  await compact.locator('[data-role=draw]').click();
  for (const [x,y] of [[85,210],[170,215],[140,285]]) await mm.click({position:{x,y}});
  await mobile.locator('#finish-editor-map-interaction').click();
  await compact.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await expect(mobile.locator('#map-read-detail')).toContainText('SE témoin multiparti');
  await mobile.locator('#map-read-detail').getByRole('button',{name:'Retour',exact:true}).click();
  const point = await mobile.evaluate(async id =>
    (await FieldTerrain.editor.loadForm('systemes',id)).objet.champs.geom.coordinates[0][0][0], row.id);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({longitude:point[0],latitude:point[1],accuracy:8});
  await mobile.locator('#toggle-map-search').click();
  const search = mobile.locator('#map-search');
  await search.locator('[name=family]').selectOption('systemes');
  await search.getByLabel('Autour de ma position').check();
  await expect(search.getByLabel('Rayon (km)')).toHaveValue('5');
  await search.getByRole('button',{name:'Rechercher',exact:true}).click();
  await expect(mobile.locator('#map-results')).toContainText('Recherche limitée aux données du dossier terrain.',{timeout:30000});
  await expect(mobile.locator('#map-results')).toContainText('SE témoin multiparti · 0 m');
  await mobile.locator('#toggle-map-search').click();
  await open(mobile,'ah');
  await expect(compact.locator('[name=geometry_type]')).toHaveValue('Polygon');
  await compact.locator('[name=designation]').fill('AH témoin terrain sans emprise');
  await compact.locator('[name=date_debut]').fill('2026-01-01');
  await compact.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await expect(mobile.locator('[data-count=pending]')).toHaveText('2',{timeout:25000});
  await context.setOffline(false);
  await expect(mobile.locator('[data-count=synced]')).toHaveText('2',{timeout:120000});
  const ah = await mobile.evaluate(async()=> {
    const result = await GemapiEditing.send('/api/consultation/recherche?famille=ah&q=AH%20témoin%20terrain%20sans%20emprise');
    return result;
  });
  expect(ah.items).toHaveLength(1);
  const ahId=ah.items[0].id;
  expect(await mobile.evaluate(async id=>(await GemapiEditing.loadForm('systemes',id)).objet.champs.geom.coordinates.length,row.id)).toBe(1);
  expect(await mobile.evaluate(async id=>(await GemapiEditing.loadForm('ah',id)).objet.champs.geom,ahId)).toBeNull();
  await mobile.close();
  const base = await context.newPage();
  await base.goto(`/base?entity=systemes&id=${row.id}`);
  await expect(base.locator('#data-entity-detail')).toContainText('SE témoin multiparti',{timeout:45000});
  await expect(base.locator('.base-detail__map-preview')).toBeVisible({timeout:30000});
  await expect(base.locator('.base-detail__map-preview path[stroke="#FF9F48"][stroke-dasharray="2 4"][fill="#FF9F48"]')).toBeVisible();
  await base.screenshot({path:info.outputPath('emprise-base.png')});
  await base.close();
  // Ce banc partage sa base fictive avec les autres scénarios de la CI.
  await page.evaluate(async ({se,ah})=>{
    for (const [family,id] of [['systemes',se],['ah',ah]]) {
      const {objet}=await GemapiEditing.loadForm(family,id);
      await GemapiEditing.sendWithReceipt('/api/edition/'+family+'/'+id,{method:'DELETE',headers:{'If-Match':'"'+objet.revision+'"'}});
    }
  },{se:row.id,ah:ahId});
});
