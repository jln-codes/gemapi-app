"""Contrôler la matrice commune sur la filiation effective de Montagny."""
from collections import Counter, defaultdict
import json
from pathlib import Path

MATRIX = Path(__file__).resolve().parents[2] / "demo/data/temoins_montagny.json"
FAMILIES = {
    "communes", "systemes", "cours_eau", "ah", "milieux_naturels", "digues", "ah_sections",
    "ah_stockage", "ah_ouvrage", "parties_physiques", "structures_constitutives",
    "equipements_mesure", "ouvrages_hydrauliques", "reseaux_equipements", "ouvrages_particuliers",
    "cheminements", "vegetation", "troncons_virtuels", "desordres", "prestations", "observations", "photos",
}


def check_witnesses(cursor, *, sqlite=False, schema=None):
    """Lire les FK de gestion. Les références hydrographiques restent descriptives."""
    def rows(statement, params=()):
        cursor.execute(statement, params)
        return cursor.fetchall()

    if sqlite:
        links = [(child, fk, parent) for child in FAMILIES for _, _, parent, fk, target, *_ in
                 rows(f'PRAGMA foreign_key_list("{child}")') if target == "id"]
    else:
        links = rows("""
            SELECT child.relname, a.attname, parent.relname
            FROM pg_constraint k JOIN pg_class child ON child.oid=k.conrelid
            JOIN pg_class parent ON parent.oid=k.confrelid
            JOIN pg_attribute a ON a.attrelid=child.oid AND a.attnum=k.conkey[1]
            JOIN pg_namespace n ON n.oid=child.relnamespace
            WHERE k.contype='f' AND n.nspname=coalesce(%s,current_schema())
                AND cardinality(k.conkey)=1
        """, (schema,))
    children = defaultdict(set)
    parents = defaultdict(set)
    for child, fk, parent in links:
        if (child not in FAMILIES or parent not in FAMILIES or fk == "controle_rattachement"
                or child in {"digues", "ah"} and parent == "cours_eau"):
            continue
        assert fk.endswith("_id"), fk
        for uid, owner in rows(f'SELECT id,"{fk}" FROM "{child}" WHERE "{fk}" IS NOT NULL'):
            children[parent, str(owner)].add((child, str(uid)))
            parents[child, str(uid)].add((parent, str(owner)))

    active = {str(uid): "actif" if end is None else "archive" for uid, end in rows("SELECT id,date_fin FROM desordres")}
    urgency = {str(uid): level for uid, level in rows("SELECT id,urgence_id FROM observations")}
    associations = Counter(str(owner) for owner, in rows("SELECT prestation_id FROM prestations_objets"))
    param = "?" if sqlite else "%s"
    witnesses = json.loads(MATRIX.read_text())
    assert len({(row["famille"], row["id"]) for row in witnesses}) == len(witnesses)
    for witness in witnesses:
        family, uid = witness["famille"], witness["id"]
        assert family in FAMILIES
        assert rows(f'SELECT designation FROM "{family}" WHERE id={param}', (uid,)) == [(witness["designation"],)]
        if "date_reference" in witness:
            column = "date_observation" if family == "observations" else "date_debut"
            (date,), = rows(f'SELECT {column} FROM "{family}" WHERE id={param}', (uid,))
            assert str(date) == witness["date_reference"], (family, uid, date)
        if witness["designation"] is None:
            siblings = {key for parent in parents[family, uid] for kind, key in children[parent]
                        if kind == family and key != uid}
            values = ",".join(param for _ in siblings)
            assert siblings and rows(
                f'SELECT 1 FROM "{family}" WHERE id IN ({values}) AND NULLIF(trim(designation),\'\') IS NOT NULL LIMIT 1',
                tuple(sorted(siblings)),
            ), (family, uid, "aucun objet nommé dans le même suivi immédiat")
        direct = children[family, uid]
        frontier, descendants, depth = direct.copy(), set(), 0
        while frontier:
            descendants.update(frontier)
            frontier = {item for source in frontier for item in children[source]} - descendants
            depth += 1
        actual = {
            "directs": dict(Counter(kind for kind, _ in direct)),
            "descendants": dict(Counter(kind for kind, _ in descendants)),
            "profondeur": depth, "liens": associations[uid],
            "actifs_archives": dict(Counter(active[key] for kind, key in descendants if kind == "desordres")),
        }
        expected = witness["attendus"]
        visits = [key for kind, key in direct if kind == "observations"]
        if "observations_avec_photo" in expected:
            actual["observations_avec_photo"] = sum(bool(children["observations", key]) for key in visits)
        if "desordres_directs_sans_observation" in expected:
            actual["desordres_directs_sans_observation"] = sum(
                not any(kind == "observations" for kind, _ in children[parent, key])
                for parent, key in direct if parent == "desordres"
            )
        if "prestations_directes_avec_photo" in expected:
            actual["prestations_directes_avec_photo"] = sum(
                bool(children[parent, key]) for parent, key in direct if parent == "prestations"
            )
        if "urgences" in expected:
            actual["urgences"] = sorted({urgency[key] for key in visits})
        assert actual == expected, (family, uid, actual, expected)
