const fs = require("node:fs");
const path = require("node:path");
const {parseArgs} = require("node:util");
const {chromium} = require("@playwright/test");

const audits = path.resolve(__dirname, "../../audits");
function options(catalogue = false) {
  const desktop = catalogue ? require("./catalogue.config.cjs").viewports.desktop : {width:1440,height:1000};
  const {values} = parseArgs({options: {
    url: {type:"string", default:"http://127.0.0.1:8081"},
    output: {type:"string"}, family: {type:"string"},
    width: {type:"string", default:String(desktop.width)}, height: {type:"string", default:String(desktop.height)},
    ...(catalogue ? {mode: {type:"string"}, interface: {type:"string"}, update: {type:"boolean"}} : {}),
    help: {type:"boolean", short:"h"}
  }});
  if (values.help) {
    console.log("Options : --url ORIGINE --output audits/NOUVEAU --width 1440 --height 1000 --family FAMILLE");
    if (catalogue) console.log("--mode creation|consultation|edition --interface base|carte|pwa-portrait|pwa-paysage --update");
    process.exit(0);
  }
  const url = new URL(values.url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) throw Error("Fournir une origine HTTP(S) sans identifiants.");
  const viewport = {width:Number(values.width), height:Number(values.height)};
  if (!Object.values(viewport).every(v=>Number.isSafeInteger(v) && v>0)) throw Error("Dimensions invalides.");
  return {origin:url.origin, viewport, family:values.family, output:values.output,
    mode:values.mode, interface:values.interface, update:values.update, hostname:url.hostname};
}

function newDirectory(output, update = false) {
  fs.mkdirSync(audits,{recursive:true});
  if (!output && update) throw Error("--update exige le dossier d’une campagne existante.");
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
  if (update) {
    if (!fs.lstatSync(destination).isDirectory()) throw Error("Répertoire de sortie indirect.");
  } else fs.mkdirSync(destination);
  return destination;
}

async function withDemo({origin, viewport, standalone = false, browserConfig}, run) {
  const browser = await chromium.launch(browserConfig && {
    channel: "chromium",
    args: ["--lang=" + browserConfig.locale],
    env: {...process.env, LANG:browserConfig.systemLocale, LC_ALL:browserConfig.systemLocale,
      LANGUAGE:browserConfig.locale.replace("-", "_")},
  });
  const blocked = [];
  try {
    const ctx = await browser.newContext({viewport,deviceScaleFactor:1,locale:browserConfig?.locale || "fr-FR",
      serviceWorkers:"block",reducedMotion:"reduce"});
    // Base transmet son périmètre de lecture par POST. Le serveur exécute ce bilan en lecture seule.
    const allowedPosts = new Set(["/api/auth/activity","/api/auth/demo","/api/auth/login","/api/auth/logout",
      "/api/base/statistiques"]);
    await ctx.route("**/*",route=>{
      const req=route.request(), url=new URL(req.url());
      if (url.origin !== origin || (url.pathname.startsWith("/basemap/") && !url.pathname.endsWith(".json"))) return route.abort();
      if (!["GET","HEAD","OPTIONS"].includes(req.method()) && !(req.method()==="POST" && allowedPosts.has(url.pathname))) {
        blocked.push([req.method(),url.pathname]);
        return route.abort();
      }
      return route.continue();
    });
    if (standalone) await ctx.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { value: true });
      const match = window.matchMedia.bind(window);
      window.matchMedia = query => {
        const media = match(query);
        if (query === "(display-mode: standalone)")
          Object.defineProperty(media, "matches", { value: true });
        return media;
      };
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
      if (standalone) await page.waitForFunction(() =>
        AppHeader.isStandalone(window) && PwaGeolocation.isStandalone());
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
