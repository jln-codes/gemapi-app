const fs = require("node:fs");
const path = require("node:path");
const {parseArgs} = require("node:util");
const {chromium} = require("@playwright/test");

const audits = path.resolve(__dirname, "../../audits");
function options() {
  const {values} = parseArgs({options: {
    url: {type:"string", default:"http://127.0.0.1:8081"},
    output: {type:"string"}, family: {type:"string"},
    width: {type:"string", default:"1440"}, height: {type:"string", default:"1000"},
    help: {type:"boolean", short:"h"}
  }});
  if (values.help) {
    console.log("Options : --url ORIGINE --output audits/NOUVEAU --width 1440 --height 1000 --family FAMILLE");
    process.exit(0);
  }
  const url = new URL(values.url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) throw Error("Fournir une origine HTTP(S) sans identifiants.");
  const viewport = {width:Number(values.width), height:Number(values.height)};
  if (!Object.values(viewport).every(v=>Number.isSafeInteger(v) && v>0)) throw Error("Dimensions invalides.");
  return {origin:url.origin, viewport, family:values.family, output:values.output};
}

function newDirectory(output) {
  fs.mkdirSync(audits,{recursive:true});
  if (!output) return fs.mkdtempSync(path.join(audits, "formulaires-"));
  const destination = path.resolve(output);
  const relative = path.relative(audits, destination);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative) ||
      relative.split(path.sep)[0] === "FORMULAIRES-01") throw Error("Choisir un nouveau répertoire dans audits/.");
  let parent = audits;
  for (const part of relative.split(path.sep).slice(0,-1)) {
    parent = path.join(parent, part);
    if (!fs.existsSync(parent)) fs.mkdirSync(parent);
    if (!fs.lstatSync(parent).isDirectory()) throw Error("Répertoire de sortie indirect.");
  }
  fs.mkdirSync(destination); // Une seconde exécution ne peut écraser les preuves précédentes.
  return destination;
}

async function withDemo({origin, viewport}, run) {
  const browser = await chromium.launch();
  const blocked = [];
  try {
    const ctx = await browser.newContext({viewport,deviceScaleFactor:1,locale:"fr-FR",
      serviceWorkers:"block",reducedMotion:"reduce"});
    const auth = new Set(["/api/auth/activity","/api/auth/demo","/api/auth/login","/api/auth/logout"]);
    await ctx.route("**/*",route=>{
      const req=route.request(), url=new URL(req.url());
      if (url.origin !== origin || (url.pathname.startsWith("/basemap/") && !url.pathname.endsWith(".json"))) return route.abort();
      if (!["GET","HEAD","OPTIONS"].includes(req.method()) && !(req.method()==="POST" && auth.has(url.pathname))) {
        blocked.push([req.method(),url.pathname]);
        return route.abort();
      }
      return route.continue();
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(90000);
    await page.goto(origin);
    await page.waitForFunction(()=>document.querySelector("input[type=password]")?.value);
    await page.getByRole("button",{name:"Se connecter"}).click();
    await page.waitForURL("**/carte");
    try {
      await page.waitForFunction(()=>window.GemapiEditing?.capabilities.size && document.querySelector("[data-create-type]"));
      return await run(page,blocked);
    } finally {
      // Le contrôleur d’édition annule ses lectures dès que la session se ferme.
      // Confirmer la réponse propre à la commande Déconnexion, indépendante des lectures en vol.
      const [response] = await Promise.all([
        page.waitForResponse(r=>r.url()===origin+"/api/auth/logout" && r.request().method()==="POST"),
        page.locator("#session-account[data-state=authenticated]").dispatchEvent("click")
      ]);
      if(!response.ok()) throw Error("Déconnexion de la démonstration non confirmée (HTTP "+response.status()+").");
    }
  } finally { await browser.close(); }
}
module.exports = {options,newDirectory,withDemo};
