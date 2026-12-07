const test=require("node:test");
const assert=require("node:assert/strict");
const {fromCatalog,viewAffected}=require("../frontend/js/base-detail-registry.js");

test("le catalogue 901 fournit les libellés, dépendances, parents de suivi et fiches",()=>{
  const catalog={tables:[{id:"structures_constitutives",fields:[{id:"nom",label:"Nom"}]}],
    roots:[{id:"structures_constitutives",group:"Patrimoine"}],observation_parents:{structures_constitutives:"structure_constitutive_id"},
    parents_with_children:["structures_constitutives"],dependances_fiche:{structures_constitutives:["observations"]}};
  const defs=fromCatalog([{famille:"structures_constitutives",titre:"Structures constitutives",fiche:"/fiches/"}],catalog);
  assert.deepEqual(Object.keys(defs),["structures_constitutives"]);
  const def=defs.structures_constitutives;
  assert.equal(def.group,"Patrimoine");
  assert.equal(def.fiche,"/fiches/");
  assert.deepEqual(def.labels,{nom:"Nom"});
  assert.equal(def.observationParent,"structure_constitutive_id");
  assert.equal(def.hasChildren,true);
  assert.deepEqual(def.dependencies,["observations"]);
});
test("une vue répond aux changements de ses colonnes, critères et exclusions",()=>{
  const catalog={dependances_vue:{digues:{digues:["digues"],prestations:["parties_physiques","prestations"],
    systemes:["digues","systemes"]}},dependances_fiche:{digues:["digues","cours_eau"]},
    dependances_selection:{digues:{systemes:["digues","systemes"]},prestations:{sites_terrestres:["cheminements"]}}};
  const select={root:"digues",fields:[{table:"prestations"}],criteria:{}};
  const affected=(family,excluded={})=>viewAffected(catalog,select,excluded,[family]);
  assert.equal(affected("digues"),true);
  assert.equal(affected("parties_physiques"),true);
  assert.equal(affected("structures_constitutives"),false);
  assert.equal(affected("systemes"),false);
  assert.equal(affected("systemes",{systemes:["uuid"]}),true);
  assert.equal(affected("cheminements",{sites_terrestres:["uuid"]}),true);
  assert.equal(affected("communes"),false);
  select.criteria.commune="12345";
  assert.equal(affected("communes"),true);
  assert.equal(affected("cours_eau"),true);
});
