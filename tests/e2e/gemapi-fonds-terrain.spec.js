const {test,expect}=require('@playwright/test');
const {panel}=require('./fixtures/prepare-field');
const {enterSession}=require('./fixtures/session-login');
const {closeTestSession}=require('./fixtures/close-test-session');

test.use({serviceWorkers:'allow',hasTouch:true,viewport:{width:390,height:844},trace:'off'});
test.skip(!process.env.GEMAPI_TEST_FONDS_POSITION,'Contour jetable borné requis.');
test.afterEach(async ({context,baseURL})=>{await context.setOffline(false);await closeTestSession({context,baseURL});});
test('Fonds progressifs du dossier terrain : reprise, consultation locale et retour réseau',async({page,context,baseURL},info)=>{
  test.setTimeout(300000);
  await context.addInitScript(()=>{
    const match=window.matchMedia.bind(window);
    window.matchMedia=q=>q==='(display-mode: standalone)'?{matches:true,addEventListener(){},removeEventListener(){}}:match(q);
  });
  const calls=new Map();
  let fail=true;
  const png=Buffer.from(await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
    const ctx=canvas.getContext('2d');
    for (const [x,y,color] of [[0,0,'#c7dfbb'],[128,0,'#a8c8a9'],[0,128,'#dbe5b9'],[128,128,'#bbd9e8']]) {
      ctx.fillStyle=color;ctx.fillRect(x,y,128,128);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }),'base64');
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==baseURL)return route.abort();
    if(url.pathname==='/basemap/ign-plan.json')return route.fulfill({json:{tiles:['/basemap/recette/ign-plan/g1/{z}/{x}/{y}.png'],minzoom:0,maxzoom:19,attribution:'© IGN — témoin'}});
    if(url.pathname.startsWith('/basemap/recette/ign-plan/g1/')){
      if(route.request().resourceType()==='fetch'){
        calls.set(url.pathname,(calls.get(url.pathname)||0)+1);
        if(fail && url.pathname.includes('/16/'))return route.fulfill({status:404});
      }
      return route.fulfill({body:png,contentType:'image/png'});
    }
    return route.continue();
  });
  const [lat,lon]=process.env.GEMAPI_TEST_FONDS_POSITION.split(',');
  await page.goto('/?lat='+lat+'&lon='+lon+'&zoom=18');
  await enterSession(page,'gestion');
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
  await panel(page);
  await page.locator('#field-select').check();
  await page.locator('#field-selection input').evaluateAll(nodes=>{
    for(const node of nodes)node.checked=node.parentElement.textContent.includes('SE témoin fonds');
    nodes[0].dispatchEvent(new Event('change',{bubbles:true}));
  });
  await page.locator('#field-history').uncheck();
  await expect(page.locator("#field-fonds-choices input[value=ign-plan]")).toBeAttached({timeout:45000});
  await page.locator('#field-fonds').check({timeout:45000});
  await page.locator('#field-fonds-choices input').evaluateAll(nodes=>{
    for(const node of nodes)node.checked=node.value==='ign-plan';
    nodes[0].dispatchEvent(new Event('change',{bubbles:true}));
  });
  await page.locator('#estimate-offline').click();
  await expect(page.locator('#field-estimate')).toContainText('PLANIGNV2 raster',{timeout:45000});
  const first=await page.locator('#field-estimate').textContent();
  console.log(first);
  await page.locator('#field-estimate').scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('bilan-clair.png')});
  await page.locator('#prepare-offline').click();
  await expect(page.locator('#offline-status')).toContainText('404',{timeout:120000});
  const staged=await page.evaluate(async()=> {
    const store=OfflineBasemapStore.createStore();
    return (await store.list(FieldTerrain.scopeOwner)).reduce((n,row)=>n+row.verifiedCount,0);
  });
  expect(staged).toBeGreaterThan(0);
  fail=false;
  await page.locator('#close-offline-consultation-modal').click();
  await panel(page);
  await expect(page.locator('#offline-status')).toContainText('Préparation des fonds interrompue');
  await expect(page.locator('#field-fonds')).toBeChecked();
  await expect(page.locator('#field-fonds-choices input[value=ign-plan]')).toBeChecked();
  await page.locator('#estimate-offline').click();
  await expect(page.locator('#field-estimate')).toContainText(staged+' déjà locales',{timeout:45000});
  await page.locator('#prepare-offline').click();
  await expect(page.locator('#offline-status')).toContainText('Préparation terminée',{timeout:180000});
  const state=await page.evaluate(async()=>{
    const s=await FieldBasemaps.getState();
    const tiles=s.packages['ign-plan'].tiles;
    const precise=[...tiles.keys()].find(k=>k.startsWith('19/'));
    return {count:tiles.size,key:precise,id:tiles.get(precise).id};
  });
  expect(state.count).toBeGreaterThan(staged);
  expect([...calls.values()].filter(n=>n>1).length).toBeLessThan(5);
  await page.locator('#close-offline-consultation-modal').click();
  await page.locator('#toggle-map-legend').click();
  await page.locator('input[name=basemap-choice][value=ign-plan]').check();
  await expect.poll(()=>page.evaluate(()=>activeFieldBasemap())).toBe('ign-plan');
  await context.setOffline(true);
  await expect.poll(()=>page.evaluate(()=>FieldTerrain.local),{timeout:30000}).toBe(true);
  const local=await page.evaluate(async ({id,key})=>{
    const response=await fetch('/__offline-basemaps/'+id+'/'+key);
    return {status:response.status,bytes:(await response.arrayBuffer()).byteLength};
  },state);
  expect(local.status).toBe(200);
  expect(local.bytes).toBeGreaterThan(20);
  await expect(page.locator('.leaflet-tile-pane canvas.leaflet-tile-loaded').first()).toBeVisible({timeout:40000});
  await page.locator('#close-map-legend').click();
  await expect(page.locator('#field-state')).toContainText(/Précision réduite|Fond partiel/);
  await page.screenshot({path:info.outputPath('hors-connexion.png')});
  await page.evaluate(()=>{window.previousNativeTiles=new Set(document.querySelectorAll('.leaflet-tile-pane canvas'));});
  await page.mouse.move(195,420);
  await page.mouse.wheel(0,240);
  await page.waitForFunction(()=>[...document.querySelectorAll('.leaflet-tile-pane canvas.leaflet-tile-loaded')].some(tile=>
    !window.previousNativeTiles.has(tile) && tile.getContext('2d').getImageData(128,128,1,1).data[3]===255),{},{timeout:30000});
  await page.screenshot({path:info.outputPath('precision-intermediaire.png')});
  await page.evaluate(()=>{document.documentElement.dataset.theme='dark';});
  await page.locator('#field-state').click();
  await page.screenshot({path:info.outputPath('dossier-sombre.png')});
  await page.locator('#close-offline-consultation-modal').click();
  await context.setOffline(false);
  await expect.poll(()=>page.evaluate(()=>FieldTerrain.local),{timeout:45000}).toBe(false);
  await expect(page.locator('.leaflet-tile-pane img.leaflet-tile-loaded').first()).toBeVisible({timeout:45000});
  console.log({local:state.count,requests:[...calls.values()].reduce((a,b)=>a+b,0),staged});
});
