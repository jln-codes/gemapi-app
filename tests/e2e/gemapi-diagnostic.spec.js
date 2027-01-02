const {test,expect}=require('@playwright/test');
const {enterSession}=require('./fixtures/session-login');
const {closeTestSession}=require('./fixtures/close-test-session');
const fs=require('node:fs');

test.skip(!process.env.GEMAPI_TEST_PASSWORD,'Base de qualification requise');
test.use({trace:'off'});
test.afterEach(closeTestSession);

test('Diagnostic commun, gestion volontaire du LiDAR et habilitations',async({page,context,baseURL},info)=>{
  test.setTimeout(300000);
  await context.route('**/*',route=>new URL(route.request().url()).origin===baseURL?route.continue():route.abort());
  await page.setViewportSize({width:1280,height:850});
  await page.goto('/');await enterSession(page,'gestion');
  await page.goto('/base');
  const diagnostic=page.locator('#diagnostic-dialog');
  const management=page.locator('#lidar-management-dialog');
  async function showDiagnostic(){
    await expect(page.locator('#tools-menu-list [data-tool-action=diagnostic]')).toHaveCount(0);
    await page.locator('#open-interface-settings').click();
    await page.locator('#open-diagnostic').click();
    await expect(diagnostic).toContainText('911 (0.9.11)',{timeout:30000});
  }
  async function showManagement(){
    await page.locator('#open-interface-settings').click();
    await page.locator('#open-lidar-management').click();
    await expect(management).toBeVisible();
  }
  let probes=0,estimates=0;
  page.on('request',req=>{if(req.url().endsWith('/api/diagnostic/services'))probes++;if(req.url().endsWith('/lidar/estimate'))estimates++;});
  await showDiagnostic();
  expect(probes).toBe(0);expect(estimates).toBe(0);
  await expect(diagnostic).toContainText('Stockage GEMAPI-App');
  await diagnostic.getByText('Hydrométéorologie',{exact:true}).click();
  await expect(diagnostic.locator('[data-hydrometeo]')).toContainText('RADAR');
  await expect(diagnostic.locator('[data-hydrometeo]')).toContainText('désactivé');
  await expect(diagnostic.locator('[data-bar] span').first()).toBeVisible();
  await page.screenshot({path:info.outputPath('diagnostic-clair.png')});
  await diagnostic.getByText('Familles et volumes',{exact:true}).click();
  await expect(diagnostic.getByRole('row').filter({hasText:'Désordres'})).toBeVisible();
  await diagnostic.getByRole('button',{name:'Actualiser les mesures'}).click();
  await expect(diagnostic.locator('[data-status]')).toContainText('Mesures du');
  await expect(diagnostic.getByRole('row').filter({hasText:'Désordres'})).toBeVisible();
  expect(probes).toBe(0);
  await diagnostic.getByText('Couverture LiDAR',{exact:true}).click();
  await diagnostic.getByRole('button',{name:'Actualiser le bilan'}).click();
  await expect(diagnostic.locator('[data-coverage]')).toContainText('Blocs utiles',{timeout:45000});
  await page.screenshot({path:info.outputPath('diagnostic-detail-lidar.png')});
  await diagnostic.getByRole('button',{name:'Fermer'}).click();
  await page.goto('/carte');
  await page.locator('#open-interface-settings').click();
  await page.locator('#interface-theme').selectOption('dark');
  await page.locator('#interface-settings .app-modal-close').click();
  await showDiagnostic();
  await page.screenshot({path:info.outputPath('diagnostic-sombre.png')});
  await diagnostic.getByRole('button',{name:'Fermer'}).click();
  await showManagement();
  const buffer=management.getByLabel('Tampon commun de haute précision (m)');
  await expect(buffer).toHaveValue('25');
  await buffer.fill('100');
  await management.getByRole('button',{name:'Enregistrer le tampon'}).click();
  await expect(management.locator('[data-status]')).toContainText('Tampon enregistré');
  await expect(buffer).toHaveValue('100');
  await buffer.fill('25');
  await management.getByRole('button',{name:'Enregistrer le tampon'}).click();
  await expect(management.locator('[data-status]')).toContainText('Tampon enregistré');
  await expect(buffer).toHaveValue('25');
  await page.screenshot({path:info.outputPath('tampon-commun.png')});
  await expect(management.getByRole('button',{name:'Précharger'})).toBeDisabled();
  await management.getByRole('button',{name:'Estimer les besoins'}).click();
  await expect(management.getByRole('button',{name:'Précharger'})).toBeEnabled({timeout:45000});
  await page.screenshot({path:info.outputPath('bilan-lidar.png')});
  await management.getByRole('button',{name:'Précharger'}).click();
  await expect(management.locator('[data-task]')).toContainText('En cours',{timeout:15000});
  await expect.poll(()=>management.locator('progress').evaluate(p=>p.value),{timeout:10000}).toBeGreaterThan(0);
  await page.screenshot({path:info.outputPath('progression-lidar.png')});
  await management.getByRole('button',{name:'Fermer'}).click();
  expect(await page.evaluate(async()=>{const start=performance.now();await GemapiEditing.send('/api/consultation/catalogue-carte');return performance.now()-start;})).toBeLessThan(5000);
  await showManagement();
  await expect(management.locator('[data-task]')).toContainText('En cours',{timeout:15000});
  const stopped=page.waitForResponse(response=>response.url().endsWith('/api/diagnostic/lidar/stop') && response.request().method()==='POST');
  await management.getByRole('button',{name:'Interrompre'}).click();
  expect((await stopped).status()).toBe(200);
  await expect(management.locator('[data-task]')).toContainText('Interrompu',{timeout:15000});
  await management.getByRole('button',{name:'Fermer'}).click();
  await showManagement();
  await management.getByRole('button',{name:'Estimer les besoins'}).click();
  await expect(management.getByRole('button',{name:'Reprendre'})).toBeEnabled({timeout:45000});
  await page.screenshot({path:info.outputPath('reprise-lidar.png')});
  await management.getByRole('button',{name:'Reprendre'}).click();
  await expect(management.locator('[data-task]')).toContainText('Terminé',{timeout:60000});
  // PWA standalone, même session habilitée : commandes absentes.
  const mobile=await context.newPage();
  await mobile.setViewportSize({width:390,height:844});
  await mobile.addInitScript(()=>{const original=window.matchMedia.bind(window);window.matchMedia=q=>q==='(display-mode: standalone)'?{matches:true,addEventListener(){},removeEventListener(){}}:original(q);});
  await mobile.goto('/carte');
  await expect(mobile.locator('.app-header')).toHaveAttribute('data-runtime','standalone');
  await mobile.locator('#open-interface-settings').click();
  await expect(mobile.locator('#open-diagnostic')).toBeHidden();
  await expect(mobile.locator('#open-lidar-management')).toBeHidden();
  await mobile.close();
  await management.getByRole('button',{name:'Fermer'}).click();
  const before=fs.readFileSync(process.env.GEMAPI_TEST_LIDAR_REQUESTS,'utf8');
  const root=await page.evaluate(async()=> (await GemapiEditing.send('/api/lidar/emprises'))[0].id);
  await require('./fixtures/prepare-field').panel(page);
  await page.locator('#field-select').check();
  await page.locator('#field-selection input').evaluateAll((choices,id)=>{
    for(const choice of choices) choice.checked=choice.name==='systemes' && choice.value===id;
    choices[0].dispatchEvent(new Event('change',{bubbles:true}));
  },root);
  await page.locator('#field-history').uncheck();
  await page.locator('#field-lidar').check();
  await page.locator('#estimate-offline').click();
  await expect(page.locator('#field-estimate')).toContainText('LiDAR 50 cm',{timeout:45000});
  await page.locator('#prepare-offline').click();
  await expect(page.locator('#offline-status')).toContainText('Préparation terminée',{timeout:150000});
  expect(fs.readFileSync(process.env.GEMAPI_TEST_LIDAR_REQUESTS,'utf8')).toBe(before);
  await page.screenshot({path:info.outputPath('terrain-reutilisation.png')});
});

test('Compte public · diagnostic limité dans Paramètres de Carte et Base',async({page,context,baseURL})=>{
  await context.route('**/*',route=>new URL(route.request().url()).origin===baseURL?route.continue():route.abort());
  await page.goto('/');await enterSession(page,'lecteur');
  for (const screen of ['/carte','/base']) {
    await page.goto(screen);
    await page.locator('#open-interface-settings').click();
    await expect(page.locator('#open-lidar-management')).toBeHidden();
    await page.locator('#open-diagnostic').click();
    const dialog=page.locator('#diagnostic-dialog');
    await expect(dialog.locator('[data-summary]')).toHaveText('Application et PostgreSQL disponibles');
    await expect(dialog.locator('[data-probe]')).toBeHidden();
    await expect(dialog.locator('[data-refresh]')).toBeHidden();
    await expect(dialog.locator('[data-services]')).not.toContainText('Mistral');
    await dialog.getByRole('button',{name:'Fermer'}).click();
  }
});
