"""Fiches de surveillance et registre cartographique des désordres."""

from reportlab.lib import colors
from reportlab.platypus import KeepTogether, PageBreak, Spacer

from .prestation_assets import ReportBasemap, ReportPhoto
from .report_layout import (
    BODY, BOLD, SECTION, SMALL, SUBJECT, TABLE_HEADER, TABLE_LABEL, WIDTH, _TimedMaps,
    _leaves, _paragraph, _table, group_band, report_document,
)

# Mêmes couleurs de remplissage et de trait que disorder-urgency-style.js.
URGENCY_COLORS = {
    "RefUrgence:4": ("#b91c1c", "#c62828"),
    "RefUrgence:3": ("#c45100", "#ef6c00"),
    "RefUrgence:2": ("#8a6d00", "#f6c90e"),
    "RefUrgence:1": ("#23712a", "#2e7d32"),
    "RefUrgence:99": ("#666b73", "#7a7f87"),
}
PHOTO_WIDTH = (WIDTH - 10) / 2


def _symbol(row):
    stroke, fill = URGENCY_COLORS.get(row["urgence_id"], ("#475569", "#f8fafc"))
    return colors.HexColor(stroke), colors.HexColor(fill)


def _date(value):
    return value.strftime("%d/%m/%Y") if value else "—"


def _location(row):
    longitude, latitude = row["coordonnees"]
    return f"{latitude:.5f}° lat. · {longitude:.5f}° lon."


def _path(row):
    return " › ".join(parent["label"] for parent in (row["parents"] or ()))


def _legend(rows):
    entries = {}
    for row in rows:
        entries[row["urgence_id"]] = row
    patches = []
    for row in sorted(entries.values(), key=lambda item: item["urgence"]):
        label = _paragraph(row["urgence"], SMALL)
        stroke, fill = _symbol(row)
        swatch = _table([[""]], (9,), [("BACKGROUND",(0,0),(-1,-1),fill),("BOX",(0,0),(-1,-1),0.6,stroke)])
        patches.append([swatch, label])
    return _table(patches, (14, WIDTH - 14), [
        ("VALIGN", (0,0), (-1,-1), "MIDDLE"),
        ("LEFTPADDING", (0,0), (-1,-1), 0),
        ("TOPPADDING", (0,0), (-1,-1), 0),
        ("BOTTOMPADDING", (0,0), (-1,-1), 0),
    ])


def _metadata(row):
    communes = ", ".join(item["label"] for item in row["communes"])
    period = " · ".join(_date(row[key]) for key in ("date_debut", "date_fin") if row[key])
    values = [
        ("Patrimoine de rattachement", _path(row)),
        ("Catégorie et type", " · ".join(filter(None, (row["categorie"],row["type"])))),
        ("État", " · ".join(filter(None,(row["etat"],period)))),
        ("Localisation", " · ".join(filter(None,(row["lieu_dit"],communes,_location(row))))),
        ("Position", " · ".join(filter(None,(row["cote"],row["position"])))),
        ("Source", row["source"]),
        ("Lien au périmètre", " · ".join(row.get("chemins", ()))),
    ]
    content = [[_paragraph(label,TABLE_LABEL), _paragraph(value)] for label,value in values if value]
    return _table(content, (122, WIDTH - 122), [
        ("VALIGN",(0,0),(-1,-1),"TOP"),
        ("BACKGROUND",(0,0),(0,-1),TABLE_HEADER),
        ("LINEBELOW",(0,0),(-1,-1),0.25,colors.HexColor("#CFDED7")),
    ])


def _photo_blocks(photos, loader, checkpoint):
    for start in range(0,len(photos),2):
        pair = photos[start:start+2]
        cells = []
        for number, photo in enumerate(pair, start+1):
            caption = f"Photo {number}"
            image = ReportPhoto(PHOTO_WIDTH - 10, 112, photo["storage_key"], loader, checkpoint,
                                bold_font=BOLD,
                                absent_label="Commentaire sans fichier" if photo["commentaire"] else "Sans fichier")
            cells.append([_paragraph(caption,TABLE_LABEL), image])
        row = _table([cells], (PHOTO_WIDTH,)*len(cells), [
            ("VALIGN",(0,0),(-1,-1),"TOP"), ("LEFTPADDING",(0,0),(-1,-1),0),
        ])
        yield KeepTogether([row])
        for number, photo in enumerate(pair, start+1):
            fields = [
                photo["designation"],
                _date(photo["date_photo"]) if photo["date_photo"] else "",
                photo["photographe"],photo["commentaire"],
            ]
            if any(fields):
                yield _paragraph(f"Photo {number} · " + " · ".join(filter(None,fields)), BODY)
        yield Spacer(1,6)


def _observation(row, photo_loader, checkpoint, *, latest=False):
    heading = "Dernière observation" if latest else "Observation"
    yield _paragraph(f"{heading} · {_date(row['date_observation'])}", SECTION)
    yield _paragraph(" · ".join(filter(None,(row["designation"],row["observateur"],
                                             "Urgence · " + (row["urgence"] or "Non renseignée")))))
    for title,key in (("Évolution","evolution"),("Suite","suite"),("Suite à apporter","suite_apporter"),
                      ("Nombre de désordres","nombre_desordres")):
        if row[key] is not None and row[key] != "":
            yield _paragraph(f"{title} · {row[key]}")
    if row["photos"]:
        yield from _photo_blocks(row["photos"], photo_loader, checkpoint)
    yield Spacer(1,6)


def _sheet(row, maps, photo_loader):
    yield _paragraph(row["designation"], SUBJECT)
    yield Spacer(1,4)
    yield _metadata(row)
    yield Spacer(1,6)
    yield KeepTogether([maps.flowable([row], 147, symbol=_symbol),
                        _paragraph("Urgence actuelle · " + row["urgence"], TABLE_LABEL)])
    yield Spacer(1,6)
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
    columns = ["Désordre et type", "Patrimoine", "Localisation", "Urgence actuelle et dernière observation"]
    title = " › ".join(node["label"] for node in path)
    header = [[_paragraph(title,TABLE_LABEL), "", "", ""]] if title else []
    header.append([_paragraph(label,TABLE_LABEL) for label in columns])
    values = [[_paragraph("\n".join(filter(None,(row["designation"],row["type"],row["etat"])))),
               _paragraph(_path(row)),
               _paragraph("\n".join([row["lieu_dit"] or ", ".join(c["label"] for c in row["communes"]),
                                      _location(row)]).strip()),
               _paragraph(row["urgence"] + ("\n" + _date(row["date_observation"]) if row["date_observation"] else ""))]
              for row in rows]
    style = [
        ("BACKGROUND",(0,0),(-1,len(header)-1),TABLE_HEADER),
        ("VALIGN",(0,0),(-1,-1),"TOP"),
        ("LINEBELOW",(0,0),(-1,-1),0.25,colors.HexColor("#CFDED7")),
    ]
    if title:
        style.append(("SPAN",(0,0),(-1,0)))
    return _table(header + values, (126,149,116,WIDTH - 391), style, repeat=len(header), long=True)


class _DisorderMaps(_TimedMaps):
    def render_photo(self):
        self.checkpoint("Composition des photographies")


def render_disorder_report(data, *, kind, basemap="sans", photo_loader=None, progress=None, logo=None):
    rows = {row["id"]: row for row in data["rows"]}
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
        else:
            story.append(group_band("Total général", _totals(data["totals"]), 0))
            story.extend(_paragraph(warning, SMALL) for warning in data.get("warnings", ()))
            story.append(Spacer(1,8))
            for index,(path, identifiers) in enumerate(groups):
                maps.checkpoint("Préparation des groupes")
                if index:
                    story.append(PageBreak())
                selected = [rows[identifier] for identifier in identifiers]
                for depth,node in enumerate(path):
                    title_text = f"{data['axes'][node['axis']]} · {node['label']}"
                    story.extend((group_band(title_text,_totals(node["totals"]),depth),Spacer(1,4)))
                story.extend((maps.flowable(selected,201,symbol=_symbol),_legend(selected),
                              Spacer(1,6),_registry_table(selected,path)))
        content, _ = report_document(story,title=title,author=data.get("author"),footer="gemapi.app · Surveillance",
                                     logo=logo,checkpoint=maps.checkpoint)
        progress(count+1,count+1,"PDF terminé")
        return content
    finally:
        provider.close()
