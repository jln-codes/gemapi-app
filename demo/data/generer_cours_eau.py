"""Exporter les axes hydrographiques fictifs de Montagny dans le sens du scénario."""
import argparse
from uuid import UUID

from osgeo import ogr
from generer_territoires import DEMO, SEARCH_PATH, literal


def export():
    ogr.UseExceptions()
    ds = ogr.Open(str(DEMO / "gpkg/cours_eau.gpkg"), 0)
    layer = ds.GetLayerByName("cours_eau")
    if layer.GetSpatialRef().GetAuthorityCode(None) != "2154" or layer.GetFeatureCount() != 6:
        raise ValueError("Le scénario contient six axes en Lambert-93.")
    features = {UUID(f["id"]): f for f in layer}
    if len(features) != 6:
        raise ValueError("Identifiant hydrographique en double.")
    lines = ["-- Réseau entièrement fictif de Montagny. EPSG:2154.", "BEGIN;", SEARCH_PATH]
    for uid, f in sorted(features.items()):
        geom = f.GetGeometryRef()
        if (geom.GetGeometryType() != ogr.wkbMultiLineString or geom.GetGeometryCount() != 1 or
                geom.IsEmpty() or not geom.IsValid() or not geom.IsSimple() or geom.Length() <= 0 or
                geom.GetGeometryRef(0).IsRing() or f["direction"] != 1 or not f["source"].startswith("Scénario fictif")):
            raise ValueError(f"Axe fictif incompatible : {uid}")
        if f["collecteur_id"]:
            parent = features[UUID(f["collecteur_id"])].GetGeometryRef().GetGeometryRef(0)
            line = geom.GetGeometryRef(0)
            if line.GetPoint_2D(line.GetPointCount() - 1) not in parent.GetPoints():
                raise ValueError(f"Confluence fictive discontinue : {uid}")
        wkb = geom.ExportToWkb(ogr.wkbNDR).hex()
        lines.append("INSERT INTO gemapi.cours_eau (id,nom,type_ecoulement,direction,source,geom) VALUES "
                     f"('{uid}',{literal(f['nom'])},{literal(f['type_ecoulement'])},true,{literal(f['source'])},"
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
