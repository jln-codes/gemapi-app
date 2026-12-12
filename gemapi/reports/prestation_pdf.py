"""Composition indépendante des fiches et du registre cartographique des prestations.

Les données sont déjà autorisées et lues en PostgreSQL. Ce module n'ouvre
aucune connexion métier et ne reçoit aucun identifiant de session.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date
from io import BytesIO
from pathlib import Path
from time import perf_counter
from xml.sax.saxutils import escape

from matplotlib import get_data_path
from PIL import Image
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import (
    BaseDocTemplate, Flowable, Frame, KeepTogether, LongTable, PageBreak, PageTemplate, Paragraph, Spacer, Table,
    TableStyle,
)

from .prestation_assets import PrestationMap, ReportBasemap, ReportPhoto, map_geometry


MARGIN = 10 * mm
WIDTH = A4[0] - 2 * MARGIN
INK = colors.HexColor("#223344")
BLUE = colors.HexColor("#1764A5")
DARK_BLUE = colors.HexColor("#173E61")
MUTED = colors.HexColor("#526473")
PALE = colors.HexColor("#F5F8FB")
TABLE_HEADER = colors.HexColor("#F3F7FA")
BANDS = (DARK_BLUE, colors.HexColor("#B7D0DF"), colors.HexColor("#D2E2EB"))
AXES = {
    "annee": "Année", "commune": "Commune", "type": "Type de prestation",
    "technicien": "Technicien", "prestataire": "Prestataire", "statut": "Statut",
    "cours_eau": "Cours d’eau", "systemes": "Systèmes d’endiguement", "digues": "Digues",
    "troncons_virtuels": "Tronçons virtuels", "ah": "Aménagements hydrauliques",
    "ah_ouvrage": "Ouvrages constitutifs AH", "ah_sections": "Sections AH", "ah_stockage": "Stockages AH",
    "sites_terrestres": "Sites terrestres",
}
SUPPORT_LABELS = {
    "cours_eau": "cours d’eau", "digues": "digue", "ah_ouvrage": "ouvrage constitutif AH",
    "ah_sections": "section AH", "ah_stockage": "stockage AH", "sites_terrestres": "site terrestre",
    "parties_physiques": "partie physique", "structures_constitutives": "structure constitutive",
    "ouvrages_hydrauliques": "ouvrage hydraulique", "ouvrages_particuliers": "ouvrage particulier",
    "equipements_mesure": "équipement de mesure", "cheminements": "cheminement", "vegetation": "végétation",
}

FONT_DIR = Path(get_data_path()) / "fonts" / "ttf"
FONT = "GemapiReport"
BOLD = "GemapiReportBold"
pdfmetrics.registerFont(TTFont(FONT, str(FONT_DIR / "DejaVuSans.ttf")))
pdfmetrics.registerFont(TTFont(BOLD, str(FONT_DIR / "DejaVuSans-Bold.ttf")))
pdfmetrics.registerFontFamily(FONT, normal=FONT, bold=BOLD)

Progress = Callable[[int, int, str], None]
PhotoLoader = Callable[[str], bytes | None]


def _style(name, size, leading, *, font=FONT, color=INK, **options):
    return ParagraphStyle(name, fontName=font, fontSize=size, leading=leading, textColor=color, **options)


BODY = _style("rapport.corps", 8.1, 10.1)
SMALL = _style("rapport.noter", 7.3, 9.5, color=MUTED)
LABEL = _style("rapport.libelle", 7.2, 9.4, font=BOLD, color=MUTED)
SECTION = _style("rapport.section", 9.5, 12, font=BOLD, color=BLUE, keepWithNext=True)
SUBJECT = _style("rapport.designation", 11.3, 14, font=BOLD, color=DARK_BLUE)
METRIC = _style("rapport.mesures", 7.6, 9.8)
SCOPE = _style("rapport.perimetre", 8.5, 11.1, font=BOLD, color=BLUE)
CAPTION = _style("rapport.legende", 7.4, 9.5, color=MUTED, alignment=TA_CENTER)
TABLE_LABEL = _style("rapport.entete", 8, 10, font=BOLD, color=DARK_BLUE)
TOTAL = _style("rapport.total", 7.4, 10, color=BLUE)
ALERT = _style("rapport.alerte", 7.4, 10, color=MUTED, borderPadding=(4, 0, 4, 0))


def _text(value):
    if value is None or value == "":
        return "—"
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value)


def _paragraph(value, style=BODY):
    return Paragraph(escape(_text(value)).replace("\n", "<br/>"), style)


def _quantity(value, unit):
    if value is None:
        return "—"
    number = str(value).replace(".", ",")
    return " ".join((number, str(unit))) if unit else number


def _number(value, digits=1):
    return f"{value or 0:,.{digits}f}".replace(",", " ").replace(".", ",")


def _date_range(row):
    return f"{_text(row.get('date_debut'))} → {_text(row.get('date_fin'))}"


def _prestation_count(number):
    return f"{number} prestation" + ("s" if number != 1 else "")


def _classification(row):
    return " — ".join((_text(row.get("type")), *(
        f"{label} : {row[key]}" for key, label in (("cote", "Côté"), ("position", "Position"), ("rive", "Rive")) if row.get(key)
    )))


def _communes(row):
    return ", ".join(str(entry["label"]) for entry in row.get("communes", ())) or "Non déterminées"


def _rattachement(row):
    direct = next((p for p in (row.get("parents") or ()) if p["direct"]), None)
    if not direct:
        return "Rattachement non déterminé"
    family = SUPPORT_LABELS.get(direct["famille"], direct["famille"])
    return f"{_text(direct['label'])} ({family})"


def _context(row):
    descriptions = []
    for entry in row.get("parents", ()):
        if not entry["direct"] and entry["famille"] in AXES:
            descriptions.append(f"{AXES[entry['famille']]} : {_text(entry['label'])}")
    return " · ".join(descriptions)


def _mesures(row):
    fields = [f"Parties géométriques : {row.get('geometry_parts') or 0}"]
    for key, label, unit in (("nombre_points", "Points cartographiés", ""),
                             ("longueur_m", "Longueur cartographiée", " m"),
                             ("surface_m2", "Surface cartographiée", " m²")):
        val = row.get(key)
        if val is not None:
            number = str(val) if key == "nombre_points" else _number(val)
            fields.append(f"{label} : {number}{unit}")
    fields.extend((f"Emprise : {_text(row.get('origine_mesures'))}",
                   f"Capture : {_text(row.get('capture_le'))}"))
    return fields


def _sector_line(sector):
    return (f"Intersection avec {sector['label']} : {_number(sector.get('longueur_m'))} m"
            f" · {sector.get('points') or 0} contact(s) ponctuel(s)")


def _totals_lines(totals):
    metrics = (f"Somme des longueurs cartographiées : {_number(totals.get('longueur_m'))} m"
               f"  |  Somme des surfaces cartographiées : {_number(totals.get('surface_m2'))} m²")
    secondary = f"Points cartographiés : {totals.get('nombre_points') or 0}"
    if totals.get("geometry_parts") is not None:
        secondary += f"  |  Parties géométriques : {totals['geometry_parts']}"
    if totals.get("quantites"):
        quantities = " · ".join(_quantity(number, unit) for unit, number in totals["quantites"].items())
        secondary += "  |  Quantités déclarées : " + quantities
    if totals.get("quantites_non_finies"):
        secondary += f"  |  Quantités historiques non finies exclues des sommes : {totals['quantites_non_finies']}"
    return metrics, secondary


def _table(rows, widths, style, *, repeat=0, long=False):
    table = (LongTable if long else Table)(rows, colWidths=widths, repeatRows=repeat,
                                            splitByRow=1, splitInRow=1, hAlign="LEFT", style=TableStyle(style))
    return table


def _detail_card(row):
    measurements = " · ".join(_mesures(row))
    metadata = f"Auteur : {_text(row.get('modifie_par'))}"
    if row.get("date_modification"):
        metadata += " · Dernière modification : " + _text(row["date_modification"])
    if row.get("cree_le"):
        metadata += " · Création : " + _text(row["cree_le"])
    rows = [
        [_paragraph("FICHE DE PRESTATION", SECTION), "", "", ""],
        [_paragraph(row.get("designation"), SUBJECT), "", "", ""],
        [_paragraph("Type", LABEL), _paragraph(_classification(row)), _paragraph("Statut", LABEL), _paragraph(row.get("statut"))],
        [_paragraph("Prestataire", LABEL), _paragraph(row.get("prestataire")), _paragraph("Technicien", LABEL), _paragraph(row.get("technicien"))],
        [_paragraph("Dates", LABEL), _paragraph(_date_range(row)), _paragraph("Quantité déclarée", LABEL),
         _paragraph(_quantity(row.get("quantite"), row.get("unite")))],
        [_paragraph("Communes", LABEL), _paragraph(_communes(row)), "", ""],
        [_paragraph("Mesures", LABEL), _paragraph(measurements, METRIC), "", ""],
    ]
    footer = [[_paragraph("Rattachement : " + _rattachement(row), SMALL)]]
    if context := _context(row):
        footer.append([_paragraph("Contexte patrimonial : " + context, SMALL)])
    footer.append([_paragraph(metadata, SMALL)])
    if sectors := row.get("secteurs"):
        footer.append([_paragraph("\n".join(_sector_line(item) for item in sectors), SMALL)])
    style = [
        ("BACKGROUND", (0, 0), (-1, -1), PALE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
        ("LEFTPADDING", (0, 0), (0, -1), 11),
        ("RIGHTPADDING", (-1, 0), (-1, -1), 11),
    ]
    header_style = [
        ("TOPPADDING", (0, 0), (-1, 0), 7),
        ("SPAN", (0, 0), (-1, 0)),
        ("SPAN", (0, 1), (-1, 1)),
        ("SPAN", (1, 5), (3, 5)),
        ("SPAN", (1, 6), (3, 6)),
    ]
    return [
        _table(rows, (68, WIDTH - 261, 92, 101), style + header_style),
        _table([[_paragraph("Description", LABEL), _paragraph(row.get("description"))]],
               (68, WIDTH - 68), style),
        _table(footer, (WIDTH,), style + [("BOTTOMPADDING", (0, -1), (-1, -1), 9)]),
    ]


class _PhotoPanel(Flowable):
    """Ajuste la hauteur des vignettes dans la place de la fiche en cours."""

    def __init__(self, slots, photo_width, captions, style, loader, on_render):
        super().__init__()
        self.width = WIDTH
        self.photo_width = photo_width
        self.slots = slots
        self.captions = captions
        self.style = style
        self.loader = loader
        self.on_render = on_render
        self.title = _paragraph("PHOTOGRAPHIES", SECTION)

    def wrap(self, avail_width, avail_height):
        _, note_height = self.captions.wrapOn(self.canv, avail_width, avail_height)
        _, title_height = self.title.wrapOn(self.canv, avail_width, avail_height)
        # Laisser la place des légendes courtes. Une note longue peut se
        # poursuivre sur une nouvelle page sans réduire davantage les photos.
        height = min(196, max(136, avail_height - title_height - min(note_height, 28) - 9))
        cells = [ReportPhoto(self.photo_width, height, slot.get("storage_key"), self.loader,
                             self.on_render, bold_font=BOLD) for slot in self.slots]
        self.images = _table([[cells[0], "", cells[1]]], (self.photo_width, 10, self.photo_width), self.style)
        _, self.image_height = self.images.wrapOn(self.canv, avail_width, avail_height)
        self.height = self.image_height + 4 + title_height
        return self.width, self.height

    def draw(self):
        self.title.drawOn(self.canv, 0, self.image_height + 4)
        self.images.drawOn(self.canv, 0, 0)


def _photos(row, loader, on_render):
    images = list(row.get("photos") or ())[:2]
    while len(images) < 2:
        images.append({})
    if not any(slot.get("storage_key") or slot.get("commentaire") for slot in images):
        return [KeepTogether([_paragraph("PHOTOGRAPHIES", SECTION), Spacer(1, 7),
                              _paragraph("Aucune photographie associée", SMALL)])]
    w = (WIDTH - 10) / 2
    notes = [_paragraph(slot.get("commentaire"), CAPTION) if slot.get("commentaire") else "" for slot in images]
    style = [("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 2),
             ("BOTTOMPADDING", (0, 0), (-1, -1), 2), ("LEFTPADDING", (0, 0), (-1, -1), 0),
             ("RIGHTPADDING", (0, 0), (-1, -1), 0)]
    captions = _table([[notes[0], "", notes[1]]], (w, 10, w), style)
    return [_PhotoPanel(images, w, captions, style, loader, on_render), captions]


class _NumberedCanvas(Canvas):
    """ReportLab a terminé la pagination lorsque le total des pages est connu."""

    def __init__(self, *args, footer, checkpoint, **kwargs):
        super().__init__(*args, **kwargs)
        self._states = []
        self._report_footer = footer
        self._checkpoint = checkpoint

    def showPage(self):
        self._checkpoint("Composition des pages")
        self._states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        total = len(self._states)
        for state in self._states:
            self.__dict__.update(state)
            self._checkpoint("Finalisation de la pagination")
            self.setFont(FONT, 7.1)
            self.setFillColor(MUTED)
            self.drawString(MARGIN, 20, self._report_footer)
            self.drawRightString(A4[0] - MARGIN, 20, f"Page {self._pageNumber} / {total}")
            super().showPage()
        super().save()


def _band(node, depth):
    label = AXES.get(node["axis"], node["axis"])
    color = colors.white if depth == 0 else DARK_BLUE
    heading = _style(f"rapport.bandeau.{depth}", 9, 12, font=BOLD, color=color)
    details = _style(f"rapport.bandeau-mesures.{depth}", 7, 9.5, color=color)
    totals = node["totals"]
    count = totals["count"]
    text = "\n".join((_prestation_count(count) + (" distincte" if count == 1 else " distinctes"), *_totals_lines(totals)))
    style = [
        ("BACKGROUND", (0, 0), (0, -1), BANDS[depth]),
        ("LEFTPADDING", (0, 0), (0, -1), 6),
        ("TOPPADDING", (0, 0), (0, -1), 3),
        ("BOTTOMPADDING", (0, 0), (0, -1), 3.5),
    ]
    return _table([[_paragraph(f"{label} : {node['label']}", heading)], [_paragraph(text, details)]],
                  (WIDTH,), style)


def _synthetic_table(rows, path):
    columns = ["Dates", "Prestation", "Intervenants", "Territoire / mesures"]
    context = " > ".join(str(node["label"]) for node in path)
    labelled = bool(context)
    values = [[_paragraph(context, TABLE_LABEL), "", "", ""]] if labelled else []
    values.append([_paragraph(label, TABLE_LABEL) for label in columns])
    for row in rows:
        names = "\n".join((f"Prestataire : {_text(row.get('prestataire'))}",
                           f"Technicien : {_text(row.get('technicien'))}"))
        territory = [
            f"Commune(s) : {_communes(row)}", f"Rattachement : {_rattachement(row)}",
            *(f"{label} : {row[key]}" for key, label in (("cote", "Côté"), ("position", "Position"), ("rive", "Rive")) if row.get(key)),
            *_mesures(row), f"Quantité déclarée : {_quantity(row.get('quantite'), row.get('unite'))}",
        ]
        territory.extend(_sector_line(sector) for sector in row.get("secteurs", ()))
        values.append([
            _paragraph(f"{_text(row.get('date_debut'))}\n{_text(row.get('date_fin'))}"),
            _paragraph(f"{_text(row.get('designation'))}\nType : {_text(row.get('type'))}\nStatut : {_text(row.get('statut'))}"),
            _paragraph(names), _paragraph("\n".join(territory)),
        ])
    head = int(labelled)
    style = [
        ("BACKGROUND", (0, head), (-1, head), TABLE_HEADER),
        ("ROWBACKGROUNDS", (0, head + 1), (-1, -1), (colors.white, colors.HexColor("#F8FAFC"))),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("LINEBELOW", (0, head), (-1, head), 0.6, colors.white),
        ("LINEAFTER", (0, head+1), (2, -1), 2, colors.white),
    ]
    if labelled:
        style.append(("SPAN", (0, 0), (-1, 0)))
    return _table(values, (78, 148, 135, WIDTH - 361), style, repeat=head + 1, long=True)


def _leaves(groups, path=()):
    for group in groups:
        chain = (*path, group)
        if group["children"]:
            yield from _leaves(group["children"], chain)
        else:
            yield chain, group["row_ids"]


class _TimedMaps:
    def __init__(self, provider, count, progress):
        self.provider = provider
        self.count = count
        self.progress = progress
        self.done = 0
        self.map_seconds = 0.0
        self.basemap_seconds = 0.0

    def image_for_extent(self, extent):
        start = perf_counter()
        try:
            return self.provider.image_for_extent(extent)
        finally:
            self.basemap_seconds += perf_counter() - start

    def rendered(self, elapsed):
        self.map_seconds += elapsed

    def render(self):
        self.checkpoint("Cartographie des prestations")
        self.done += 1

    def checkpoint(self, stage):
        self.progress(self.done, self.count + 1, stage)

    def flowable(self, rows, height, *, sector_id=None, prefix=""):
        geometry, context = map_geometry(rows, sector_id)
        return PrestationMap(WIDTH, height, geometry, context, self, self.render, self.rendered,
                             prefix=prefix, body_font=FONT)


def _report_header(canvas, document, *, title, author, brand):
    canvas.saveState()
    canvas.setFillColor(BLUE)
    canvas.setFont(BOLD, 14.4)
    canvas.drawString(MARGIN, A4[1] - 38, title)
    canvas.setFillColor(MUTED)
    canvas.setFont(FONT, 8)
    canvas.drawString(MARGIN, A4[1] - 64, author)
    if brand:
        canvas.drawImage(brand, A4[0] - MARGIN - 120, A4[1] - 54, 120, 38,
                         preserveAspectRatio=True, anchor="ne", mask="auto")
    canvas.restoreState()


def render_report(data, *, kind, basemap="sans", photo_loader: PhotoLoader | None = None,
                  progress: Progress | None = None, logo: bytes | None = None, metrics: dict | None = None):
    """Construit le PDF complet en mémoire ou laisse remonter l'annulation."""
    if kind not in {"fiches", "synthese"}:
        raise ValueError("Type de rapport inconnu.")
    if not data["rows"]:
        raise ValueError("Aucune prestation à imprimer.")
    report_start = perf_counter()
    if progress is None:
        def progress(done, total, stage):
            return None
    detail = kind == "fiches"
    title = "Rapport de prestations — gemapi.app" if detail else "Registre cartographique des prestations"
    footer = "Rapport détaillé de prestations" if detail else "gemapi.app — registre synthétique"
    date_label = date.today().strftime("%d/%m/%Y")
    author = f"Édité par {data['author']} le {date_label}" if data.get("author") else f"Édité le {date_label}"
    brand = None
    if logo:
        with Image.open(BytesIO(logo)) as source:
            copy = source.convert("RGBA")
            copy.thumbnail((480, 152), Image.Resampling.LANCZOS)
            brand = ImageReader(copy)
    rows = {str(row["id"]): row for row in data["rows"]}
    terminal_groups = list(_leaves(data.get("groups", ()))) if not detail else []
    if not detail and not terminal_groups:
        terminal_groups = [((), list(rows))]
    count = len(rows) if detail else len(terminal_groups)
    provider = ReportBasemap(basemap)
    maps = _TimedMaps(provider, count, progress)
    progress(0, count + 1, "Préparation du rapport")

    story = []
    if detail:
        for i, row in enumerate(rows.values()):
            if i % 25 == 0:
                maps.checkpoint("Préparation des fiches")
            if i:
                story.append(PageBreak())
            locality = KeepTogether([_paragraph("LOCALISATION", SECTION), Spacer(1, 6), maps.flowable([row], 207)])
            story.extend((*_detail_card(row), Spacer(1, 7), locality, Spacer(1, 11)))
            story.extend(_photos(row, photo_loader, lambda: maps.checkpoint("Préparation des photographies")))
    else:
        scope = data.get("scope_label") or "Prestations sélectionnées"
        total = data["totals"]
        story.extend((_paragraph(f"Périmètre : {scope}", SCOPE), Spacer(1, 4)))
        if data.get("grouping_label"):
            story.extend((_paragraph("Organisation : " + data["grouping_label"], SMALL), Spacer(1, 6)))
        story.append(_paragraph("Total général : " + _prestation_count(total["count"]), SCOPE))
        story.extend(_paragraph(line, TOTAL) for line in _totals_lines(total))
        for warning in data.get("warnings", ()):
            story.extend((Spacer(1, 4), _paragraph(warning, ALERT)))
        story.append(Spacer(1, 7))
        for index, (path, identifiers) in enumerate(terminal_groups):
            if index % 25 == 0:
                maps.checkpoint("Préparation des groupes")
            if index:
                story.append(PageBreak())
            selected = [rows[str(rid)] for rid in identifiers]
            sector_id = next((node["id"] for node in path if node["axis"] == "troncons_virtuels"), None)
            headers = []
            for level, node in enumerate(path):
                headers.extend((_band(node, level), Spacer(1, 3)))
            contract_map = maps.flowable(selected, 262, sector_id=sector_id, prefix="Emprises enregistrées · ")
            story.extend((KeepTogether([*headers, contract_map]), Spacer(1, 4), _synthetic_table(selected, path)))
    story_ms = (perf_counter() - report_start) * 1000

    output = BytesIO()
    document = BaseDocTemplate(output, pagesize=A4, allowSplitting=1, title=title, author="gemapi.app")
    frame = Frame(MARGIN, 40, WIDTH, A4[1] - 132, leftPadding=0, rightPadding=0,
                  topPadding=0, bottomPadding=0)
    document.addPageTemplates(PageTemplate("rapport", frames=frame, onPage=lambda c, d: _report_header(
        c, d, title=title, author=author, brand=brand)))
    build_start = perf_counter()
    try:
        document.build(story, canvasmaker=lambda *a, **k: _NumberedCanvas(
            *a, footer=footer, checkpoint=maps.checkpoint, **k))
    finally:
        provider.close()
    progress(count + 1, count + 1, "PDF terminé")
    build_ms = (perf_counter() - build_start) * 1000
    size = output.getbuffer().nbytes
    if metrics is not None:
        metrics.update(preparation_pdf_ms=story_ms, fonds_cartographiques_ms=maps.basemap_seconds * 1000,
                       rendu_cartes_ms=maps.map_seconds * 1000, composition_ms=build_ms - maps.map_seconds * 1000,
                       duree_pdf_ms=story_ms + build_ms,
                       octets=size, pages=document.page)
    return output.getvalue()
