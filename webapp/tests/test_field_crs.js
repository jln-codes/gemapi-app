const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");

const controls = JSON.parse(readFileSync(require.resolve("../../tests/fixtures/metropolitan-crs-controls.json")));
const codes = [...new Set(controls.controls.map((c) => c.srid))];
const scope = { instance: "instance", generation: "generation", modele: "modele", version_modele: 909, proprietaire: "compte" };
const sandbox = { window: {}, navigator: { locks: {} },
  OfflineOperations: { coordinateReplay: (_, __, callback) => callback() } };
vm.runInNewContext(readFileSync(require.resolve("../frontend/js/field-operations.js"), "utf8"), sandbox);
const ops = sandbox.window.FieldOperations;

test("les dix SCR sont explicites, sans valeur présumée pour un dossier ancien", () => {
  for (const srid of codes) {
    ops.checkOwner({ ...scope, srid }, { ...scope, srid });
    assert.throws(() => ops.checkOwner(scope, { ...scope, srid }), /diffère/);
    assert.throws(() => ops.checkOwner({ ...scope, version_modele: 800, srid }, { ...scope, srid }), /diffère/);
    assert.throws(() => ops.checkOwner({ ...scope, version_modele: 908, srid }, { ...scope, srid }), /diffère/);
  }
});

test("un CRS différent bloque le replay avant la revendication, y compris pour les photos", async () => {
  for (const srid of codes) {
    const data = ops.initial({ ...scope, srid });
    data.operations.push({ status: "attente", media: { ref: "original" } });
    data.drafts.brouillon = { designation: "En cours" };
    const before = JSON.stringify(data);
    for (const other of codes.filter((v) => v !== srid)) {
      await assert.rejects(ops.synchronize({ read: () => data }, {
        context: () => "session",
        send: async (path) => {
          assert.equal(path, "/api/terrain/identite");
          return { ...scope, srid: other };
        },
      }), /diffère/);
      assert.equal(JSON.stringify(data), before);
    }
  }
});
