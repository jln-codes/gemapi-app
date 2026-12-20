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
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import BaseDocTemplate, Frame, LongTable, PageTemplate, Paragraph, Spacer, Table, TableStyle

from .prestation_assets import PrestationMap, map_geometry

MARGIN = 10 * mm
WIDTH = A4[0] - 2 * MARGIN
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


def _table(rows, widths, style, *, repeat=0, long=False):
    table = (LongTable if long else Table)(rows, colWidths=widths, repeatRows=repeat,
                                            splitByRow=1, splitInRow=1, hAlign="LEFT", style=TableStyle(style))
    return table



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
    document = BaseDocTemplate(output, pagesize=A4, allowSplitting=1, title=title, author="gemapi.app")
    frame = Frame(MARGIN, 40, WIDTH, A4[1] - 132, leftPadding=0, rightPadding=0,
                  topPadding=0, bottomPadding=0)
    document.addPageTemplates(PageTemplate("rapport", frames=frame, onPage=lambda c, d: _report_header(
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
