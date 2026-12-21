const {expect} = require("@playwright/test");
async function panel(page) {
  await page.locator("#toggle-tools-menu").click();
  await page.getByRole("menuitem",{name:"Préparer le hors ligne…"}).click();
  await expect(page.locator("#field-selection input").first()).toBeAttached({timeout:45000});
}
async function prepare(page, families, limit=0, onlyId=null) {
  await panel(page);
  await page.locator("#field-selection input").evaluateAll((choices,{families,onlyId}) => {
    for (const input of choices) input.checked = families.includes(input.name) && (!onlyId || input.value===onlyId);
    choices[0].dispatchEvent(new Event("change",{bubbles:true}));
  },{families,onlyId});
  await page.locator("#field-limit").fill(String(limit));
  await page.locator("#estimate-offline").click();
  await expect(page.locator("#field-estimate")).toContainText("Total estimé",{timeout:60000});
  console.log("Bilan terrain",await page.locator("#field-estimate").textContent());
  await page.locator("#prepare-offline").click();
  await expect(page.locator("#offline-status")).toContainText("Préparation terminée",{timeout:150000});
  await page.locator("#close-offline-consultation-modal").click();
}
module.exports = {panel,prepare};
