"""Composition indépendante des fiches et du registre cartographique des prestations.

Les données sont déjà autorisées et lues en PostgreSQL. Ce module n'ouvre
aucune connexion métier et ne reçoit aucun identifiant de session.
"""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal, ROUND_HALF_UP
from time import perf_counter

from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, PageBreak, Spacer

from .prestation_assets import PRESTATION_COLOR, ReportBasemap
from .report_layout import (
    SECTION, SMALL, WIDTH, _TimedMaps, _leaves, _paragraph, _text,
    association_paragraphs, date_label, detail_metadata, detail_subject, map_legend, photo_blocks,
    prepare_photos, detail_map_height,
    registry_table, registry_cell, report_document, synthetic_story,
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
    if value is None:
        return "—"
    if digits == 0:
        value = Decimal(str(value)).to_integral_value(rounding=ROUND_HALF_UP)
    return f"{value:,.{digits}f}".replace(",", " ").replace(".", ",")


def _date_range(row):
    return f"{date_label(row.get('date_debut'))} → {date_label(row.get('date_fin'))}"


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


def _mesures(row, *, compact=False):
    fields = []
    for key, label, unit in (("nombre_points", "Points cartographiés", ""),
                             ("longueur_m", "Longueur cartographiée", " m"),
                             ("surface_m2", "Surface cartographiée", " m²")):
        val = row.get(key)
        if val is not None:
            number = str(val) if key == "nombre_points" else _number(val, 0 if key == "longueur_m" else 1)
            fields.append(f"{number}{unit or ' pt'}" if compact else f"{label} : {number}{unit}")
    mode = {"PROPRE": "Prestation", "PARENT": "Patrimoine de rattachement", "ASSOCIATIONS": "Objets associés"}.get(row.get("mode_geometrique"))
    if not fields:
        fields.append("Mesures non renseignées")
    if mode and not compact:
        fields.append(f"Emprise : {mode}")
    return fields


def _sector_line(sector):
    return (f"Intersection avec {sector['label']} : {_number(sector.get('longueur_m'), 0)} m"
            f" · {sector.get('points') or 0} contact(s) ponctuel(s)")


def _totals_lines(totals):
    measures = []
    if totals.get("longueur_m") is not None:
        measures.append(f"Somme des longueurs cartographiées : {_number(totals['longueur_m'], 0)} m")
    if totals.get("surface_m2") is not None:
        measures.append(f"Somme des surfaces cartographiées : {_number(totals['surface_m2'])} m²")
    metrics = "  |  ".join(measures) or "Aucune mesure linéaire ou surfacique"
    secondary = f"Points cartographiés : {_text(totals.get('nombre_points'))}"
    if totals.get("quantites"):
        quantities = " · ".join(_quantity(number, unit) for unit, number in totals["quantites"].items())
        secondary += "  |  Quantités déclarées : " + quantities
    if totals.get("quantites_non_finies"):
        secondary += f"  |  Quantités historiques non finies exclues des sommes : {totals['quantites_non_finies']}"
    return metrics, secondary


def _detail_card(row):
    yield detail_subject(row.get("designation"))
    yield detail_metadata([
        ("Type", row.get("type")), ("Statut", row.get("statut")),
        ("Prestataire", row.get("prestataire")), ("Technicien", row.get("technicien")),
        ("Début", date_label(row.get("date_debut"))), ("Fin", date_label(row.get("date_fin"))),
        ("Quantité déclarée", _quantity(row.get("quantite"), row.get("unite"))),
        ("Communes", _communes(row)),
    ], wide=[
        ("Patrimoine", " › ".join(filter(None,(_context(row), _rattachement(row))))),
        ("Position", " · ".join(f"{label} : {row[key]}" for key, label in
                     (("cote", "Côté"), ("position", "Position"), ("rive", "Rive")) if row.get(key) and row[key] != "Indéfini")),
        ("Mesures", " · ".join(_mesures(row))),
    ])
    for sector in row.get("secteurs", ()):
        yield _paragraph(_sector_line(sector), SMALL)
    yield Spacer(1, 10)
    if row.get("description"):
        yield _paragraph("Description", SECTION)
        yield _paragraph(row["description"])
        yield Spacer(1, 8)


def _legend(rows, picture):
    return map_legend([("Prestation (forme et motif selon le statut)", PRESTATION_COLOR, PRESTATION_COLOR)], context=bool(picture.context))


def _synthetic_table(rows, path):
    grouped = {node["axis"] for node in path}
    columns = ["Dates", "Prestation", "Intervenants", "Territoire et mesures"]
    values = []
    for row in rows:
        names = [_text(row.get(key)) for key in ("prestataire", "technicien") if key not in grouped]
        territory = [
            *([] if "commune" in grouped and len(row.get("communes", ())) == 1 else
              [_communes(row)]),
            *([] if any(p["direct"] and any(node["axis"] == p["famille"] and str(node["id"]) == str(p["id"])
                 for node in path) for p in row.get("parents", ())) else [_rattachement(row)]),
            " · ".join(f"{label} : {row[key]}" for key, label in
                       (("cote", "Côté"), ("position", "Position"), ("rive", "Rive")) if row.get(key) and row[key] != "Indéfini"),
            f"Déclaré : {_quantity(row.get('quantite'), row.get('unite'))}", "Carte : " + " · ".join(_mesures(row, compact=True)),
        ]
        territory.extend(_sector_line(sector) for sector in row.get("secteurs", ()))
        designation = [_text(row.get("designation"))]
        designation.extend(_text(row.get(key)) for key in ("type", "statut") if key not in grouped)
        values.append([registry_cell([date_label(row.get("date_debut")),date_label(row.get("date_fin"))]),
                       registry_cell(designation), registry_cell(names), registry_cell(territory)])
    return registry_table(columns, values, (28*mm, 52*mm, 48*mm, WIDTH-128*mm), path)


def _group_map(maps, selected, path):
    sector_id = next((node["id"] for node in path if node["axis"] == "troncons_virtuels"), None)
    return maps.flowable(selected, 79.375*mm, sector_id=sector_id, prefix="Emprises effectives · ")


def _totals(totals):
    return "\n".join((_prestation_count(totals["count"]) + (" distincte" if totals["count"] == 1 else " distinctes"), *_totals_lines(totals)))


def render_report(data, *, kind, basemap="sans", photo_loader: PhotoLoader | None = None,
                  progress: Progress | None = None, logo: bytes | None = None, metrics: dict | None = None, include_maps=True):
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
    title = "Fiches de prestations" if detail else "Registre des prestations"
    footer = "Montagny / Données de démonstration" if data.get("demo") else "gemapi.app · Prestations"
    rows = {str(row["id"]): row for row in data["rows"]}
    terminal_groups = list(_leaves(data.get("groups", ()))) if not detail else []
    if not detail and not terminal_groups:
        terminal_groups = [((), list(rows))]
    count = len(rows) if detail else len(terminal_groups)
    provider = ReportBasemap(basemap if detail or include_maps else "sans")
    maps = _TimedMaps(provider, count, progress)
    try:
        progress(0, count + 1, "Préparation du rapport")

        story = []
        if detail:
            for i, row in enumerate(rows.values()):
                if i % 25 == 0:
                    maps.checkpoint("Préparation des fiches")
                if i:
                    story.append(PageBreak())
                entries = prepare_photos(row.get("photos", ()), photo_loader,
                                         lambda: maps.checkpoint("Préparation des photographies"))
                before = [*_detail_card(row), *association_paragraphs(row)]
                picture = maps.flowable([row], detail_map_height(before, entries))
                locality = KeepTogether([_paragraph("LOCALISATION", SECTION), picture, *_legend([row], picture)])
                story.extend((*before, locality, Spacer(1, 9)))
                story.extend(photo_blocks(entries))

        else:
            story.extend(synthetic_story(data, rows, terminal_groups, maps, axes=AXES, totals=_totals,
                         total_title="Total général : " + _prestation_count(data["totals"]["count"]),
                         group_map=lambda selected, path: _group_map(maps, selected, path),
                         legend=_legend, table=_synthetic_table, general_totals=lambda total: "\n".join(_totals_lines(total)),
                         include_maps=include_maps))
        story_ms = (perf_counter() - report_start) * 1000

        build_start = perf_counter()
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
