const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {execFileSync} = require("node:child_process");
const {isDeepStrictEqual} = require("node:util");
const {options,newDirectory,withDemo} = require("./session.cjs");
const {discover,applicable,openCell,viewportFor,provenance,modes,selectionOptions,settle} = require("./catalogue.cjs");
const {outsideSelection} = require("./catalogue-storage.cjs");
const config = require("./comparator.config.cjs");
const browserConfig = require("./catalogue.config.cjs");
const {extract} = require("./comparator/extract.cjs");
const {summarizeCoordinates} = require("./comparator/coordinates.cjs");

const template = path.join(__dirname,"comparator");
const shared = ["entity-graphics.css","entity-graphics.js"];
const resources = [...shared,"index.html","review.js","review.css","variants.js","variants.css","followup.js"];
const audits = path.resolve(__dirname,"../../audits");
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function lookupReference(catalogue, context, asset) {
  const {key,id,mode,interfaceName} = context;
  const row = catalogue?.manifest.families.find(entry=>entry.key===key);
  const cell = row?.cells[mode+":"+interfaceName];
  if ((!cell?.full && !cell?.preview) || (cell.witness?.id ?? null)!==(id ?? null)) return null;
  const {file} = cell.full || cell.preview;
  const target = path.resolve(catalogue.directory,file);
  if (!target.startsWith(catalogue.directory+path.sep) || fs.realpathSync(target)!==target ||
      !fs.lstatSync(target).isFile()) throw Error("Référence de capture invalide.");
  return asset(fs.readFileSync(target),"png");
}

function references(file) {
  if (!file) return null;
  const target = path.resolve(file);
  if (!target.startsWith(audits+path.sep) || fs.realpathSync(target)!==target || path.basename(target)!=="catalogue.json")
    throw Error("Choisir un catalogue.json local dans audits/.");
  return {directory:path.dirname(target),manifest:JSON.parse(fs.readFileSync(target,"utf8"))};
}

function selected(entry, opts) {
  if (opts["followup-witness"] && !opts["followup-witness"].includes(entry.family+":"+entry.id)) return false;
  const id = opts.witness || opts.parent?.split(":")[1];
  return !outsideSelection(entry,opts) && (!id || id===entry.id);
}

function preserveCells(previous, current, opts) {
  for (const [key,cell] of Object.entries(previous)) {
    if (!selected(cell,opts) && !isDeepStrictEqual(current[key],cell))
      throw Error("Configuration hors sélection modifiée : "+key);
  }
}

function assetsOf(value) {
  const found = new Set();
  function find(value) {
    if (typeof value==="string" && /^assets\/[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(value)) found.add(value);
    else if (value && typeof value==="object") Object.values(value).forEach(find);
  }
  find(value);
  return found;
}

function assetStore(directory) {
  const files = new Map();
  function asset(buffer, ext) {
    const name = "assets/"+createHash("sha256").update(buffer).digest("hex")+"."+ext;
    if (!files.has(name)) files.set(name,buffer);
    return name;
  }
  function materialize(value) {
    if (typeof value==="string" && /^data:image\/(?:jpeg|png|webp);base64,/.test(value)) {
      const [type,data] = value.split(",");
      return asset(Buffer.from(data,"base64"), type.slice(11,-7).replace("jpeg","jpg"));
    }
    if (Array.isArray(value)) return value.map(materialize);
    if (value && typeof value==="object") return Object.fromEntries(
      Object.entries(value).map(([key,part])=>[key,materialize(part)]));
    return value;
  }
  function writeAssets(manifest) {
    const folder = path.join(directory,"assets");
    fs.mkdirSync(folder,{recursive:true});
    if (fs.realpathSync(folder)!==folder) throw Error("Répertoire de ressources indirect.");
    const names = [...assetsOf(manifest)].sort();
    for (const name of names) {
      const file = path.join(directory,name);
      if (!fs.existsSync(file) && files.has(name)) fs.writeFileSync(file,files.get(name),{flag:"wx"});
      if (!fs.lstatSync(file).isFile() || createHash("sha256").update(fs.readFileSync(file)).digest("hex")!==path.basename(name).split(".")[0])
        throw Error("Ressource invalide : "+name);
    }
    return names;
  }
  return {asset,materialize,writeAssets};
}

function packageBundle(directory, assets) {
  for (const name of shared) {
    const source=path.join(__dirname,"../../webapp/frontend",path.extname(name).slice(1),name);
    fs.copyFileSync(source,path.join(directory,name));
  }
  const members = [...resources,"data.js",...assets];
  const temporary = path.join(directory,"comparateur.tmp.zip");
  try {
    execFileSync("python3",["-c",`
import json
import sys
from zipfile import ZipFile, ZIP_DEFLATED

members = json.load(sys.stdin)
with ZipFile("comparateur.tmp.zip", "w", ZIP_DEFLATED) as archive:
    for name in members:
        archive.write(name, name)
with ZipFile("comparateur.tmp.zip") as archive:
    if archive.namelist() != members or archive.testzip() is not None:
        raise RuntimeError("Archive de comparateur invalide")
`],{cwd:directory,input:JSON.stringify(members)});
    fs.renameSync(temporary,path.join(directory,"comparateur.zip"));
  } finally { fs.rmSync(temporary,{force:true}); }
}

async function generate(opts, manifest, storage) {
  const catalogue = references(opts.references);
  const chosen = Object.keys(config.interfaces).filter(name=>!opts.interface || name===opts.interface);
  const configured = opts.family || opts["all-families"] ? undefined : Object.keys(config.witnesses);
  const witnesses = {...config.witnesses};
  if (opts.witness) witnesses[opts.family] = opts.witness;
  // Conserver le même témoin découvert lors d’une actualisation sans UUID explicite.
  for (const cell of Object.values(manifest.cells)) if (cell.mode!=="creation" && cell.id && !witnesses[cell.family])
    witnesses[cell.family] = cell.id;
  const selection = {families:configured,witnesses,...opts};
  const discovered = {families:[]};
  const sources = [...(opts.mode ? [opts.mode] : modes)];
  for (const interfaceName of chosen) {
    const viewport = viewportFor(interfaceName,opts.viewport);
    await withDemo({...opts,viewport,standalone:interfaceName.startsWith("pwa-"),browserConfig}, async (page,blocked)=>{
      if (!discovered.families.length) {
        if (opts["followup-witness"]) {
          for (const target of opts["followup-witness"]) {
            const [family,witness] = target.split(":");
            const one = {families:[]};
            await discover(page,{...selection,families:undefined,family,witness},one);
            discovered.families.push(...one.families);
          }
        } else await discover(page,selection,discovered);
      }
      for (const row of discovered.families) for (const mode of sources) {
        const id = mode==="creation" ? row.parent?.id : row.witness?.id;
        const key = [row.key,id || "nouveau",mode,interfaceName].join(":");
        const context = {key:row.key,id,mode,interfaceName};
        const entry = {family:row.key,label:row.label,group:row.group,id:id ?? null,mode,interface:interfaceName};
        let attempted = false;
        try {
          const available = applicable(row,mode,interfaceName) && (mode==="creation" || id);
          const panel = available && await openCell(page,opts.origin,row,mode,interfaceName);
          if (!panel) {
            manifest.issues[key] = {...entry, message:"Parcours indisponible pour ce témoin et ce rôle."};
            continue;
          }
          attempted = true;
          let reference = lookupReference(catalogue,context,storage.asset) ?? manifest.cells[key]?.reference ?? null;
          if (!reference && manifest.profile==="followup") {
            await settle(page,panel,{deferredMedia:true});
            const screenshot = await page.screenshot({animations:"disabled"});
            reference = storage.asset(screenshot,"png");
            manifest.references ??= {};
            manifest.references[reference] = {width:viewport.width,height:viewport.height,
              generation:manifest.generation};
          }
          const source = storage.materialize(await extract(page,panel,{...context,profile:manifest.profile},storage.asset));
          delete manifest.issues[key];
          manifest.cells[key] = {...entry,source,reference,generation:manifest.generation};
          console.log(row.key,mode,interfaceName,source.actions.length+" commandes");
        } catch (error) {
          const message = error.message.split("Call log:")[0].trim();
          manifest.issues[key] = {...entry, error:true, message};
          console.error(row.key,mode,interfaceName,message);
        }
        if (attempted && blocked.length) throw Error("Mutation inattendue bloquée : "+JSON.stringify(blocked));
      }
    });
  }
}

async function main() {
  const args = options(true,{...selectionOptions,references:{type:"string"},"all-families":{type:"boolean"},
    "render-only":{type:"boolean"},"followup-witness":{type:"string",multiple:true}});
  const renderOnly = args["render-only"];
  if (renderOnly && (!args.output || args.family || args.mode || args.interface || args.witness || args.parent || args["all-families"]))
    throw Error("Le rendu seul reprend toutes les fiches du dossier --output.");
  if (!renderOnly && (process.env.GEMAPI_CATALOGUE_MONTAGNY!=="1" || args.hostname!=="127.0.0.1"))
    throw Error("Utiliser le lanceur Montagny jetable avec --comparator.");
  if (args.witness && (!args.family || !uuid.test(args.witness) || ["creation","all"].includes(args.mode)))
    throw Error("Choisir un UUID et une famille en consultation ou en édition.");
  if (args.mode && ![...modes,"all"].includes(args.mode)) throw Error("Mode inconnu.");
  if (args.interface && !Object.hasOwn(config.interfaces,args.interface)) throw Error("Interface inconnue.");
  if (args.mode==="all") delete args.mode;
  else args.mode ||= config.defaultMode;
  if (args["followup-witness"] && (renderOnly || args.mode!=="consultation" ||
      args["followup-witness"].some(value=>!uuid.test(value.split(":")[1]))))
    throw Error("Les témoins de suivi sont réservés à l’extraction en consultation.");
  const directory = newDirectory(args.output,renderOnly || args.update);
  const lock = path.join(directory,".comparateur.lock");
  fs.closeSync(fs.openSync(lock,"wx"));
  try {
    const file = path.join(directory,"data.js");
    if ((renderOnly || args.update) && !fs.lstatSync(file).isFile()) throw Error("Manifeste de comparateur indirect.");
    const previous = renderOnly || args.update ? JSON.parse(fs.readFileSync(file,"utf8").slice("const reviewData = ".length,-2))
      : {version:1, cells:{}, issues:{}};
    if (previous.version!==1) throw Error("Format de comparateur incompatible.");
    if (args.update && (previous.profile==="followup")!==Boolean(args["followup-witness"]))
      throw Error("Poursuivre la revue dans son profil d’origine.");
    const manifest = structuredClone(previous);
    if (args["followup-witness"]) manifest.profile = "followup";
    manifest.interfaces = config.interfaces;
    manifest.generation = provenance();
    const storage = assetStore(directory);
    if (!renderOnly) {
      manifest.issues = Object.fromEntries(Object.entries(previous.issues).filter(([,issue])=>!selected(issue,args)));
      await generate(args,manifest,storage);
      preserveCells(previous.cells,manifest.cells,args);
    }
    // Une ancienne capture ne reçoit une provenance que sur identité et octets identiques.
    const catalogue = references(args.references);
    if (catalogue) {
      manifest.references ??= {};
      for (const cell of Object.values(manifest.cells)) {
        const {family:key,id,mode,interface:interfaceName,reference} = cell;
        if (!reference || lookupReference(catalogue,{key,id,mode,interfaceName},storage.asset)!==reference) continue;
        const row = catalogue.manifest.families.find(entry=>entry.key===key).cells[mode+":"+interfaceName];
        const {file,width,height} = row.full || row.preview;
        manifest.references[reference] = {file,width,height,viewport:row.viewport,generation:row.generation};
      }
    }
    // Projection dérivée, distincte des extraits et de leur provenance Git.
    manifest.coordinateSummaries=Object.fromEntries(Object.entries(manifest.cells)
      .filter(([,cell])=>cell.mode==="consultation")
      .map(([key,cell])=>[key,summarizeCoordinates(cell.source.detail)]));
    const assets = storage.writeAssets(manifest);
    for (const name of resources.filter(file=>!shared.includes(file)))
      fs.copyFileSync(path.join(template,name),path.join(directory,name));
    const data = "const reviewData = "+JSON.stringify(manifest,null,2)+";\n";
    fs.writeFileSync(file+".tmp",data);
    fs.renameSync(file+".tmp",file);
    packageBundle(directory,assets);
    if (Object.values(manifest.issues).some(issue=>issue.error && selected(issue,args))) process.exitCode = 1;
  } finally {
    fs.rmSync(lock);
  }
}

module.exports = {assetsOf,packageBundle,preserveCells};
if (require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
