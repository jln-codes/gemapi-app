"""Contrat de création SIG, validation du catalogue et écriture par lot."""

from collections import Counter, defaultdict
from datetime import date
from hashlib import sha256
import math
import re
from uuid import UUID, uuid4

from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from . import editing
from .database import quote_identifier
from .heritage import MANAGEMENT_PARENTS
from .map_reads import FAMILIES, display_name, fail
from .sig_source import MAX_ROWS, MAX_VERTICES, layer_crs, layer_schema, project_feature, source, transform_layer, vertices
from .territorial_routes import commune_removal_blocked, replace as replace_territory, state as territory_state
from .territoire_import import ImportedTerritoireGeometry, TerritoireImportError, import_polygon_layer

TERRITORIES = {"communes": "communes", "contour_administratif": "administratif",
               "bassin_hydrographique": "bassin"}
STAGES = (
    tuple(TERRITORIES),
    ("cours_eau", "systemes", "ah", "milieux_naturels"),
    ("digues", "ah_ouvrage", "ah_sections", "ah_stockage"),
    ("troncons_virtuels",),
    ("parties_physiques", "structures_constitutives", "equipements_mesure",
     "ouvrages_particuliers", "ouvrages_hydrauliques", "cheminements", "vegetation", "reseaux_equipements"),
)
FAMILIES_SIG = {key: stage for stage, keys in enumerate(STAGES,1) for key in keys}
CASTS = {"uuid": "uuid", "text": "text", "int4": "integer", "int2": "smallint",
         "float8": "double precision", "bool": "boolean", "date": "date", "numeric": "numeric"}
TRUE = {"1", "true", "oui"}
FALSE = {"0", "false", "non"}


class Mapping(BaseModel):
    model_config = ConfigDict(extra="forbid")
    colonne: str = Field(min_length=1, max_length=128)
    par_libelle: bool = False


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    famille: str = Field(max_length=32)
    couche: str = Field(max_length=128)
    champs: dict[str, Mapping] = Field(max_length=48)


def conflict(message):
    fail(409,{"code":"revision_obsolete","message":message})


def table(db, family):
    return db.schema + "." + quote_identifier(family)


def privileges(db, family):
    required = ["INSERT"]
    if family in TERRITORIES:
        required.append("UPDATE")
    if family == "communes":
        required.append("DELETE")
    row, = db.rows("SELECT bool_and(has_table_privilege(%s,op)) AS autorise FROM unnest(%s::text[]) op",
                   (table(db,family),required))
    return row["autorise"]


def catalogue(db):
    result = []
    for key, stage in FAMILIES_SIG.items():
        name = FAMILIES[key].title if key in FAMILIES else key.replace("_"," ").capitalize()
        result.append({"famille":key,"libelle":name,"etape":stage,"autorise":privileges(db,key)})
    return result


def descriptor(db, key):
    if key not in FAMILIES_SIG:
        fail(422, "Famille exclue du contrat d’import SIG.")
    if not privileges(db,key):
        fail(403, "Le compte ne dispose pas des droits requis pour cette famille.")
    if key in TERRITORIES:
        return [
            {"name":field, "label":field.capitalize(), "type":"text", "required":key=="communes", "reference":None}
            for field in (("insee","nom") if key=="communes" else ("nom",))
        ], "geom", ("MultiPolygon",)
    geom = FAMILIES[key].geom or None
    if key == "troncons_virtuels":
        geom = None
    shapes = editing.ALLOWED_SHAPES.get(key,())
    fields = [field for field in editing.describe(db,key) if field["name"] not in (geom, "valid")]
    fields.insert(0, {"name":"id","label":"UUID source","type":"uuid","required":False,"reference":None})
    return fields, geom, shapes


def scalar(value, kind):
    if value is None:
        return None
    if isinstance(value, (bytes, list, tuple)) or isinstance(value,str) and ("\x00" in value or len(value)>4096):
        raise ValueError("Valeur non scalaire ou trop longue.")
    if kind == "text":
        return str(value)
    if kind == "uuid":
        return str(UUID(str(value).strip()))
    if kind == "bool":
        value = str(value).strip().lower()
        if value in TRUE | FALSE:
            return value in TRUE
        raise ValueError("Booléen attendu.")
    if kind == "date":
        return date.fromisoformat(str(value).replace("/","-")).isoformat()
    if kind in {"int4","int2"}:
        number = int(str(value).strip())
        maximum = 2 ** (15 if kind == "int2" else 31)
        if -maximum <= number < maximum:
            return number
        raise ValueError("Entier hors limites.")
    if kind in {"float8","numeric"}:
        number = float(value)
        if math.isfinite(number):
            return str(value) if kind == "numeric" else number
    raise ValueError("Valeur hors du type attendu.")


def read_features(payload, selection, descriptors, geom, shapes, srid, reject):
    mapped = selection.champs
    with source(payload) as (dataset, names, ogr, osr):
        if selection.couche not in names:
            raise TerritoireImportError("Choisissez une couche du GeoPackage.")
        layer = dataset.GetLayerByName(selection.couche)
        schema, spatial = layer_schema(layer,ogr)
        optional = selection.famille in ("systemes", "ah")
        if bool(geom) != spatial and not (optional and not spatial):
            raise TerritoireImportError("Choisissez une couche spatiale ou attributaire compatible avec la cible.")
        if layer.GetFeatureCount() > MAX_ROWS:
            raise TerritoireImportError(f"La couche dépasse {MAX_ROWS} lignes.")
        columns = {schema.GetFieldDefn(i).GetName(): i for i in range(schema.GetFieldCount())}
        for name, mapping in mapped.items():
            if name not in descriptors:
                raise TerritoireImportError("La correspondance vise un champ protégé ou inconnu.")
            if mapping.colonne not in columns:
                raise TerritoireImportError("Choisissez une colonne existante pour chaque correspondance.")
            if mapping.par_libelle and not descriptors[name]["reference"]:
                raise TerritoireImportError("La résolution par libellé concerne les références explicites.")
        missing = [field["label"] for name,field in descriptors.items()
                   if field["required"] and "default" not in field and name not in mapped]
        if missing:
            raise TerritoireImportError("Correspondances obligatoires manquantes : " + ", ".join(missing))
        source_srid = layer_crs(layer) if spatial else None
        transform = transform_layer(layer,srid,osr) if spatial else None
        rows, total, points = [], 0, 0
        for line, feature in enumerate(layer,1):
            total = line
            if line > MAX_ROWS:
                raise TerritoireImportError(f"La couche dépasse {MAX_ROWS} lignes.")
            record = {}
            for name, mapping in mapped.items():
                field = descriptors[name]
                value = feature.GetField(columns[mapping.colonne])
                try:
                    record[name] = scalar(value,"text" if mapping.par_libelle else field["type"])
                    if record[name] is None and field["required"]:
                        reject(line,"Valeur obligatoire.",name)
                except (TypeError, ValueError, OverflowError):
                    reject(line,"Valeur invalide pour le champ.",name)
            if geom and spatial:
                shape = feature.GetGeometryRef()
                if optional and shape is None:
                    rows.append(record)
                    continue
                if shape:
                    points += vertices(shape)
                    if points > MAX_VERTICES:
                        raise TerritoireImportError("La couche dépasse un million de sommets.")
                try:
                    record[geom] = project_feature(feature,shapes,transform,ogr)
                except (TerritoireImportError,RuntimeError) as error:
                    reject(line,str(error) if isinstance(error,TerritoireImportError) else "Géométrie illisible.",geom)
            rows.append(record)
    if not total:
        raise TerritoireImportError("La couche est vide.")
    return rows, f"EPSG:{source_srid}" if source_srid else None


def reference_label(family):
    if family in MANAGEMENT_PARENTS:
        return display_name(family,"r")
    return "coalesce(to_jsonb(r)->>'libelle',to_jsonb(r)->>'designation',r.id::text)"


def resolve_references(db, selection, descriptors, rows, reject):
    for name, mapping in selection.champs.items():
        ref = descriptors[name]["reference"]
        if not ref:
            continue
        expression = reference_label(ref) if mapping.par_libelle else "r.id::text"
        values = sorted({row[name] for row in rows if row.get(name) is not None})
        if not values:
            continue
        results = db.rows(f"SELECT r.id::text AS id, {expression} AS valeur FROM {table(db,ref)} r "
                          f"WHERE ({expression})=ANY(%s)",(values,))
        matches = defaultdict(list)
        for match in results:
            matches[match["valeur"]].append(match["id"])
        for line,row in enumerate(rows,1):
            value = row.get(name)
            if value is None:
                continue
            candidates = matches[value]
            if len(candidates) != 1:
                reject(line,"Référence absente." if not candidates else "Référence ambiguë.",name)
            else:
                row[name] = candidates[0]


def revision(db,families):
    rows = db.rows("SELECT famille::text AS famille,revision FROM " + db.schema +
                   ".web_revisions WHERE famille::text=ANY(%s) ORDER BY famille",(sorted(families),))
    return [(row["famille"],row["revision"]) for row in rows]


def _recordset(db,key):
    return f"jsonb_populate_recordset(NULL::{table(db,key)},%s::jsonb)"


def _check_constraints(db,key,rows,reject,invalid):
    checks = db.rows("""SELECT conname, pg_get_expr(conbin,conrelid) AS expression,
                              ARRAY(SELECT attname::text FROM pg_attribute
                                    WHERE attrelid=conrelid AND attnum=ANY(conkey)
                                    ORDER BY attnum) AS champs
                        FROM pg_constraint WHERE contype='c' AND conrelid=%s::regclass
                        ORDER BY conname""",(table(db,key),))
    if not checks:
        return
    encoded = [{**row,"id":row["id"]} for i,row in enumerate(rows,1) if i not in invalid]
    if not encoded:
        return
    positions = {row["id"]: i for i,row in enumerate(rows,1) if i not in invalid}
    values = ",".join(f"CASE WHEN ({check['expression']}) IS FALSE THEN %s::text END" for check in checks)
    results = db.rows(f"SELECT id::text AS id,array_remove(ARRAY[{values}],NULL) AS violations "
                      f"FROM {_recordset(db,key)} t",
                      (*[c["conname"] for c in checks],Jsonb(encoded)))
    constraint_fields = {check["conname"]:check["champs"] for check in checks}
    for row in results:
        for constraint in row["violations"]:
            message = ("La date de fin doit être supérieure ou égale à la date de début."
                       if constraint.endswith("_periode") else f"Contrainte métier « {constraint} ».")
            reject(positions[row["id"]], message, *constraint_fields[constraint])


def _check_troncons(db,rows,reject,invalid):
    candidates = [row for i,row in enumerate(rows,1) if i not in invalid]
    if not candidates:
        return
    positions = {row["id"]: i for i,row in enumerate(rows,1) if i not in invalid}
    results = db.rows(f"""
        WITH candidats AS (
            SELECT t.*, count(*) OVER (PARTITION BY digue_id,debut_m) AS occurrences,
                   min(debut_m) OVER (PARTITION BY digue_id) AS premier
            FROM {_recordset(db,'troncons_virtuels')} t
        )
        SELECT c.id::text AS id, c.debut_m<0 OR c.debut_m>=ST_Length(d.geom) AS hors_tracé,
               c.occurrences>1 OR EXISTS (SELECT FROM {table(db,'troncons_virtuels')} t
                 WHERE t.digue_id=c.digue_id AND c.debut_m=t.debut_m) AS doublon,
               c.premier<>0 AND NOT EXISTS (SELECT FROM {table(db,'troncons_virtuels')} t
                 WHERE t.digue_id=c.digue_id AND t.debut_m=0) AS sans_origine
        FROM candidats c JOIN {table(db,'digues')} d ON c.digue_id=d.id
    """,(Jsonb(candidates),))
    for row in results:
        if row["hors_tracé"]:
            reject(positions[row["id"]],"Le tronçon dépasse la longueur du tracé.","debut_m")
        if row["sans_origine"]:
            reject(positions[row["id"]],"Première borne obligatoire à zéro.","debut_m")
        if row["doublon"]:
            reject(positions[row["id"]],"Borne déjà présente sur la même digue.","debut_m")


def validate(db,payload,selection,format_source="gpkg"):
    key = selection.famille
    fields,geom,shapes = descriptor(db,key)
    descriptors = {field["name"]:field for field in fields}
    errors, invalid = [], set()
    observed = {key, *(field["reference"] for field in fields
                       if field["name"] in selection.champs and field["reference"])}
    pinned = revision(db,observed)

    error_count = 0

    def reject(line,message,*names):
        nonlocal error_count
        error_count += 1
        invalid.add(line)
        if len(errors) < 100:
            labels = ("Géométrie" if name == geom else descriptors.get(name,{}).get("label") for name in names)
            errors.append({"ligne":line,"champ":", ".join(filter(None,labels)) or None,"message":message})

    source_layer = selection.couche
    if format_source == "zip":
        if key not in TERRITORIES or selection.champs:
            raise TerritoireImportError("Le Shapefile ZIP utilise les champs normalisés des seules familles territoriales.")
        records = import_polygon_layer(payload,business_crs=db.crs,filename="source.zip",
                                       content_type="application/octet-stream",ensemble=TERRITORIES[key],
                                       layer_name=source_layer or None,epsg_only=True)
        source_layer = records[0][2].source_layer
        source_crs = records[0][2].source_crs
        rows = [{"geom":shape.wkb.hex(), **({"insee":code,"nom":name} if key=="communes" else {})}
                for code,name,shape in records]
    else:
        rows, source_crs = read_features(payload,selection,descriptors,geom,shapes,db.crs.srid,reject)
    resolve_references(db,selection,descriptors,rows,reject)
    territory = key in TERRITORIES
    counts = Counter()
    for line,row in enumerate(rows,1):
        if not territory:
            if not row.get("id"):
                row["id"] = str(uuid4())
            counts[row["id"]] += 1
        elif key=="communes":
            code = (row.get("insee") or "").strip().upper()
            name = (row.get("nom") or "").strip()
            row.update(insee=code,nom=name)
            counts[code] += 1
            if not re.fullmatch(r"[0-9]{5}|2[AB][0-9]{3}",code):
                reject(line,"Code INSEE invalide.","insee")
            if not name:
                reject(line,"Nom de commune obligatoire.","nom")
    current_territory = None
    if territory:
        current_territory = territory_state(db,table(db,key),key=="communes")
        if key == "communes":
            for line,row in enumerate(rows,1):
                if counts[row["insee"]] > 1:
                    reject(line,"Code INSEE en double.","insee")
            if not invalid and commune_removal_blocked(db,table(db,key),counts.keys()):
                fail(422,"Des tables référencent les communes. Le retrait doit être examiné par le DBA.")
        elif len(rows) != 1:
            for line in range(1,len(rows)+1):
                reject(line,"Un contour est constitué d’une seule entité.")
    else:
        existing = {r["id"] for r in db.rows(f"SELECT id::text AS id FROM {table(db,key)} "
                                           "WHERE id=ANY(%s::uuid[])",(list(counts),))}
        for line,row in enumerate(rows,1):
            if counts[row["id"]]>1 or row["id"] in existing:
                reject(line,"UUID en double ou déjà présent dans la cible.","id")
        _check_constraints(db,key,rows,reject,invalid)
        if key == "troncons_virtuels":
            _check_troncons(db,rows,reject,invalid)
    preview_fields = [field for field in fields if field["name"] != "id" and (
        field["name"] in selection.champs or format_source == "zip" and key == "communes"
    )]
    preview = []
    if preview_fields:
        for line,row in enumerate(rows,1):
            if line not in invalid:
                preview.append({"ligne":line,"valeurs":[row[field["name"]] for field in preview_fields]})
                if len(preview) == 8:
                    break
    valid_count = len(rows)-len(invalid)
    if revision(db,observed) != pinned:
        conflict("La cible ou un référentiel a changé pendant la prévalidation.")
    return {
        "famille":key, "couche":source_layer, "scr":db.crs.srid, "scr_source":source_crs, "entites":len(rows),
        "admissibles":valid_count, "nombre_erreurs":error_count, "erreurs":errors,
        "apercu":{"colonnes":[field["label"] for field in preview_fields],"lignes":preview},
        "remplacement":current_territory, "champs":list(selection.champs),
        "avertissements":[{"message":f"Reprojection vers EPSG:{db.crs.srid}","effectif":valid_count}]
        if valid_count and source_crs and source_crs != f"EPSG:{db.crs.srid}" else [],
    }, rows, pinned


def apply(db, preview, rows, pinned):
    key = preview["famille"]
    if not privileges(db,key):
        fail(403,"Le compte ne dispose plus des droits requis.")
    if preview["scr"] != db.crs.srid or revision(db,[key for key,_ in pinned]) != pinned:
        conflict("La cible ou un référentiel a changé depuis la prévalidation.")
    if key in TERRITORIES:
        srid = db.crs.srid
        records = [(row.get("insee"),row.get("nom"),
                    ImportedTerritoireGeometry(bytes.fromhex(row["geom"]),preview["couche"],"",srid))
                   for row in rows]
        result = replace_territory(db,TERRITORIES[key],records,preview["remplacement"]["revision"],srid)
        if key == "communes":
            ids = [row["id"] for row in db.rows(f"SELECT id::text AS id FROM {table(db,key)} ORDER BY id")]
        else:
            ids = [1]
            if "nom" in rows[0]:
                db.db.execute(f"UPDATE {table(db,key)} SET nom=%s WHERE id=1",(rows[0]["nom"],))
        return {"effectif":result["effectif"],"precedent":result["precedent"],"identites":ids}
    db.db.execute("SET LOCAL gemapi.contexte_creation = 'reprise'")
    fields, geom, _ = descriptor(db,key)
    columns = ["id", *[field["name"] for field in fields
                       if field["name"] != "id" and field["name"] in preview["champs"]]]
    expressions = [f"t.{quote_identifier(name)}" for name in columns]
    if geom:
        columns.append(geom)
        expressions.append(f"ST_SetSRID(t.{quote_identifier(geom)},{db.crs.srid})")
    result = db.rows(f"INSERT INTO {table(db,key)} ({','.join(map(quote_identifier,columns))}) "
                     f"SELECT {','.join(expressions)} FROM {_recordset(db,key)} t RETURNING id::text AS id",
                     (Jsonb(rows),))
    db.db.execute("SET CONSTRAINTS ALL IMMEDIATE")
    return {"effectif":len(result),"identites":[row["id"] for row in result]}
