"""GeoPackages fictifs et recettes HTTP/SQL 907 sous droits individuels."""

from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
import unittest
from uuid import uuid4
from zipfile import ZipFile

from osgeo import ogr, osr

from gemapi_webapp.sig_import import STAGES, TERRITORIES
from test_map_consultation import DisposableDemo

API = "/api/import-sig"


def gpkg(path, layers, crs=4326):
    source = ogr.GetDriverByName("GPKG").CreateDataSource(str(path))
    srs = osr.SpatialReference()
    if crs:
        srs.ImportFromEPSG(crs)
    srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    for name, kind, rows in layers:
        layer = source.CreateLayer(name,srs if crs and kind!=ogr.wkbNone else None,kind)
        fields = sorted({key for row, _ in rows for key in row})
        for column in fields:
            layer.CreateField(ogr.FieldDefn(column,ogr.OFTString))
        for values, wkt in rows:
            feature = ogr.Feature(layer.GetLayerDefn())
            for key, value in values.items():
                if value is not None:
                    feature.SetField(key,str(value))
            if wkt:
                feature.SetGeometry(ogr.CreateGeometryFromWkt(wkt))
            assert layer.CreateFeature(feature) == 0
    source = None
    return path.read_bytes()


POINT = "POINT(4.83 45.74)"
LINE = "LINESTRING(4.83 45.74,4.84 45.74)"
POLYGON = "POLYGON((4.83 45.74,4.84 45.74,4.84 45.75,4.83 45.75,4.83 45.74))"


class ImportSig(DisposableDemo, unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory(prefix="gemapi-temoins-sig-")
        self.addCleanup(self.temp.cleanup)

    def upload(self,client,layers,crs=4326,expected=200,payload=None):
        if payload is None:
            layers = [(name, kind, [({"date_debut":"2024-01-01", **values}, wkt)
                                     for values,wkt in rows]) for name,kind,rows in layers]
        data = payload if payload is not None else gpkg(Path(self.temp.name)/(str(uuid4())+".gpkg"),layers,crs)
        response = client.post(API+"/source",params={"fichier":"temoin.gpkg"},content=data)
        self.assertEqual(response.status_code,expected,response.text[:500])
        return response.json()

    def preview(self,client,source_id,family,fields,layer="objets",expected=200, map_date=True):
        if map_date and family in {"systemes","digues","ah","ah_ouvrage","ah_stockage","ah_sections",
            "milieux_naturels","parties_physiques","structures_constitutives","ouvrages_hydrauliques",
            "ouvrages_particuliers","reseaux_equipements","equipements_mesure","cheminements","vegetation"}:
            fields = {"date_debut":{"colonne":"date_debut"},**fields}
        response = client.post(API+f"/source/{source_id}/prevalider",
                               json={"famille":family,"couche":layer,"champs":fields})
        self.assertEqual(response.status_code,expected,response.text[:600])
        return response.json()

    def confirm(self,client,preview,expected=200):
        operation=preview["operation"]
        response=client.post(API+f"/operations/{operation}/confirmer")
        self.assertEqual(response.status_code,expected,response.text[:600])
        return response.json()

    def test_toutes_les_familles_et_filiation(self):
        parents = {}
        with self.login("patrimoine") as client:
            targets=client.get(API+"/cibles").json()["familles"]
            self.assertEqual([item["famille"] for item in targets],[key for stage in STAGES for key in stage])
            for target in targets:
                key=target["famille"]
                with self.subTest(key=key):
                    fields=client.get(API+"/cibles/"+key).json()
                    self.assertNotIn("valid", {f["name"] for f in fields["champs"]})
                    if key == "troncons_virtuels":
                        self.assertTrue({"date_debut", "date_fin"}.isdisjoint(f["name"] for f in fields["champs"]))
                    values = {}
                    for field in fields["champs"]:
                        name=field["name"]
                        if name=="id":
                            values[name]=str(uuid4())
                        elif name in {"designation","nom","source"}:
                            values[name]="Témoin "+key
                        elif name=="insee":
                            values[name]="00001"
                        elif name=="date_debut":
                            values[name]="2024-01-01"
                        elif name=="debut_m":
                            values[name]=0
                        elif field.get("reference") and name!="cours_eau_id":
                            reference=field["reference"]
                            if reference in parents and name in {"digue_id","systeme_endiguement_id","ah_id"}:
                                values[name]=parents[reference]
                            elif field["required"] and "default" not in field:
                                values[name]=self.admin.execute(f"SELECT id FROM {reference} ORDER BY id LIMIT 1").fetchone()[0]
                        elif field["required"] and "default" not in field:
                            values[name]="Témoin" if field["type"]=="text" else 1
                    mapping = {name:{"colonne":name} for name in values}
                    types=fields["types"]
                    if not fields["geometrie"]:
                        kind,wkt=ogr.wkbNone,None
                    elif "LineString" in types or "MultiLineString" in types:
                        kind,wkt=ogr.wkbLineString,LINE
                    elif "Point" in types:
                        kind,wkt=ogr.wkbPoint,POINT
                    else:
                        kind,wkt=ogr.wkbPolygon,POLYGON
                    before=self.admin.execute(f"SELECT count(*) FROM {key}").fetchone()[0]
                    file=self.upload(client,[("objets",kind,[(values,wkt)]),("autre",ogr.wkbNone,[({"nom":"Ignoré"},None)])])
                    self.assertEqual({layer["nom"] for layer in file["couches"]},{"objets","autre"})
                    if key == "troncons_virtuels":
                        self.preview(client,file["source"],key,{**mapping,"date_debut":{"colonne":"date_debut"}},expected=422)
                    prepared=self.preview(client,file["source"],key,mapping)
                    self.assertEqual(prepared["admissibles"],1,prepared)
                    self.assertEqual(self.admin.execute(f"SELECT count(*) FROM {key}").fetchone()[0],before)
                    receipt=self.confirm(client,prepared)
                    self.assertEqual(receipt["effectif"],1)
                    self.assertEqual(self.confirm(client,prepared),receipt)
                    self.assertEqual(client.get(API+"/operations/"+prepared["operation"]).json(),receipt)
                    identifier=receipt["identites"][0]
                    parents[key]=identifier
                    actual=self.admin.execute(f"SELECT cree_par,modifie_par FROM {key} WHERE id=%s",(identifier,)).fetchone()
                    self.assertEqual(actual,(None if key in TERRITORIES and key!="communes" else "patrimoine","patrimoine"))
                    if fields["geometrie"]:
                        self.assertEqual(self.admin.execute(f"SELECT ST_SRID({fields['geometrie']}) FROM {key} WHERE id=%s",
                                                            (identifier,)).fetchone()[0],2154)
                    if key in {"systemes", "ah_sections", "reseaux_equipements", "equipements_mesure"}:
                        self.assertFalse(self.admin.execute(f"SELECT valid FROM {key} WHERE id=%s",
                                                            (identifier,)).fetchone()[0])
                    if key == "parties_physiques":
                        self.assertNotIn("cote_id",mapping)
                        self.assertEqual(self.admin.execute("SELECT cote_id FROM parties_physiques WHERE id=%s",
                                                            (identifier,)).fetchone()[0],"RefCote:99")
                    self.assertEqual(self.admin.execute("SELECT importe_par,famille FROM web_imports WHERE operation=%s",
                                                        (prepared["operation"],)).fetchone(),("patrimoine",key))

    def test_rejets_obsolescence_et_contrainte_de_troncon(self):
        with self.login("lecture") as reader:
            self.upload(reader,[],expected=403,payload=b"verification")
        with self.login("patrimoine") as client:
            self.upload(client,[],expected=422,payload=b"SQLite sans GeoPackage")
            key="systemes"
            title="Même libellé à résoudre"
            uuid_a=uuid4()
            other, unique = uuid4(), uuid4()
            self.admin.execute("INSERT INTO systemes(date_debut,id,designation) VALUES ('2024-01-01',%s,%s),('2024-01-01',%s,%s),('2024-01-01',%s,%s)",
                               (uuid_a,title,other,title,unique,"Rattachement par libellé exact"))
            file=self.upload(client,[("objets",ogr.wkbLineString,[({
                "nom":"Témoin","cible":title,"parent_absent":uuid4(),"parent_valide":uuid_a,
                "parent_libelle":"Rattachement par libellé exact","parent_inconnu":None,
            },LINE)])])
            fields={"designation":{"colonne":"nom"},"systeme_endiguement_id":{"colonne":"cible","par_libelle":True}}
            result=self.preview(client,file["source"],"digues",fields)
            self.assertIn("ambiguë",str(result["erreurs"]))
            self.preview(client,file["source"],"digues",{"cree_par":{"colonne":"nom"}},expected=422)
            for invalid in ({"constante":"Témoin"},{"constante":None},{"colonne":None},{},{"colonne":"absente"}):
                with self.subTest(mapping=invalid):
                    self.preview(client,file["source"],"digues",{"designation":invalid},expected=422)
            fields["systeme_endiguement_id"]={"colonne":"parent_absent"}
            result = self.preview(client,file["source"],"digues",fields)
            self.assertEqual(result["nombre_erreurs"],1)
            self.assertEqual(result["erreurs"],[
                {"ligne":1,"champ":"Systèmes d’endiguement","message":"Référence absente."},
            ])
            fields["systeme_endiguement_id"]={"colonne":"parent_inconnu"}
            result = self.preview(client,file["source"],"digues",fields)
            self.assertEqual(result["erreurs"],[
                {"ligne":1,"champ":"Systèmes d’endiguement","message":"Valeur obligatoire."},
            ])
            fields["systeme_endiguement_id"]={"colonne":"parent_libelle","par_libelle":True}
            result = self.preview(client,file["source"],"digues",fields)
            self.assertIn(str(unique),result["apercu"]["lignes"][0]["valeurs"])
            fields["systeme_endiguement_id"]={"colonne":"parent_valide"}
            prepared=self.preview(client,file["source"],"digues",fields)
            self.admin.execute("UPDATE systemes SET commentaire='modification concurrente' WHERE id=%s",(uuid_a,))
            self.confirm(client,prepared,409)
            self.assertFalse(self.admin.execute("SELECT EXISTS(SELECT FROM web_imports WHERE operation=%s)",
                                                (prepared["operation"],)).fetchone()[0])
            result = self.preview(client,file["source"],"milieux_naturels",{"designation":{"colonne":"nom"}})
            self.assertIn("Type géométrique incompatible",str(result["erreurs"]))
            good=self.preview(client,file["source"],"digues",fields)
            digue=self.confirm(client,good)["identites"][0]
            section = self.admin.execute("SELECT id FROM ah_sections LIMIT 1").fetchone()[0]
            ref = self.admin.execute("SELECT id FROM types_partie_physique LIMIT 1").fetchone()[0]
            file=self.upload(client,[("objets",ogr.wkbLineString,[({
                "nom":"Témoin","type":ref,"digue":digue,"section":section,
            },LINE)])])
            parents = {"designation":{"colonne":"nom"},"type_partie_id":{"colonne":"type"}}
            rejected = self.preview(client,file["source"],"parties_physiques",parents)
            self.assertIn("Contrainte métier",str(rejected["erreurs"]))
            parents.update(digue_id={"colonne":"digue"},ah_section_id={"colonne":"section"})
            rejected = self.preview(client,file["source"],"parties_physiques",parents)
            self.assertIn("Contrainte métier",str(rejected["erreurs"]))
            file=self.upload(client,[("objets",ogr.wkbNone,[({"digue":digue,"debut":"999999"},None)])])
            result=self.preview(client,file["source"],"troncons_virtuels",{
                "digue_id":{"colonne":"digue"},"debut_m":{"colonne":"debut"}})
            self.assertIn("dépasse",str(result["erreurs"]))

    def test_collision_et_rollback_transactionnel(self):
        with self.login("patrimoine") as client:
            occupied = self.admin.execute("SELECT id FROM systemes LIMIT 1").fetchone()[0]
            fields = {"id":{"colonne":"uid"},"designation":{"colonne":"nom"}}
            file = self.upload(client,[("objets",ogr.wkbNone,[({"uid":occupied,"nom":"Déjà présent"},None)])])
            self.assertIn("déjà présent",str(self.preview(client,file["source"],"systemes",fields)["erreurs"]))
            ids = [str(uuid4()),str(uuid4())]
            file = self.upload(client,[("objets",ogr.wkbNone,[
                ({"uid":ids[0],"nom":"À valider"},None),({"uid":ids[1],"nom":"À refuser"},None)
            ])])
            prepared = self.preview(client,file["source"],"systemes",fields)
            self.admin.execute("ALTER TABLE systemes ADD CONSTRAINT temoin_import CHECK (designation <> 'À refuser') NOT VALID")
            self.addCleanup(self.admin.execute,"ALTER TABLE systemes DROP CONSTRAINT temoin_import")
            self.confirm(client,prepared,422)
            self.assertEqual(self.admin.execute("SELECT count(*) FROM systemes WHERE id=ANY(%s::uuid[])",
                                                (ids,)).fetchone()[0],0)
            self.assertFalse(self.admin.execute("SELECT EXISTS(SELECT FROM web_imports WHERE operation=%s)",
                                                (prepared["operation"],)).fetchone()[0])

    def test_defaut_null_et_texte_vide(self):
        with self.login("patrimoine") as client:
            file = self.upload(client,[("objets",ogr.wkbNone,[
                ({"nom":"Avec texte vide","detail":""},None),({"nom":"Avec texte inconnu","detail":None},None),
            ])])
            prepared = self.preview(client,file["source"],"systemes",{
                "designation":{"colonne":"nom"},"commentaire":{"colonne":"detail"},
            })
            self.assertEqual(prepared["admissibles"],2,prepared)
            self.assertEqual(prepared["avertissements"],[])
            self.assertEqual(prepared["apercu"]["lignes"],[
                {"ligne":1,"valeurs":["Avec texte vide","2024-01-01",""]},
                {"ligne":2,"valeurs":["Avec texte inconnu","2024-01-01",None]},
            ])
            ids = self.confirm(client,prepared)["identites"]
            actual = self.admin.execute("SELECT distinct commentaire,version FROM systemes WHERE id=ANY(%s::uuid[])",
                                        (ids,)).fetchall()
            self.assertEqual(set(actual),{("",1),(None,1)})

    def test_bilan_compte_toutes_les_erreurs(self):
        with self.login("patrimoine") as client:
            file = self.upload(client,[("objets",ogr.wkbNone,[({"uid":"invalide","nom":"Témoin"},None)]*105)])
            result = self.preview(client,file["source"],"systemes",{
                "id":{"colonne":"uid"},"designation":{"colonne":"nom"},
            })
            self.assertEqual((result["entites"],result["admissibles"],result["nombre_erreurs"]),(105,0,105))
            self.assertEqual(len(result["erreurs"]),100)
            self.assertEqual(result["erreurs"][-1],{
                "ligne":100,"champ":"UUID source","message":"Valeur invalide pour le champ.",
            })
            self.assertNotIn("operation",result)

    def test_zip_territorial_et_geometries_rejetees(self):
        root = Path(self.temp.name)
        srs = osr.SpatialReference()
        srs.ImportFromEPSG(4326)
        source = ogr.GetDriverByName("ESRI Shapefile").CreateDataSource(str(root / "contour.shp"))
        layer = source.CreateLayer("contour",srs,ogr.wkbPolygon)
        feature = ogr.Feature(layer.GetLayerDefn())
        feature.SetGeometry(ogr.CreateGeometryFromWkt(POLYGON))
        self.assertEqual(layer.CreateFeature(feature),0)
        source = None
        archive = root / "contour.zip"
        with ZipFile(archive,"w") as zipped:
            for entry in root.glob("contour.*"):
                if entry != archive:
                    zipped.write(entry,entry.name)
        with self.login("patrimoine") as client:
            uploaded = client.post(API + "/source?fichier=contour.zip",content=archive.read_bytes())
            self.assertEqual(uploaded.status_code,200)
            source_id = uploaded.json()["source"]
            self.preview(client,source_id,"milieux_naturels",{},layer="",expected=422)
            prepared = self.preview(client,source_id,"contour_administratif",{},layer="")
            self.assertEqual(prepared["couche"],"contour")
            receipt = self.confirm(client,prepared)
            self.assertEqual(self.confirm(client,prepared),receipt)
            for crs, kind, wkt, status, message in (
                (None,ogr.wkbPolygon,POLYGON,422,"SCR EPSG"),
                (4326,ogr.wkbPolygon25D,"POLYGON Z((4 45 1,5 45 1,5 46 1,4 45 1))",200,"géométrie XY"),
                (4326,ogr.wkbPolygon,"POLYGON((4 45,5 46,5 45,4 46,4 45))",200,"invalide"),
            ):
                with self.subTest(message=message):
                    file = self.upload(client,[("objets",kind,[({"nom":"Diagnostic"},wkt)])],crs=crs)
                    result = self.preview(client,file["source"],"milieux_naturels",{"designation":{"colonne":"nom"}},
                                          expected=status)
                    self.assertIn(message,str(result))
                    self.assertNotIn("operation",result)

    def test_volume_creation_et_rejeu(self):
        with self.login("patrimoine") as client:
            file=self.upload(client,[("objets",ogr.wkbPolygon,[({"designation":f"Témoin {i}"},POLYGON)
                                                             for i in range(2500)])])
            start=perf_counter()
            result=self.preview(client,file["source"],"milieux_naturels",{"designation":{"colonne":"designation"}})
            ready=perf_counter()
            self.assertEqual(result["admissibles"],2500,result)
            receipt=self.confirm(client,result)
            finished=perf_counter()
            self.assertEqual(len(set(receipt["identites"])),2500)
            self.assertEqual(self.admin.execute("SELECT count(*) FROM milieux_naturels WHERE id=ANY(%s::uuid[]) "
                                                "AND ST_SRID(geom)=2154 AND ST_IsValid(geom)",
                                                (receipt["identites"],)).fetchone()[0],2500)
            self.assertEqual(self.confirm(client,result),receipt)
            print(f"SIG 2500 lignes · prévalidation {(ready-start)*1000:.0f} ms · confirmation {(finished-ready)*1000:.0f} ms")

    def test_date_patrimoniale_obligatoire(self):
        with self.login("patrimoine") as client:
            file = self.upload(client,[("objets",ogr.wkbNone,[({"nom":"Sans date"},None)])])
            result = self.preview(client,file["source"],"systemes",
                                  {"designation":{"colonne":"nom"}},map_date=False,expected=422)
            self.assertIn("Date de début",str(result))
            file = self.upload(client,[("objets",ogr.wkbNone,[({"nom":"Date NULL","date_debut":None},None)])])
            result = self.preview(client,file["source"],"systemes",{"designation":{"colonne":"nom"}})
            self.assertEqual(result["admissibles"],0)
            self.assertNotIn("operation",result)
            self.assertIn("Date de début",str(result["erreurs"]))
            file = self.upload(client,[("objets",ogr.wkbNone,[({"nom":"Période inversée",
                "date_debut":"2024-01-02","fin":"2024-01-01"},None)])])
            result = self.preview(client,file["source"],"systemes",
                                  {"designation":{"colonne":"nom"},"date_fin":{"colonne":"fin"}})
            self.assertEqual(result["admissibles"],0)
            self.assertIn("date de fin",str(result["erreurs"]))
