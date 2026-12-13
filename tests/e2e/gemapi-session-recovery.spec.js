const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "PostgreSQL éphémère requis.");
test.use({trace:"off", screenshot:"off", video:"off"});
test.beforeEach(async ({context, baseURL}) => {
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ?
    route.continue() : route.abort());
});
test.afterEach(closeTestSession);

test("l’accueil reprend la même session en fenêtre, à la racine PWA et dans Base", async ({page,context}) => {
  let logins = 0;
  context.on("request", r => { if (new URL(r.url()).pathname === "/api/auth/login") logins++; });
  await page.goto("/");
  await enterSession(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const identity = await (await context.request.get("/api/auth/me")).json();
  await page.close();
  const map = await context.newPage();
  const query = "?entity=digues&id=00000000-0000-4000-8000-000000000001";
  await map.goto("/"+query);
  await expect(map).toHaveURL(url => url.pathname === "/carte" && url.search === query);
  const second = await context.newPage();
  await second.goto("/?retour=base");
  await expect(second).toHaveURL(/\/base$/);
  await expect(second.locator("#session-account")).toHaveAttribute("title","Se déconnecter");
  expect(await (await second.request.get("/api/auth/me")).json()).toEqual(identity);
  expect(logins).toBe(1);
});

test("serveur indisponible, puis réessai sans authentification inutile", async ({page}) => {
  await page.route("**/api/auth/me", route => route.fulfill({status:503}));
  await page.goto("/");
  await expect(page.getByRole("status")).toContainText("Serveur indisponible");
  await expect(page.locator("#password")).toHaveCount(0);
  await page.unroute("**/api/auth/me");
  await page.getByRole("button",{name:"Réessayer"}).click();
  await expect(page.locator("#password")).toBeVisible();
});

test("un cookie périmé affiche la reconnexion sur l’accueil et les liens directs", async ({page,context,baseURL}) => {
  const secure = baseURL.startsWith("https:");
  await context.addCookies([{url:baseURL, name:secure ? "__Host-gemapi_session" : "gemapi_session_local",
    value:"x".repeat(43), httpOnly:true, secure, sameSite:"Strict"}]);
  for (const path of ["/", "/base", "/carte"]) {
    await page.goto(path);
    await expect(page.locator("#session-login [role=status]")).toContainText("Session expirée");
    await expect(page.locator("#login")).toBeVisible();
  }
});

test("cookie perdu à saturation, annulation puis confirmation ciblée", async ({page,browser,baseURL}) => {
  const others = [];
  const headers = {Origin:baseURL,"X-Gemapi-CSRF":"1"};
  const credentials = {login:"gestion",password:process.env.GEMAPI_TEST_PASSWORD};
  try {
    for(let i=0;i<3;i++){
      const device = await browser.newContext({baseURL});
      others.push(device);
      expect((await device.request.post("/api/auth/login",{headers,data:credentials})).status()).toBe(200);
    }
    await page.goto("/");
    await page.locator("#login").fill(credentials.login);
    const submit = async password => {
      await page.locator("#password").fill(password);
      await page.getByRole("button",{name:"Se connecter",exact:true}).click();
    };
    await submit("incorrect");
    await expect(page.getByRole("status")).toContainText("incorrect");
    await submit(credentials.password);
    await expect(page.getByRole("status")).toContainText("inactive");
    await page.getByRole("button",{name:"Annuler"}).click();
    for(const device of others) expect((await device.request.get("/api/auth/me")).status()).toBe(200);
    await submit(credentials.password);
    const confirm = page.getByRole("button",{name:"Fermer cette session et me connecter"});
    await expect(confirm).toBeVisible();
    expect(await page.locator("#password").inputValue() === "").toBe(true);
    await page.locator("#password").fill(credentials.password);
    await confirm.click();
    await expect(page).toHaveURL(/\/carte$/);
    for(const [i,device] of others.entries())
      expect((await device.request.get("/api/auth/me")).status()).toBe(i===0 ? 401 : 200);
  } finally {
    for(const context of others) {
      await closeTestSession({context,baseURL});
      await context.close();
    }
  }
});
