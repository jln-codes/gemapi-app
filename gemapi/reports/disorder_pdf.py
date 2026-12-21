"""Fiches de surveillance et registre cartographique des désordres."""

from reportlab.lib import colors
from reportlab.platypus import KeepTogether, PageBreak, Spacer

from .prestation_assets import ReportBasemap
from .report_layout import (
    SECTION, SMALL, WIDTH, _TimedMaps, _leaves, _paragraph,
    association_paragraphs, date_label, detail_metadata, detail_subject, map_legend, photo_blocks,
    registry_table, report_document, synthetic_story,
)

# Mêmes couleurs de remplissage et de trait que disorder-urgency-style.js.
URGENCY_COLORS = {
    "RefUrgence:4": ("#b91c1c", "#c62828"),
    "RefUrgence:3": ("#c45100", "#ef6c00"),
    "RefUrgence:2": ("#8a6d00", "#f6c90e"),
    "RefUrgence:1": ("#23712a", "#2e7d32"),
    "RefUrgence:99": ("#666b73", "#7a7f87"),
}


def _symbol(row):
    stroke, fill = URGENCY_COLORS.get(row["urgence_id"], ("#475569", "#f8fafc"))
    return colors.HexColor(stroke), colors.HexColor(fill)


def _location(row):
    longitude, latitude = row["coordonnees"]
    return f"{latitude:.5f}° lat. · {longitude:.5f}° lon."


def _path(row):
    return " › ".join(parent["label"] for parent in (row["parents"] or ()))


def _legend(rows, picture):
    entries = {row["urgence_id"]: row for row in rows}
    return map_legend([(row["urgence"], *_symbol(row)) for row in
                       sorted(entries.values(), key=lambda item: item["urgence"])],
                      context=bool(picture.context))


def _metadata(row):
    communes = ", ".join(item["label"] for item in row["communes"])
    period = " · ".join(date_label(row[key]) for key in ("date_debut", "date_fin") if row[key])
    values = [
        ("Patrimoine de rattachement", _path(row)),
        ("Catégorie et type", " · ".join(filter(None, (row["categorie"],row["type"])))),
        ("État", " · ".join(filter(None,(row["etat"],period)))),
        ("Localisation", " · ".join(filter(None,(communes,_location(row))))),
        ("Géométrie", "Propre" if row.get("geometry_propre") else "Héritée du patrimoine"),
        ("Position", " · ".join(filter(None,(row["cote"],row["position"])))),
        ("Lien au périmètre", row.get("lien_perimetre")),
    ]
    return detail_metadata([(label, value) for label, value in values if value])


def _observation(row, photo_loader, checkpoint, *, latest=False):
    heading = "Dernière observation" if latest else "Observation"
    yield _paragraph(f"{heading} · {date_label(row['date_observation'])}", SECTION)
    yield _paragraph(" · ".join(filter(None,(row["designation"],
                                             "Urgence · " + (row["urgence"] or "Non renseignée")))))
    for title,key in (("Commentaire","commentaire"), ("Suite à apporter","suite_apporter")):
        if row[key] is not None and row[key] != "":
            yield _paragraph(f"{title} · {row[key]}")
    if row["photos"]:
        yield from photo_blocks(row["photos"], photo_loader, checkpoint, observation_date=row["date_observation"])
    yield Spacer(1,6)


def _sheet(row, maps, photo_loader):
    yield detail_subject(row["designation"])
    yield Spacer(1,4)
    yield _metadata(row)
    yield Spacer(1,6)
    picture = maps.flowable([row], 150, symbol=_symbol)
    yield KeepTogether([_paragraph("LOCALISATION", SECTION), picture, *_legend([row], picture)])
    yield _paragraph("Urgence actuelle · " + row["urgence"], SECTION)
    yield Spacer(1,6)
    yield from association_paragraphs(row, disorders=True)
    observations = row["observations"]
    if observations:
        yield from _observation(observations[0], photo_loader, maps.render_photo, latest=True)
    if row["commentaire"]:
        yield _paragraph("Commentaire du désordre", SECTION)
        yield _paragraph(row["commentaire"])
    if len(observations) > 1:
        yield _paragraph("Historique des observations", SECTION)
        for observation in observations[1:]:
            yield from _observation(observation, photo_loader, maps.render_photo)


def _totals(totals):
    return f"{totals['count']} désordre(s) distinct(s)\n" + " · ".join(
        f"{label} ({count})" for label,count in sorted(totals["urgences"].items()))


def _registry_table(rows, path):
    grouped = {node["axis"] for node in path}
    columns = ["Désordre et type", "Patrimoine", "Localisation", "Urgence actuelle et dernière observation"]
    values = []
    for row in rows:
        designation = [row["designation"], *(row[key] for key in ("categorie", "type", "etat") if key not in grouped)]
        locality = [", ".join(c["label"] for c in row["communes"]), _location(row)]
        if "commune" in grouped and len(row["communes"]) == 1:
            locality.pop(0)
        urgency = [row["urgence"]] if "urgence" not in grouped else []
        if row["date_observation"]:
            urgency.append(date_label(row["date_observation"]))
        values.append([_paragraph("\n".join(filter(None, designation))), _paragraph(_path(row)),
                       _paragraph("\n".join(filter(None, locality))), _paragraph("\n".join(urgency))])
    return registry_table(columns, values, (126,149,116,WIDTH - 391), path)


class _DisorderMaps(_TimedMaps):
    def render_photo(self):
        self.checkpoint("Composition des photographies")


def render_disorder_report(data, *, kind, basemap="sans", photo_loader=None, progress=None, logo=None):
    rows = {str(row["id"]): row for row in data["rows"]}
    detail = kind == "fiches"
    groups = list(_leaves(data.get("groups", ()))) or [((), list(rows))]
    count = len(rows) if detail else len(groups)
    progress = progress or (lambda done, total, stage: None)
    provider = ReportBasemap(basemap)
    maps = _DisorderMaps(provider, count, progress, stage="Cartographie des désordres")
    title = "FICHE DE SUIVI DE DÉSORDRE" if detail else "Registre cartographique des désordres"
    story = []
    try:
        if detail:
            for index,row in enumerate(rows.values()):
                maps.checkpoint("Préparation des fiches de suivi")
                if index:
                    story.append(PageBreak())
                story.extend(_sheet(row,maps,photo_loader))
                if data.get("photo_mode") == "none":
                    story.append(_paragraph("Photographies non demandées", SMALL))
                elif not any(observation["photos"] for observation in row["observations"]):
                    story.append(_paragraph("Aucune photographie associée", SMALL))
        else:
            story.extend(synthetic_story(data, rows, groups, maps, axes=data["axes"], totals=_totals,
                         total_title="Total général", group_map=lambda selected, path: maps.flowable(
                             selected, 220, symbol=_symbol), legend=_legend, table=_registry_table))
        content, _ = report_document(story,title=title,author=data.get("author"),footer="gemapi.app · Surveillance",
                                     logo=logo,checkpoint=maps.checkpoint)
        progress(count+1,count+1,"PDF terminé")
        return content
    finally:
        provider.close()
