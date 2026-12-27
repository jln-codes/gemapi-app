"""Actions de rapports PDF Désordre : module partagé et branchements UI.

Les scénarios JavaScript s'exécutent sous Node avec un DOM et un transport
factices : aucun réseau, aucun serveur. Les contrôles Python vérifient les
points d'intégration (pages, service worker, câblage Carte/Base).
"""

import json
from pathlib import Path
import shutil
import subprocess
import unittest


FRONTEND_DIRECTORY = Path(__file__).resolve().parents[1] / "frontend"
MODULE = FRONTEND_DIRECTORY / "js" / "disorder-reports.js"

HARNESS = r'''
const Reports = require(__MODULE__);
function response(options) {
  const settings = options || {};
  const headers = settings.headers || {};
  return {
    ok: settings.ok !== false,
    status: settings.status || 200,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? headers[name] ?? null },
    json: async () => {
      if (settings.json === undefined) throw new Error("réponse sans JSON");
      return settings.json;
    },
    blob: async () => ({ size: 8 }),
  };
}
const downloads = [], calls = [], status = {};
globalThis.document = {
  body:{append() {}},
  createElement:()=>({click(){downloads.push(this.download);}, remove(){}}),
};
globalThis.URL = {createObjectURL:()=>"blob:test", revokeObjectURL(){}};
let current = true;
async function generate(transport, filters={digues:["d1"],etat:[]}) {
  await Reports.generateDisorderReport({
    filters, status, isCurrent:()=>current,
    request:async(path, options={})=>{
      calls.push([path,options.method || "GET",options.body && JSON.parse(options.body)]);
      return transport(calls.length);
    },
  });
  process.stdout.write(JSON.stringify({calls, downloads, message:status.textContent}));
}
(async () => {
__SCENARIO__
})().catch((error) => { console.error(error); process.exit(1); });
'''


def run_scenario(scenario: str):
    node = shutil.which("node")
    if node is None:
        raise unittest.SkipTest("Node.js indisponible")
    program = HARNESS.replace("__MODULE__", json.dumps(str(MODULE))).replace(
        "__SCENARIO__", scenario
    )
    return json.loads(subprocess.check_output([node, "-e", program], text=True))


class DisorderReportsModuleTest(unittest.TestCase):
    def test_download_name_prefers_the_utf8_filename(self):
        result = run_scenario(r'''
const encoded = Reports.downloadName({ headers: { get: () => "attachment; filename=\"desordre_X_Y.pdf\"; filename*=UTF-8''desordre_Tron%C3%A7on_%C3%89rosion.pdf" } });
const plain = Reports.downloadName({ headers: { get: () => "attachment; filename=digue.gpkg" } });
const fallback = Reports.downloadName({ headers: { get: () => "" } }, "catalogue-desordres.pdf");
process.stdout.write(JSON.stringify({ encoded, plain, fallback }));''')
        self.assertEqual(result["encoded"], "desordre_Tronçon_Érosion.pdf")
        self.assertEqual(result["plain"], "digue.gpkg")
        self.assertEqual(result["fallback"], "catalogue-desordres.pdf")

    def test_catalogue_uses_count_revision_and_authenticated_task(self):
        result = run_scenario("""
await generate(i=>[
  response({json:{effectif:2,revision:"rev"}}),
  response({json:{id:"t1",etat:"encours"}}),
  response({json:{etat:"termine"}}),
  response({headers:{"Content-Disposition":"attachment; filename=catalogue-desordres.pdf"}}),
][i-1]);""")
        root = "/api/base/rapports-desordres"
        filters = {"digues":["d1"], "etat":[]}
        self.assertEqual(result["calls"], [
            [root+"/compter","POST",{"filtres":filters}],
            [root+"/taches","POST",{"filtres":filters,"revision":"rev","type":"fiches","fond":"epure"}],
            [root+"/taches/t1","GET",None],
            [root+"/taches/t1/pdf","GET",None],
        ])
        self.assertEqual(result["downloads"], ["catalogue-desordres.pdf"])

    def test_session_change_during_download(self):
        result = run_scenario("""
await generate(i=>[
  response({json:{effectif:1,revision:"rev"}}),
  response({json:{id:"t1",etat:"termine"}}),
  {...response(),blob:async()=>{current=false;return {};}},
][i-1],{objet:["d1"],etat:[]});""")
        self.assertEqual(len(result["calls"]), 3)
        self.assertEqual(result["downloads"], [])

    def test_offline_empty_refused_and_network_failure(self):
        for scenario, calls, text in (
            ("globalThis.FieldTerrain={local:true};await generate();",0,"nécessite le serveur"),
            ("await generate(()=>response({json:{effectif:0}}));",1,"Aucun désordre"),
            ("await generate(()=>response({ok:false,status:403,json:{detail:'Refusé'}}));",1,"Refusé"),
            ("await generate(()=>{throw new TypeError();});",1,"injoignable"),
        ):
            with self.subTest(scenario=scenario):
                result = run_scenario(scenario)
                self.assertEqual(len(result["calls"]), calls)
                self.assertIn(text, result["message"])
                self.assertEqual(result["downloads"], [])

    def test_contextes_admissibles_du_constructeur_et_des_pdf_directs(self):
        result = run_scenario("""
const contexts = Object.fromEntries(["digues","vegetation","desordres","prestations","troncons_virtuels","photos"]
  .map(key=>[key,Reports.reportContext(key,"id","Objet")]));
process.stdout.write(JSON.stringify(contexts));""")
        self.assertEqual(result["digues"]["target"]["key"], "digues")
        self.assertEqual(result["vegetation"]["family"], "desordres")
        self.assertEqual(result["desordres"]["target"]["key"], "objet")
        self.assertEqual(result["prestations"]["target"]["key"], "objet")
        self.assertEqual(result["troncons_virtuels"]["family"], "prestations")
        self.assertIsNone(result["photos"])

    def test_module_is_loaded_on_both_pages_and_precached(self):
        script = "/static/js/disorder-reports.js"
        for page in ("map.html", "data.html"):
            self.assertEqual((FRONTEND_DIRECTORY / page).read_text().count(f'<script src="{script}"'), 1)
        self.assertIn(f'"{script}"', (FRONTEND_DIRECTORY / "service-worker.js").read_text())
