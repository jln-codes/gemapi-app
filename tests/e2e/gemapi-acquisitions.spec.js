const {test,expect}=require('@playwright/test');
const {enterSession}=require('./fixtures/session-login');
const {closeTestSession}=require('./fixtures/close-test-session');

test.skip(!process.env.GEMAPI_TEST_PASSWORD,'Base de qualification requise');
test.use({trace:'off'});
test.afterEach(closeTestSession);

for(const user of ['gestion','lecteur'])test('Acquisitions par instance · '+user,async({page,context,baseURL},info)=>{
  test.setTimeout(120000);
  let writes=0,probes=0;
  await context.route('**/*',route=>new URL(route.request().url()).origin===baseURL?route.continue():route.abort());
  page.on('request',req=>{
    if(req.url().endsWith('/diagnostic/acquisitions')&&req.method()==='POST')writes++;
    if(req.url().endsWith('/diagnostic/services'))probes++;
  });
  const dialog=page.locator('#acquisitions-dialog');
  const hub=dialog.getByLabel('Fréquence Hub’Eau'),vig=dialog.getByLabel('Fréquence Vigicrues');
  const save=dialog.locator('[data-save]'),cancel=dialog.locator('[data-cancel]');
  const shot=name=>page.screenshot({path:info.outputPath(user+'-'+name+'.png')});
  async function open(theme) {
    await page.locator('#open-interface-settings').click();
    await page.locator('#interface-theme').selectOption(theme);
    await page.locator('#open-acquisitions').click();
    await expect(dialog.locator('tbody .off')).toHaveText(Array(6).fill('Désactivée'));
    await expect(dialog.locator('thead th')).toHaveText(['Source','Collecte','Fréquence']);
    await expect(dialog.locator('tbody th')).toHaveText([/^AROME/,/^ARPEGE/,/^Radar 500 m/,/^Infoclimat/,/^Hub’Eau/,/^Vigicrues/]);
    await expect(dialog.locator('tbody td:last-child').first()).toHaveText('1 h');
    await expect(dialog.locator('tbody td:last-child').nth(2)).toHaveText('2 min');
  }
  await page.setViewportSize({width:1250,height:840});
  await page.goto('/');await enterSession(page,user);
  await page.goto('/base');await open('light');
  await shot('base');
  if(user==='gestion'){
    await expect(dialog.locator('select')).toHaveCount(2);
    await expect(save).toBeDisabled();
    await expect(hub).toHaveValue('900');
    await expect(vig.locator('option')).toHaveText(['5 min','15 min','30 min','60 min']);
    await hub.selectOption('300');await cancel.click();
    await expect(hub).toHaveValue('900');
    await vig.selectOption('3600');
    page.once('dialog',d=>d.dismiss());
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    page.once('dialog',d=>d.accept());
    await dialog.locator('.app-modal-close').click();
    await expect(dialog).toBeHidden();
    expect(writes).toBe(0);
    await open('light');await expect(vig).toHaveValue('900');
    await vig.selectOption('1800');await save.click();
    await expect(dialog).toContainText('Fréquences enregistrées');
    await expect(save).toBeDisabled();
  } else {
    await expect(dialog).toContainText('Consultation seule');
    await expect(dialog.locator('select')).toHaveCount(0);
    await expect(save).toBeHidden();await expect(cancel).toBeHidden();
  }
  await page.keyboard.press('Escape');await expect(dialog).toBeHidden();
  await page.goto('/carte');await open('dark');
  if(user==='gestion'){
    await expect(vig).toHaveValue('1800');
    await vig.selectOption('900');
  }
  await shot('carte');
  for(const [width,height] of [[390,844],[844,390],[1150,335],[320,480]]){
    await page.setViewportSize({width,height});
    await dialog.locator('tbody tr').last().scrollIntoViewIfNeeded();
    await expect(dialog.locator('.app-modal-close')).toBeInViewport({ratio:1});
    await expect(dialog.locator('footer')).toBeInViewport({ratio:1});
    expect(await dialog.evaluate(d=>[d,d.querySelector('.app-modal-body')].every(e=>e.scrollWidth<=e.clientWidth+1))).toBe(true);
    await shot('adaptatif-'+width);
  }
  if(user==='gestion'){
    await save.click();await expect(dialog).toContainText('Fréquences enregistrées');
    await dialog.locator('.app-modal-close').click();
  } else await dialog.locator('[data-close]').click();
  await expect(page.locator('#open-interface-settings')).toBeFocused();
  expect(writes).toBe(user==='gestion'?2:0);expect(probes).toBe(0);
});
