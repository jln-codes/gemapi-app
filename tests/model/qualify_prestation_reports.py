"""Produire les PDF et les mesures de recette sur Montagny reconstruit."""

from contextlib import closing
import io
import json
import os
from pathlib import Path
from resource import RUSAGE_SELF, getrusage
import sys
import tempfile
from time import perf_counter
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from pypdf import PdfReader

from gemapi.reports.prestation_pdf import render_report
from gemapi_webapp import prestation_reports_data as data, session_database
from gemapi_webapp.map_reads import MapReader
from gemapi_webapp.prestation_reports_routes import report_photo
from test_map_consultation import DisposableDemo, ROOT, install_photos

REPORT = "/api/base/rapports-prestations"


class Fixture(DisposableDemo, unittest.TestCase):
    pass


def timed(call, *args, **kwargs):
    start = perf_counter()
    result = call(*args, **kwargs)
    return result, round((perf_counter() - start) * 1000, 2)


def seed_contacts(db):
    se = db.execute("INSERT INTO systemes(date_debut,designation) VALUES ('2024-01-01','SE fictif') RETURNING id").fetchone()[0]
    axis = "LINESTRING(700000 6600000,701000 6600000)"
    ids = []
    for name in ("Digue fictive", "Autre digue"):
        ids.append(db.execute("""INSERT INTO digues(date_debut,systeme_endiguement_id,designation,geom)
            VALUES ('2024-01-01',%s,%s,ST_GeomFromText(%s,2154)) RETURNING id""", (se,name,axis)).fetchone()[0])
    digue, other = ids
    sectors = [db.execute("""INSERT INTO troncons_virtuels(digue_id,debut_m)
        VALUES (%s,%s) RETURNING id""", (digue,a)).fetchone()[0]
        for a in (0,400,700)]
    shapes = (
        "POINT(700200 6600000)", "POINT(700400 6600000)", "POINT(701000 6600000)",
        "LINESTRING(700350 6600000,700650 6600000)",
        "POLYGON((700350 6599990,700650 6599990,700650 6600010,700350 6600010,700350 6599990))",
        "MULTIPOINT((700200 6600000),(700800 6600000))", "POINT(700200 6600100)",
    )
    for n, geom in enumerate((*shapes, shapes[0])):
        db.execute("""INSERT INTO prestations(digue_id,geom,quantite,unite,date_debut,date_fin,
                   origine_mesures,capture_le,type_prestation_id,prestataire_id,technicien_id,statut_id)
            SELECT %s,ST_GeomFromText(%s,2154),320,'m','2026-03-15','2026-03-15',
                   'Prestation','2026-03-15T12:00:00Z', p.type_prestation_id,p.prestataire_id,p.technicien_id,
                   (SELECT id FROM statuts_prestations WHERE code='TERMINE')
            FROM prestations p ORDER BY id LIMIT 1""", (other if n == len(shapes) else digue,geom))
    return [str(identifier) for identifier in sectors], digue


def seed_gallery(db):
    site = db.execute("""INSERT INTO milieux_naturels(date_debut,designation,geom)
        SELECT '2024-01-01','Site fictif des photographies',geom FROM milieux_naturels ORDER BY id LIMIT 1
        RETURNING id""").fetchone()[0]
    originals = sorted(p.name for p in (ROOT / "demo/photos").glob("photo_*.jpg"))
    for number, total in enumerate((0, 1, 2, 3, 4, 2)):
        pid = db.execute("""INSERT INTO prestations(milieu_naturel_id,geom,origine_mesures,capture_le,date_debut,date_fin,
               designation,description,type_prestation_id,prestataire_id,technicien_id,statut_id)
           SELECT %s,ST_PointOnSurface(geom),'Prestation',CURRENT_TIMESTAMP,'2026-03-15','2026-03-15',
               %s, %s,type_prestation_id,prestataire_id,technicien_id,statut_id FROM prestations ORDER BY id LIMIT 1 RETURNING id""",
            (site,f"Qualification {number} · {total} photographies",
             "Description longue de qualification des retours et sauts de page. " * 90 if number == 1 else "")).fetchone()[0]
        if not total:
            continue
        name = originals[number-1]
        location = "photos/recette-" + name
        (Path(os.environ["MEDIA_ROOT"]) / location).write_bytes((ROOT / "demo/photos" / name).read_bytes())
        db.execute("""INSERT INTO photos(prestation_id,date_photo,storage_key,commentaire)
                      VALUES (%s,CURRENT_DATE,%s,%s)""", (pid,location,f"Original au format {name[6:-4]}"))
        for order in range(2, total + 1):
            db.execute("INSERT INTO photos(prestation_id,date_photo,storage_key,commentaire) VALUES (%s,CURRENT_DATE-%s,%s,%s)",
                       (pid,order, f"photos/absente-{pid}.jpg" if order == 2 else None,
                        "Référence absente volontairement." if order == 2 else "Hors des deux premières photos"))
    return str(site)


def seed_volume(db, digue):
    db.execute("""INSERT INTO prestations(digue_id,geom,quantite,unite,date_debut,date_fin,
               origine_mesures,capture_le,type_prestation_id,prestataire_id,technicien_id,statut_id)
           SELECT p.digue_id,p.geom,p.quantite,p.unite,p.date_debut,p.date_fin,p.origine_mesures,p.capture_le,
               p.type_prestation_id,p.prestataire_id,p.technicien_id,p.statut_id
           FROM (SELECT * FROM prestations WHERE digue_id=%s AND longueur_m>0 ORDER BY id LIMIT 1) p
           CROSS JOIN generate_series(1,500)""", (digue,))
    db.execute("ANALYZE prestations")


def produce(output, fixture):
    db = fixture.admin
    se = str(db.execute("SELECT id FROM systemes WHERE designation='SE de l’Yzeron'").fetchone()[0])
    ah = str(db.execute("SELECT id FROM ah WHERE designation='Prairie d’expansion de la Chalandraise'").fetchone()[0])
    sector = str(db.execute("""SELECT t.id FROM troncons_virtuels_carte t JOIN digues d ON d.id=t.digue_id
                   WHERE d.designation='Digue des Prés' AND t.debut_m=0 AND t.fin_m=550""").fetchone()[0])
    sectors, digue = seed_contacts(db)
    gallery = seed_gallery(db)
    cases = (
        ("fiches-se","fiches",{"systemes":[se]},[]),
        ("fiches-ah","fiches",{"ah":[ah]},[]),
        ("fiches-troncon","fiches",{"troncons_virtuels":[sector]},[]),
        ("fiches-plusieurs-troncons","fiches",{"troncons_virtuels":sectors},[]),
        ("synthese-digues","synthese",{"systemes":[se]},["digues"]),
        ("synthese-troncons_virtuels","synthese",{"troncons_virtuels":[sector]},["systemes","digues","troncons_virtuels"]),
        ("synthese-plusieurs-troncons","synthese",{"troncons_virtuels":sectors},["systemes","digues","troncons_virtuels"]),
        ("synthese-axes-metier","synthese",{"ah":[ah]},["annee","statut","prestataire"]),
        ("fiches-photographies","fiches",{"milieux_naturels":[gallery]},[]),
    )
    metrics = {}
    logo = (ROOT / "webapp/frontend/branding/cartouche.png").read_bytes()
    with fixture.login("lecture") as client:
        connection, schema = session_database.open_individual("lecture", fixture.password, 120)
        with closing(connection):
            def render_case(name, kind, filters, groups):
                args = {"filtres": filters, "regroupements": groups}
                response, options_ms = timed(client.get, REPORT + "/options")
                assert response.is_success, response.text
                response, count_ms = timed(client.post, REPORT + "/compter", json=args)
                assert response.is_success, response.text
                count = response.json()
                query = data.ReportQuery.model_validate(args)
                detail = {}
                with connection.transaction():
                    connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                    session_database.check_admission(connection, "lecture", schema)
                    reader = MapReader(SimpleNamespace(connection=connection,schema=schema))
                    snapshot, prepare_ms = timed(data.prepare, reader, query, detail=True, metrics=detail)
                    snapshot["author"] = "Recette GEMAPI"
                assert snapshot["effectif"] == count["effectif"] > 0, (name,snapshot["effectif"],count)
                assert snapshot["revision"] == count["revision"], name
                pdf, render_ms = timed(render_report, snapshot, kind=kind, basemap="sans",
                                       photo_loader=report_photo, progress=lambda *_: None, logo=logo, metrics=detail)
                (output / (name + ".pdf")).write_bytes(pdf)
                doc = PdfReader(io.BytesIO(pdf))
                text = "\n".join(page.extract_text() for page in doc.pages)
                (output / (name + ".txt")).write_text(text, encoding="utf-8")
                if name == "fiches-photographies":
                    assert "Hors des deux premières photos" not in text
                    assert text.count("Original au format") == 5
                    assert text.count("Référence absente volontairement.") == 4
                metrics[name] = dict(effectif=count["effectif"], options_ms=options_ms,
                    comptage_http_ms=count_ms, preparation_ms=prepare_ms, rendu_ms=render_ms,
                    pages=len(doc.pages), octets=len(pdf), rss_max_kio=getrusage(RUSAGE_SELF).ru_maxrss,
                    duree_totale_ms=options_ms + count_ms + prepare_ms + render_ms, detail=detail)
                print(name, metrics[name], flush=True)

            for case in cases:
                render_case(*case)
            seed_volume(db, digue)
            render_case("charge-500","synthese",{"troncons_virtuels":sectors},["systemes","digues","troncons_virtuels"])
    (output / "mesures.json").write_text(json.dumps(metrics,ensure_ascii=False,indent=2) + "\n", encoding="utf-8")


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Indiquer un dossier de résultats neuf sous audits/.")
    output = Path(sys.argv[1]).resolve()
    if not output.is_relative_to(ROOT / "audits"):
        raise SystemExit("Placer les résultats sous audits/.")
    output.mkdir()
    try:
        Fixture.setUpClass()
        with tempfile.TemporaryDirectory(prefix="gemapi-rapports-media-") as directory:
            install_photos(ROOT / "demo/photos", Path(directory) / "photos", seed=True)
            with patch.dict(os.environ, MEDIA_ROOT=directory, MEDIA_BACKEND="filesystem"):
                produce(output, Fixture())
    finally:
        Fixture.doClassCleanups()


if __name__ == "__main__":
    main()
