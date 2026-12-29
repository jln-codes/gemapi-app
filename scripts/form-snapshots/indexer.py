"""Assemble les captures d’une campagne en conservant la comparaison création/édition."""
import argparse
from hashlib import sha256
from html import escape
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile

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



def render_playwright(root, captures, title, archive=None, report=None):
    if not captures.is_dir() or not captures.is_relative_to(root):
        raise ValueError("Choisir un dossier de captures dans la campagne.")
    images = sorted(
        image for image in captures.glob("*.png")
        if image.is_file() and image.resolve().is_relative_to(captures)
    )
    if not images:
        raise ValueError("Aucune capture PNG dans le dossier indiqué.")
    for output, suffix in ((archive, ".zip"), (report, ".md")):
        if output is not None and (output.parent != root or output.suffix != suffix):
            raise ValueError(f"Indiquer un fichier {suffix} à la racine de la campagne.")
    if report is not None and not report.is_file():
        raise ValueError("Rapport introuvable.")

    parts = [HEADER.replace("Formulaires de Carte", escape(title)),
             f"<p>{len(images)} captures. Cliquer sur une image pour l’ouvrir à sa taille originale.</p>"]
    if report is not None:
        parts.append(f'<p><a href="{escape(report.name, quote=True)}">Rapport de qualification</a></p>')
    checksums = []
    groups = {}
    for image in images:
        relative = image.relative_to(root).as_posix()
        with Image.open(image) as png:
            width, height = png.size
        platform, separator, subject = image.stem.partition("-")
        group = subject if separator and platform in {"base", "carte", "pwa"} else image.stem
        groups.setdefault(group, []).append(
            figure(root, {"file": relative, "width": width, "height": height},
                   title, "Playwright", image.stem)
        )
        checksums.append(f"{sha256(image.read_bytes()).hexdigest()}  {relative}")
    for subject, figures in sorted(groups.items()):
        parts.append(f'<article><h2>{escape(subject.replace("-", " "))}</h2><div class="compare">')
        parts.extend(figures)
        parts.append("</div></article>")
    parts.append("</main></html>")
    index = root / "index.html"
    index.write_text("\n".join(parts), encoding="utf-8")
    if archive is not None:
        with ZipFile(archive, "w", ZIP_DEFLATED) as output:
            output.write(index, index.name)
            output.writestr("SHA256SUMS", "\n".join(checksums) + "\n")
            if report is not None:
                output.write(report, report.name)
            for image in images:
                output.write(image, image.relative_to(root))
    print(f"{len(images)} images · {index}")


CATALOGUE_MODES = {"creation": "Création", "consultation": "Consultation", "edition": "Édition"}
CATALOGUE_INTERFACES = {
    "base": "Base Desktop",
    "carte": "Carte Desktop",
    "pwa-portrait": "PWA portrait",
    "pwa-paysage": "PWA paysage",
}


def catalogue_file(root, image):
    file = image["file"]
    if not (root / file).resolve().is_relative_to(root / "captures"):
        raise ValueError(f"Capture hors de la campagne : {file}")
    return escape(file, quote=True)


def generation_label(generation):
    if not generation:
        return "Révision de capture non consignée"
    revision = generation["revision"]
    date = generation["date"]
    dirty = " · modifications locales" if generation["dirty"] else ""
    return f"Git {revision} · {date}{dirty}"


COMPARISON = """
<style>
button{font:inherit;background:#155a4b;color:white;border:none;border-radius:6px;padding:.5rem;cursor:pointer}
td,th{padding:.3rem .6rem;text-align:left}details{overflow:auto}
dialog{border:none;width:98vw;height:96vh;max-width:none;padding:0}
dialog::backdrop{background:#10231eee}
dialog header{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;padding:.6rem}
dialog header strong{margin-right:auto}
dialog[open]{display:flex;flex-direction:column}
dialog div{display:flex;gap:12px;overflow:auto;padding:0 10px 10px;justify-content:safe center}
dialog figure{min-width:0;margin:0}dialog [hidden]{display:none}
dialog.native figure{flex:none}dialog.native img{max-width:none}
dialog [aria-pressed=false]{background:#e2eee7;color:#155a4b}
</style>
<dialog aria-label="Comparaison avec la variante B">
<header><strong></strong><button>Application</button><button>Maquette B</button><button>Côte à côte</button>
<label><input type="checkbox"> Taille originale</label><button>Fermer</button></header>
<div><figure><figcaption>Application</figcaption><a target="_blank"><img alt="Application"></a></figure>
<figure><figcaption>Maquette B · 02A</figcaption><a target="_blank"><img alt="Référence validée"></a></figure></div>
</dialog>
<script>
const modal=document.querySelector("dialog"), controls=modal.querySelectorAll("button"),
  figures=modal.querySelectorAll("figure"), viewport=modal.querySelector("div");
function show(index){
  figures.forEach((f,i)=>f.hidden=index!==2 && i!==index);
  controls.forEach((b,i)=>{if(i<3)b.setAttribute("aria-pressed",String(i===index))});
}
controls.forEach((b,i)=>b.onclick=()=>i===3?modal.close():show(i));
modal.querySelector("input").onchange=e=>modal.classList.toggle("native",e.target.checked);
document.addEventListener("click",event=>{
  const button=event.target.closest("[data-reference]");
  if(!button)return;
  const section=button.closest("section"), source=section.querySelector("img");
  modal.querySelector("strong").textContent=button.closest("article").querySelector("h2").textContent+
    " · "+section.querySelector("h4").textContent;
  figures.forEach((f,i)=>f.querySelector("a").href=f.querySelector("img").src=i?button.dataset.reference:source.src);
  show(innerWidth>2*Number(source.getAttribute("width"))+60?2:0);
  modal.showModal();
  viewport.scrollTo(0,0);
});
</script>
"""


def catalogue_document(root, data, selected_mode):
    modes = {selected_mode: CATALOGUE_MODES[selected_mode]} if selected_mode else CATALOGUE_MODES
    problems = {}
    for note in data["notes"] + data["errors"]:
        if note["mode"] in modes:
            problems.setdefault(note["family"], []).append(note)
    group_rows = {}
    for family in data["families"]:
        if family["key"] in problems or any(key.split(":")[0] in modes for key in family["cells"]):
            group_rows.setdefault(family["group"], []).append(family)
    # Seul le dossier explicitement figé avant implémentation est admissible.
    references = {}
    manifest = root / "variante-B" / "index.json"
    if manifest.is_file() and "consultation" in modes:
        for item in json.loads(manifest.read_text(encoding="utf-8")):
            key = item["family"], item["id"], item["mode"], CATALOGUE_INTERFACES[item["interface"]]
            if (item["proposals"][0]["variant"] != "b" or item["theme"] != "light"
                    or item["extractionDirty"] or item["mode"] != "consultation"
                    or key in references or Path(item["image"]).name != item["image"]):
                raise ValueError(f"Référence B incohérente pour {key}")
            file = manifest.parent / item["image"]
            with Image.open(file) as png:
                png.verify()
            references[key] = file.relative_to(root).as_posix()
    title = "Catalogue graphique des formulaires"
    if selected_mode:
        title += f" · {modes[selected_mode]}"
    rendered = [HEADER.replace("Formulaires de Carte", title), """
<style>
.catalogue-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(15rem,100%),1fr));gap:1rem}
.catalogue-grid>section{min-width:0;overflow-wrap:anywhere;padding:.75rem;background:white;border:1px solid #ccd7d0}
.catalogue-grid figure{margin:.5rem 0}.catalogue-grid details{margin-top:.75rem}
.catalogue-grid summary{cursor:pointer;color:#155a4b}
.catalogue-grid figcaption{margin-bottom:.3rem}
.catalogue-nav{columns:initial;display:flex;flex-wrap:wrap;gap:.45rem 1rem}
</style>
<p>Choisir une famille. La dernière fiche intégrale valide est prioritaire.
Une vue écran sert de référence en l’absence d’intégrale.
Cliquer sur une image pour ouvrir le PNG à sa résolution originale.</p>
"""]
    if generation := data.get("generation"):
        rendered.append(f'<p>Dernière génération · {escape(generation_label(generation))}</p>')
    if references:
        rendered.append(COMPARISON)
        rendered.append('<details><summary>Couverture des consultations</summary><table><tr><th>Famille</th>')
        rendered.extend(f"<th>{label}</th>" for label in CATALOGUE_INTERFACES.values())
        rendered.append("</tr>")
        for row in data["families"]:
            rendered.append(f'<tr><th>{escape(row["label"])}</th>')
            for interface in CATALOGUE_INTERFACES:
                cell = row["cells"].get("consultation:" + interface)
                state = ("Intégrale" if cell.get("full") else "Écran") if cell else "Indisponible"
                rendered.append(f"<td>{state}</td>")
            rendered.append("</tr>")
        rendered.append("</table></details>")
    rendered.append('<nav aria-label="Familles métier">')
    for group, rows in group_rows.items():
        rendered.append(f'<h3>{escape(group)}</h3><ul class="catalogue-nav">')
        for row in rows:
            rendered.append(f'<li><a href="#{escape(row["key"])}">{escape(row["label"])}</a></li>')
        rendered.append("</ul>")
    rendered.append("</nav>")
    if not group_rows:
        rendered.append("<p>Aucune configuration disponible pour cette sélection.</p>")
    if data["blocked"]:
        rendered.append(f'<p class="note">{len(data["blocked"])} requête(s) bloquée(s). '
                        'Consulter le manifeste de campagne.</p>')
    total = 0
    for group, rows in group_rows.items():
        rendered.append(f'<section><h2>{escape(group)}</h2>')
        for row in rows:
            label = escape(row["label"])
            rendered.append(f'<article id="{escape(row["key"])}"><h2>{label}</h2>')
            if witness := row.get("witness"):
                rendered.append(f'<p>Témoin de consultation et d’édition : {escape(witness["libelle"])}</p>')
            for mode, mode_label in modes.items():
                cells = [(label, row["cells"][mode + ":" + interface])
                         for interface, label in CATALOGUE_INTERFACES.items()
                         if mode + ":" + interface in row["cells"]]
                if not cells:
                    continue
                rendered.append(f'<h3>{mode_label}</h3><div class="catalogue-grid">')
                for interface_label, cell in cells:
                    total += 1
                    width, height = (cell["viewport"][axis] for axis in ("width", "height"))
                    preview = cell.get("preview")
                    rendered.append(f'<section><h4>{interface_label}</h4>')
                    if mode == "creation" and (parent := cell.get("witness")):
                        rendered.append(f'<small>Rattachement : {escape(parent["libelle"])}</small>')
                    if references and mode == "consultation":
                        key = row["key"], cell["witness"]["id"], mode, interface_label
                        if ref := references.get(key):
                            rendered.append(f'<button data-reference="{escape(ref)}">Comparer à la maquette B</button>')
                        else:
                            rendered.append("<small>Sans maquette individuelle</small>")
                    screen = f"Vue écran · fenêtre {width} × {height}"
                    if full := cell.get("full"):
                        catalogue_file(root, full)
                        rendered.append(figure(root, full, row["label"], mode_label, "Fiche intégrale"))
                        if preview:
                            catalogue_file(root, preview)
                            rendered.append('<details><summary>Vue écran de référence</summary>')
                            rendered.append(figure(root, preview, row["label"], mode_label, screen))
                            rendered.append("</details>")
                    else:
                        catalogue_file(root, preview)
                        rendered.append(figure(root, preview, row["label"], mode_label, screen))
                    rendered.append(f'<p><small>{escape(generation_label(cell.get("generation")))}</small></p>')
                    if limit := cell.get("captureLimit"):
                        rendered.append(f'<p class="note">{escape(limit)}</p>')
                    rendered.append("</section>")
                rendered.append("</div>")
            for problem in problems.get(row["key"], []):
                mode = CATALOGUE_MODES[problem["mode"]]
                interface_label = CATALOGUE_INTERFACES[problem["interface"]]
                rendered.append(f'<p class="note">{mode} · {interface_label} · {escape(problem["message"])}</p>')
            rendered.append('<a href="#debut">Retour aux familles</a></article>')
        rendered.append("</section>")
    rendered.append("</main></html>")
    return "\n".join(rendered).encode("utf-8"), total


def atomic_index_write(index, content):
    with NamedTemporaryFile(dir=index.parent, delete=False) as temp:
        candidate = Path(temp.name)
        try:
            temp.write(content)
            temp.close()
            os.replace(candidate, index)
        finally:
            candidate.unlink(missing_ok=True)


def render_catalogue(root, selected_mode=None):
    data = json.loads((root / "catalogue.json").read_text(encoding="utf-8"))
    mode_indexes = {mode: root / f"catalogue-{mode}.html" for mode in CATALOGUE_MODES}
    indexes = {selected_mode: mode_indexes[selected_mode]} if selected_mode else {
        None: root / "index.html",
        **{mode: index for mode, index in mode_indexes.items() if index.exists()},
    }
    # Préparer et vérifier tous les liens avant de remplacer les index liés au manifeste.
    documents = [(index, *catalogue_document(root, data, mode)) for mode, index in indexes.items()]
    previous = {index: index.read_bytes() if index.exists() else None for index in indexes.values()}
    written = []
    try:
        for index, content, total in documents:
            atomic_index_write(index, content)
            written.append(index)
            print(f"{total} déclinaisons · {index}")
    except OSError:
        for index in written:
            if previous[index] is None:
                index.unlink(missing_ok=True)
            else:
                atomic_index_write(index, previous[index])
        raise


def main():
    parser = argparse.ArgumentParser(description="Indexer une campagne de capture des formulaires.")
    parser.add_argument("destination", type=Path)
    formats = parser.add_mutually_exclusive_group()
    formats.add_argument("--catalogue", action="store_true", help="indexer le manifeste catalogue.json")
    formats.add_argument("--playwright", type=Path, metavar="DOSSIER",
                        help="dossier de PNG déjà produits, relatif à la campagne")
    parser.add_argument("--catalogue-mode", choices=CATALOGUE_MODES, help="produire une planche par mode sans réécrire index.html")
    parser.add_argument("--title", default="Revue graphique Playwright")
    parser.add_argument("--archive", type=Path, metavar="FICHIER.zip")
    parser.add_argument("--report", type=Path, metavar="FICHIER.md")
    args = parser.parse_args()
    root = args.destination.resolve()
    audits = Path(__file__).resolve().parents[2] / "audits"
    if root == audits or not root.is_relative_to(audits) or root.is_relative_to(audits / "FORMULAIRES-01"):
        parser.error("Choisir une campagne sous audits/ en dehors de l’archive historique.")
    if args.catalogue_mode and not args.catalogue:
        parser.error("--catalogue-mode exige --catalogue.")
    if args.playwright is not None:
        try:
            render_playwright(root, (root / args.playwright).resolve(), args.title,
                              (root / args.archive).resolve() if args.archive else None,
                              (root / args.report).resolve() if args.report else None)
        except ValueError as error:
            parser.error(str(error))
        return
    if args.archive or args.report:
        parser.error("--archive et --report exigent --playwright.")
    if args.catalogue:
        render_catalogue(root, args.catalogue_mode)
        return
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
