"""Cartes et photographies privées des rapports de prestations."""

from __future__ import annotations

from collections.abc import Iterable
from io import BytesIO
from math import atan, cos, exp, floor, isfinite, log10, pi
import os
from time import monotonic, perf_counter

from PIL import Image, ImageOps, UnidentifiedImageError
import requests
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
from reportlab.platypus import Flowable

from .basemap import BasemapUnavailable, RasterXyzBasemap


BASEMAP_LABELS = {
    "epure": "IGN Plan Épuré",
    "orthophoto": "IGN Orthophotographies",
    "sans": "Sans fond cartographique",
}
PINK = colors.HexColor("#BE0054")
CONTEXT = colors.HexColor("#6B889E")
CAPTION = colors.HexColor("#415669")
PHOTO_BACKGROUND = colors.HexColor("#F3F7FA")


def _parts(geometry):
    """Itère sur les points, lignes et polygones, anneaux intérieurs compris."""
    if not geometry:
        return
    kind = geometry["type"]
    if kind == "GeometryCollection":
        for element in geometry["geometries"]:
            yield from _parts(element)
    elif kind.startswith("Multi"):
        yield from ((kind[5:], element) for element in geometry["coordinates"])
    else:
        yield kind, geometry["coordinates"]


def _vertices(parts):
    for kind, coords, *_ in parts:
        if kind == "Point":
            yield coords
        elif kind == "LineString":
            yield from coords
        elif kind == "Polygon":
            for ring in coords:
                yield from ring


def _ground_scale(y):
    return cos(2 * atan(exp(y / 6378137)) - pi / 2)


def _extent(main, context, aspect, width_pt):
    xmin = ymin = float("inf")
    xmax = ymax = -float("inf")
    for x, y, *_ in _vertices(main or context):
        if not (isfinite(x) and isfinite(y)):
            continue
        xmin, xmax = min(x, xmin), max(x, xmax)
        ymin, ymax = min(y, ymin), max(y, ymax)
    if xmin > xmax or ymin > ymax:
        return None
    xmid, ymid = (xmin + xmax) / 2, (ymin + ymax) / 2
    # L'échelle nominale 1:7 500 évite d'agrandir exagérément un repère
    # isolé. Le cadrage s'élargit pour les emprises plus étendues.
    ground_min = width_pt * 0.0254 / 72 * 7500
    width = max((xmax - xmin) * 1.28, ground_min / _ground_scale(ymid))
    height = max((ymax - ymin) * 1.28, width / aspect)
    width = max(width, height * aspect)
    return xmid - width / 2, xmid + width / 2, ymid - height / 2, ymid + height / 2


class ReportBasemap:
    """Client XYZ propre à une génération et repli rapide si le service échoue."""

    def __init__(self, selection: str):
        self.selection = selection
        self.session = requests.Session() if selection != "sans" else None
        self.provider = None
        self.network_budget = 40.0 if selection == "epure" else 12.0
        self.failed_extents = set()
        self.failed_requests = 0
        url = os.getenv("BASEMAP_RASTER_URL", "").strip()
        if url and self.session is not None:
            options = {}
            if selection == "orthophoto":
                options.update(tilejson_path="/basemap/ign-ortho.json", tile_format="jpeg",
                               tile_size_px=256, label=BASEMAP_LABELS["orthophoto"])
            try:
                self.provider = RasterXyzBasemap(url, session=self.session, timeout=40.0 if selection == "epure" else 2.5,
                                                target_width_px=820, **options)
            except ValueError:
                self.provider = None

    def close(self):
        if self.session is not None:
            self.session.close()

    def image_for_extent(self, extent):
        label = BASEMAP_LABELS[self.selection]
        if self.selection == "sans":
            return None, label
        key = tuple(extent)
        if (self.provider is not None and self.network_budget > 0 and self.failed_requests < 2
                and key not in self.failed_extents):
            started = monotonic()
            try:
                payload = self.provider.image_for_extent(*key, deadline=started + self.network_budget)
                if payload:
                    with Image.open(BytesIO(payload)) as raster:
                        rgb = raster.convert("RGB")
                        if any(low != high for low, high in rgb.getextrema()):
                            attribution = self.provider.attribution
                            self.failed_requests = 0
                            return ImageReader(rgb), " · ".join(filter(None, (label, attribution)))
            except (BasemapUnavailable, OSError, ValueError):
                self.failed_requests += 1
            finally:
                self.network_budget -= monotonic() - started
            self.failed_extents.add(key)
        return None, f"{label} indisponible — carte sans fond"


def map_geometry(rows: Iterable[dict], sector_id: str | None = None, *, symbol=None):
    """Conserve l’emprise historique et les tracés de situation du contexte."""
    geometry = []
    context = []
    seen = set()
    for row in rows:
        parts = _parts(row.get("geom"))
        if symbol:
            palette = symbol(row)
            geometry.extend((kind, coords, palette) for kind, coords in parts)
        else:
            geometry.extend(parts)
        if sector_id:
            for sector in row.get("secteurs", ()):
                if str(sector["id"]) == str(sector_id) and sector["id"] not in seen:
                    seen.add(sector["id"])
                    context.extend(_parts(sector.get("geom")))
        else:
            support = row.get("support_geom")
            parent = next((p for p in (row.get("parents") or ()) if p["direct"]), None)
            key = (parent["famille"], parent["id"]) if parent else None
            if support and key not in seen:
                seen.add(key)
                context.extend(_parts(support))
    return geometry, context


def _stroke_mercator(canvas, parts, scale_x, scale_y, xmin, ymin, context=False):
    for kind, coords, *symbols in parts:
        stroke, fill = symbols[0] if symbols else (PINK, colors.HexColor("#DC80A7"))
        canvas.setStrokeColor(CONTEXT if context else stroke)
        canvas.setLineWidth(0.9 if context else 2.0)
        if kind == "Point":
            x, y = coords[:2]
            canvas.setFillColor(CONTEXT if context else fill)
            canvas.circle((x - xmin) * scale_x, (y - ymin) * scale_y, 2.1 if context else 4.2,
                          stroke=int(bool(symbols)), fill=1)
            continue
        path = canvas.beginPath()
        for points in ([coords] if kind == "LineString" else coords):
            if not points:
                continue
            x, y = points[0][:2]
            path.moveTo((x - xmin) * scale_x, (y - ymin) * scale_y)
            for x, y, *_ in points[1:]:
                path.lineTo((x - xmin) * scale_x, (y - ymin) * scale_y)
            if kind == "Polygon":
                path.close()
        if kind == "Polygon" and not context:
            canvas.setFillColor(fill)
        canvas.drawPath(path, fill=int(kind == "Polygon" and not context), stroke=1, fillMode=0)


def _decorations(canvas, width, height, extent):
    """Échelle locale approchée au centre Web Mercator et nord de la carte."""
    xmin, xmax, ymin, ymax = extent
    ground_factor = _ground_scale((ymin + ymax) / 2)
    ground_width = (xmax - xmin) * ground_factor
    target = ground_width / 6
    factor = 10 ** floor(log10(target))
    distance = max(k * factor for k in (1, 2, 5) if k * factor <= target)
    bar = distance * width / ground_width
    x, y = 10, 10
    canvas.setStrokeColor(colors.white)
    canvas.setLineWidth(3.2)
    canvas.line(x, y, x + bar, y)
    canvas.setStrokeColor(colors.HexColor("#334A5D"))
    canvas.setFillColor(colors.HexColor("#334A5D"))
    canvas.setLineWidth(1)
    canvas.line(x, y, x + bar, y)
    canvas.line(x, y - 2, x, y + 2)
    canvas.line(x + bar, y - 2, x + bar, y + 2)
    canvas.setFont("Helvetica", 7)
    label = f"{distance / 1000:g} km" if distance >= 1000 else f"{distance:g} m"
    canvas.drawCentredString(x + bar / 2, y + 5, label)
    canvas.setFont("Helvetica-Bold", 8)
    north_x, north_y = width - 14, height - 19
    canvas.drawCentredString(north_x, north_y + 7, "N")
    arrow = canvas.beginPath()
    arrow.moveTo(north_x, north_y + 3)
    arrow.lineTo(north_x - 2.8, north_y - 6)
    arrow.lineTo(north_x + 2.8, north_y - 6)
    arrow.close()
    canvas.drawPath(arrow, stroke=0, fill=1)


class PrestationMap(Flowable):
    """Fond en raster, emprises et encadrement en vecteur dans le PDF."""

    def __init__(self, width, map_height, geometry, context, basemap, on_render, on_drawn, *,
                 prefix="", body_font="Helvetica"):
        super().__init__()
        self.width = width
        self.height = map_height + 13
        self.map_height = map_height
        self.geometry = geometry
        self.context = context
        self.basemap = basemap
        self.on_render = on_render
        self.on_drawn = on_drawn
        self.prefix = prefix
        self.body_font = body_font

    def draw(self):
        self.on_render()
        start = perf_counter()
        canvas = self.canv
        extent = _extent(self.geometry, self.context, self.width / self.map_height, self.width)
        caption = "Localisation indisponible"
        canvas.setStrokeColor(colors.HexColor("#646464"))
        canvas.setLineWidth(0.6)
        if extent:
            image, caption = self.basemap.image_for_extent(extent)
            canvas.saveState()
            canvas.translate(0, 13)
            crop = canvas.beginPath()
            crop.rect(0, 0, self.width, self.map_height)
            canvas.clipPath(crop, stroke=0)
            if image:
                canvas.drawImage(image, 0, 0, self.width, self.map_height)
            xmin, xmax, ymin, ymax = extent
            sx, sy = self.width / (xmax - xmin), self.map_height / (ymax - ymin)
            _stroke_mercator(canvas, self.context, sx, sy, xmin, ymin, context=True)
            _stroke_mercator(canvas, self.geometry, sx, sy, xmin, ymin)
            _decorations(canvas, self.width, self.map_height, extent)
            canvas.restoreState()
        else:
            canvas.setFont(self.body_font, 9)
            canvas.setFillColor(CAPTION)
            canvas.drawCentredString(self.width / 2, 13 + self.map_height / 2, caption)
        canvas.rect(0, 13, self.width, self.map_height)
        canvas.setFont(self.body_font, 7)
        canvas.setFillColor(CAPTION)
        canvas.drawString(0, 3.5, self.prefix + caption)
        self.on_drawn(perf_counter() - start)


class ReportPhoto(Flowable):
    """Conserve le ratio et dégrade un média absent sans exposer son chemin."""

    def __init__(self, width, height, storage_key, loader, on_render, *, bold_font="Helvetica-Bold",
                 absent_label="Aucune photographie associée"):
        super().__init__()
        self.width = width
        self.height = height
        self.storage_key = storage_key
        self.loader = loader
        self.on_render = on_render
        self.bold_font = bold_font
        self.absent_label = absent_label

    def _image(self):
        if not self.storage_key or not self.loader:
            return None

        try:
            content = self.loader(self.storage_key)
            if not content:
                return None
            with Image.open(BytesIO(content)) as source:
                if source.width * source.height > 25_000_000:
                    return None
                if source.format == "JPEG":
                    source.draft("RGB", (850, 850))
                photo = ImageOps.exif_transpose(source)
                photo.thumbnail((850, 850), Image.Resampling.LANCZOS)
                thumb = BytesIO()
                photo.convert("RGB").save(thumb, "JPEG", quality=86)
                thumb.seek(0)
            return ImageReader(thumb)
        except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError):
            return None

    def draw(self):
        self.on_render()
        canvas = self.canv
        image = self._image()
        if image:
            canvas.drawImage(image, 0, 0, self.width, self.height, preserveAspectRatio=True, anchor="c")
            return
        canvas.setFillColor(PHOTO_BACKGROUND)
        canvas.rect(0, 0, self.width, self.height, stroke=0, fill=1)
        canvas.setFillColor(CAPTION)
        canvas.setFont(self.bold_font, 8)
        text = "Photographie indisponible" if self.storage_key else self.absent_label
        canvas.drawCentredString(self.width / 2, self.height / 2, text)
