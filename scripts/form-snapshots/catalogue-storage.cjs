const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function atomicWrite(target, value) {
  const temp = target + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, value, {flag:"wx"});
    fs.renameSync(temp,target);
  } finally {
    fs.rmSync(temp,{force:true});
  }
}

function configurations(manifest) {
  return new Map(manifest.families.flatMap(row => Object.entries(row.cells).map(([key, cell]) =>
    [row.key + ":" + key, cell])));
}

function outsideSelection({family, mode, interface: interfaceName}, config) {
  return Boolean((config.family && config.family !== family) || (config.mode && config.mode !== mode) ||
    (config.interface && config.interface !== interfaceName));
}

function imageFiles(cells) {
  return new Set([...cells.values()].flatMap(cell => [cell.full,cell.preview].filter(Boolean).map(image => image.file)));
}

function openCatalogue(root, manifest, config) {
  const directory = path.join(root,"captures");
  fs.mkdirSync(directory,{recursive:true});
  if (!fs.lstatSync(directory).isDirectory()) throw Error("Répertoire de captures indirect.");
  const baseline = configurations(structuredClone(manifest));
  const created = new Set();
  const file = path.join(root,"catalogue.json");
  let published = false;

  function record(row, key, {preview, full}, metadata) {
    // Une vue écran ne remplace jamais une intégrale existante.
    if (!full && row.cells[key]?.full) return;
    const buffer = full || preview;
    if (!Buffer.isBuffer(buffer) || buffer.length < 24 ||
        !buffer.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex")) ||
        buffer.toString("ascii",12,16) !== "IHDR")
      throw Error("La capture n’est pas un PNG valide.");
    const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20);
    if (!width || !height) throw Error("Capture sans dimensions.");
    const stem = [row.key,...key.split(":")].join("-");
    if (!/^[a-z0-9_-]+$/.test(stem)) throw Error("Identifiant de capture invalide.");
    const name = `captures/${stem}-${randomUUID()}${full ? "-integrale" : ""}.png`;
    atomicWrite(path.join(root,name),buffer);
    created.add(name);
    row.cells[key] = {...metadata, [full ? "full" : "preview"]:{file:name,width,height}};
  }

  function publish(renderIndex) {
    const current = configurations(manifest);
    for (const key of new Set([...baseline.keys(),...current.keys()])) {
      const [family,mode,interfaceName] = key.split(":");
      const untouched = outsideSelection({family,mode,interface:interfaceName},config);
      if ((baseline.has(key) && !current.has(key)) ||
          (untouched && JSON.stringify(current.get(key)) !== JSON.stringify(baseline.get(key))))
        throw Error(`Couverture du catalogue altérée : ${key}`);
    }
    const referenced = imageFiles(current);
    const obsolete = [...imageFiles(baseline)].filter(name => !referenced.has(name) &&
      fs.existsSync(path.resolve(root,name)));
    for (const name of [...referenced,...obsolete]) {
      const image = path.resolve(root,name);
      if (!image.startsWith(directory + path.sep) || path.extname(image) !== ".png" ||
          fs.realpathSync(image) !== image || !fs.lstatSync(image).isFile())
        throw Error(`Lien de capture invalide : ${name}`);
    }

    const previous = fs.existsSync(file) ? fs.readFileSync(file) : null;
    atomicWrite(file,JSON.stringify(manifest,null,2));
    try {
      renderIndex();
    } catch (error) {
      if (previous) atomicWrite(file,previous);
      else fs.rmSync(file);
      throw error;
    }
    published = true;
    for (const name of [...obsolete,...created]) {
      if (!referenced.has(name)) fs.rmSync(path.join(root,name),{force:true});
    }
  }

  function close() {
    if (!published) for (const name of created) fs.rmSync(path.join(root,name),{force:true});
  }

  return {record,publish,close};
}

module.exports = {openCatalogue,outsideSelection};
