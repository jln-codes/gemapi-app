const {expect} = require("@playwright/test");
async function panel(page) {
  const terrain = page.locator("#open-field-terrain");
  if (await terrain.isVisible()) await terrain.click();
  else await page.evaluate(() => window.FieldTerrain.show());
  await expect(page.locator("#field-selection input").first()).toBeAttached({timeout:45000});
}
async function prepare(page, families, limit=0, onlyId=null) {
  await panel(page);
  await page.locator("#field-select").check();
  // Les anciens témoins choisissaient des digues. Le constructeur courant
  // sélectionne les ensembles correspondants, avec tous leurs descendants.
  const roots = await page.evaluate(async ({families,onlyId}) => {
    const mapping={digues:["systemes","systeme_endiguement_id"],ah_sections:["ah","ah_id"],ah_stockage:["ah","ah_id"],ah_ouvrage:["ah","ah_id"]};
    const mapped=family=>mapping[family]?.[0] || family;
    if (onlyId && families.length===1 && mapping[families[0]]) {
      const state=(await GemapiEditing.loadForm(families[0],onlyId)).objet;
      onlyId=state.champs[mapping[families[0]][1]];
    }
    return {families:[...new Set(families.map(mapped))],onlyId};
  },{families,onlyId});
  await page.locator("#field-selection input").evaluateAll((choices,{families,onlyId}) => {
    for (const input of choices) input.checked = families.includes(input.name) && (!onlyId || input.value===onlyId);
    choices[0].dispatchEvent(new Event("change",{bubbles:true}));
  },roots);
  await page.locator("#field-limit").fill(String(limit));
  await page.locator("#estimate-offline").click();
  await expect(page.locator("#field-estimate")).toContainText("Total estimé",{timeout:60000});
  console.log("Bilan terrain",await page.locator("#field-estimate").textContent());
  await page.locator("#prepare-offline").click();
  await expect(page.locator("#offline-status")).toContainText("Préparation terminée",{timeout:150000});
  await page.locator("#close-offline-consultation-modal").click();
}
module.exports = {panel,prepare};
