"""Exporter les cours d’eau de Montagny, avec leur identité CdOH."""
import argparse
from uuid import NAMESPACE_URL, uuid5

from osgeo import ogr
from generer_territoires import DEMO, SEARCH_PATH, literal


def export():
    ogr.UseExceptions()
    ds = ogr.Open(str(DEMO / "gpkg/cours_eau.gpkg"), 0)
    layer = ds.GetLayerByName("cours_eau")
    if layer.GetSpatialRef().GetAuthorityCode(None) != "2154" or layer.GetFeatureCount() != 105:
        raise ValueError("Le lot de Montagny contient 105 cours d’eau en Lambert-93.")
    features = list(layer)
    if len({f["CdOH"] for f in features}) != len(features):
        raise ValueError("CdOH en double.")
    lines = ["-- Réseau de Montagny, extrait de CoursEau_FXX. EPSG:2154.", "BEGIN;", SEARCH_PATH]
    for f in sorted(features, key=lambda row: row["CdOH"]):
        uid = uuid5(NAMESPACE_URL, "https://id.eaufrance.fr/CoursEau/" + f["CdOH"])
        geom = f.GetGeometryRef()
        if str(uid) != f["id"] or geom.IsEmpty() or not geom.IsValid():
            raise ValueError(f"Entité invalide : {uid}")
        direction = "NULL" if f["direction"] is None else ("true" if f["direction"] else "false")
        if direction != "NULL" and (geom.GetGeometryCount() != 1 or not geom.IsSimple()
                                    or geom.GetGeometryRef(0).IsRing() or geom.Length() <= 0):
            raise ValueError(f"Support de repérage ambigu : {uid}")
        wkb = geom.ExportToWkb(ogr.wkbNDR).hex()
        lines.append("INSERT INTO gemapi.cours_eau (id,nom,type_ecoulement,direction,source,geom) VALUES "
                     f"('{uid}',{literal(f['nom'])},NULL,{direction},{literal(f['source'])},"
                     f"ST_GeomFromWKB(decode('{wkb}','hex'),2154));")
    return "\n".join([*lines, "COMMIT;", ""])


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--verifier", action="store_true")
    path = DEMO / "sql/11_cours_eau.sql"
    data = export().encode()
    if cli.parse_args().verifier:
        if path.read_bytes() != data:
            cli.exit(1, "Export hydrographique à régénérer.\n")
    else:
        path.write_bytes(data)
