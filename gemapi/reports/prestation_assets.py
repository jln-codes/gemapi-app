"""Cartes et photographies privées des rapports de prestations."""

from __future__ import annotations

from collections.abc import Iterable
from io import BytesIO
from math import atan, cos, exp, floor, hypot, isclose, isfinite, log10, pi, radians, sin
from dataclasses import dataclass
import os
from time import monotonic, perf_counter

from PIL import Image, ImageOps, UnidentifiedImageError
import requests
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.platypus import Flowable

from gemapi.cartography import FAMILIES, symbol_part, symbol_parts

from .basemap import BasemapUnavailable, RasterXyzBasemap


BASEMAP_LABELS = {
    "epure": "IGN Plan Épuré",
    "orthophoto": "IGN Orthophotographies",
    "sans": "Sans fond cartographique",
}
PRESTATION_COLOR = colors.HexColor(symbol_part("prestations", "Point")["fill"]["rgb"])
CONTEXT = colors.HexColor("#6B889E")
CAPTION = colors.HexColor("#415669")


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


@dataclass(frozen=True)
class MapFit:
    angle: int
    center: tuple[float, float]
    projected_per_pt: float
    width: float
    height: float

    def project(self, x, y):
        dx, dy = x - self.center[0], y - self.center[1]
        a = radians(self.angle)
        return cos(a)*dx + sin(a)*dy, -sin(a)*dx + cos(a)*dy

    def raster_extent(self):
        a = radians(self.angle)
        half_w = (abs(cos(a))*self.width + abs(sin(a))*self.height)/2
        half_h = (abs(sin(a))*self.width + abs(cos(a))*self.height)/2
        x, y = self.center
        return x-half_w, x+half_w, y-half_h, y+half_h


def _convex_outline(vertices):
    points = sorted(set((x, y) for x, y, *_ in vertices))
    if not points or any(not (isfinite(x) and isfinite(y)) for x, y in points):
        return []
    if len(points) < 3:
        return points

    def chain(ordered):
        boundary = []
        for point in ordered:
            while len(boundary) >= 2:
                a, b = boundary[-2:]
                cross = (b[0]-a[0])*(point[1]-a[1]) - (b[1]-a[1])*(point[0]-a[0])
                if cross > 0:
                    break
                boundary.pop()
            boundary.append(point)
        return boundary[:-1]

    return chain(points) + chain(reversed(points))


def map_fit(geometry, width, height):
    """Recherche angulaire commune dans le repère projeté du cadre imprimé."""
    outline = _convex_outline(_vertices(geometry))
    if not outline:
        return None
    xs, ys = zip(*outline)
    ox, oy = (min(xs)+max(xs))/2, (min(ys)+max(ys))/2
    local = [(x-ox, y-oy) for x, y in outline]
    ground = _ground_scale(oy)
    margin = max(75/ground, .02*max(max(xs)-min(xs), max(ys)-min(ys)))
    safety = 3*72/25.4
    minimum = 7500*.0254/72/ground

    def fit(angle):
        angle = (angle+90)%180-90
        c, s = cos(radians(angle)), sin(radians(angle))
        u, v = zip(*((c*x+s*y, -s*x+c*y) for x, y in local))
        uc, vc = (min(u)+max(u))/2, (min(v)+max(v))/2
        scale = max(minimum, (max(u)-min(u)+2*margin)/(width-2*safety),
                    (max(v)-min(v)+2*margin)/(height-2*safety))
        return MapFit(angle, (ox+c*uc-s*vc, oy+s*uc+c*vc), scale, width*scale, height*scale)

    def choose(angles):
        candidates = [fit(angle) for angle in angles]
        best_scale = min(candidate.projected_per_pt for candidate in candidates)
        return min((f for f in candidates if isclose(f.projected_per_pt, best_scale, rel_tol=1e-10)),
                   key=lambda f: (abs(f.angle), f.angle))

    north = fit(0)
    coarse = choose(range(0, 180, 10))
    best = choose(range(coarse.angle-10, coarse.angle+11))
    return best if north.projected_per_pt/best.projected_per_pt >= 1.10-1e-12 else north


def _map_parts(parts, fit):
    def coordinates(value):
        if value and isinstance(value[0], (float, int)):
            return fit.project(*value[:2])
        return [coordinates(child) for child in value]

    return [(kind, coordinates(coords), *symbol) for kind, coords, *symbol in parts]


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

    def image_for_extent(self, extent, *, target_width_px=None):
        label = BASEMAP_LABELS[self.selection]
        if self.selection == "sans":
            return None, label
        key = tuple(extent)
        if (self.provider is not None and self.network_budget > 0 and self.failed_requests < 2
                and key not in self.failed_extents):
            started = monotonic()
            try:
                payload = self.provider.image_for_extent(*key, deadline=started + self.network_budget,
                                                         **({"target_width_px": target_width_px} if target_width_px else {}))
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


def _context_parts(geometry, family, designation=None):
    styles = FAMILIES.get(family, {}).get("styles", {})
    for kind, coords in _parts(geometry):
        if style := styles.get("Line" if kind == "LineString" else kind):
            yield kind, coords, {
                "family": family, "parts": symbol_parts(family, kind),
                "designation": designation, "labels": style.get("labels", {}),
            }
        else:
            yield kind, coords


def context_legend(context):
    entries = {}
    for _, _, *style in context:
        if not style:
            entries[None] = ("Patrimoine de contexte", CONTEXT, CONTEXT)
            continue
        family = style[0]["family"]
        part = style[0]["parts"][0]
        if part["kind"] == "markers_along_line":
            part = part["symbol"]["parts"][0]
        stroke = colors.HexColor(part["stroke"]["rgb"])
        fill = colors.HexColor((part.get("fill") or part["stroke"])["rgb"])
        entries[family] = (FAMILIES[family]["label"] + " · contexte", stroke, fill)
    return entries.values()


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
        elif row.get("statut_id") or row.get("statut"):
            status = row.get("statut_id") or row.get("statut")
            geometry.extend((kind, coords, symbol_part("prestations", kind, status))
                            for kind, coords in parts)
        else:
            geometry.extend(parts)
        if sector_id:
            for sector in row.get("secteurs", ()):
                if str(sector["id"]) == str(sector_id) and sector["id"] not in seen:
                    seen.add(sector["id"])
                    context.extend(_context_parts(sector.get("geom"), "troncons_virtuels"))
        else:
            support = row.get("support_geom")
            parent = next((p for p in (row.get("parents") or ()) if p["direct"]), None)
            key = (parent["famille"], parent["id"]) if parent else None
            if support and key not in seen:
                seen.add(key)
                context.extend(_context_parts(support, parent["famille"] if parent else None,
                                              parent.get("label") if parent else None))
    return geometry, context


def _marker(canvas, x, y, radius, shape):
    if shape == "circle":
        canvas.circle(x, y, radius, stroke=1, fill=1)
    elif shape == "square":
        canvas.rect(x-radius, y-radius, 2*radius, 2*radius, stroke=1, fill=1)
    else:
        vertices = {
            "diamond": ((0, 1), (1, 0), (0, -1), (-1, 0)),
            "triangle": ((0, 1), (1, -0.85), (-1, -0.85)),
            "hexagon": ((-0.55, 0.9), (0.55, 0.9), (1, 0), (0.55, -0.9), (-0.55, -0.9), (-1, 0)),
            "cross_fill": ((-.35, 1), (.35, 1), (.35, .35), (1, .35), (1, -.35), (.35, -.35),
                           (.35, -1), (-.35, -1), (-.35, -.35), (-1, -.35), (-1, .35), (-.35, .35)),
        }[shape]
        path = canvas.beginPath()
        path.moveTo(x+radius*vertices[0][0], y+radius*vertices[0][1])
        for dx, dy in vertices[1:]:
            path.lineTo(x+radius*dx, y+radius*dy)
        path.close()
        canvas.drawPath(path, stroke=1, fill=1)


def _draw_bounds(canvas, coords, parts, scale_x, scale_y, xmin, ymin):
    if len(coords) < 2:
        return
    for part in parts:
        last = part["placement"] == "LastVertex"
        x, y = coords[-1 if last else 0][:2]
        nx, ny = coords[-2 if last else 1][:2]
        px, py = (x-xmin)*scale_x, (y-ymin)*scale_y
        dx, dy = (nx-x)*scale_x, (ny-y)*scale_y
        length = hypot(dx, dy)
        if not length:
            continue
        mark = part["symbol"]["parts"][0]
        radius = mark["size"]["value"]*mm/2
        hx, hy = (-dy*radius/length, dx*radius/length) if part["rotate"] else (0, radius)
        canvas.setStrokeColor(colors.HexColor(mark["stroke"]["rgb"]))
        canvas.setLineWidth(mark["stroke_width"]["value"]*mm)
        canvas.line(px-hx, py-hy, px+hx, py+hy)


def _stroke_mercator(canvas, parts, scale_x, scale_y, xmin, ymin, context=False):
    for kind, coords, *symbols in parts:
        canvas.saveState()
        try:
            style = symbols[0] if symbols and isinstance(symbols[0], dict) else {}
            context_parts = style.get("parts")
            if context_parts and context_parts[0]["kind"] == "markers_along_line":
                _draw_bounds(canvas, coords, context_parts, scale_x, scale_y, xmin, ymin)
                continue
            neutral = context and not context_parts
            part = context_parts[0] if context_parts else style or symbol_part(
                "desordres" if symbols else "prestations", kind)
            stroke = colors.HexColor(part["stroke"]["rgb"])
            fill = colors.HexColor((part.get("fill") or part["stroke"])["rgb"])
            if symbols and isinstance(symbols[0], tuple):
                stroke, fill = symbols[0][:2]
                if kind == "Point" and len(symbols[0]) > 2:
                    stroke = symbols[0][2]
            canvas.setStrokeColor(CONTEXT if neutral else stroke)
            canvas.setFillColor(CONTEXT if neutral else fill)
            canvas.setLineWidth(0.9 if neutral else part["stroke_width"]["value"]*mm)
            if kind == "Point":
                x, y = coords[:2]
                radius = 2.1 if neutral else part["size"]["value"]*mm/2
                _marker(canvas, (x-xmin)*scale_x, (y-ymin)*scale_y, radius,
                        "circle" if neutral else part["shape"])
                continue
            if not neutral:
                pattern = {"dash": (6, 3.75), "dot": (1.5, 3), "dash dot": (6, 3, 1.5, 3)}
                canvas.setDash(pattern.get(part.get("pattern"), []))
                canvas.setLineCap(1)
                canvas.setLineJoin(1)
                if kind == "Polygon":
                    canvas.setFillAlpha((part.get("fill") or {}).get("alpha", 0))
            path = canvas.beginPath()
            for points in ([coords] if kind == "LineString" else coords):
                if not points:
                    continue
                x, y = points[0][:2]
                path.moveTo((x-xmin)*scale_x, (y-ymin)*scale_y)
                for x, y, *_ in points[1:]:
                    path.lineTo((x-xmin)*scale_x, (y-ymin)*scale_y)
                if kind == "Polygon":
                    path.close()
            canvas.drawPath(path, fill=int(kind == "Polygon" and not neutral and bool(part.get("fill"))), stroke=1, fillMode=0)
        finally:
            canvas.restoreState()


def _label_context(canvas, parts, fit, font):
    used = set()
    boxes = []
    scale = 1 / fit.projected_per_pt
    canvas.saveState()
    for kind, coords, *styles in parts:
        if not styles:
            continue
        style = styles[0]
        designation = style["designation"]
        labels = style["labels"]
        key = (style["family"], designation)
        if not designation or not labels.get("enabled") or not labels.get("color") or key in used:
            continue
        xs, ys = zip(*_vertices([(kind, coords)]))
        x = ((min(xs) + max(xs) + fit.width) / 2) * scale
        y = ((min(ys) + max(ys) + fit.height) / 2) * scale
        # Conserver les dimensions imprimées qualifiées avant les essais typographiques QGIS.
        size = 8
        halo = mm
        if kind == "Point":
            y += style["parts"][0]["size"]["value"] * mm / 2 + halo
        half = canvas.stringWidth(designation, font, size) / 2
        box = (x - half - halo, y - halo, x + half + halo, y + size + halo)
        left, bottom, right, top = box
        if left < 0 or bottom < 0 or right > fit.width * scale or top > fit.height * scale:
            continue
        if any(left < r and right > l and bottom < t and top > b for l, b, r, t in boxes):
            continue
        boxes.append(box)
        used.add(key)
        canvas.setFont(font, size)
        rgba = labels["buffer"]["bufferColor"].split(",")[:4]
        canvas.setStrokeColor(colors.Color(*(int(c) / 255 for c in rgba)))
        canvas.setLineWidth(2 * halo)
        canvas.setLineJoin(1)
        canvas.setFillColor(colors.HexColor(labels["color"]))
        canvas.drawCentredString(x, y, designation, mode=2)
        canvas.drawCentredString(x, y, designation)
    canvas.restoreState()


def _decorations(canvas, width, fit):
    """Nord géographique (méridien vertical en EPSG:3857) et échelle locale."""
    ground_width = fit.width * _ground_scale(fit.center[1])
    target = ground_width / 6
    factor = 10 ** floor(log10(target))
    distance = max(k * factor for k in (1, 2, 5) if k * factor <= target)
    bar = distance * width / ground_width
    canvas.setStrokeColor(CAPTION)
    canvas.setFillColor(CAPTION)
    canvas.setLineWidth(1)
    x, y = 2, 22
    canvas.line(x, y, x + bar, y)
    for end in (x, x+bar):
        canvas.line(end, y-2, end, y+2)
    canvas.setFont("Helvetica", 8)
    label = f"{distance / 1000:g} km" if distance >= 1000 else f"{distance:g} m"
    canvas.drawCentredString(x + bar / 2, y + 5, label)
    canvas.saveState()
    canvas.translate(width-17, 26)
    canvas.rotate(-fit.angle)
    arrow = canvas.beginPath()
    arrow.moveTo(0, 8)
    arrow.lineTo(-3, -5)
    arrow.lineTo(3, -5)
    arrow.close()
    canvas.drawPath(arrow, stroke=0, fill=1)
    canvas.restoreState()
    canvas.setFont("Helvetica-Bold", 8)
    a = radians(fit.angle)
    canvas.drawCentredString(width-17+12*sin(a), 23+12*cos(a), "N")


class PrestationMap(Flowable):
    """Fond en raster, emprises et encadrement en vecteur dans le PDF."""

    def __init__(self, width, map_height, geometry, context, basemap, on_render, on_drawn, *,
                 prefix="", body_font="Helvetica"):
        super().__init__()
        self.width = width
        self.height = map_height + 46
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
        fit = map_fit(self.geometry, self.width, self.map_height)
        caption = "Localisation indisponible"
        canvas.setStrokeColor(colors.HexColor("#646464"))
        canvas.setLineWidth(0.6)
        offset = 46
        if fit:
            extent = fit.raster_extent()
            raster_width = max(1, round(1100*(extent[1]-extent[0])/fit.width))
            image, caption = self.basemap.image_for_extent(extent, target_width_px=raster_width)
            canvas.saveState()
            canvas.translate(0, offset)
            crop = canvas.beginPath()
            crop.rect(0, 0, self.width, self.map_height)
            canvas.clipPath(crop, stroke=0)
            scale = 1/fit.projected_per_pt
            if image:
                xmin, xmax, ymin, ymax = extent
                canvas.saveState()
                canvas.translate(self.width/2, self.map_height/2)
                canvas.rotate(-fit.angle)
                canvas.drawImage(image, (xmin-fit.center[0])*scale, (ymin-fit.center[1])*scale,
                                 (xmax-xmin)*scale, (ymax-ymin)*scale)
                canvas.restoreState()
            context_parts = _map_parts(self.context, fit)
            _stroke_mercator(canvas, context_parts, scale, scale,
                             -fit.width/2, -fit.height/2, context=True)
            _label_context(canvas, context_parts, fit, self.body_font)
            _stroke_mercator(canvas, _map_parts(self.geometry, fit), scale, scale,
                             -fit.width/2, -fit.height/2)
            canvas.restoreState()
            _decorations(canvas, self.width, fit)
        else:
            canvas.setFont(self.body_font, 9)
            canvas.setFillColor(CAPTION)
            canvas.drawCentredString(self.width / 2, offset + self.map_height / 2, caption)
        canvas.rect(0, offset, self.width, self.map_height)
        canvas.setFont(self.body_font, 8)
        canvas.setFillColor(CAPTION)
        for index, line in enumerate(reversed(simpleSplit(self.prefix + caption, self.body_font, 8, self.width))):
            canvas.drawString(0, 3 + index*10, line)
        self.on_drawn(perf_counter() - start)


class ReportPhoto(Flowable):
    """Conserve le ratio et dégrade un média absent sans exposer son chemin."""

    def __init__(self, storage_key, loader, on_render):
        super().__init__()
        self.storage_key = storage_key
        self.loader = loader
        self.on_render = on_render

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

    def prepare(self):
        self.on_render()
        self.image = self._image()
        return self.image is not None

    def fit(self, width, height):
        pixels_x, pixels_y = self.image.getSize()
        ratio = min(width/pixels_x, height/pixels_y, 72/150)
        self.width, self.height = pixels_x*ratio, pixels_y*ratio
        self.hAlign = "CENTER"
        return self

    def draw(self):
        if self.image:
            self.canv.drawImage(self.image, 0, 0, self.width, self.height)
