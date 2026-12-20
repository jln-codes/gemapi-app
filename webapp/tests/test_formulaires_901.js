const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const geometry = require("../frontend/js/entity-geometry-draft.js");

function app() {
  const listeners = new Map(), writes = [];
  const host = {window:{}, crypto:require("node:crypto"), Headers, AbortController, DOMException,
    addEventListener:(name, fn) => listeners.set(name, fn),
    fetch: async (url, options) => {
      writes.push({url, options});
      return {ok:true, json:async () => ({})};
    }};
  vm.runInNewContext(fs.readFileSync(require.resolve("../frontend/js/editing.js"), "utf8"), host);
  listeners.get("gemapi:session")({detail:{context:"recette"}});
  return {api:host.window.GemapiEditing, writes};
}

test("les choix de classement et les valeurs nulles, zéro et faux survivent à la saisie différentielle", () => {
  const {api} = app();
  const fields = [
    {name:"type_structure_id",reference:"types_structures",type:"text",label:"Type"},
    {name:"commentaire",type:"text",label:"Commentaire"},
    {name:"quantite",type:"numeric",label:"Quantité"},
    {name:"valid",type:"bool",label:"Validation"},
  ];
  const initial = new Map(fields.map((f,i) => [f.name,["HISTORIQUE","ancien","12","true"][i]]));
  const controls = new Map([...initial].map(([key,value]) => [key,{value}]));
  const patch = create => JSON.parse(JSON.stringify(api.changedFields(fields,controls,initial,create)));
  assert.deepEqual(patch(false),{});
  assert.equal(api.descriptor(fields[0],"HISTORIQUE").options.at(-1)[0],"HISTORIQUE");
  controls.get("commentaire").value = "";
  controls.get("quantite").value = "0";
  controls.get("valid").value = "false";
  assert.deepEqual(patch(false),{commentaire:null,quantite:"0",valid:false});
  assert.deepEqual(patch(true),{type_structure_id:"HISTORIQUE",quantite:"0",valid:false});
  controls.get("type_structure_id").value = "AUTRE";
  assert.equal(patch(false).type_structure_id,"AUTRE");
});

test("changer de famille de support efface uniquement le précédent rattachement", () => {
  const {api} = app();
  const fields = ["digue_id","partie_physique_id"].map(name => ({name,label:name,parent_unique:true}));
  const selector = api.parentSelector(fields,"prestations");
  assert.equal(selector.field.required,true);
  for (const family of ["equipements_mesure","ouvrages_particuliers","photos"])
    assert.equal(api.parentSelector(fields,family).field.required,true);
  assert.equal(api.parentSelector([{name:"cours_eau_id"}],"ah"),null);
  const controls = new Map(), callbacks = {};
  const family = {value:"", addEventListener:(name,fn) => {callbacks[name] = fn;}};
  controls.set(selector.field.name,family);
  for (const f of fields) controls.set(f.name,{value:f.name === "digue_id" ? "ancien" : "",closest:() => ({})});
  selector.bind(controls,false);
  assert.equal(family.value,"digue_id");
  assert.equal(controls.get("partie_physique_id").disabled,true);
  family.value = "partie_physique_id";
  callbacks.change();
  assert.equal(controls.get("digue_id").value,"");
  assert.equal(controls.get("partie_physique_id").required,true);
});

test("les mutations des familles 901 conservent les UUID, la révision et l'intention géométrique", async () => {
  const {api,writes} = app();
  for (const family of ["ah","ah_ouvrage","ah_stockage","ah_sections","parties_physiques",
    "structures_constitutives","ouvrages_particuliers","prestations","troncons_virtuels"]) {
    const path = "/api/" + family.replaceAll("_","-");
    api.capabilities.set(family,{path});
    await api.mutation(family,{id:"objet",revision:"revision-lue"},{});
    const {url,options} = writes.at(-1);
    assert.equal(url,path + "/objet");
    assert.equal(options.method,"PUT");
    assert.equal(options.headers.get("If-Match"),'"revision-lue"');
    assert.equal(options.headers.get("X-Gemapi-Context"),"recette");
    assert.deepEqual(JSON.parse(options.body),{champs:{},contexte:"bureau"});
    if (family === "troncons_virtuels") assert.ok(options.headers.get("Operation-Id"));
  }
  await api.mutation("prestations",null,{digue_id:"d"},{heriter_parent:true,creation_id:"p"});
  const create = writes.at(-1).options;
  assert.equal(create.method,"POST");
  assert.equal(create.headers.has("If-Match"),false);
  assert.deepEqual(JSON.parse(create.body),{champs:{digue_id:"d"},contexte:"bureau",heriter_parent:true,creation_id:"p"});
});

test("le dessin numérique conserve chaque sommet XY et exige une surface fermée", () => {
  assert.deepEqual(geometry.geometryFromVertexText("Point","0,0"),{type:"Point",coordinates:[0,0]});
  const vertices = [[0,0],[1.125,1.25],[2,1],[0,0]];
  const text = vertices.map(p => p.join(" ")).join("\n");
  assert.deepEqual(geometry.geometryFromVertexText("Polygon",text).coordinates,[vertices]);
  assert.deepEqual(geometry.geometryFromVertexText("LineString",text).coordinates,vertices);
  for(const [type,raw] of [["Point","1 2 3"],["Point","0"],["Point","0 0\n1 1"],
    ["LineString","181 5\n0 0"],["LineString","0 NaN\n5 5"],["Polygon","0 0\n1 1\n2 1"],
    ["Polygon","0 0\n1 1\n2 1\n3 1"],["MultiPoint","0 0"],["Point",""]])
    assert.throws(() => geometry.geometryFromVertexText(type,raw));
});

test("dates initiales locales au changement de jour, modification et effacement", () => {
  const {api} = app();
  const originalTZ = process.env.TZ;
  try {
    process.env.TZ = "America/Los_Angeles";
    const before = new Date("2026-12-20T07:59:59Z");
    const after = new Date("2026-12-20T08:00:00Z");
    assert.equal(api.localCivilDate(before),"2026-12-19");
    assert.equal(api.localCivilDate(after),"2026-12-20");
    process.env.TZ = "Pacific/Kiritimati";
    assert.equal(api.localCivilDate(new Date("2026-12-19T10:00:00Z")),"2026-12-20");
    const dateField = {name:"date_debut",type:"date",required:true};
    const today = "2026-12-20";
    for (const key of ["systemes","digues","ah","ah_ouvrage","ah_stockage","ah_sections",
      "milieux_naturels","parties_physiques","structures_constitutives","ouvrages_hydrauliques",
      "ouvrages_particuliers","reseaux_equipements","equipements_mesure","cheminements","vegetation","desordres"]) {
      assert.equal(api.initialFieldValue(key,dateField,null,today),today,key);
      assert.equal(api.initialFieldValue(key,dateField,{champs:{date_debut:"2024-01-01"}},today),"2024-01-01",key);
    }
    for (const key of ["prestations","troncons_virtuels","cours_eau","photos"])
      assert.equal(api.initialFieldValue(key,dateField,null,today),undefined,key);
    assert.equal(api.initialFieldValue("observations",{name:"date_observation",required:true},null,today),today);
    assert.equal(api.initialFieldValue("digues",{name:"date_fin",required:false},null,today),undefined);
    assert.equal(api.initialFieldValue("digues",dateField,null,undefined),undefined);
    const controls = new Map([["date_debut",{value:"2026-12-19"}]]);
    const snapshot = new Map([["date_debut","2026-12-19"]]);
    assert.equal(api.changedFields([dateField],controls,snapshot,true).date_debut,"2026-12-19");
    controls.get("date_debut").value = "";
    assert.equal(api.changedFields([dateField],controls,snapshot,false).date_debut,null);
    assert.equal(api.changedFields([dateField],controls,snapshot,true).date_debut,undefined);
  } finally {
    if (originalTZ === undefined) delete process.env.TZ;
    else process.env.TZ = originalTZ;
  }
});
