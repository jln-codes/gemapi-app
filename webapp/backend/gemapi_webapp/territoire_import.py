"""Lecture SIG sécurisée du territoire administratif importé."""

from __future__ import annotations

from dataclasses import dataclass
from io import BytesIO
from pathlib import Path, PurePosixPath
import re
from tempfile import TemporaryDirectory
import zipfile
import zlib

from gemapi.crs import BusinessCRS, qualified_business_crs


ACCEPTED_TERRITORY_CONTENT_TYPES = {
    "application/geopackage+sqlite3",
    "application/octet-stream",
    "application/zip",
}
MAX_TERRITORY_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_TERRITORY_ZIP_ENTRIES = 32
MAX_TERRITORY_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024
MAX_TERRITORY_ZIP_COMPRESSION_RATIO = 100

_SHAPEFILE_REQUIRED_EXTENSIONS = {".shp", ".shx", ".dbf", ".prj"}
_SHAPEFILE_EXTRACTED_EXTENSIONS = {
    ".shp",
    ".shx",
    ".dbf",
    ".prj",
    ".cpg",
    ".qix",
    ".sbn",
    ".sbx",
}
_WINDOWS_DRIVE_RE = re.compile(r"^[A-Za-z]:")


class TerritoireImportError(ValueError):
    """L'upload SIG ne respecte pas le contrat d'import."""

    def __init__(
        self,
        message: str,
        *,
        available_layers: list[str] | None = None,
    ) -> None:
        super().__init__(message)
        self.available_layers = available_layers or []


class TerritoireImportConfigurationError(RuntimeError):
    """Le runtime webapp ne fournit pas le moteur SIG requis."""


@dataclass(frozen=True)
class ImportedTerritoireGeometry:
    """Résultat validé côté OGR, prêt à être transmis à PostGIS."""

    wkb: bytes
    source_layer: str
    source_crs: str
    target_srid: int


def validate_upload_metadata(filename: str | None, content_type: str | None) -> str:
    """Valide l'enveloppe HTTP sans faire confiance au type MIME seul."""

    if not filename or not filename.strip():
        raise TerritoireImportError("L'en-tête X-Filename est obligatoire.")
    normalized_type = (content_type or "").split(";", 1)[0].strip().lower()
    if normalized_type not in ACCEPTED_TERRITORY_CONTENT_TYPES:
        raise TerritoireImportError("Type de contenu d'import non pris en charge.")
    suffix = Path(filename.strip()).suffix.lower()
    if suffix not in {".gpkg", ".zip"}:
        raise TerritoireImportError("Extension de fichier non prise en charge. Utiliser .gpkg ou .zip.")
    return suffix


def import_territoire_geometry(
    payload: bytes,
    *,
    business_crs: BusinessCRS,
    filename: str,
    content_type: str,
    layer_name: str | None = None,
) -> ImportedTerritoireGeometry:
    return import_polygon_layer(
        payload,
        business_crs=business_crs,
        filename=filename,
        content_type=content_type,
        layer_name=layer_name,
        ensemble="legacy",
    )[0][2]


def import_polygon_layer(
    payload: bytes,
    *,
    business_crs: BusinessCRS,
    filename: str,
    content_type: str,
    ensemble: str,
    layer_name: str | None = None,
    epsg_only: bool = False,
):
    """Lit, valide et reprojette un fichier SIG vers le CRS métier validé."""

    business_crs = qualified_business_crs(business_crs)
    if not payload:
        raise TerritoireImportError("Le fichier importé est vide.")
    if len(payload) > MAX_TERRITORY_UPLOAD_BYTES:
        raise TerritoireImportError("Le fichier importé dépasse la taille maximale.")
    suffix = validate_upload_metadata(filename, content_type)
    selected_layer = layer_name.strip() if layer_name is not None else None
    if selected_layer == "":
        raise TerritoireImportError("Le nom de couche fourni est vide.")

    with TemporaryDirectory(prefix="gemapi-territoire-") as directory:
        root = Path(directory)
        if suffix == ".gpkg":
            source_path = root / "upload.gpkg"
            source_path.write_bytes(payload)
            return _read_ogr_dataset(
                source_path,
                business_crs=business_crs,
                allowed_drivers=["GPKG"],
                layer_name=selected_layer,
                ensemble=ensemble,
                epsg_only=epsg_only,
            )

        try:
            source_path = _extract_single_shapefile_zip(payload, root)
        except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError) as exc:
            raise TerritoireImportError("Archive ZIP endommagée ou compression illisible.") from exc
        return _read_ogr_dataset(
            source_path,
            business_crs=business_crs,
            allowed_drivers=["ESRI Shapefile"],
            layer_name=selected_layer,
            ensemble=ensemble,
            epsg_only=epsg_only,
        )


def _safe_zip_path(name: str) -> PurePosixPath:
    if not name or "\x00" in name or "\\" in name:
        raise TerritoireImportError("Archive ZIP contenant un chemin invalide.")
    if name.startswith("/") or name.startswith("\\") or _WINDOWS_DRIVE_RE.match(name):
        raise TerritoireImportError("Archive ZIP contenant un chemin absolu.")
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts:
        raise TerritoireImportError("Archive ZIP contenant une traversée de chemin.")
    return path


def _validate_zip_members(infos: list[zipfile.ZipInfo]) -> None:
    if len(infos) > MAX_TERRITORY_ZIP_ENTRIES:
        raise TerritoireImportError("Archive ZIP contenant trop d'entrées.")
    total_uncompressed = 0
    for info in infos:
        _safe_zip_path(info.filename)
        if info.flag_bits & 0x1:
            raise TerritoireImportError("Archive ZIP chiffrée refusée.")
        if info.is_dir():
            continue
        total_uncompressed += info.file_size
        if total_uncompressed > MAX_TERRITORY_ZIP_UNCOMPRESSED_BYTES:
            raise TerritoireImportError("Archive ZIP dépassant la taille décompressée maximale.")
        if info.file_size and info.compress_size == 0:
            raise TerritoireImportError("Archive ZIP au ratio de compression invalide.")
        if info.compress_size:
            ratio = info.file_size / info.compress_size
            if ratio > MAX_TERRITORY_ZIP_COMPRESSION_RATIO:
                raise TerritoireImportError("Archive ZIP refusée par limite de ratio de compression.")


def _extract_single_shapefile_zip(payload: bytes, root: Path) -> Path:
    try:
        archive = zipfile.ZipFile(BytesIO(payload))
    except zipfile.BadZipFile as exc:
        raise TerritoireImportError("Archive ZIP illisible.") from exc
    with archive:
        infos = archive.infolist()
        _validate_zip_members(infos)
        files = [info for info in infos if not info.is_dir()]
        shapefiles = [info for info in files if PurePosixPath(info.filename).suffix.lower() == ".shp"]
        if len(shapefiles) != 1:
            raise TerritoireImportError("Archive ZIP ambiguë : elle doit contenir exactement un .shp.")

        shp_path = _safe_zip_path(shapefiles[0].filename)
        shp_directory = shp_path.parent
        shp_stem = shp_path.stem.lower()
        sibling_extensions = {
            PurePosixPath(info.filename).suffix.lower()
            for info in files
            if _safe_zip_path(info.filename).parent == shp_directory
            and PurePosixPath(info.filename).stem.lower() == shp_stem
        }
        missing = sorted(_SHAPEFILE_REQUIRED_EXTENSIONS - sibling_extensions)
        if missing:
            raise TerritoireImportError(
                "Archive ZIP Shapefile incomplète : fichiers manquants " + ", ".join(missing) + "."
            )

        for info in files:
            path = _safe_zip_path(info.filename)
            if path.parent != shp_directory or path.stem.lower() != shp_stem:
                continue
            if path.suffix.lower() not in _SHAPEFILE_EXTRACTED_EXTENSIONS:
                continue
            destination = root.joinpath(*path.parts)
            destination.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(info, "r") as source:
                destination.write_bytes(source.read())

    return root.joinpath(*shp_path.parts)


def _require_gdal():
    try:
        from osgeo import gdal, ogr, osr
    except ModuleNotFoundError as exc:
        raise TerritoireImportConfigurationError(
            "GDAL/OGR est requis pour importer un territoire administratif."
        ) from exc
    gdal.UseExceptions()
    osr.SetPROJEnableNetwork(False)
    return gdal, ogr, osr


def _read_ogr_dataset(
    source_path: Path,
    *,
    business_crs: BusinessCRS,
    allowed_drivers: list[str],
    layer_name: str | None,
    ensemble: str,
    epsg_only: bool,
):
    gdal, ogr, osr = _require_gdal()
    try:
        dataset = gdal.OpenEx(
            str(source_path),
            gdal.OF_VECTOR | gdal.OF_READONLY,
            allowed_drivers=allowed_drivers,
        )
    except RuntimeError as exc:
        raise TerritoireImportError("Fichier SIG illisible par GDAL/OGR.") from exc
    if dataset is None:
        raise TerritoireImportError("Fichier SIG illisible par GDAL/OGR.")
    try:
        layer = _select_layer(dataset, ogr, layer_name)
        return _read_polygon_features(layer, ogr, osr, business_crs, ensemble, epsg_only)
    except RuntimeError as exc:
        if isinstance(exc, TerritoireImportConfigurationError):
            raise
        raise TerritoireImportError("La couche SIG ne peut pas être lue intégralement.") from exc
    finally:
        dataset = None


def _layer_has_geometry(layer: object, ogr: object) -> bool:
    definition = layer.GetLayerDefn()
    if definition.GetGeomFieldCount() <= 0:
        return False
    return layer.GetGeomType() != ogr.wkbNone


def _select_layer(dataset: object, ogr: object, layer_name: str | None) -> object:
    layers = [dataset.GetLayerByIndex(index) for index in range(dataset.GetLayerCount())]
    geometric_layers = [layer for layer in layers if layer and _layer_has_geometry(layer, ogr)]
    available = [layer.GetName() for layer in geometric_layers]
    if layer_name is not None:
        for layer in geometric_layers:
            if layer.GetName() == layer_name:
                return layer
        raise TerritoireImportError(
            f"Couche GeoPackage/Shapefile inexistante : {layer_name}.",
            available_layers=available,
        )
    if not geometric_layers:
        raise TerritoireImportError("Le fichier SIG ne contient aucune couche géométrique.")
    if len(geometric_layers) > 1:
        raise TerritoireImportError(
            "Le fichier SIG contient plusieurs couches géométriques ; "
            "le paramètre layer est obligatoire.",
            available_layers=available,
        )
    return geometric_layers[0]


def _read_polygon_features(
    layer: object,
    ogr: object,
    osr: object,
    business_crs: BusinessCRS,
    ensemble: str,
    epsg_only: bool,
):
    source_srs = layer.GetSpatialRef()
    srs_name = (source_srs.GetName() if source_srs is not None else "") or ""
    srs_datum = (source_srs.GetAttrValue("DATUM") if source_srs is not None else "") or ""
    if (
        source_srs is None
        or not source_srs.ExportToWkt()
        or not (source_srs.IsProjected() or source_srs.IsGeographic())
        or srs_name.lower().startswith("undefined")
        or srs_datum.lower().startswith("unknown")
    ):
        raise TerritoireImportError("CRS source absent ou inexploitable.")
    try:
        source_srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        if source_srs.Validate() != 0:
            raise TerritoireImportError("CRS source absent ou inexploitable.")
        if epsg_only:
            source_srs.AutoIdentifyEPSG()
            code = source_srs.GetAuthorityCode(None)
            standard = osr.SpatialReference()
            if source_srs.GetAuthorityName(None) != "EPSG" or not code or not code.isdecimal() or standard.ImportFromEPSG(int(code)) != 0:
                raise TerritoireImportError("La couche spatiale doit déclarer un SCR EPSG identifiable.")
            standard.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
            if not source_srs.IsSame(standard):
                raise TerritoireImportError("La définition du SCR source ne concorde pas avec son code EPSG.")
            source_srs = standard
        target_srs = osr.SpatialReference()
        if target_srs.ImportFromEPSG(business_crs.srid) != 0:
            raise TerritoireImportConfigurationError(f"CRS cible {business_crs.code} indisponible.")
        target_srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        transform = osr.CoordinateTransformation(source_srs, target_srs)
    except TerritoireImportError:
        raise
    except Exception as exc:
        raise TerritoireImportError("Transformation CRS impossible.") from exc

    records, codes = [], set()
    authority, code = source_srs.GetAuthorityName(None), source_srs.GetAuthorityCode(None)
    source_crs = f"{authority}:{code}" if authority and code else source_srs.ExportToWkt()
    for feature in layer:
        if epsg_only and len(records) >= 20_000:
            raise TerritoireImportError("La couche dépasse 20000 lignes.")
        if records and ensemble != "communes":
            raise TerritoireImportError("Le jeu de données contient plusieurs entités géographiques.")
        insee = name = None
        if ensemble == "communes":
            if any(feature.GetFieldIndex(key) < 0 for key in ("insee", "nom")):
                raise TerritoireImportError("Les attributs insee et nom sont obligatoires.")
            insee = str(feature.GetField("insee") or "").strip().upper()
            name = str(feature.GetField("nom") or "").strip()
            if not re.fullmatch(r"(?:[0-9]{5}|2[AB][0-9]{3})", insee) or not name:
                raise TerritoireImportError(
                    f"Nom ou code INSEE incorrect sur la ligne {len(records)+1}."
                )
            if insee in codes:
                raise TerritoireImportError(f"Code INSEE en double : {insee}.")
            codes.add(insee)
        ref = feature.GetGeometryRef()
        if ref is None:
            raise TerritoireImportError("L’entité ne contient aucune géométrie.")
        geometry = ref.Clone()
        if (
            ensemble == "legacy"
            and geometry.GetGeometryType() == ogr.wkbMultiPolygon
            and geometry.GetGeometryCount() == 1
        ):
            geometry = geometry.GetGeometryRef(0).Clone()
        allowed = (ogr.wkbPolygon,) if ensemble == "legacy" else (ogr.wkbPolygon, ogr.wkbMultiPolygon)
        if geometry.GetGeometryType() not in allowed:
            raise TerritoireImportError(
                "Une géométrie Polygon ou MultiPolygon 2D compatible est requise."
            )
        wkb = _project_geometry(geometry, transform)
        records.append(
            (
                insee,
                name,
                ImportedTerritoireGeometry(wkb, layer.GetName(), source_crs, business_crs.srid),
            )
        )
    if not records:
        raise TerritoireImportError("Le jeu de données ne contient aucune entité.")
    return records


def _project_geometry(geometry, transform):
    if geometry.IsEmpty():
        raise TerritoireImportError("La géométrie importée est vide.")
    if not geometry.IsValid():
        raise TerritoireImportError("La géométrie importée est invalide.")

    try:
        if geometry.Transform(transform) != 0:
            raise TerritoireImportError("Reprojection vers le CRS cible impossible.")
    except TerritoireImportError:
        raise
    except Exception as exc:
        raise TerritoireImportError("Reprojection vers le CRS cible impossible.") from exc
    if geometry.IsEmpty() or not geometry.IsValid():
        raise TerritoireImportError("La géométrie reprojetée est invalide ou vide.")

    return bytes(geometry.ExportToWkb())


class TerritoryTooLarge(TerritoireImportError):
    pass


async def read_limited_body(request, *, limit):
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > limit:
            raise TerritoryTooLarge("Le fichier importé dépasse la taille maximale.")
        body.extend(chunk)
    return bytes(body)
