const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { options, newDirectory, withDemo } = require("./session.cjs");
const { pick } = require("./witness.cjs");
const { capturePanel } = require("./coverage.cjs");
const browserConfig = require("./catalogue.config.cjs");

const modes = ["creation", "consultation", "edition"];
const interfaces = ["base", "carte", "pwa-portrait", "pwa-paysage"];
const baseChildren = ["desordres", "troncons_virtuels", "prestations", "observations", "photos"];
const secondaryGroups = ["Éléments patrimoniaux", "Ouvrages et équipements"];

const firstRecord = async (read, family) =>
  (await read(`/api/consultation/recherche?archives=true&limite=1&famille=${family}`)).items[0] ?? null;

function viewportFor(interfaceName, viewport) {
  return browserConfig.viewports[interfaceName] || viewport;
}

function recordUrl(origin, route, family, id, child) {
  const url = new URL("/" + route, origin);
  url.search = new URLSearchParams({ entity:family, id, ...(child ? { create:child } : {}) });
  return url.href;
}

function captureDirectory(root) {
  const directory = path.join(root, "captures");
  if (!fs.existsSync(directory)) fs.mkdirSync(directory);
  if (!fs.lstatSync(directory).isDirectory()) throw Error("Répertoire de captures indirect.");
  return directory;
}

function atomicWrite(target, value) {
  const temp = target + "." + process.pid + ".tmp";
  fs.writeFileSync(temp, value, { flag:"wx" });
  try { fs.renameSync(temp, target); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

async function settle(page, panel) {
  const panelState = await panel.evaluateHandle(el => ({el, signature:null, since:0}));
  try {
    await page.waitForFunction(({state, quietMs}) => {
      const {el} = state;
      const visible = node => node.checkVisibility({visibilityProperty:true});
      const selects = [...el.querySelectorAll("select")];
      const labels = selects.flatMap(select => [...select.selectedOptions].map(option => option.textContent));
      const text = el.innerText;
      const photos = [...el.querySelectorAll("img")].filter(img => img.loading !== "lazy" && visible(img));
      if (!el.isConnected || document.fonts.status !== "loaded" ||
          el.getAttribute("aria-busy") === "true" || [...el.querySelectorAll('[aria-busy="true"]')].some(visible) ||
          /(^|\n)Chargement(?:…| de la photographie…)(\n|$)/.test(text) ||
          labels.includes("Chargement du libellé…") || photos.some(img => !img.complete)) {
        state.signature = null;
        return false;
      }
      const {x,y,width,height} = el.getBoundingClientRect();
      const signature = JSON.stringify([x,y,width,height,el.scrollHeight,text,labels,
        photos.map(img => [img.naturalWidth,img.naturalHeight])]);
      if (state.signature !== signature) {
        state.signature = signature;
        state.since = performance.now();
      }
      return performance.now() - state.since >= quietMs;
    }, {state:panelState, quietMs:browserConfig.quietMs}, {timeout:browserConfig.readyTimeout});
  } catch (error) {
    if (error.name === "TimeoutError") throw Error("Fiche non stabilisée avant la capture (libellés, médias ou dimensions).");
    throw error;
  } finally {
    await panelState.dispose();
  }
}

function provenance() {
  const git = (...args) => execFileSync("git",args,{cwd:path.resolve(__dirname,"../.."),encoding:"utf8"}).trim();
  return { revision:git("rev-parse","HEAD"), dirty:Boolean(git("status","--porcelain")),
    date:new Date().toISOString(), locale:browserConfig.locale };
}

async function discover(page, config, manifest) {
  const read = url => page.evaluate(url => GemapiEditing.send(url), url);
  const catalog = await read("/api/consultation/catalogue-carte");
  const baseCatalog = await read("/api/data/view-catalog");
  const caps = await read("/api/edition/capacites");
  const menu = await page.locator("[data-create-type]").evaluateAll(nodes =>
    Object.fromEntries(nodes.map(el => [el.dataset.createType, el.textContent.trim()])));
  const byKey = new Map(catalog.map(row => [row.famille, row.titre]));
  for (const [family, label] of Object.entries(menu)) if (!byKey.has(family)) byKey.set(family,label);
  const byGroup = new Map(baseCatalog.roots.map(row => [row.id, row.group]));
  const known = new Map(manifest.families.map(row => [row.key,row]));
  if (config.family && !byKey.has(config.family)) throw Error("Famille inconnue : " + config.family);

  for (const [key,label] of byKey) {
    if (config.family && key !== config.family) continue;
    const row = known.get(key) || { key, cells:{} };
    row.label = label;
    const group = byGroup.get(key);
    row.group = secondaryGroups.includes(group) ? "Patrimoines secondaires" : group || "Territoire";
    row.edition = Boolean(caps[key]?.edition);
    row.creationCarte = Object.hasOwn(menu,key);
    if ((!config.mode || config.mode !== "creation") && !row.witness) {
      if (row.edition) await pick(read,key,row, object => key !== "photos" ||
        caps.photos.parents_par_operation.UPDATE.includes(object.champs.prestation_id ? "prestations" : "observations"));
      row.witness = row.sample ? { id:row.sample.id, libelle:row.sample.libelle } : await firstRecord(read,key);
      delete row.sample;
    }
    if ((!config.mode || config.mode === "creation") && !row.parent &&
        baseChildren.includes(key) && caps[key]?.creation) {
      const parents = [...new Set(Object.values(caps[key].rattachements || {}))];
      const preferred = key === "observations" ? "desordres" : key === "photos" ? "observations" : "digues";
      const ordered = [...parents.filter(parent => parent === preferred), ...parents.filter(parent => parent !== preferred)];
      for (const parent of ordered) {
        if (key === "photos" && !caps[key].parents?.includes(parent)) continue;
        const witness = await firstRecord(read,parent);
        if (witness) {
          row.parent = { family:parent, id:witness.id, libelle:witness.libelle };
          break;
        }
      }
    }
    known.set(key,row);
  }
  manifest.families = [...known.values()];
}

async function openMapCreation(page, origin, row) {
  if (row.parent) {
    await page.goto(recordUrl(origin,"carte",row.parent.family,row.parent.id,row.key));
  } else {
    await page.goto(origin+"/carte");
    const toggle = page.locator("#toggle-create-menu");
    await toggle.click();
    const entry = page.locator(`[data-create-type="${row.key}"]`);
    const group = page.locator("#create-menu-list > details").filter({ has:entry });
    await group.locator("summary").click();
    await entry.click();
  }
}

async function openBaseCreation(page, origin, row) {
  await page.goto(recordUrl(origin,"base",row.parent.family,row.parent.id));
  const detail = page.locator("#data-entity-detail");
  if (row.key === "observations" || row.key === "photos") {
    const name = row.key === "observations" ? "Ajouter une observation" : "Ajouter une photographie";
    await detail.getByRole("button",{ name, exact:true }).first().click();
  } else {
    const context = detail.locator("[data-section=create-children]");
    await context.locator("summary").click();
    const label = await page.evaluate(key => EntityFormView.familyLabel(key),row.key);
    await context.getByRole("button",{ name:label, exact:true }).first().click();
  }
}

async function openCell(page, origin, row, mode, interfaceName) {
  const base = interfaceName === "base";
  if (mode === "creation") {
    if (base) await openBaseCreation(page,origin,row);
    else await openMapCreation(page,origin,row);
  } else {
    await page.goto(recordUrl(origin,base ? "base" : "carte",row.key,row.witness.id));
    const detail = page.locator(base ? "#data-entity-detail[aria-busy=false]" : "#map-read-detail");
    await detail.waitFor();
    if (mode === "consultation") return detail;
    const edit = detail.getByRole("button",{ name:"Modifier",exact:true });
    if (!await edit.isVisible()) return null;
    await edit.click();
  }
  const editor = page.locator(base ? "#base-edit .entity-form, #base-edit.entity-form" : "#terrain-edition .entity-form, #terrain-edition.entity-form");
  await editor.locator("[data-entity-form]").waitFor();
  return editor;
}

function applicable(row, mode, interfaceName) {
  if (mode === "creation") return interfaceName === "base"
    ? baseChildren.includes(row.key) && Boolean(row.parent)
    : row.creationCarte || Boolean(row.parent);
  return mode !== "edition" || row.edition;
}

async function generate(config, manifest, directory, save) {
  for (const interfaceName of interfaces.filter(name => !config.interface || name === config.interface)) {
    const viewport = viewportFor(interfaceName,config.viewport);
    await withDemo({...config, viewport, standalone:interfaceName.startsWith("pwa-"), browserConfig},async (page, blocked) => {
      if (interfaceName === (config.interface || interfaces[0])) {
        await discover(page,config,manifest);
        save();
      }
      for (const row of manifest.families.filter(row => !config.family || row.key === config.family)) {
        for (const mode of modes.filter(mode => !config.mode || mode === config.mode)) {
          const key = mode + ":" + interfaceName;
          if (!applicable(row,mode,interfaceName)) {
            delete row.cells[key];
            continue;
          }
          if (mode !== "creation" && !row.witness) {
            manifest.notes.push({ family:row.key, mode, interface:interfaceName, message:"Aucun objet témoin visible." });
            continue;
          }
          try {
            const panel = await openCell(page,config.origin,row,mode,interfaceName);
            if (!panel) {
              delete row.cells[key];
              continue;
            }
            await settle(page,panel);
            const {preview,full} = await capturePanel(page,panel);
            function image(buffer,suffix) {
              const name = `${row.key}-${mode}-${interfaceName}${suffix}.png`;
              atomicWrite(path.join(directory,name),buffer);
              return {file:"captures/"+name, width:buffer.readUInt32BE(16), height:buffer.readUInt32BE(20)};
            }
            const previousFull = row.cells[key]?.full;
            row.cells[key] = {preview:image(preview,""), ...(full ? {full:image(full,"-integrale")} : {}), viewport,
              generation:manifest.generation,
              witness:mode === "creation" ? row.parent || null : row.witness};
            if (previousFull && !full) {
              fs.rmSync(path.join(directory,`${row.key}-${mode}-${interfaceName}-integrale.png`), {force:true});
            }
          } catch (error) {
            manifest.errors.push({family:row.key, mode, interface:interfaceName, message:error.message.split("Call log:")[0].trim()});
          }
          save();
          console.log(row.key, mode, interfaceName);
        }
      }
      manifest.blocked.push(...blocked);
    });
  }
}

async function main() {
  const config = options(true);
  if (!["127.0.0.1","localhost","[::1]"].includes(config.hostname)) throw Error("Utiliser une démonstration fictive sur boucle locale.");
  if (config.mode && !modes.includes(config.mode)) throw Error("Mode inconnu : " + config.mode);
  if (config.interface && !interfaces.includes(config.interface)) throw Error("Interface inconnue : " + config.interface);
  const root = newDirectory(config.output,config.update);
  const file = path.join(root,"catalogue.json");
  if (config.update && !fs.lstatSync(file).isFile()) throw Error("Manifeste de campagne indirect.");
  const manifest = config.update ? JSON.parse(fs.readFileSync(file,"utf-8"))
    : {version:1, origin:config.origin, families:[]};
  if (manifest.version !== 1 ||
      (manifest.origin !== config.origin && process.env.GEMAPI_CATALOGUE_MONTAGNY !== "1"))
    throw Error("La campagne ne correspond pas à cette origine.");
  const outsideSelection = row => (config.family && row.family !== config.family) ||
    (config.mode && row.mode !== config.mode) || (config.interface && row.interface !== config.interface);
  const generation = provenance();
  Object.assign(manifest,{ origin:config.origin, generation, updated:generation.date,
    errors:(manifest.errors || []).filter(outsideSelection),
    notes:(manifest.notes || []).filter(outsideSelection), blocked:[] });
  const save = () => atomicWrite(file,JSON.stringify(manifest,null,2));
  await generate(config,manifest,captureDirectory(root),save);
  save();
  const result = spawnSync("python3",[path.join(__dirname,"indexer.py"), root, "--catalogue"],{stdio:"inherit"});
  if (result.status !== 0 || manifest.errors.some(error => !outsideSelection(error)) || manifest.blocked.length)
    throw Error("Catalogue partiel. Consulter catalogue.json et index.html.");
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
