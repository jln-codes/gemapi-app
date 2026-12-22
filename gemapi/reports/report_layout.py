"""Charte, pagination et cartographie communes aux rapports métier."""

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
from reportlab.platypus import BaseDocTemplate, CondPageBreak, Flowable, Frame, KeepTogether, LongTable, PageTemplate, Paragraph, Spacer, Table, TableStyle

from .prestation_assets import CONTEXT, PrestationMap, ReportPhoto, map_geometry

MARGIN = 10.6 * mm
WIDTH = A4[0] - 2 * MARGIN
FRAME_HEIGHT = A4[1] - 170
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


BODY = _style("rapport.corps", 10, 12.3)
SMALL = _style("rapport.noter", 9, 11.1, color=MUTED)
LABEL = _style("rapport.libelle", 9, 11.1, font=BOLD, color=MUTED)
SECTION = _style("rapport.section", 10, 12.3, font=BOLD, color=BLUE, keepWithNext=True)
SUBJECT = _style("rapport.designation", 14, 17.2, font=BOLD, color=DARK_BLUE)
SCOPE = _style("rapport.perimetre", 10, 12.3, font=BOLD, color=BLUE)
TABLE_LABEL = _style("rapport.entete", 9, 11.1, font=BOLD, color=DARK_BLUE)
TABLE_BODY = _style("rapport.tableau", 9, 11.1)
ALERT = _style("rapport.alerte", 9, 11.1, color=MUTED, borderPadding=(4, 0, 4, 0))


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
            yield _paragraph(title, SECTION)
            grouped = {}
            direct = next((p["label"] for p in (row.get("parents") or ()) if p["direct"]), None)
            for link in items:
                role = "Contributive" if link["contribue_emprise"] else "Informative"
                parent = f" ({link['parent']})" if link.get("parent") and link["parent"] != direct else ""
                grouped.setdefault(role, []).append(f"{link['designation']}{parent} [{link['famille_libelle']}]")
            for role, labels in grouped.items():
                yield _paragraph(role + " · " + " · ".join(labels), SMALL)
            yield Spacer(1, 5)


def _table(rows, widths, style):
    return Table(rows, colWidths=widths, splitByRow=1, splitInRow=1,
                 hAlign="LEFT", style=TableStyle(style))



class _RegistryTable(LongTable):
    """Privilégier les changements de page entre objets, même près du pied."""
    def split(self, availWidth, availHeight):
        parts = super().split(availWidth, availHeight)
        capacity = getattr(getattr(self, "_frame", None), "_aH", FRAME_HEIGHT)
        header_height = sum(self._rowHeights[:self.repeatRows])
        oversized = self._rowHeights[self.repeatRows] + header_height > capacity
        if not parts and (availHeight >= capacity-1 or oversized and availHeight > header_height+36):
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
    observation = None
    observation_page = None

    def afterFlowable(self, flowable):
        if hasattr(flowable, "report_subject"):
            self.subject = flowable.report_subject
            self.subject_page = self.page
            self.observation = self.observation_page = None
        if hasattr(flowable, "report_observation"):
            self.observation = flowable.report_observation
            self.observation_page = self.page


def detail_subject(value):
    block = _table([[_paragraph(value, SUBJECT)]], (WIDTH,), [
        ("BACKGROUND", (0, 0), (-1, -1), PALE),
        ("LEFTPADDING", (0, 0), (-1, -1), 11),
        ("TOPPADDING", (0, 0), (-1, -1), 10),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4)])
    block.report_subject = _text(value)
    block.keepWithNext = True
    return block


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
            self.setStrokeColor(TABLE_HEADER)
            self.line(MARGIN, 34, A4[0]-MARGIN, 34)
            self.setFont(FONT, 9)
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

    def image_for_extent(self, extent, **options):
        start = perf_counter()
        try:
            return self.provider.image_for_extent(extent, **options)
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


def _header_layout(title, attribution, brand):
    logo_width, logo_height = (128, 68) if brand else (0, 0)
    if brand:
        w, h = brand.getSize()
        ratio = min(logo_width/w, logo_height/h, 72/150)
        logo_width, logo_height = w*ratio, h*ratio
    text_width = WIDTH-(logo_width+15 if brand else 0)
    heading = _paragraph(title, _style("rapport.titre", 17, 20.8, font=BOLD, color=BLUE))
    note = _paragraph(attribution, SMALL)
    _, ht = heading.wrap(text_width, 1000)
    _, hn = note.wrap(text_width, 1000)
    top = A4[1]-MARGIN
    height = max(ht+6+hn, logo_height, 42)
    return heading, note, text_width, ht, hn, top, height, logo_width, logo_height


def _report_header(canvas, document, brand, layout):
    heading, note, text_width, ht, hn, top, height, lw, lh = layout
    canvas.saveState()
    heading.drawOn(canvas, MARGIN, top-ht)
    note.drawOn(canvas, MARGIN, top-ht-6-hn)
    if brand:
        canvas.drawImage(brand, A4[0]-MARGIN-lw, top-(height+lh)/2, lw, lh)
    if document.subject and document.subject_page != document.page:
        label = "Suite — " + document.subject
        if document.observation and document.observation_page != document.page:
            label += " · " + document.observation
        continuation = _paragraph(label, SMALL)
        if continuation.wrap(WIDTH, 1000)[1] > 24:
            # L'identification intégrale demeure dans la fiche d'origine.
            while continuation.wrap(WIDTH, 1000)[1] > 24:
                label = label[:-12].rstrip("… ") + "…"
                continuation = _paragraph(label, SMALL)
        continuation.drawOn(canvas, MARGIN, top-height-23)
    canvas.restoreState()


def report_document(story, *, title, author, footer, logo, checkpoint):
    published = date.today().strftime("%d/%m/%Y")
    attribution = f"Édité par {author} le {published}" if author else f"Édité le {published}"
    brand = None
    if logo:
        with Image.open(BytesIO(logo)) as source:
            rgba = source.convert("RGBA")
            opaque = Image.new("RGB", rgba.size, "white")
            opaque.paste(rgba, mask=rgba.getchannel("A"))
            opaque.thumbnail((640, 640), Image.Resampling.LANCZOS)
            brand = ImageReader(opaque)
    layout = _header_layout(title, attribution, brand)
    output = BytesIO()
    document = _ReportDocument(output, pagesize=A4, allowSplitting=1, title=title, author="gemapi.app")
    frame_height = layout[5]-layout[6]-24-40
    frame = Frame(MARGIN, 40, WIDTH, frame_height, leftPadding=0, rightPadding=0,
                  topPadding=0, bottomPadding=0)
    document.addPageTemplates(PageTemplate("rapport", frames=frame, onPageEnd=lambda c, d: _report_header(
        c, d, brand, layout)))
    document.build(story, canvasmaker=lambda *args, **kwargs: _NumberedCanvas(
        *args, footer=footer, checkpoint=checkpoint, **kwargs))
    return output.getvalue(), document.page


def group_band(title, text, depth):
    color = colors.white if depth == 0 else DARK_BLUE
    heading = _style(f"rapport.bandeau.{depth}", 10, 12.3, font=BOLD, color=color)
    details = _style(f"rapport.bandeau-mesures.{depth}", 9, 11.1, color=color)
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


def detail_metadata(values, *, wide=()):
    """Deux couples libellé/valeur par ligne, puis les valeurs longues."""
    rows = []
    for start in range(0, len(values), 2):
        cells = [cell for label, value in values[start:start+2]
                 for cell in (_paragraph(label, LABEL), _paragraph(value))]
        rows.append(cells + [""]*(4-len(cells)))
    spans = []
    for label, value in wide:
        if value is not None and value != "":
            spans.append(("SPAN", (1, len(rows)), (3, len(rows))))
            rows.append([_paragraph(label, LABEL), _paragraph(value), "", ""])
    return _table(rows, (100, WIDTH/2-100, 91, WIDTH/2-91), [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BACKGROUND", (0, 0), (-1, -1), PALE),
        ("LEFTPADDING", (0, 0), (-1, -1), 11),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        *spans,
    ])


def prepare_photos(photos, loader, checkpoint, *, observation=None):
    """Lire les références sélectionnées une fois, avec leur légende et disponibilité."""
    result = []
    for rank, photo in enumerate(photos, 1):
        picture = ReportPhoto(photo.get("storage_key"), loader, checkpoint)
        present = picture.prepare()
        notes = []
        if observation:
            notes.append(f"Visite du {date_label(observation['date_observation'])}")
            if observation.get("designation"):
                notes.append(observation["designation"])
        notes.extend((photo.get("designation"),
                      date_label(photo["date_photo"]) if photo.get("date_photo") else None))
        comment = photo.get("commentaire")
        if comment and comment.strip() != "Illustration synthétique fictive du scénario Montagny.":
            notes.append(comment)
        caption = " · ".join(filter(None, notes))
        if not present:
            diagnostic = ("Photographie indisponible" if photo.get("storage_key")
                          else "Commentaire sans fichier" if comment else "Fiche sans fichier")
            caption = f"{diagnostic} (référence {rank})" + (" · "+caption if caption else "")
        result.append((picture if present else None, caption or f"Photo {rank}"))
    return result


class _PhotoRow(Flowable):
    """Une rangée mesurée selon le cadre restant, avec légendes sécables."""
    def __init__(self, entries, title=None):
        super().__init__()
        self.entries = entries
        self.heading = _paragraph(title, SECTION) if title else None

    def wrap(self, availWidth, availHeight):
        gap = 4.2*mm
        width = availWidth if len(self.entries) == 1 else (availWidth-gap)/2
        self.heading_height = self.heading.wrap(availWidth, 10000)[1]+4 if self.heading else 0
        captions = [_paragraph(text, SMALL) for _, text in self.entries]
        caption_height = max(caption.wrap(width, 10000)[1] for caption in captions)
        preferred = 220 if len(captions) == 1 else 170
        # Un portrait isolé garde ses proportions et une paire utilise la
        # largeur disponible. En dessous de 40 mm, reporter la rangée.
        room = availHeight-caption_height-8-self.heading_height
        height = min(preferred, room) if room >= 40*mm else preferred
        row = [[picture.fit(width, height), Spacer(1, 3), caption]
               for (picture, _), caption in zip(self.entries, captions)]
        if len(row) == 2:
            row.insert(1, "")
        widths = (width,) if len(row) == 1 else (width, gap, width)
        self.table = _table([row], widths, [
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("ALIGN", (0, 0), (-1, -1), "CENTER"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3)])
        self.width, self.table_height = self.table.wrap(availWidth, availHeight-self.heading_height)
        self.height = self.table_height+self.heading_height
        return self.width, self.height

    def split(self, availWidth, availHeight):
        # Une longue légende peut exceptionnellement occuper plusieurs pages.
        # Dans le cas courant, la rangée est reportée entière.
        if availHeight >= getattr(getattr(self, "_frame", None), "_aH", FRAME_HEIGHT)-1:
            parts = self.table.split(availWidth, availHeight-self.heading_height)
            if parts and self.heading:
                self.heading.keepWithNext = False
                return [self.heading, Spacer(1,4), *parts]
            return parts
        return []

    def draw(self):
        self.table.drawOn(self.canv, 0, 0)
        if self.heading:
            self.heading.drawOn(self.canv, 0, self.table_height+4)


def photo_blocks(entries, *, title="PHOTOGRAPHIES"):
    """Une section uniquement si des images existent, diagnostics sans cadre."""
    pictures = [(image, caption) for image, caption in entries if image]
    for image, caption in entries:
        if image is None:
            yield _paragraph(caption, ALERT)
    if pictures:
        for start in range(0, len(pictures), 2):
            yield _PhotoRow(pictures[start:start+2], title=title if start == 0 else None)
            if start+2 < len(pictures):
                yield Spacer(1, 6)


def measure(flowables):
    return sum(flowable.wrap(WIDTH, 10000)[1] for flowable in flowables)


def detail_map_height(before, entries):
    pictures = [entry for entry in entries if entry[0]]
    if not pictures:
        return max(220, min(430, FRAME_HEIGHT-measure(before)-70))
    album = [_PhotoRow(pictures[start:start+2]) for start in range(0, len(pictures), 2)]
    available = FRAME_HEIGHT-measure(before)-measure(album)-95
    return max(110, min(228, available)) if measure(before) < FRAME_HEIGHT-220 else 165


def registry_cell(lines):
    values = [escape(str(value)).replace("\n", "<br/>") for value in lines if value is not None and value != ""]
    if not values:
        return _paragraph("—", TABLE_BODY)
    return Paragraph("<b>"+values[0]+"</b>" + ("<br/>"+"<br/>".join(values[1:]) if len(values)>1 else ""), TABLE_BODY)


def registry_table(columns, values, widths, path):
    title = " › ".join(str(node["label"]) for node in path)
    if path:
        title += f" · {path[-1]['totals']['count']} objet(s)"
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


def synthetic_story(data, rows, groups, maps, *, axes, totals, total_title, group_map, legend, table, general_totals=None, include_maps=True):
    """Même ordre documentaire, mêmes composants et pagination des registres."""
    yield _paragraph("Périmètre : " + data.get("scope_label", "Objets sélectionnés"), SCOPE)
    yield _paragraph("Organisation : " + data.get("grouping_label", "Sans regroupement"), SMALL)
    yield Spacer(1, 5)
    yield group_band(total_title, (general_totals or totals)(data["totals"]), 0)
    for warning in data.get("warnings", ()):
        yield _paragraph(warning, ALERT)
    yield Spacer(1, 7)
    for group_index, (path, identifiers) in enumerate(groups):
        if group_index:
            yield Spacer(1, 8)
        maps.checkpoint("Préparation des groupes")
        selected = [rows[str(identifier)] for identifier in dict.fromkeys(identifiers)]
        headers = []
        for depth, node in enumerate(path):
            headers.extend((group_band(f"{axes[node['axis']]} · {node['label']}",
                                       totals(node["totals"]), depth), Spacer(1, 3)))
        if include_maps:
            picture = group_map(selected, path)
            headers.extend((picture, *legend(selected, picture), Spacer(1, 5)))
        register = table(selected, path)
        register.wrap(WIDTH, 10000)
        first_rows = sum(register._rowHeights[:register.repeatRows+1])
        needed = min(FRAME_HEIGHT-1, measure(headers)+first_rows)
        yield CondPageBreak(needed)
        yield from headers
        yield register
        if not include_maps:
            maps.done += 1
            maps.checkpoint("Composition du registre")
