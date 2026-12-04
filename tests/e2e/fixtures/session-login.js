const {expect} = require("@playwright/test");

async function enterSession(page, user = "lecteur") {
  await page.getByLabel("Identifiant PostgreSQL").fill(user);
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button", {name:"Se connecter", exact:true}).click();
  await expect(page.locator("#session-account")).toHaveAttribute("title", "Se déconnecter", {timeout:30000});
}

async function expectLoginOnly(page) {
  await expect(page.getByRole("heading", {name:"Connexion"})).toBeVisible();
  await expect(page.getByLabel("Identifiant PostgreSQL")).toBeVisible();
  await expect(page.locator(".app-header")).toBeHidden();
  await expect(page.locator("#app-workspace")).toBeHidden();
  await expect(page.locator(".navigation-tabs")).toBeHidden();
}
module.exports = {enterSession, expectLoginOnly};
