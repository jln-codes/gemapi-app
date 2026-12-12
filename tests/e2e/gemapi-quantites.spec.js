const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");

const id = process.env.GEMAPI_TEST_QUANTITE_ID;
test.skip(!id || !process.env.GEMAPI_TEST_PASSWORD, "Prestation historique jetable requise.");
test.afterEach(closeTestSession);

test("Une quantité historique reste lisible et une correction décimale conserve tous ses chiffres", async ({page}) => {
  test.setTimeout(240000);
  await page.goto("/");
  await enterSession(page, "gestion");
  const form = page.locator("#terrain-edition");
  const quantity = form.locator("[name=quantite]");
  const exact = "123456789012345678.123456789";
  async function edit() {
    await page.goto("/carte?entity=prestations&id=" + id);
    await page.locator("#map-read-detail").getByRole("button", {name:"Modifier", exact:true}).click();
    await expect(quantity).toBeVisible();
  }
  async function submit(status) {
    const result = page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname === "/api/prestations/" + id);
    await form.getByRole("button", {name:"Enregistrer",exact:true}).click();
    const reply = await result;
    expect(reply.status()).toBe(status);
    return {sent:reply.request().postDataJSON().champs, body:await reply.json()};
  }
  await edit();
  await expect(quantity).toHaveValue("NaN");
  await form.locator("[name=designation]").fill("Prestation à quantité historique");
  const attributes = await submit(200);
  expect(attributes.sent).toEqual({designation:"Prestation à quantité historique"});
  expect(attributes.body.champs.quantite).toBe("NaN");
  await edit();
  await quantity.fill("Infinity");
  expect((await submit(422)).body.detail).toContain("nombre fini");
  await expect(quantity).toHaveValue("Infinity");
  await quantity.fill(exact);
  expect((await submit(200)).body.champs.quantite).toBe(exact);
  await edit();
  await expect(quantity).toHaveValue(exact);
  await quantity.fill("");
  expect((await submit(200)).body.champs.quantite).toBeNull();
  await edit();
  await expect(quantity).toHaveValue("");
});
