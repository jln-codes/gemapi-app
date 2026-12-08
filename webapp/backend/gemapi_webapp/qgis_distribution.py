"""Distribution du kit QGIS préparé pour l’instance PostgreSQL admise."""

from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
from uuid import UUID
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile
from zlib import error as CompressionError

from fastapi import HTTPException, Request
from fastapi.responses import Response

from gemapi.compatibility import MODEL_SIGNATURE, MODEL_STRUCTURE
from .auth import NO_STORE
from .database import BusinessCRSMetadataError, read_business_crs


ARCHIVES = Path("/run/gemapi-qgis")
# Chaque couple (ZIP installable, QGZ source) doit avoir passé la recette croisée.
QUALIFIED_PAIRS = frozenset({
    ("f745bc2bf52fd23c45116239d0c96a2c364ecc951a7a1859cbf7ebfb5f231da1",
     "f38ed4b4b8a66113c66254ef7c9e10aad0bb874ef8c55df5f3930792a4259b46"),
})
MEMBERS = {"gemapi.qgz", "gemapi-app.zip", "LISEZ-MOI.md", "LICENSE", "NOTICE"}
MAX_ARCHIVE_BYTES = 32 * 1024 * 1024


def unavailable(reason, state="indisponible"):
    return HTTPException(503, reason, headers={**NO_STORE, "X-Gemapi-QGIS-State": state})


# Empreinte des identifiants, fournisseurs et URI des couches de la référence 901,
# après remplacement des seuls paramètres adaptés par installed_project().
LAYER_SIGNATURE = "aba0e94e88eff4c356d842899abd2e5577f54590507b3abe618b1cc8e2e5f725"
CONNECTION_URI = re.compile(r"(?:service|dbname|host|hostaddr|port|user|password|authcfg|passfile)\s*=|(?:postgres(?:ql)?://|PG:)", re.I)


def layer_signature(root, service, schema, postgis, srid):
    layers = {}
    entries = []
    # QgsDataSourceUri échappe le schéma de table avec des antislashs. Le schéma
    # de la fonction ST_Dimension est un identificateur SQL entre guillemets.
    table = 'table="' + schema.replace("\\", "\\\\").replace('"', '\\"') + '".'
    dimension = 'sql="' + postgis.replace('"', '""') + '".ST_Dimension('
    for layer in root.findall("./projectlayers/maplayer"):
        uid, provider = layer.findtext("id"), layer.findtext("provider")
        uri = layer.findtext("datasource", "")
        if not uid or uid in layers:
            raise ValueError
        layers[uid] = (provider, uri)
        normalized = uri
        if provider == "postgres":
            prefix = f"service='{service}' key='id' "
            if not uri.startswith(prefix) or table not in uri or layer.get("readOnly") != "1":
                raise ValueError
            normalized = uri[len(prefix):].replace(table, "table=@.", 1).replace(dimension, "sql=@.ST_Dimension(", 1)
            if normalized.startswith("srid="):
                stored = f"srid={srid} "
                if (not normalized.startswith(stored) or
                        layer.findtext("resourceMetadata/crs/spatialrefsys/authid") != f"EPSG:{srid}"):
                    raise ValueError
                normalized = "srid=@ " + normalized[len(stored):]
            if any(layer.find(path) is not None for path in ("extent", "wgs84extent", "resourceMetadata/extent")):
                raise ValueError
        entries.append((uid, provider, normalized))
    return layers, sha256(json.dumps(sorted(entries), ensure_ascii=False).encode()).hexdigest()


def validate_project(content, service, schema, postgis, srid):
    with ZipFile(BytesIO(content)) as project:
        files = project.infolist()
        if len(files) != 1 or not files[0].filename.endswith(".qgs") or files[0].file_size > MAX_ARCHIVE_BYTES:
            raise ValueError
        root = ElementTree.fromstring(project.read(files[0]))
    if (root.tag != "qgis" or root.findtext("properties/GEMAPI/Modele") != "901"
            or root.findtext("projectCrs/spatialrefsys/authid") != f"EPSG:{srid}"):
        raise ValueError
    layers, signature = layer_signature(root, service, schema, postgis, srid)
    if signature != LAYER_SIGNATURE:
        raise ValueError
    tree = list(root.iter("layer-tree-layer"))
    if len(tree) != len(layers) or {node.get("id") for node in tree} != layers.keys():
        raise ValueError
    for node in tree:
        if layers[node.get("id")] != (node.get("providerKey"), node.get("source")):
            raise ValueError
    gps = root.find("ProjectGpsSettings")
    if gps is None or layers.get(gps.get("destinationLayer")) != (
            gps.get("destinationLayerProvider"), gps.get("destinationLayerSource")):
        raise ValueError
    sources = {uri for provider, uri in layers.values() if provider == "postgres"}
    for node in root.iter():
        for value in (node.text or "", *node.attrib.values()):
            if CONNECTION_URI.match(value.lstrip()) and value not in sources:
                raise ValueError
    if any(root.find(path) is not None for path in (
        "mapcanvas/extent", "ProjectViewSettings/DefaultViewExtent", "ProjectViewSettings/PresetFullExtent",
        ".//Layouts//LayoutItem[@type='65639']/Extent",
    )):
        raise ValueError


def read_kit(instance, srid, schema, postgis, digest):
    path = ARCHIVES / f"{instance}-{srid}.zip"
    try:
        with path.open("rb") as handle:
            content = handle.read(MAX_ARCHIVE_BYTES + 1)
    except OSError:
        raise unavailable("Kit QGIS 901 absent ou illisible pour cette instance.") from None
    if len(content) > MAX_ARCHIVE_BYTES or sha256(content).hexdigest() != digest:
        raise unavailable("L’empreinte de l’archive QGIS 901 diffère de la configuration de l’instance.")
    service = "gemapi_" + instance.hex
    try:
        with ZipFile(BytesIO(content)) as archive:
            files = archive.infolist()
            if (len(files) != len(MEMBERS) + 1 or set(archive.namelist()) != MEMBERS | {"manifest.json"}
                    or sum(f.file_size for f in files) > MAX_ARCHIVE_BYTES):
                raise ValueError
            manifest = json.loads(archive.read("manifest.json"))
            hashes = manifest["sha256"]
            if (not isinstance(hashes, dict) or set(hashes) != MEMBERS
                    or manifest["modele"] != 901 or manifest["signature"] != MODEL_SIGNATURE
                    or manifest["instance"] != str(instance) or manifest["schema"] != schema
                    or manifest["postgis"] != postgis or manifest["srid"] != srid or manifest["service"] != service):
                raise ValueError
            if (hashes["gemapi-app.zip"], manifest["projet_reference_sha256"]) not in QUALIFIED_PAIRS:
                raise unavailable("Couple extension/projet QGIS 901 en attente de qualification.", "qualification")
            for name in MEMBERS:
                member = archive.read(name)
                if sha256(member).hexdigest() != hashes[name]:
                    raise ValueError
                if name == "gemapi.qgz":
                    validate_project(member, service, schema, postgis, srid)
    except (BadZipFile, CompressionError, EOFError, ValueError, KeyError, TypeError, RuntimeError, ElementTree.ParseError):
        raise unavailable("Kit QGIS 901 incompatible avec le modèle ou l’instance, ou contenu invalide.") from None
    return content


def register_qgis(app, auth):
    @app.head("/api/qgis/archive", include_in_schema=False)
    @app.get("/api/qgis/archive")
    def archive(request: Request):
        context = request.headers.get("X-Gemapi-Context", "")
        with auth.sessions.transaction(auth.token(request), expected=context, readonly=True) as session:
            if not QUALIFIED_PAIRS:
                raise unavailable("Kit QGIS PostgreSQL 901 en attente de qualification.", "qualification")
            digest = os.getenv("GEMAPI_QGIS_SHA256", "")
            if not re.fullmatch("[0-9a-f]{64}", digest):
                raise unavailable("Aucun kit QGIS 901 configuré pour cette instance.")
            try:
                instance = UUID(os.getenv("FIELD_INSTANCE_ID", ""))
                srid = read_business_crs(session.connection, session.schema).srid
            except (ValueError, BusinessCRSMetadataError):
                raise unavailable("Instance ou SCR du kit QGIS 901 incompatible.") from None
            signature, readable = session.connection.execute(MODEL_STRUCTURE, (session.schema,)).fetchone()
            if signature != MODEL_SIGNATURE or not readable:
                raise unavailable("Le catalogue installé ne correspond pas au modèle PostgreSQL 901 qualifié.")
            postgis = session.connection.execute("""
                SELECT n.nspname FROM pg_catalog.pg_extension e
                JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='postgis'
            """).fetchone()[0]
            schema = session.schema
        content = read_kit(instance, srid, schema, postgis, digest)
        return Response(b"" if request.method == "HEAD" else content, media_type="application/zip", headers={
            "Content-Disposition": 'attachment; filename="gemapi-qgis.zip"', "Content-Length": str(len(content)),
            "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
