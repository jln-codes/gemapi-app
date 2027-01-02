"""Recette Chromium sur boucle locale avec la base éphémère des tests HTTP."""
from contextlib import closing, ExitStack
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.request import urlopen
from uuid import uuid4

from PIL import Image, ImageOps
from psycopg import sql
from test_map_consultation import DisposableDemo, GROUPS, ROOT, install_photos


class Fixture(DisposableDemo, unittest.TestCase):
    empty_model = os.getenv("GEMAPI_TEST_EMPTY") == "1"


def prepare_camera_fixture():
    Fixture.admin.execute(
        """INSERT INTO contour_administratif(id,geom) VALUES
        (1,ST_Transform(ST_GeomFromText(
        'MULTIPOLYGON(((2 48,2.4 48,2.4 48.4,2 48.4,2 48),
        (2.1 48.1,2.1 48.2,2.2 48.2,2.2 48.1,2.1 48.1)),
        ((2.5 48.1,2.6 48.1,2.6 48.2,2.5 48.2,2.5 48.1)))',4326),2154)) ON CONFLICT (id) DO UPDATE SET geom=excluded.geom;
        INSERT INTO bassin_hydrographique(id,geom) VALUES
        (1,ST_Multi(ST_Transform(ST_MakeEnvelope(4.6,45.5,4.8,45.7,4326),2154))) ON CONFLICT (id) DO UPDATE SET geom=excluded.geom;
        INSERT INTO cours_eau(designation,source,direction,geom) VALUES
        ('Témoin hors contour','Synthétique',true,ST_Transform(
        ST_GeomFromText('MULTILINESTRING((-1 47,-0.98 47.01))',4326),2154)),
        ('Témoin dans le recouvrement','Synthétique',true,ST_Transform(
        ST_GeomFromText('MULTILINESTRING((2.29 48.22,2.34 48.27))',4326),2154))"""
    )


def prepare_base_fiches_fixture():
    Fixture.admin.execute(
        """INSERT INTO desordres(id,designation,date_debut,date_fin,valid,commentaire,digue_id,geometry)
        VALUES ('00000000-0000-4000-8000-000000000810','Désordre de qualification',
                DATE '2024-01-01', DATE '2024-12-31', TRUE, 'Commentaire de qualification',(SELECT id FROM digues ORDER BY id LIMIT 1),
                (SELECT ST_StartPoint(geom) FROM digues ORDER BY id LIMIT 1));
        INSERT INTO observations(id,desordre_id,date_observation,designation,commentaire,valid)
        VALUES ('00000000-0000-4000-8000-000000000811','00000000-0000-4000-8000-000000000810',
                DATE '2024-12-21','Suivi récent','Évolution renseignée · Contrôle',TRUE),
               ('00000000-0000-4000-8000-000000000812','00000000-0000-4000-8000-000000000810',
                DATE '2024-12-20','Suivi précédent',NULL,FALSE);
        INSERT INTO observations(desordre_id,date_observation,designation)
        SELECT '00000000-0000-4000-8000-000000000810',DATE '2024-11-30'-n,'Historique '||n
        FROM generate_series(1,22) n;
        INSERT INTO photos(observation_id,designation,storage_key,date_photo) VALUES
         ('00000000-0000-4000-8000-000000000811','Vue récente A','photos/recette-recent-a.jpg',DATE '2024-12-22'),
         ('00000000-0000-4000-8000-000000000811','Vue récente B','photos/recette-recent-b.jpg',NULL),
         ('00000000-0000-4000-8000-000000000812','Vue précédente A','photos/recette-precedent-a.jpg',DATE '2024-12-23'),
         ('00000000-0000-4000-8000-000000000812','Vue précédente indisponible','photos/recette-absente.jpg',DATE '2024-12-20');
        INSERT INTO photos(observation_id,designation,date_photo)
        SELECT o.id,'Archive '||n,DATE '2024-10-01'-n FROM observations o CROSS JOIN generate_series(1,18) n
        WHERE o.desordre_id='00000000-0000-4000-8000-000000000810' AND o.designation='Historique 22';
        INSERT INTO milieux_naturels(date_debut,id,designation,geom)
        SELECT '2024-01-01','00000000-0000-4000-8000-000000000813','Site de qualification',geom FROM milieux_naturels ORDER BY id LIMIT 1;
        INSERT INTO milieux_naturels(date_debut,id,designation,geom)
        SELECT '2024-01-01','00000000-0000-4000-8000-000000000814','Site sans observation',geom FROM milieux_naturels ORDER BY id LIMIT 1;
        INSERT INTO observations(milieu_naturel_id,date_observation,designation)
        VALUES ('00000000-0000-4000-8000-000000000813',DATE '2024-12-15','Observation directe du site');
        INSERT INTO milieux_naturels(date_debut,id,designation,geom)
        SELECT '2024-01-01','00000000-0000-4000-8000-000000000815','Site photographié',geom FROM milieux_naturels ORDER BY id LIMIT 1;
        INSERT INTO observations(id,milieu_naturel_id,date_observation,designation)
        VALUES ('00000000-0000-4000-8000-000000000816','00000000-0000-4000-8000-000000000815',DATE '2024-11-15','Visite du site');
        INSERT INTO photos(observation_id,designation,storage_key)
        VALUES ('00000000-0000-4000-8000-000000000816','Vue du site','photos/recette-site.jpg');"""
    )


def main():
    try:
        Fixture.setUpClass()
        if any(name.endswith("gemapi-field-live.spec.js") for name in sys.argv[1:]):
            Fixture.admin.execute("""
                INSERT INTO observations(digue_id,date_observation,designation)
                SELECT (SELECT id FROM digues ORDER BY id LIMIT 1),CURRENT_DATE,'Visite témoin ' || n
                FROM generate_series(1,360) n
            """)
        if any(name.endswith("gemapi-pg03.spec.js") for name in sys.argv[1:]):
            Fixture.admin.execute("""
                INSERT INTO digues(date_debut,id,designation,geom,systeme_endiguement_id)
                SELECT '2024-01-01','00000000-0000-4000-8000-000000000910','Digue PG03',geom,systeme_endiguement_id
                FROM digues ORDER BY id LIMIT 1;
                INSERT INTO desordres(date_debut,id,digue_id,designation,geometry,type_desordre_id)
                SELECT '2024-01-01',('00000000-0000-4000-8000-0000000009'||n)::uuid,id,'Témoin PG03 '||n,
                       ST_StartPoint(geom),'RefTypeDesordre:99'
                FROM digues CROSS JOIN generate_series(11,65) n WHERE designation='Digue PG03';
                INSERT INTO observations(desordre_id,date_observation,urgence_id)
                VALUES ('00000000-0000-4000-8000-000000000912',CURRENT_DATE,'RefUrgence:4');
                INSERT INTO reseaux_equipements(date_debut,digue_id,nature_id,service_id,implantation_id,geometry)
                SELECT '2024-01-01',d.id,r.nature_id,r.service_id,r.implantation_id,d.geom
                FROM digues d CROSS JOIN reseaux_equipements r WHERE d.designation='Digue PG03' LIMIT 1;
                INSERT INTO prestations(id,digue_id,designation,type_prestation_id,prestataire_id,
                    technicien_id,statut_id,date_debut,date_fin,geom,origine_mesures)
                SELECT '00000000-0000-4000-8000-000000000970',d.id,'Prestation PG03',p.type_prestation_id,
                    p.prestataire_id,p.technicien_id,p.statut_id,p.date_debut,p.date_fin,d.geom,'Prestation'
                FROM digues d CROSS JOIN prestations p WHERE d.designation='Digue PG03' LIMIT 1
            """)
        if any(name.endswith("gemapi-pg03.spec.js") for name in sys.argv[1:]):
            Fixture.admin.execute("""
                INSERT INTO reseaux_equipements(id,date_debut,digue_id,designation,nature_id,service_id,implantation_id,geometry)
                SELECT '00000000-0000-4000-8000-000000000980','2024-01-01',d.id,'Réseau de surveillance',r.nature_id,
                    r.service_id,r.implantation_id,d.geom
                FROM digues d CROSS JOIN reseaux_equipements r WHERE d.designation!='Digue PG03' ORDER BY d.id,r.id LIMIT 1;
                INSERT INTO desordres(id,date_debut,reseau_equipement_id,designation,commentaire)
                VALUES ('00000000-0000-4000-8000-000000000981','2024-01-01','00000000-0000-4000-8000-000000000980',
                    'Dégradation du réseau','Contrôle du raccordement après la crue. Maintenir une surveillance régulière.');
                INSERT INTO observations(id,reseau_equipement_id,date_observation,designation)
                VALUES ('00000000-0000-4000-8000-000000000982','00000000-0000-4000-8000-000000000980','2024-10-10','Contrôle périodique');
                INSERT INTO observations(id,desordre_id,date_observation,designation)
                VALUES ('00000000-0000-4000-8000-000000000983','00000000-0000-4000-8000-000000000981','2024-10-11','Constat initial'),
                       ('00000000-0000-4000-8000-000000000984','00000000-0000-4000-8000-000000000981','2024-11-11','Visite de suivi');
                INSERT INTO prestations(id,reseau_equipement_id,designation,type_prestation_id,prestataire_id,
                    technicien_id,statut_id,date_debut,date_fin,geom,origine_mesures)
                SELECT '00000000-0000-4000-8000-000000000985',r.id,'Entretien du réseau',p.type_prestation_id,
                    p.prestataire_id,p.technicien_id,p.statut_id,p.date_debut,p.date_fin,r.geometry,'Prestation'
                FROM reseaux_equipements r CROSS JOIN prestations p WHERE r.id='00000000-0000-4000-8000-000000000980' LIMIT 1;
                INSERT INTO photos(observation_id,designation,storage_key,date_photo)
                VALUES ('00000000-0000-4000-8000-000000000982','Vue générale','photos/ui01c-1.jpg','2024-10-10'),
                       ('00000000-0000-4000-8000-000000000982','Accès au réseau','photos/ui01c-2.jpg','2024-10-10'),
                       ('00000000-0000-4000-8000-000000000983','Constat photographique','photos/ui01c-3.jpg','2024-10-11'),
                       ('00000000-0000-4000-8000-000000000984','État après intervention','photos/ui01c-4.jpg','2024-11-11');
                INSERT INTO photos(prestation_id,designation,storage_key,date_photo)
                VALUES ('00000000-0000-4000-8000-000000000985','Entretien réalisé','photos/ui01c-5.jpg','2024-11-12'),
                       ('00000000-0000-4000-8000-000000000985','Détail de l’intervention','photos/ui01c-6.jpg','2024-11-12');
            """)
        if os.getenv("GEMAPI_TEST_CADRAGE"):
            prepare_camera_fixture()
        followup = any(name.endswith("gemapi-pwa-suivi.spec.js") for name in sys.argv[1:]) and not Fixture.empty_model
        if followup or os.getenv("GEMAPI_TEST_BASE_FICHES"):
            prepare_base_fiches_fixture()
        if followup:
            Fixture.admin.execute("""
                INSERT INTO observations(id,desordre_id,date_observation,designation,urgence_id)
                VALUES ('00000000-0000-4000-8000-000000000841','00000000-0000-4000-8000-000000000810',
                        '2024-12-21','Départage après UUID','RefUrgence:4');
                INSERT INTO desordres(id,digue_id,designation,date_debut)
                SELECT '00000000-0000-4000-8000-000000000842',id,'Désordre sans observation','2024-01-01'
                FROM digues ORDER BY id LIMIT 1
            """)
        if os.getenv("GEMAPI_TEST_PATRIMOINE"):
            Fixture.admin.execute("""INSERT INTO cours_eau(id,designation,source,direction,geom)
                SELECT w.id,w.nom,'Synthétique',true,r.geom
                FROM (SELECT geom FROM cours_eau WHERE valide ORDER BY id LIMIT 1) r
                CROSS JOIN (VALUES ('00000000-0000-4000-8000-000000000861'::uuid,'Témoin amont'),
                                   ('00000000-0000-4000-8000-000000000862'::uuid,'Témoin aval')) w(id,nom)""")
        # Le navigateur interroge la base dès la fin du chargement de la démo.
        Fixture.admin.execute("ANALYZE")
        for user, group in zip(("lecteur", "prestataire", "gestion"), GROUPS):
            Fixture.admin.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD {} IN ROLE {}").format(
                sql.Identifier(user), sql.Literal(Fixture.password), sql.Identifier(group)))
        with closing(socket.socket()) as listener, tempfile.TemporaryDirectory(prefix="gemapi-browser-") as folder, ExitStack() as stack:
            listener.bind(("127.0.0.1",0))
            listener.listen()
            port=listener.getsockname()[1]
            origin=f"http://127.0.0.1:{port}"
            media = Path(folder) / "medias"
            media.mkdir()
            install_photos(ROOT / "demo/photos", media / "photos", seed=True)
            if any(name.endswith("gemapi-pg03.spec.js") for name in sys.argv[1:]):
                from shutil import copyfile
                sources = sorted((ROOT / "demo" / "photos").glob("photo_*.jpg"))
                for index in range(1,7):
                    copyfile(sources[(index-1) % len(sources)],media / "photos" / f"ui01c-{index}.jpg")
            if followup or os.getenv("GEMAPI_TEST_BASE_FICHES"):
                source = sorted((ROOT / "demo" / "photos").glob("photo_*.jpg"))[0]
                with Image.open(source) as picture:
                    for suffix, size in (("recent-a", (1600, 900)), ("recent-b", (900, 1600)),
                                         ("precedent-a", (1200, 1200)), ("site", (900, 1600))):
                        ImageOps.fit(picture, size).save(media / "photos" / f"recette-{suffix}.jpg")
            env=dict(os.environ,MEDIA_ROOT=str(media),AUTH_ORIGIN=origin,AUTH_ATTEMPTS_PER_MINUTE="100",GEMAPI_E2E_URL=origin,
                     GEMAPI_TEST_PASSWORD=Fixture.password,
                     ENVIRONMENT_CACHE_ROOT=str(Path(folder)/"environment"))
            if followup:
                families = ("parties_physiques", "structures_constitutives", "vegetation", "cheminements",
                            "ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure", "reseaux_equipements")
                candidates = {name: str(Fixture.admin.execute(sql.SQL("SELECT id FROM {} ORDER BY id LIMIT 1")
                              .format(sql.Identifier(name))).fetchone()[0]) for name in families}
                candidates["prestations"] = str(Fixture.admin.execute(
                    "SELECT p.id FROM prestations p JOIN prestations_objets l ON l.prestation_id=p.id "
                    "GROUP BY p.id ORDER BY count(*) DESC,p.id LIMIT 1"
                ).fetchone()[0])
                env["GEMAPI_TEST_FAMILLES_PWA"] = json.dumps(candidates)
            if any(name.endswith("gemapi-fonds-terrain.spec.js") for name in sys.argv[1:]):
                # Emprise de qualification bornée, sans modifier Montagny distribué.
                Fixture.admin.execute("""UPDATE contour_administratif
                    SET geom=ST_Multi(ST_MakeEnvelope(800000,6500000,800800,6500800,2154));
                    INSERT INTO systemes(designation,date_debut,geom)
                    VALUES('SE témoin fonds','2024-01-01',ST_Multi(ST_MakeEnvelope(800350,6500350,800450,6500450,2154)))""")
                lon,lat=Fixture.admin.execute("SELECT ST_X(g),ST_Y(g) FROM (SELECT ST_Transform(ST_SetSRID(ST_Point(800400,6500400),2154),4326) g) q").fetchone()
                env.update(GEMAPI_TEST_FONDS_POSITION=f"{lat},{lon}")
            if any(name.endswith("gemapi-acquisitions.spec.js") for name in sys.argv[1:]):
                env.update(HYDROMETEO_ROOT=str(Path(folder)/"archive"), HYDROMETEO_SOURCES="",
                           AUTH_DEMO_LOGIN="lecteur", GEMAPI_LIDAR_OPERATORS='["gestion"]',
                           GEMAPI_LIDAR_CONTROLLERS='["gestion"]')
            diagnostic_fixture = any(name.endswith("gemapi-diagnostic.spec.js") for name in sys.argv[1:])
            if diagnostic_fixture:
                # Only the diagnostic witness changes the extent scenario.
                Fixture.admin.execute("""UPDATE systemes SET geom=NULL; UPDATE ah SET geom=NULL;
                    UPDATE systemes SET geom=ST_Multi(ST_MakeEnvelope(800000,6500000,803600,6500010,2154))
                    WHERE id=(SELECT id FROM systemes LIMIT 1)""")
                env["AUTH_DEMO_LOGIN"] = "lecteur"
            if diagnostic_fixture or any(name.endswith("gemapi-cartographie-charte.spec.js") for name in sys.argv[1:]):
                cache = Path(folder)/"cache"
                cache.mkdir()
                token = "qualification-lidar-interne-" + str(uuid4())
                renderer = subprocess.Popen(["node", str(ROOT/"tests/fixtures/lidar-preload-server.mjs"),str(cache),token],
                                           stdout=subprocess.PIPE,text=True,cwd=ROOT)
                stack.callback(renderer.wait,15)
                stack.callback(renderer.terminate)
                stack.callback(renderer.stdout.close)
                renderer_port = int(renderer.stdout.readline())
                env.update(BASEMAP_RASTER_URL=f"http://127.0.0.1:{renderer_port}",BASEMAP_ADMIN_TOKEN=token,
                           LIDAR_INTERNAL_TOKEN=token,ENVIRONMENT_CACHE_ROOT=str(Path(folder)/"environment"),
                           GEMAPI_DIAGNOSTIC_READERS='["lecteur","gestion"]',GEMAPI_LIDAR_OPERATORS='["gestion"]',
                           GEMAPI_LIDAR_CONTROLLERS='["gestion"]',
                           GEMAPI_TEST_LIDAR_REQUESTS=str(cache/"fixture-requests.log"))
            if any(name.endswith("gemapi-import-sig.spec.js") for name in sys.argv[1:]):
                from osgeo import ogr
                from test_import_sig import gpkg, LINE
                witness = Path(folder) / "import.gpkg"
                system = uuid4()
                waters = Fixture.admin.execute(
                    "SELECT designation,type_ecoulement,direction,source,ST_AsText(ST_Transform(geom,4326)) "
                    "FROM cours_eau ORDER BY id"
                )
                gpkg(witness, [
                    ("systemes",ogr.wkbNone,[({"designation":"Système importé dans Chromium","id":system,"date_debut":"2024-01-01"},None)]),
                    ("digues",ogr.wkbLineString,[({"designation":"Digue importée dans Chromium","date_debut":"2024-01-01",
                                                 "parent":system,"parent_absent":uuid4()},LINE)]),
                    ("cours_eau",ogr.wkbMultiLineString,[
                        ({"designation":name,"type_ecoulement":kind,"direction":direction,"source":source},wkt)
                        for name,kind,direction,source,wkt in waters
                    ]),
                ])
                env["GEMAPI_TEST_SIG"] = str(witness)
            if os.getenv("GEMAPI_TEST_QUANTITES"):
                env["GEMAPI_TEST_QUANTITE_ID"] = str(Fixture.admin.execute(
                    "UPDATE prestations SET quantite='NaN' WHERE id=(SELECT id FROM prestations "
                    "WHERE digue_id IS NOT NULL ORDER BY id LIMIT 1) RETURNING id"
                ).fetchone()[0])
            if os.getenv("GEMAPI_TEST_ABSOLUTE_SECONDS"):
                env["AUTH_ABSOLUTE_SECONDS"] = os.environ["GEMAPI_TEST_ABSOLUTE_SECONDS"]
                env["AUTH_IDLE_SECONDS"] = env["AUTH_ABSOLUTE_SECONDS"]
            server=subprocess.Popen([sys.executable,"-m","uvicorn","gemapi_webapp.app:app","--fd",str(listener.fileno()),
                                     "--no-access-log"],cwd=ROOT,env=env,pass_fds=(listener.fileno(),))
            try:
                for _ in range(30):
                    try:
                        with urlopen(origin+"/api/health",timeout=1): break
                    except OSError:
                        time.sleep(.3)
                results = Path(folder) / "resultats"
                if os.getenv("GEMAPI_BROWSER_RESULTS"):
                    results = (ROOT / "audits" / os.environ["GEMAPI_BROWSER_RESULTS"]).resolve()
                    if not results.is_relative_to((ROOT / "audits").resolve()) or results.exists():
                        raise ValueError("Choisir un nouveau répertoire de résultats sous audits/.")
                subprocess.run(["npx","--no-install","playwright","test","--workers=1",
                                "--output="+str(results),*(sys.argv[1:] or ["gemapi-base.spec.js","gemapi-carte.spec.js","gemapi-shell.spec.js","gemapi-geometries.spec.js","gemapi-coordonnees.spec.js"])],
                               check=True,cwd=ROOT,env=env)
            finally:
                server.terminate()
                server.wait(timeout=30)
    finally:
        Fixture.doClassCleanups()


if __name__=="__main__":
    main()
