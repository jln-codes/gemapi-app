"""Assemble les captures d’une campagne en conservant la comparaison création/édition."""
import argparse
from html import escape
import json
from pathlib import Path

from PIL import Image


KINDS = {"creation": "Création", "edition": "Édition"}
HEADER = '''<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Formulaires de Carte</title>
<style>
*{box-sizing:border-box}html{scroll-behavior:auto}body{font:16px/1.5 system-ui,sans-serif;color:#202e2b;background:#f6f8f7;margin:0}main{max-width:1280px;margin:auto;padding:1rem clamp(.8rem,3vw,2.5rem) 3rem}a{color:#155a4b}nav ul{columns:3;list-style:none;padding:0}h1,h2,h3{line-height:1.2}h1{font-size:2rem}h2{margin:.3rem 0}article{border-top:2px solid #24604e;margin:2.5rem 0;padding-top:1rem}.compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.2rem}.compare>div{min-width:0}.note{color:#784120}figure{margin:1rem 0 1.5rem}img{width:auto;max-width:100%;height:auto;display:block;border:1px solid #ccd7d0}figcaption,small{font-size:.88rem;color:#44534d}li{break-inside:avoid}code{overflow-wrap:anywhere}@media(max-width:650px){nav ul{columns:2}.compare{gap:.45rem}}
</style><main id="debut"><h1>Formulaires de Carte</h1>'''


def figure(root, image, family, label, caption):
    file = image["file"]
    with Image.open(root / file) as png:
        width, height = png.size
        png.verify()
    if (width, height) != (image["width"], image["height"]):
        raise ValueError(f"Dimensions incohérentes pour {file}")
    url = escape(file, quote=True)
    alt = escape(f"{family} · {label} · {caption}", quote=True)
    return (
        f'<figure><figcaption>{escape(caption)} · {width} × {height} px</figcaption>'
        f'<a href="{url}"><img loading="lazy" width="{width}" height="{height}" '
        f'src="{url}" alt="{alt}"></a></figure>'
    )


def render_family(root, row):
    key, name = escape(row["key"]), escape(row["name"])
    parts = [f'<article id="{key}"><h2>{name}</h2>']
    if obj := row.get("sample"):
        parts.append(
            f'<p>Objet en édition · <strong>{escape(obj["libelle"])}</strong> · <code>{escape(obj["id"])}</code>'
            f'<br><small>{obj["filled"]} champs renseignés, {obj["links"]} rattachement(s). '
            f'{obj["candidates"]} objet(s) examiné(s) sur {obj["total"]}.</small></p>'
        )
    parts.append('<div class="compare">')
    for kind, label in KINDS.items():
        parts.append(f'<div><h3>{label}</h3>')
        mode = row.get(kind)
        if mode is None:
            parts.append('<p>Capture en attente.</p></div>')
            continue
        for note in dict.fromkeys(mode["notes"] + mode["anomalies"]):
            if note:
                parts.append(f'<p class="note">{escape(note)}</p>')
        if mode.get("full"):
            parts.append(figure(root, mode["full"], row["name"], label, "Formulaire intégral"))
        if mode["images"]:
            parts.append(f'<details><summary>Captures successives ({len(mode["images"])})</summary>')
            for number, image in enumerate(mode["images"], 1):
                stage = "Sections ouvertes" if image["stage"] == "deplie" else "État initial"
                parts.append(figure(root, image, row["name"], label, f"{stage} · vue {number}"))
            parts.append("</details>")
        parts.append("</div>")
    parts.append('</div><a href="#debut">Retour aux familles</a></article>')
    return "\n".join(parts)


def main():
    parser = argparse.ArgumentParser(description="Indexer une campagne de capture des formulaires.")
    parser.add_argument("destination", type=Path)
    root = parser.parse_args().destination.resolve()
    audits = Path(__file__).resolve().parents[2] / "audits"
    if root == audits or not root.is_relative_to(audits) or root.is_relative_to(audits / "FORMULAIRES-01"):
        parser.error("Choisir une campagne sous audits/ en dehors de l’archive historique.")
    data = json.loads((root / "inventaire.json").read_text(encoding="utf-8"))
    rows = sorted(data["results"], key=lambda row: row["name"].casefold())
    modes = [row[kind] for row in rows for kind in KINDS if kind in row]
    total = sum(len(mode["images"]) + bool(mode.get("full")) for mode in modes)
    failed = sum(len(mode["anomalies"]) for mode in modes)
    viewport = data["viewport"]
    parts = [HEADER, f'<p>{total} captures · {len(rows)} familles · {escape(data["created"])} · '
             f'Chromium {viewport["width"]} × {viewport["height"]} px · zoom 100 %.</p>']
    parts.append('<p>Cliquer sur un formulaire intégral pour le voir à sa taille native. '
                 'Déplier les captures successives pour reproduire son défilement dans la fenêtre de référence.</p>')
    parts.append('<nav aria-label="Familles"><h2>Familles</h2><ul>')
    for row in rows:
        parts.append(f'<li><a href="#{escape(row["key"])}">{escape(row["name"])}</a></li>')
    parts.append('</ul></nav>')
    if failed or data["blocked"]:
        parts.append(f'<p class="note">{failed} anomalie(s) de couverture ou de capture. '
                     f'{len(data["blocked"])} requête(s) bloquée(s).</p>')
    parts.extend(render_family(root, row) for row in rows)
    parts.append('</main></html>')
    (root / "index.html").write_text("\n".join(parts), encoding="utf-8")
    print(f"{total} images et {len(rows)} familles")


if __name__ == "__main__":
    main()
