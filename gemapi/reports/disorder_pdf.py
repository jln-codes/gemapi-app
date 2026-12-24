"""Fiches de surveillance et registre cartographique des désordres."""

from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, PageBreak, Spacer

from gemapi.cartography import URGENCIES

from .prestation_assets import ReportBasemap
from .report_layout import (
    SECTION, SMALL, WIDTH, _TimedMaps, _leaves, _paragraph,
    association_paragraphs, date_label, detail_metadata, detail_subject, map_legend, photo_blocks,
    prepare_photos, measure, detail_map_height,
    registry_table, registry_cell, report_document, synthetic_story,
)

# La même palette canonique pour les cartes imprimées et interactives.
URGENCY_COLORS = {key: (state["line"], state["fill"], state["stroke"])
                  for key, state in URGENCIES.items()}


def _symbol(row):
    key = "sans-observation" if row["urgence_id"] == "jamais_observe" else row["urgence_id"]
    palette = URGENCY_COLORS.get(key, ("#475569", "#f8fafc", "#475569"))
    return tuple(colors.HexColor(value) for value in palette)


def _path(row):
    return " › ".join(parent["label"] for parent in (row["parents"] or ()))


def _legend(rows, picture):
    entries = {row["urgence_id"]: row for row in rows}
    return map_legend([(row["urgence"], *_symbol(row)[:2]) for row in
                       sorted(entries.values(), key=lambda item: item["urgence"])],
                      context=bool(picture.context))


def _metadata(row):
    communes = ", ".join(item["label"] for item in row["communes"])
    period = " — ".join(date_label(row[key]) for key in ("date_debut", "date_fin") if row[key])
    return detail_metadata([
        ("Type", row["type"]), ("État", row["etat"]),
        ("Catégorie", row["categorie"]), ("Urgence actuelle", row["urgence"]),
        ("Suivi", period), ("Communes", communes or "Non déterminées"),
    ], wide=[
        ("Patrimoine", _path(row)),
        ("Position", " · ".join(filter(None,(row["cote"],row["position"])))),
        ("Géométrie", "Propre" if row.get("geometry_propre") else "Héritée du patrimoine"),
        ("Lien au périmètre", row.get("lien_perimetre")),
    ])


def _observation(row):
    heading = f"{date_label(row['date_observation'])} · {row['urgence'] or 'Non renseignée'}"
    marker = _paragraph(heading, SECTION)
    marker.report_observation = f"Visite du {date_label(row['date_observation'])}" + (" · "+row["designation"] if row.get("designation") else "")
    yield marker
    if row.get("designation"):
        yield _paragraph(row["designation"])
    for title,key in (("Commentaire","commentaire"), ("Suite à apporter","suite_apporter")):
        if row.get(key):
            yield _paragraph(f"{title} · {row[key]}")


def _sheet(row, maps, photo_loader):
    before = [detail_subject(row["designation"]), _metadata(row), Spacer(1, 10)]
    if row.get("commentaire"):
        before.extend([_paragraph("Commentaire du désordre", SECTION), _paragraph(row["commentaire"]), Spacer(1, 8)])
    before.extend(association_paragraphs(row, disorders=True))
    observations = row["observations"]
    visits = [(obs, list(_observation(obs)), prepare_photos(obs["photos"], photo_loader,
                maps.render_photo, observation=obs)) for obs in observations]
    entries = [entry for _,_,photos in visits for entry in photos]
    history_height = sum(measure(block) for _,block,_ in visits)
    short = history_height < 160 and sum(bool(image) for image,_ in entries) <= 4
    if short and visits:
        before.append(_paragraph("HISTORIQUE DES OBSERVATIONS", SECTION))
        for _,block,photos in visits:
            before.extend((*block, *photo_blocks([p for p in photos if p[0] is None]), Spacer(1, 5)))
    picture = maps.flowable([row], detail_map_height(before, entries) if short else 180, symbol=_symbol)
    yield from before
    yield KeepTogether([_paragraph("LOCALISATION", SECTION), picture, *_legend([row], picture)])
    yield Spacer(1, 8)
    if short:
        # Comparer les visites anciennes vers récentes lorsque l'album tient
        # dans la fiche. Chaque légende rappelle le propriétaire.
        ordered = sorted(visits, key=lambda visit: (visit[0]["date_observation"],visit[0]["id"]))
        yield from photo_blocks([p for _,_,photos in ordered for p in photos if p[0]], title="SUIVI PHOTOGRAPHIQUE")
    elif visits:
        for index, (_,block,photos) in enumerate(visits):
            heading = [_paragraph("HISTORIQUE DES OBSERVATIONS", SECTION)] if index == 0 else []
            section = [*heading, *block, *photo_blocks(photos, title=None)]
            if measure(section) <= 600:
                yield KeepTogether(section)
            else:
                yield from section
            if index+1<len(visits):
                yield Spacer(1,5)


def _totals(totals):
    return f"{totals['count']} désordre(s) distinct(s)\n" + " · ".join(
        f"{label} ({count})" for label,count in sorted(totals["urgences"].items()))


def _registry_table(rows, path):
    grouped = {node["axis"] for node in path}
    columns = ["Désordre et patrimoine", "Type", "Date de dernière observation et urgence", "Observation et suite"]
    values = []
    for row in rows:
        identity = [row["designation"], _path(row)]
        if "commune" not in grouped or len(row["communes"]) != 1:
            identity.append(", ".join(c["label"] for c in row["communes"]))
        if "etat" not in grouped:
            identity.append(row["etat"])
        kind = [row[key] for key in ("type", "categorie") if key not in grouped]
        urgency = [date_label(row["date_observation"]), row["urgence"]] if row["date_observation"] else ["Jamais observé"]
        latest = [row.get("derniere_designation"), row.get("dernier_commentaire")]
        if row.get("derniere_suite"):
            latest.append("Suite · " + row["derniere_suite"])
        values.append([registry_cell(column) for column in (identity, kind, urgency, latest)])
    return registry_table(columns, values, (58.6*mm, 33.2*mm, 42*mm, WIDTH-133.8*mm), path)


class _DisorderMaps(_TimedMaps):
    def render_photo(self):
        self.checkpoint("Composition des photographies")


def render_disorder_report(data, *, kind, basemap="sans", photo_loader=None, progress=None, logo=None, include_maps=True, metrics=None):
    rows = {str(row["id"]): row for row in data["rows"]}
    detail = kind == "fiches"
    groups = list(_leaves(data.get("groups", ()))) or [((), list(rows))]
    count = len(rows) if detail else len(groups)
    progress = progress or (lambda done, total, stage: None)
    provider = ReportBasemap(basemap if detail or include_maps else "sans")
    maps = _DisorderMaps(provider, count, progress, stage="Cartographie des désordres")
    title = "Fiches de désordres" if detail else "Registre des désordres"
    story = []
    try:
        if detail:
            for index,row in enumerate(rows.values()):
                maps.checkpoint("Préparation des fiches de suivi")
                if index:
                    story.append(PageBreak())
                story.extend(_sheet(row,maps,photo_loader))
        else:
            story.extend(synthetic_story(data, rows, groups, maps, axes=data["axes"], totals=_totals,
                         total_title="Total général", group_map=lambda selected, path: maps.flowable(
                             selected, 79.375*mm, symbol=_symbol), legend=_legend, table=_registry_table, include_maps=include_maps))
        content, pages = report_document(story,title=title,author=data.get("author"),footer=(
            "Montagny / Données de démonstration" if data.get("demo") else "gemapi.app · Surveillance"),
                                     logo=logo,checkpoint=maps.checkpoint)
        progress(count+1,count+1,"PDF terminé")
        return content
    finally:
        provider.close()
