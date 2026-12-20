"""Composition indépendante des fiches et du registre cartographique des prestations.

Les données sont déjà autorisées et lues en PostgreSQL. Ce module n'ouvre
aucune connexion métier et ne reçoit aucun identifiant de session.
"""

from __future__ import annotations

from collections.abc import Callable
from time import perf_counter

from reportlab.lib import colors
from reportlab.platypus import Flowable, KeepTogether, PageBreak, Spacer, Table, TableStyle

from .prestation_assets import ReportBasemap, ReportPhoto
from .report_layout import (
    ALERT, BLUE, BODY, BOLD, CAPTION, DARK_BLUE, LABEL, METRIC, PALE, SCOPE, SECTION,
    SMALL, SUBJECT, TABLE_HEADER, TABLE_LABEL, TOTAL, WIDTH, _TimedMaps, _leaves,
    _paragraph, _table, _text, association_paragraphs, group_band, report_document,
)

AXES = {
    "annee": "Année", "commune": "Commune", "type": "Type de prestation",
    "technicien": "Technicien", "prestataire": "Prestataire", "statut": "Statut",
    "cours_eau": "Cours d’eau", "systemes": "Systèmes d’endiguement", "digues": "Digues",
    "troncons_virtuels": "Tronçons", "ah": "Aménagements hydrauliques",
    "ah_ouvrage": "Ouvrages AH", "ah_sections": "Cours d’eau AH", "ah_stockage": "Zones de stockage AH",
    "milieux_naturels": "Milieux naturels",
}
SUPPORT_LABELS = {
    "cours_eau": "cours d’eau", "digues": "digue", "ah_ouvrage": "ouvrage AH",
    "ah_sections": "cours d’eau AH", "ah_stockage": "zone de stockage AH", "milieux_naturels": "milieu naturel",
    "parties_physiques": "partie physique", "structures_constitutives": "structure constitutive",
    "ouvrages_hydrauliques": "ouvrage hydraulique", "ouvrages_particuliers": "ouvrage particulier",
    "equipements_mesure": "équipement de mesure", "reseaux_equipements": "réseau ou équipement", "cheminements": "cheminement", "vegetation": "végétation",
}

Progress = Callable[[int, int, str], None]
PhotoLoader = Callable[[str], bytes | None]


def _quantity(value, unit):
    if value is None:
        return "—"
    number = str(value).replace(".", ",")
    return " ".join((number, str(unit))) if unit else number


def _number(value, digits=1):
    return "—" if value is None else f"{value:,.{digits}f}".replace(",", " ").replace(".", ",")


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
    mode = {"PROPRE": "Prestation", "PARENT": "Patrimoine de rattachement", "ASSOCIATIONS": "Objets associés"}.get(row.get("mode_geometrique"))
    fields.append(f"Emprise : {_text(mode or row.get('origine_mesures'))}")
    if row.get("capture_le"):
        fields.extend((f"Provenance : {_text(row.get('origine_mesures'))}", f"Capture : {_text(row.get('capture_le'))}"))
    return fields


def _sector_line(sector):
    return (f"Intersection avec {sector['label']} : {_number(sector.get('longueur_m'))} m"
            f" · {sector.get('points') or 0} contact(s) ponctuel(s)")


def _totals_lines(totals):
    measures = []
    if totals.get("longueur_m") is not None:
        measures.append(f"Somme des longueurs cartographiées : {_number(totals['longueur_m'])} m")
    if totals.get("surface_m2") is not None:
        measures.append(f"Somme des surfaces cartographiées : {_number(totals['surface_m2'])} m²")
    metrics = "  |  ".join(measures) or "Aucune mesure linéaire ou surfacique"
    secondary = f"Points cartographiés : {_text(totals.get('nombre_points'))}"
    if totals.get("geometry_parts") is not None:
        secondary += f"  |  Parties géométriques : {totals['geometry_parts']}"
    if totals.get("quantites"):
        quantities = " · ".join(_quantity(number, unit) for unit, number in totals["quantites"].items())
        secondary += "  |  Quantités déclarées : " + quantities
    if totals.get("quantites_non_finies"):
        secondary += f"  |  Quantités historiques non finies exclues des sommes : {totals['quantites_non_finies']}"
    return metrics, secondary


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
                             self.on_render, bold_font=BOLD,
                             absent_label="Fiche sans fichier" if slot else "Aucune photographie associée")
                 for slot in self.slots]
        self.images = _table([[cells[0], "", cells[1]]], (self.photo_width, 10, self.photo_width), self.style)
        _, self.image_height = self.images.wrapOn(self.canv, avail_width, avail_height)
        self.height = self.image_height + 4 + title_height
        return self.width, self.height

    def draw(self):
        self.title.drawOn(self.canv, 0, self.image_height + 4)
        self.images.drawOn(self.canv, 0, 0)


def _photos(row, loader, on_render):
    images = list(row.get("photos") or ())[:2]
    if not images:
        return [KeepTogether([_paragraph("PHOTOGRAPHIES", SECTION), Spacer(1, 7),
                              _paragraph("Aucune photographie associée", SMALL)])]
    while len(images) < 2:
        images.append({})
    w = (WIDTH - 10) / 2
    notes = [" · ".join(str(slot[key]) for key in ("designation","date_photo","commentaire") if slot.get(key))
             for slot in images]
    notes = [_paragraph(note,CAPTION) if note else "" for note in notes]
    style = [("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 2),
             ("BOTTOMPADDING", (0, 0), (-1, -1), 2), ("LEFTPADDING", (0, 0), (-1, -1), 0),
             ("RIGHTPADDING", (0, 0), (-1, -1), 0)]
    captions = _table([[notes[0], "", notes[1]]], (w, 10, w), style)
    return [_PhotoPanel(images, w, captions, style, loader, on_render), captions]


def _band(node, depth):
    label = AXES.get(node["axis"], node["axis"])
    totals = node["totals"]
    count = totals["count"]
    text = "\n".join((_prestation_count(count) + (" distincte" if count == 1 else " distinctes"), *_totals_lines(totals)))
    return group_band(f"{label} : {node['label']}", text, depth)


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
            story.extend((*_detail_card(row), Spacer(1, 7)))
            story.extend(association_paragraphs(row))
            story.extend((locality, Spacer(1, 11)))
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

    build_start = perf_counter()
    try:
        content, pages = report_document(story, title=title, author=data.get("author"), footer=footer,
                                         logo=logo, checkpoint=maps.checkpoint)
    finally:
        provider.close()
    progress(count + 1, count + 1, "PDF terminé")
    build_ms = (perf_counter() - build_start) * 1000
    size = len(content)
    if metrics is not None:
        metrics.update(preparation_pdf_ms=story_ms, fonds_cartographiques_ms=maps.basemap_seconds * 1000,
                       rendu_cartes_ms=maps.map_seconds * 1000, composition_ms=build_ms - maps.map_seconds * 1000,
                       duree_pdf_ms=story_ms + build_ms,
                       octets=size, pages=pages)
    return content
