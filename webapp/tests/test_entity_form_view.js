// FORM-CORE-2, niveau A : contrat d'extension fermé, aucune ressource mutable (~1 s).
// Le DOM réel et les interactions sont exercés par les E2E ciblés.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const View = require('../frontend/js/entity-form-view.js');
const descriptor = () => ({
  family: 'structures_constitutives',
  fields: {
    identification: [{name:'designation', label:'Désignation', kind:'text'}],
    classification: [{name:'type_structure_id', label:'Type de structure', kind:'select', required:true}],
    attachments: [{name:'partie_physique_id', label:'Partie physique', kind:'select'}],
  },
  geometry: {types:['LineString','Polygon'], required:true, editable:true},
});

test('les sections sont fermées et leur ordre est immuable', () => {
  assert.deepEqual(View.SECTIONS, ['identification', 'classification', 'characteristics', 'attachments', 'geometry', 'historical', 'technical', 'actions']);
  assert.ok(Object.isFrozen(View.SECTIONS));
  assert.equal(View.validate(descriptor()).family, 'structures_constitutives');
  for (const key of ['renderForm', 'html', 'header', 'tabs', 'className', 'style', 'order']) {
    assert.throws(() => View.validate({ ...descriptor(), [key]: () => {} }), TypeError);
    const invalid = descriptor(); invalid.fields.classification[0][key] = 'arbitrary';
    assert.throws(() => View.validate(invalid), TypeError);
  }
  const invalid = descriptor(); invalid.fields.custom = [];
  assert.throws(() => View.validate(invalid), TypeError);
  for (const key of ['title', 'label', 'newLabel', 'banner']) {
    assert.throws(() => View.validate({ ...descriptor(), [key]: 'Texte libre' }), TypeError);
  }
  const invalidMode = descriptor();
  invalidMode.geometry.modes = ['autre']; invalidMode.geometry.modeName = 'mode';
  assert.throws(() => View.validate(invalidMode), /Modes de localisation/);
});

test('les champs du pilote sont exhaustifs, typés et non duplicables', () => {
  const value = descriptor();
  assert.deepEqual(Object.values(value.fields).flat().map(field => field.name),
    ['designation', 'type_structure_id', 'partie_physique_id']);
  assert.equal(value.fields.attachments[0].multiple, undefined);
  assert.equal(value.fields.classification[0].required, true);
  value.fields.attachments.push(value.fields.identification[0]);
  assert.throws(() => View.validate(value), /dupliqué/);
});

test('une géométrie déclarative et les commandes spatiales ne peuvent pas composer deux sections concurrentes', () => {
  const value=descriptor();
  value.fields.geometry=[{name:'historical_geometry',label:'Géométrie conservée',kind:'output'}];
  assert.throws(()=>View.validate(value),/compositions géométriques concurrentes/);
  value.geometry=null;
  assert.equal(View.validate(value),value);
});

test('chaque famille active possède un libellé et admet la composition de ses champs', () => {
  for (const family of ['systemes','digues','cours_eau','ah','ah_sections','ah_ouvrage','ah_stockage',
    'milieux_naturels','structures_constitutives','parties_physiques','troncons_virtuels',
    'ouvrages_hydrauliques','ouvrages_particuliers','equipements_mesure','cheminements','vegetation','reseaux_equipements',
    'desordres','prestations','observations','photos']) {
    assert.ok(View.familyLabel(family));
    assert.equal(View.validate({family,fields:{}}).family,family);
  }
  assert.equal(View.familyLabel('troncons_virtuels'),'Tronçons');
  for(const family of ['troncons','mobilier','digues_reperes','zones_stockage'])
    assert.throws(() => View.validate({family,fields:{}}), /Identité/);
});

test('la composition refuse les doublons et les anciens contextes de repérage', () => {
  for(const [key,value] of [['actions',[{name:'save', label:'Sauver'}]],['children',['photos','photos']]])
    assert.throws(() => View.validate({...descriptor(),[key]:value}), /dupliqu/);
  assert.throws(() => View.validate({...descriptor(),context:'troncon-reperage'}), /Contexte/);
  const value = descriptor();
  value.geometry.typeName = 'geometry_type';
  assert.equal(View.validate(value),value);
  value.geometry.typeName = 'designation';
  assert.throws(() => View.validate(value),/dupliqué/);
});

test('Carte et Base chargent les formulaires actifs et leurs ressources de saisie hors ligne', () => {
  const worker = fs.readFileSync('webapp/frontend/service-worker.js', 'utf8');
  for(const [page, scripts] of [['map',['entity-form-view','map-editing','entity-geometry-draft']],
    ['data',['entity-form-view','base-editing']]]) {
    const html = fs.readFileSync('webapp/frontend/' + page + '.html', 'utf8');
    for(const script of scripts) {
      assert.ok(html.includes(' src="/static/js/' + script + '.js"'));
      assert.ok(worker.includes('"/static/js/' + script + '.js"'));
    }
    assert.ok(html.includes('/static/css/entity-forms.css'));
  }
});

test('les longueurs et bornes sont arrondies uniquement en lecture', () => {
  assert.equal(View.readMeasure('debut_m', 1234.56789), '1\u202f235\u00a0m');
  assert.equal(View.readMeasure('fin_m', 643.0359665187387), '643\u00a0m');
  assert.equal(View.readMeasure('longueur_m', 60.5), '61\u00a0m');
  assert.equal(View.readMeasure('quantite', 60.5), undefined);
  assert.equal(View.readNumber(643.0359665187387), '643,0359665187387');
});
