const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {openCatalogue} = require("../scripts/form-snapshots/catalogue-storage.cjs");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGPk1hJmYGAAAAFuAEoczKG7AAAAAElFTkSuQmCC","base64");
const replacement = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGMU1RJmYGAAAAGqAFStCipRAAAAAElFTkSuQmCC","base64");
const generation = {revision:"b".repeat(40), date:"2026-12-29T10:00:00Z"};

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"gemapi-catalogue-test-"));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,"captures"));
  function image(name) {
    const file = "captures/" + name + ".png";
    fs.writeFileSync(path.join(root,file),png);
    return {file,width:2,height:1};
  }
  const witness = {id:"temoin",libelle:"Témoin"};
  const row = {key:"digues",cells:{
    "consultation:base":{preview:image("base"),full:image("base-integrale"),witness},
    "consultation:carte":{preview:image("carte"),witness},
  }};
  const other = {key:"ah",cells:{"consultation:base":{preview:image("ah"),witness}}};
  const manifest = {families:[row,other],errors:[]};
  const file = path.join(root,"catalogue.json");
  fs.writeFileSync(file,JSON.stringify(manifest));
  const baseline = structuredClone(manifest);
  const storage = openCatalogue(root,manifest,{family:"digues",mode:"consultation",interface:"base"});
  t.after(storage.close);
  return {root,file,row,other,witness,manifest,baseline,storage,
    read:image => fs.readFileSync(path.join(root,image.file))};
}

test("publie une seule intégrale et nettoie seulement après validation de l’index", t => {
  const {root,file,row,other,witness,baseline,storage,read} = fixture(t);
  const before = baseline.families[0].cells;
  const base = before["consultation:base"];
  storage.record(row,"consultation:base",{preview:png,full:replacement},{generation,witness});
  const current = row.cells["consultation:base"];
  assert.equal(current.preview,undefined);
  assert.deepEqual(current.generation,generation);
  storage.publish(() => {
    assert.deepEqual(read(base.full),png);
    assert.deepEqual(read(base.preview),png);
    assert.deepEqual(read(current.full),replacement);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)).families[0].cells["consultation:base"],current);
  });
  assert.equal(fs.existsSync(path.join(root,base.full.file)),false);
  assert.equal(fs.existsSync(path.join(root,base.preview.file)),false);
  assert.deepEqual(row.cells["consultation:carte"],before["consultation:carte"]);
  assert.deepEqual(other,baseline.families[1]);
  assert.deepEqual(read(before["consultation:carte"].preview),png);
  assert.deepEqual(read(other.cells["consultation:base"].preview),png);
});

test("une tentative invalide ou limitée à la vue écran conserve l’intégrale précédente", t => {
  const {row,baseline,storage,read} = fixture(t);
  assert.throws(() => storage.record(row,"consultation:base",{full:Buffer.from("invalide")},{}),/PNG/);
  storage.record(row,"consultation:base",{preview:replacement},{generation});
  storage.publish(() => {});
  assert.deepEqual(row,baseline.families[0]);
  assert.deepEqual(read(row.cells["consultation:base"].full),png);
});

test("si l’index ne passe pas la validation, la publication restaure le manifeste et les anciens PNG", t => {
  const {root,file,row,baseline,storage,read} = fixture(t);
  storage.record(row,"consultation:base",{full:replacement},{generation});
  const candidate = row.cells["consultation:base"].full;
  assert.throws(() => storage.publish(() => { throw Error("lien cassé"); }),/lien cassé/);
  storage.close();
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),baseline);
  assert.equal(fs.existsSync(path.join(root,candidate.file)),false);
  assert.deepEqual(read(baseline.families[0].cells["consultation:base"].full),png);
});

test("un retrait de configuration ou une modification hors sélection empêche tout nettoyage", t => {
  const {row,baseline,storage,read} = fixture(t);
  delete row.cells["consultation:base"];
  assert.throws(() => storage.publish(() => assert.fail()),/Couverture/);
  row.cells["consultation:base"] = baseline.families[0].cells["consultation:base"];
  row.cells["consultation:carte"].generation = generation;
  assert.throws(() => storage.publish(() => assert.fail()),/Couverture/);
  assert.deepEqual(read(row.cells["consultation:base"].full),png);
});

test("une vue écran remplace la précédente lorsqu’aucune intégrale n’est disponible", t => {
  const {root,other,baseline,witness,manifest,read} = fixture(t);
  const storage = openCatalogue(root,manifest,{family:"ah",mode:"consultation",interface:"base"});
  t.after(storage.close);
  const before = baseline.families[1].cells["consultation:base"].preview;
  storage.record(other,"consultation:base",{preview:replacement},{generation,witness});
  storage.publish(() => {});
  assert.deepEqual(read(other.cells["consultation:base"].preview),replacement);
  assert.equal(fs.existsSync(path.join(root,before.file)),false);
});
