"""Exporter le lot territorial versionné de Montagny avec le lecteur de TERRITOIRE-01."""
import argparse
from pathlib import Path
import sys
from uuid import NAMESPACE_URL, uuid5

DEMO = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(DEMO.parent), str(DEMO.parent / "webapp/backend")]
from gemapi.crs import qualified_business_crs
from gemapi_webapp.territoire_import import import_polygon_layer
from model.install import literal

SOURCES = (
    ("communes", "communes", "communes", "03_communes.sql", 64),
    ("territoire_administratif", "administratif", "contour_administratif", "06_contour_administratif.sql", 1),
    ("bassin_versant", "bassin", "bassin_hydrographique", "07_bassin_hydrographique.sql", 1),
)
SEARCH_PATH = (
    "SELECT pg_catalog.set_config('search_path', pg_catalog.format('pg_catalog,%I,%I', n.nspname, 'gemapi'), true) "
    "FROM pg_catalog.pg_extension AS e JOIN pg_catalog.pg_namespace AS n ON n.oid=e.extnamespace WHERE e.extname='postgis';"
)


def exports():
    crs = qualified_business_crs(2154)
    for name, ensemble, table, filename, count in SOURCES:
        path = DEMO / "gpkg" / (name + ".gpkg")
        features = import_polygon_layer(path.read_bytes(), business_crs=crs, filename=path.name,
                                        content_type="application/octet-stream", ensemble=ensemble, layer_name=name)
        if len(features) != count:
            raise ValueError(f"{path.name} contient {len(features)} entités, {count} attendues")
        lines = [f"-- Source : {path.name}. © les contributeurs d'OpenStreetMap sous licence ODbL.",
                 "BEGIN;", SEARCH_PATH]
        for code, label, geometry in sorted(features, key=lambda feature: feature[0] or ""):
            if geometry.source_crs != "EPSG:2154":
                raise ValueError(f"CRS inattendu dans {path.name} : {geometry.source_crs}")
            geom = f"ST_Multi(ST_GeomFromWKB(decode('{geometry.wkb.hex()}','hex'),2154))"
            if ensemble == "communes":
                uid = uuid5(NAMESPACE_URL, "gemapi.dev/demo/montagny/insee/" + code)
                columns = "id,insee,nom,geom"
                values = f"'{uid}',{literal(code)},{literal(label)},{geom}"
            else:
                columns, values = "id,geom", f"1,{geom}"
            lines.append(f"INSERT INTO gemapi.{table} ({columns}) VALUES ({values});")
        yield DEMO / "sql" / filename, "\n".join([*lines, "COMMIT;", ""])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verifier", action="store_true", help="Comparer les trois exports sans les écrire.")
    args = parser.parse_args()
    for path, source in exports():
        if args.verifier:
            if path.read_bytes() != source.encode():
                parser.exit(1, f"Export à régénérer : {path.name}\n")
        else:
            path.write_bytes(source.encode())


if __name__ == "__main__":
    main()
