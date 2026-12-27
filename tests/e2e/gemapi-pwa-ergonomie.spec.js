const {test, expect} = require('@playwright/test');
const {enterSession, expectLoginOnly} = require('./fixtures/session-login');
const {closeTestSession} = require('./fixtures/close-test-session');
const {prepare} = require('./fixtures/prepare-field');

test.skip(!process.env.GEMAPI_TEST_PASSWORD, 'PostgreSQL jetable requis');
test.use({hasTouch:true, trace:'off'});
test.afterEach(closeTestSession);
test.beforeEach(async ({context, baseURL}) => {
  await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
});
async function settings(page) {
  await page.locator('#toggle-header-more').tap();
  await page.locator('#open-interface-settings').tap();
  await expect(page.locator('#interface-settings')).toBeVisible();
}
async function closeSettings(page) {
  await page.locator('#interface-settings .app-modal-close').tap();
  await expect(page.locator('#toggle-header-more')).toBeFocused();
}
async function measure(page) {
  const metrics = await page.evaluate(() => {
    const names = ['toggle-create-menu','toggle-tools-menu','toggle-ai','toggle-map-search','network-status','toggle-header-more'];
    const header = document.querySelector('.app-header').getBoundingClientRect();
    const commands = names.map(id => {
      const {x,y,width,height,right,bottom} = document.getElementById(id).getBoundingClientRect();
      return {id,x,y,width,height,right,bottom};
    });
    const viewport = document.querySelector('.app-navigation-viewport');
    return {commands,header:{top:header.top,bottom:header.bottom},width:document.documentElement.clientWidth,
      scrollWidth:document.documentElement.scrollWidth, navWidth:viewport.clientWidth, navScroll:viewport.scrollWidth};
  });
  expect(metrics.scrollWidth).toBe(metrics.width);
  expect(metrics.navScroll).toBeLessThanOrEqual(metrics.navWidth+1);
  for (const [i,c] of metrics.commands.entries()) {
    expect(c.width,c.id).toBeGreaterThanOrEqual(44);
    expect(c.height,c.id).toBeGreaterThanOrEqual(44);
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.right).toBeLessThanOrEqual(metrics.width+1);
    expect(c.y).toBeGreaterThanOrEqual(metrics.header.top);
    expect(c.bottom).toBeLessThanOrEqual(metrics.header.bottom+1);
    if (i) expect(c.x).toBeGreaterThanOrEqual(metrics.commands[i-1].right-1);
    expect(Math.abs(c.y-metrics.commands[0].y)).toBeLessThan(2);
  }
  return metrics.commands.map(({id,width,height})=>({id,width,height}));
}
async function findDisorder(page) {
  const search = page.locator('#map-search');
  await page.locator('#toggle-map-search').tap();
  await expect(search.locator('[name=q]')).toBeFocused();
  await search.locator('[name=q]').fill('Érosion en berge');
  await search.locator('[name=family]').selectOption('desordres');
  await search.getByRole('button',{name:'Rechercher',exact:true}).tap();
  await search.locator('#map-results button').first().tap();
  await expect(page.locator('#map-read-detail')).toBeVisible();
}

async function searchNaturalEnvironments(page, available) {
  const search = page.locator('#map-search');
  await page.locator('#toggle-map-search').tap();
  await search.locator('[name=q]').fill('');
  await search.locator('[name=family]').selectOption('milieux_naturels');
  await search.getByRole('button',{name:'Rechercher',exact:true}).tap();
  if (available) await expect(search.locator('#map-results button').first()).toBeVisible();
  else {
    await expect(search.locator('#map-results').getByText('Aucun résultat.',{exact:true})).toBeVisible();
    await expect(search.getByText('Recherche limitée aux données du dossier terrain.',{exact:true})).toBeVisible();
  }
  await page.locator('#toggle-map-search').tap();
}

async function checkPanelEdge(page, panel) {
  await expect.poll(async () => page.evaluate(selector => {
    const tabs = document.querySelector('.navigation-tabs').getBoundingClientRect();
    const box = document.querySelector(selector).getBoundingClientRect();
    return Math.abs(tabs.left-box.right);
  },panel)).toBeLessThan(1);
  const sizes = await page.evaluate(selector => {
    const panel = document.querySelector(selector);
    const box = panel.getBoundingClientRect();
    const tabs = document.querySelector('.navigation-tabs').getBoundingClientRect();
    const close = panel.querySelector('.navigation-panel-title button').getBoundingClientRect();
    const overlap = (a,b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const commands = [...document.querySelectorAll('#locate-map,#open-directions,.leaflet-control-zoom')]
      .filter(el => el.checkVisibility()).map(el => el.getBoundingClientRect());
    return {width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,
      panelWidth:box.width, tabsRight:tabs.right, closeRight:close.right, panelRight:box.right,
      closeWidth:close.width,closeHeight:close.height, overlap:commands.some(rect=>overlap(rect,tabs)||overlap(rect,box))};
  },panel);
  expect(sizes.scrollWidth).toBe(sizes.width);
  expect(sizes.tabsRight).toBeLessThanOrEqual(sizes.width);
  expect(sizes.panelWidth).toBeGreaterThanOrEqual(Math.min(260,sizes.width-52));
  expect(sizes.panelRight-sizes.closeRight).toBeLessThan(20);
  expect(sizes.closeWidth).toBeGreaterThanOrEqual(44);
  expect(sizes.closeHeight).toBeGreaterThanOrEqual(44);
  expect(sizes.overlap).toBe(false);
}

test('Navigation terrain, dimensions, GPS, dossier et reconnexion',async ({page,context},info) => {
  test.setTimeout(240000);
  await context.addInitScript(()=>{
    const match = window.matchMedia.bind(window);
    window.matchMedia = q => q === '(display-mode: standalone)' ? {matches:true,addEventListener(){},removeEventListener(){}} : match(q);
  });
  let prompts=0;
  await page.route('**/api/ai/chat',route=>{prompts++;return route.fulfill({json:{answer:'Réponse fictive de qualification.',executed_queries:[]}});});
  await page.setViewportSize({width:390,height:844});
  await page.goto('/carte');
  await enterSession(page,'gestion');
  await expect(page.locator('#toggle-create-menu')).toBeEnabled({timeout:30000});
  await expect(page.locator('#toggle-map-search')).toBeEnabled();
  await expect(page.locator('#toggle-ai')).toHaveAccessibleName('Mistral AI');
  await expect(page.locator('#toggle-ai')).toHaveText('IA',{useInnerText:true});
  await expect(page.locator('#toggle-ai img')).toHaveCount(0);
  await expect(page.locator('#toggle-integrations')).toBeHidden();
  await expect(page.locator('#open-interface-settings')).toBeHidden();
  await expect(page.locator('#session-account')).toBeHidden();
  for (const theme of ['light','dark']) {
    await settings(page);
    await page.locator('#interface-theme').selectOption(theme);
    await closeSettings(page);
    for (const [width,height] of [[320,640],[360,800],[390,844],[412,915],[844,390],[768,1024]]) {
      await page.setViewportSize({width,height});
      const measurements = await measure(page);
      await expect(page.locator('#toggle-ai')).toHaveText(width<=700?'IA':'Mistral AI',{useInnerText:true});
      console.log(theme,width,height,JSON.stringify(measurements));
      if (width===320 || width===390 || width===844) await page.screenshot({path:info.outputPath(`pwa-${theme}-${width}.png`)});
    }
  }
  await page.setViewportSize({width:390,height:844});
  const tools=page.locator('#toggle-tools-menu'), more=page.locator('#toggle-header-more');
  await tools.tap();
  await expect(page.locator('#tools-menu-list button:visible')).toHaveText(['Dossier terrain']);
  await page.screenshot({path:info.outputPath('outils.png')});
  await more.tap();
  await expect(page.locator('#tools-menu-list')).toBeHidden();
  await expect(page.locator('#header-more-list')).toBeVisible();
  await expect(page.locator('#header-more-list button')).toHaveCount(2);
  await expect(page.locator('#session-account')).toHaveAccessibleName(/Se déconnecter$/);
  await page.screenshot({path:info.outputPath('menu-secondaire.png')});
  await page.locator('#session-account').focus();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(page.locator('#header-more-list')).toBeHidden();
  await more.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.locator('#open-interface-settings')).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog=page.locator('#interface-settings');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('#open-lidar-management')).toBeHidden();
  await expect(dialog.locator('#pwa-distance-meters')).toHaveValue('5');
  await dialog.locator('#pwa-distance-meters').fill('12');
  await dialog.locator('#pwa-interval-seconds').fill('8');
  await dialog.locator('#pwa-show-waze-button').uncheck();
  await page.screenshot({path:info.outputPath('parametres-gps.png')});
  await dialog.getByRole('button',{name:'Enregistrer',exact:true}).tap();
  await expect(dialog).toBeHidden();
  await expect(more).toBeFocused();
  await settings(page);
  await expect(dialog.locator('#pwa-distance-meters')).toHaveValue('12');
  await expect(dialog.locator('#pwa-interval-seconds')).toHaveValue('8');
  await expect(dialog.locator('#pwa-show-waze-button')).not.toBeChecked();
  await closeSettings(page);
  await page.locator('#toggle-ai').tap();
  await expect(page.locator('#ai-panel')).toBeVisible();
  await page.locator('#ai-message').fill('Nombre de digues ?');
  await page.locator('#ai-send').tap();
  await expect(page.locator('#ai-panel')).toContainText('Réponse fictive de qualification.');
  expect(prompts).toBe(1);
  await page.locator('#close-ai').tap();
  await findDisorder(page);
  const detail=page.locator('#map-read-detail');
  await expect(detail.getByRole('button',{name:/Fiche PDF|Catalogue des désordres|Éditer un rapport/})).toHaveCount(0);
  await detail.locator('[data-role=close]').tap();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await prepare(page,['systemes']);
  await searchNaturalEnvironments(page,true);
  await expect(page.locator('#field-state')).toBeVisible();
  await context.setOffline(true);
  await expect(page.locator('#network-status')).toHaveAttribute('data-network-status','offline');
  await expect(page.locator('#session-account')).toHaveAttribute('title','Se connecter');
  await expect(page.locator('#toggle-ai')).toBeDisabled();
  await expect(page.locator('#field-state')).toContainText('Hors connexion');
  await searchNaturalEnvironments(page,false);
  await findDisorder(page);
  await expect(detail.getByRole('button',{name:/Fiche PDF|Catalogue des désordres|Éditer un rapport/})).toHaveCount(0);
  await detail.locator('[data-role=close]').tap();
  await page.locator('#toggle-create-menu').tap();
  await page.locator('details:has([data-create-type="systemes"]) > summary').tap();
  await page.locator('[data-create-type="systemes"]').tap();
  const form=page.locator('#terrain-edition');
  await form.locator('[name=designation]').fill('Témoin PWA ergonomie');
  await expect(form.locator('[data-role=draw]')).toBeVisible();
  await form.getByRole('button',{name:'Enregistrer',exact:true}).tap();
  await expect(page.locator('#field-state')).toContainText('1 en attente');
  await expect(detail).toContainText('Témoin PWA ergonomie',{timeout:30000});
  await detail.getByRole('button',{name:'Retour',exact:true}).tap();
  await tools.tap();
  await page.getByRole('menuitem',{name:'Dossier terrain'}).tap();
  await expect(page.locator('[data-count=pending]')).toHaveText('1');
  await page.locator('#offline-operations').scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('dossier-terrain-hors-ligne.png')});
  await context.setOffline(false);
  await expect(page.locator('#session-account')).toHaveAttribute('title','Se déconnecter',{timeout:30000});
  await expect(page.locator('[data-count=synced]')).toHaveText('1',{timeout:60000});
  await expect(page.locator('#toggle-ai')).toBeEnabled();
  await page.screenshot({path:info.outputPath('dossier-terrain-synchronise.png')});
  await page.locator('#close-offline-consultation-modal').tap();
  await expect(tools).toBeFocused();
  await expect(detail).toBeHidden();
  await searchNaturalEnvironments(page,true);
  await findDisorder(page);
  await page.unroute('**/api/ai/chat');
  await page.route('**/api/ai/chat',route=>route.fulfill({status:503,json:{detail:'L’assistant IA n’est pas configuré sur le serveur.'}}));
  await expect(page.locator('#toggle-ai')).toBeHidden();
  await detail.getByRole('button',{name:'Retour',exact:true}).tap();
  await page.locator('#toggle-ai').tap();
  await expect(detail).toBeHidden();
  await expect(page.locator('#field-state')).toBeVisible();
  await page.locator('#ai-message').fill('Nombre de digues ?');
  await page.locator('#ai-send').tap();
  await expect(page.locator('#toggle-ai')).toBeDisabled();
  await expect(page.locator('#toggle-ai')).toHaveAttribute('title',/non configuré/);
  await page.locator('#close-ai').tap();
  await expect(detail).toBeHidden();
  await findDisorder(page);
  await detail.getByRole('button',{name:'Retour',exact:true}).tap();
  await more.tap(); await page.locator('#session-account').tap();
  await expectLoginOnly(page);
  await enterSession(page,'lecteur');
  await expect(page.locator('#toggle-map-search')).toBeEnabled({timeout:30000});
  await expect(page.locator('#toggle-create-menu')).toBeDisabled();
  await tools.tap();
  await expect(page.locator('#tools-menu-list button:visible')).toHaveText(['Dossier terrain']);
  await tools.tap();
  await more.tap(); await page.locator('#session-account').tap();
  await expectLoginOnly(page);
});

test('Carte Web étroite et ordinateur conservent leurs commandes', async ({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/carte'); await enterSession(page,'gestion');
  await expect(page.locator('#toggle-map-search')).toBeEnabled({timeout:30000});
  await page.locator('#toggle-tools-menu').tap();
  await expect(page.getByRole('menuitem',{name:'Importer des données…'})).toBeVisible();
  await expect(page.getByRole('menuitem',{name:'Éditer une carte…'})).toBeVisible();
  await expect(page.locator('#toggle-header-more')).toBeHidden();
  await page.locator('#toggle-tools-menu').tap();
  await findDisorder(page);
  await expect(page.locator('#map-read-detail').getByRole('button',{name:'Fiche PDF'})).toBeVisible();
  await page.locator('#map-read-detail [data-role=close]').tap();
  await page.setViewportSize({width:1280,height:800});
  await page.screenshot({path:info.outputPath('carte-web.png')});
  await expect(page.locator('#open-interface-settings')).toBeVisible();
  await page.locator('#toggle-integrations').click();
  await expect(page.locator('#integrations-menu-list [role=menuitem]')).toHaveText(['QGIS','Mistral AI','Kraaft'],{useInnerText:true});
});

for (const standalone of [true,false]) {
  test(`Légende et panneaux ${standalone?'PWA':'Web'} : contexte, services et onglets`,async ({page,context},info)=>{
    test.setTimeout(180000);
    if (standalone) await context.addInitScript(()=>{
      const match = window.matchMedia.bind(window);
      window.matchMedia = q => q === '(display-mode: standalone)' ? {matches:true,addEventListener(){},removeEventListener(){}} : match(q);
    });
    let acquisitions = 0;
    page.on('request',req=>{
      if (/\/api\/(meteo|hydrometrie|environnement)(\/|\?)/.test(new URL(req.url()).pathname)) acquisitions++;
    });
    await page.setViewportSize({width:standalone?320:1280,height:standalone?640:800});
    await page.goto('/carte'); await enterSession(page,'gestion');
    await expect(page.locator('#toggle-map-search')).toBeEnabled({timeout:30000});
    const legend = page.locator('#map-legend'), heritage=page.locator('#heritage-panel');
    const external = legend.locator('.legend-external-group');
    const tabs=page.locator('.navigation-tabs');
    const mask = legend.getByRole('slider',{name:'Opacité du masque extérieur'});
    for (const theme of ['light','dark']) {
      if (standalone) await settings(page);
      else await page.locator('#open-interface-settings').tap();
      await page.locator('#interface-theme').selectOption(theme);
      await page.locator('#interface-settings .app-modal-close').tap();
      for (const [width,height] of standalone?[[320,640],[360,800],[390,844],[844,390]]:[[1280,800],[360,800],[844,390]]) {
        await page.setViewportSize({width,height});
        await expect.poll(async()=> (await tabs.boundingBox()).x).toBe(0);
        await page.locator('#toggle-map-legend').tap();
        await checkPanelEdge(page,'#map-legend');
        await expect(legend.locator('#legend-territories #lidar-legend-item')).toBeVisible();
        await expect(legend.locator('#legend-basemaps #basemap-selector')).toBeVisible();
        await expect(legend.locator('[data-map-layer="cours_eau"]')).toBeVisible();
        await expect(legend.locator('[data-map-layer="digues"]')).toBeVisible();
        await expect(legend.locator('[data-terr-locate]')).toHaveCount(0);
        if (standalone) {
          await expect(external).toBeHidden();
          for (const control of ['#rain-stations','[data-layer-toggle="vigicrues"]','[data-layer-toggle="precipitations"]'])
            await expect(legend.locator(control)).toBeDisabled();
        } else {
          await expect(external).toBeVisible();
          for (const control of ['#rain-stations','[data-layer-toggle="vigicrues"]','[data-layer-toggle="precipitations"]'])
            await expect(legend.locator(control)).toBeEnabled();
        }
        const aligned = await legend.locator('[data-terr-layer] .legend-opacity').evaluateAll(rows=>rows.every(row=>{
          const text = document.createRange(); text.selectNode(row.firstChild);
          const [label,slider,value] = [text.getBoundingClientRect(),row.querySelector('input').getBoundingClientRect(),row.querySelector('output').getBoundingClientRect()];
          return label.right <= slider.left && slider.right <= value.left &&
            Math.abs(label.top+label.height/2-slider.top-slider.height/2)<3 &&
            Math.abs(label.top+label.height/2-value.top-value.height/2)<3;
        }));
        expect(aligned).toBe(true);
        await mask.fill('37');
        await expect(mask.locator('..').locator('output')).toHaveText('37 %');
        await page.screenshot({path:info.outputPath(`legende-${theme}-${width}.png`)});
        await page.locator('#toggle-heritage').tap();
        await expect(legend).toBeHidden();
        await expect(heritage).toBeVisible();
        await expect(heritage.locator('.tree-name').first()).toBeVisible();
        await checkPanelEdge(page,'#heritage-panel');
        if (width===320 || width===1280 || width===844)
          await page.screenshot({path:info.outputPath(`patrimoine-${theme}-${width}.png`)});
        await page.locator('#close-heritage').tap();
        await expect(page.locator('#toggle-heritage')).toBeFocused();
        await expect.poll(async()=> (await tabs.boundingBox()).x).toBe(0);
        await page.locator('#toggle-map-legend').tap();
        await expect(mask).toHaveValue('37');
        await page.locator('#toggle-map-search').tap();
        if (width<=960) await expect(legend).toBeHidden();
        await expect(page.locator('#map-search [name=q]')).toBeFocused();
        await page.locator('#toggle-map-search').tap();
        if (await legend.isVisible()) await page.locator('#close-map-legend').tap();
      }
    }
    await page.reload();
    await expect(page.locator('#toggle-map-search')).toBeEnabled({timeout:30000});
    await page.locator('#toggle-map-legend').tap();
    await expect(mask).toHaveValue('37');
    if (standalone) {
      expect(acquisitions).toBe(0);
      await page.locator('#close-map-legend').tap();
      await page.locator('#toggle-heritage').tap();
      await page.locator('#toggle-ai').tap();
      await expect(page.locator('#ai-panel')).toBeVisible();
      await page.locator('#close-ai').tap();
      await expect(heritage).toBeVisible();
      await page.locator('#close-heritage').tap();
    }
  });
}
