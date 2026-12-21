"""Charte, pagination et cartographie communes aux rapports métier."""

from collections import Counter
from datetime import date
from io import BytesIO
from pathlib import Path
from time import perf_counter
from xml.sax.saxutils import escape

from matplotlib import get_data_path
from PIL import Image
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import BaseDocTemplate, Frame, KeepTogether, LongTable, PageBreak, PageTemplate, Paragraph, Spacer, Table, TableStyle

from .prestation_assets import CONTEXT, PrestationMap, ReportPhoto, map_geometry

MARGIN = 10 * mm
WIDTH = A4[0] - 2 * MARGIN
FRAME_HEIGHT = A4[1] - 132
INK = colors.HexColor("#263831")
BLUE = colors.HexColor("#345E50")
DARK_BLUE = colors.HexColor("#28483F")
MUTED = colors.HexColor("#476055")
PALE = colors.HexColor("#F5F8F6")
TABLE_HEADER = colors.HexColor("#ECF3EF")
BANDS = (DARK_BLUE, colors.HexColor("#C1DACF"), colors.HexColor("#DFEBE4"))

FONT_DIR = Path(get_data_path()) / "fonts" / "ttf"
FONT = "GemapiReport"
BOLD = "GemapiReportBold"
pdfmetrics.registerFont(TTFont(FONT, str(FONT_DIR / "DejaVuSans.ttf")))
pdfmetrics.registerFont(TTFont(BOLD, str(FONT_DIR / "DejaVuSans-Bold.ttf")))
pdfmetrics.registerFontFamily(FONT, normal=FONT, bold=BOLD)


def _style(name, size, leading, *, font=FONT, color=INK, **options):
    return ParagraphStyle(name, fontName=font, fontSize=size, leading=leading, textColor=color, **options)


BODY = _style("rapport.corps", 8.1, 10.1)
SMALL = _style("rapport.noter", 7.3, 9.5, color=MUTED)
LABEL = _style("rapport.libelle", 7.2, 9.4, font=BOLD, color=MUTED)
SECTION = _style("rapport.section", 9.5, 12, font=BOLD, color=BLUE, keepWithNext=True)
SUBJECT = _style("rapport.designation", 11.3, 14, font=BOLD, color=DARK_BLUE)
SCOPE = _style("rapport.perimetre", 8.5, 11.1, font=BOLD, color=BLUE)
TABLE_LABEL = _style("rapport.entete", 8, 10, font=BOLD, color=DARK_BLUE)
ALERT = _style("rapport.alerte", 7.4, 10, color=MUTED, borderPadding=(4, 0, 4, 0))


def _text(value):
    if value is None or value == "":
        return "—"
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value)


def _paragraph(value, style=BODY):
    return Paragraph(escape(_text(value)).replace("\n", "<br/>"), style)



def association_paragraphs(row, *, disorders=False):
    links = row.get("associations", ())
    groups = (("Prestations associées", links),) if disorders else (
        ("Composants associés", [link for link in links if link["famille"] != "desordres"]),
        ("Désordres associés", [link for link in links if link["famille"] == "desordres"]),
    )
    for title, items in groups:
        if items:
            homonyms = Counter((link["famille"],link["designation"]) for link in items)
            yield _paragraph(title, SECTION)
            for link in items:
                role = "Contributive" if link["contribue_emprise"] else "Informative"
                identity = f" · {link['id']}" if homonyms[link["famille"],link["designation"]] > 1 else ""
                parent = f" · {link['parent']}" if link.get("parent") else ""
                yield _paragraph(f"{link['famille_libelle']} · {link['designation']}{identity}{parent} · {role}", SMALL)
            yield Spacer(1, 5)


def _table(rows, widths, style):
    return Table(rows, colWidths=widths, splitByRow=1, splitInRow=1,
                 hAlign="LEFT", style=TableStyle(style))



class _RegistryTable(LongTable):
    """Privilégier les changements de page entre objets, même près du pied."""
    def split(self, availWidth, availHeight):
        parts = super().split(availWidth, availHeight)
        if not parts and availHeight >= FRAME_HEIGHT - 1:
            # Une ligne exceptionnellement longue doit quand même se poursuivre.
            self.splitInRow = 1
            try:
                return super().split(availWidth, availHeight)
            finally:
                self.splitInRow = 0
        return parts


class _ReportDocument(BaseDocTemplate):
    subject = None
    subject_page = None

    def afterFlowable(self, flowable):
        if hasattr(flowable, "report_subject"):
            self.subject = flowable.report_subject
            self.subject_page = self.page


def detail_subject(value):
    paragraph = _paragraph(value, SUBJECT)
    paragraph.report_subject = _text(value)
    paragraph.keepWithNext = True
    return paragraph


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



def _leaves(groups, path=()):
    for group in groups:
        chain = (*path, group)
        if group["children"]:
            yield from _leaves(group["children"], chain)
        else:
            yield chain, group["row_ids"]


class _TimedMaps:
    def __init__(self, provider, count, progress, *, stage="Cartographie des prestations"):
        self.stage = stage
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
        self.checkpoint(self.stage)
        self.done += 1

    def checkpoint(self, stage):
        self.progress(self.done, self.count + 1, stage)

    def flowable(self, rows, height, *, sector_id=None, prefix="", symbol=None):
        geometry, context = map_geometry(rows, sector_id, symbol=symbol)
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
        canvas.drawImage(brand, A4[0] - MARGIN - 120, A4[1] - 54, 120, 40,
                         preserveAspectRatio=True, anchor="ne")
    if document.subject and document.subject_page != document.page:
        label = "Suite — " + document.subject
        while pdfmetrics.stringWidth(label, FONT, 8) > WIDTH:
            label = label[:-2].rstrip() + "…"
        canvas.setFont(FONT, 8)
        canvas.drawString(MARGIN, A4[1] - 80, label)
    canvas.restoreState()


def report_document(story, *, title, author, footer, logo, checkpoint):
    date_label = date.today().strftime("%d/%m/%Y")
    attribution = f"Édité par {author} le {date_label}" if author else f"Édité le {date_label}"
    brand = None
    if logo:
        with Image.open(BytesIO(logo)) as source:
            rgba = source.convert("RGBA")
            # Le cartouche approuvé conserve tous ses pixels visibles. La
            # composition opaque stabilise les contours semi-transparents.
            opaque = Image.new("RGB", rgba.size, "white")
            opaque.paste(rgba, mask=rgba.getchannel("A"))
            opaque.thumbnail((480, 160), Image.Resampling.LANCZOS)
            brand = ImageReader(opaque)
    output = BytesIO()
    document = _ReportDocument(output, pagesize=A4, allowSplitting=1, title=title, author="gemapi.app")
    frame = Frame(MARGIN, 40, WIDTH, FRAME_HEIGHT, leftPadding=0, rightPadding=0,
                  topPadding=0, bottomPadding=0)
    document.addPageTemplates(PageTemplate("rapport", frames=frame, onPageEnd=lambda c, d: _report_header(
        c, d, title=title, author=attribution, brand=brand)))
    document.build(story, canvasmaker=lambda *args, **kwargs: _NumberedCanvas(
        *args, footer=footer, checkpoint=checkpoint, **kwargs))
    return output.getvalue(), document.page


def group_band(title, text, depth):
    color = colors.white if depth == 0 else DARK_BLUE
    heading = _style(f"rapport.bandeau.{depth}", 9, 12, font=BOLD, color=color)
    details = _style(f"rapport.bandeau-mesures.{depth}", 7, 9.5, color=color)
    style = [
        ("BACKGROUND", (0, 0), (0, -1), BANDS[depth]),
        ("LEFTPADDING", (0, 0), (0, -1), 6),
        ("TOPPADDING", (0, 0), (0, -1), 3),
        ("BOTTOMPADDING", (0, 0), (0, -1), 3.5),
    ]
    return _table([[_paragraph(title, heading)], [_paragraph(text, details)]], (WIDTH,), style)


def date_label(value):
    if not value:
        return "—"
    if hasattr(value, "strftime"):
        return value.strftime("%d/%m/%Y")
    parts = str(value).split("-")
    return "/".join(reversed(parts)) if len(parts) == 3 and len(parts[2]) == 2 else _text(value)


def detail_metadata(values):
    """Libellés alignés et valeurs sécables pour les deux types de fiches."""
    return _table([[_paragraph(label, LABEL), _paragraph(value)] for label, value in values],
                  (112, WIDTH - 112), [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BACKGROUND", (0, 0), (0, -1), TABLE_HEADER),
        ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.HexColor("#CFDED7")),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ])


def photo_blocks(photos, loader, checkpoint, *, observation_date=None):
    """Garder la paire et ses légendes ensemble, avec retour des textes longs."""
    width = (WIDTH - 10) / 2
    style = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]
    for start in range(0, len(photos), 2):
        images, captions = [], []
        for number, photo in enumerate(photos[start:start + 2], start + 1):
            if images:
                images.append("")
                captions.append("")
            heading = f"Photo {number}"
            if observation_date:
                heading += f" · Observation du {date_label(observation_date)}"
            images.append([_paragraph(heading, LABEL),
                           ReportPhoto(width, 140, photo.get("storage_key"), loader, checkpoint,
                                       bold_font=BOLD, absent_label="Commentaire sans fichier" if photo.get("commentaire")
                                       else "Fiche sans fichier")])
            notes = [photo.get("designation"), date_label(photo["date_photo"]) if photo.get("date_photo") else None,
                     photo.get("commentaire")]
            captions.append(_paragraph(" · ".join(filter(None, notes)) or f"Photo {number}", SMALL))
        widths = (width,) if len(images) == 1 else (width, 10, width)
        # La table d'images est indivisible, la table de légendes peut continuer.
        image_row = Table([images], colWidths=widths, hAlign="LEFT", style=TableStyle(style))
        caption_row = _table([captions], widths, style)
        yield KeepTogether([image_row, caption_row])
        yield Spacer(1, 6)


def registry_table(columns, values, widths, path):
    title = " › ".join(str(node["label"]) for node in path)
    header = [[_paragraph(title, TABLE_LABEL), *([""] * (len(columns) - 1))]] if title else []
    header.append([_paragraph(label, TABLE_LABEL) for label in columns])
    style = [
        ("BACKGROUND", (0, 0), (-1, len(header) - 1), TABLE_HEADER),
        ("ROWBACKGROUNDS", (0, len(header)), (-1, -1), (colors.white, PALE)),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.HexColor("#CFDED7")),
    ]
    if title:
        style.append(("SPAN", (0, 0), (-1, 0)))
    return _RegistryTable(header + values, colWidths=widths, style=TableStyle(style),
                          repeatRows=len(header), splitByRow=1, splitInRow=0, hAlign="LEFT")


def map_legend(entries, *, context=True):
    """Une légende compacte utilisant les couleurs réelles de la carte."""
    items = list(entries)
    if context:
        items.append(("Patrimoine de contexte", CONTEXT, CONTEXT))
    cells = []
    for label, stroke, fill in items:
        swatch = Table([[""]], (9,), (9,), style=TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), fill),
            ("BOX", (0, 0), (-1, -1), 0.6, stroke),
        ]))
        cells.append([swatch, _paragraph(label, SMALL)])
    # Trois entrées par ligne, sans imposer une longue liste verticale.
    style = [("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
             ("LEFTPADDING", (0, 0), (-1, -1), 0),
             ("RIGHTPADDING", (0, 0), (-1, -1), 4),
             ("TOPPADDING", (0, 0), (-1, -1), 2),
             ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]
    result = []
    for start in range(0, len(cells), 3):
        values = [value for pair in cells[start:start + 3] for value in pair]
        result.append(_table([values], (14, WIDTH / 3 - 14) * (len(values) // 2), style))
    return result


def synthetic_story(data, rows, groups, maps, *, axes, totals, total_title, group_map, legend, table, general_totals=None):
    """Même ordre documentaire, mêmes composants et pagination des registres."""
    yield _paragraph("Périmètre : " + data.get("scope_label", "Objets sélectionnés"), SCOPE)
    yield _paragraph("Organisation : " + data.get("grouping_label", "Sans regroupement"), SMALL)
    yield Spacer(1, 5)
    yield group_band(total_title, (general_totals or totals)(data["totals"]), 0)
    for warning in data.get("warnings", ()):
        yield _paragraph(warning, ALERT)
    yield Spacer(1, 7)
    for index, (path, identifiers) in enumerate(groups):
        maps.checkpoint("Préparation des groupes")
        if index:
            yield PageBreak()
        selected = [rows[str(identifier)] for identifier in identifiers]
        headers = []
        for depth, node in enumerate(path):
            headers.extend((group_band(f"{axes[node['axis']]} · {node['label']}",
                                       totals(node["totals"]), depth), Spacer(1, 3)))
        picture = group_map(selected, path)
        yield KeepTogether([*headers, picture, *legend(selected, picture)])
        yield Spacer(1, 6)
        yield table(selected, path)
