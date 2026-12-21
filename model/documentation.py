"""Générer le dictionnaire PDF depuis une installation de référence et le diagramme depuis PostgreSQL."""
import argparse
import re
from pathlib import Path
from xml.sax.saxutils import escape

import psycopg2
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


MODEL = Path(__file__).resolve().parent
VERSION = "0.9.10"
TECHNIQUES = {"_verrous_traces", "_verrous_chronologie", "_reclassement", "_compositions", "web_revisions", "web_recus", "web_imports"}
STYLES = getSampleStyleSheet()
STYLES.add(ParagraphStyle("Cell", fontSize=8, leading=10, splitLongWords=1))
STYLES.add(ParagraphStyle("SmallTitle", parent=STYLES["Heading3"], spaceBefore=9))
INK = colors.HexColor("#124c51")
PALE = colors.HexColor("#e8f3f1")


def paragraph(text, style="BodyText"):
    return Paragraph(escape(str(text)), STYLES[style])


def grid(headings, rows, widths):
    data = [[paragraph(value, "Cell") for value in row] for row in [headings, *rows]]
    table = Table(data, colWidths=[n * mm for n in widths], repeatRows=1, hAlign="LEFT")
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#b4d9d5")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, PALE]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    return table


def catalogue(cur, schema):
    cur.execute("""
        SELECT c.relname, c.relkind, a.attname, format_type(a.atttypid,a.atttypmod),
               a.attnotnull, CASE WHEN a.attgenerated <> '' THEN 'Calculée : ' ELSE '' END
                             || pg_get_expr(d.adbin,d.adrelid)
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
        LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
        WHERE n.nspname=%s AND c.relkind IN ('r','v') ORDER BY c.relkind,c.relname,a.attnum
    """, (schema,))
    objects = {}
    for name, kind, field, datatype, required, default in cur:
        obj = objects.setdefault(name, {"kind": kind, "fields": [], "constraints": []})
        obj["fields"].append((field, datatype, "obligatoire" if required else "facultatif", default or ""))
    cur.execute("""
        SELECT c.relname,k.contype,pg_get_constraintdef(k.oid,true)
        FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname=%s ORDER BY c.relname,k.contype,k.conname
    """, (schema,))
    for name, kind, definition in cur:
        # Le moteur renvoie les blancs Unicode littéraux ; les rendre lisibles dans le PDF.
        if name == "photos" and "btrim(storage_key" in definition:
            definition = re.sub(r"'([\s]+)'", lambda match: "U&'" + "".join(
                f"\\{ord(character):04X}" for character in match[1]) + "'", definition)
        objects[name]["constraints"].append((kind, definition))
    return objects


def mermaid(cur, schema, objects, path):
    cur.execute("""
        SELECT c.relname,a.attname,k.contype,p.relname,a.attnotnull
        FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace
        JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=ANY(k.conkey)
        LEFT JOIN pg_class p ON p.oid=k.confrelid
        WHERE n.nspname=%s AND k.contype IN ('p','f') ORDER BY c.relname,a.attname
    """, (schema,))
    keys = {(t,f): (kind,parent,required) for t,f,kind,parent,required in cur}
    lines = ["erDiagram"]
    for table, obj in objects.items():
        if obj["kind"] != "r" or table in TECHNIQUES:
            continue
        lines.append(f"    {table} {{")
        for field, raw_type, *_ in obj["fields"]:
            kind, _, _ = keys.get((table, field), (None, None, False))
            typename = raw_type.split(".")[-1].split("(")[0].replace(" ", "_")
            key = {"p": " PK", "f": " FK"}.get(kind, "")
            lines.append(f"        {typename} {field}{key}")
        lines.append("    }")
        for (relation, field), (kind, parent, required) in keys.items():
            if relation == table and kind == "f":
                cardinality = "||" if required else "|o"
                lines.append(f'    {parent} {cardinality}--o{{ {table} : "{field}"')
    path.write_text("\n".join(lines)+"\n", encoding="utf-8")


def footer(canvas, document):
    canvas.saveState()
    canvas.setFillColor(INK)
    canvas.setFont("Helvetica", 9)
    canvas.drawString(17 * mm, 12 * mm, f"GEMAPI  /  Modèle PostgreSQL v{VERSION}")
    canvas.drawRightString(193 * mm, 12 * mm, str(document.page))
    canvas.restoreState()


def build(database, schema, output, diagram=None):
    with psycopg2.connect(dbname=database) as db:
        db.set_session(readonly=True)
        with db.cursor() as cur:
            objects = catalogue(cur, schema)
            if diagram:
                mermaid(cur, schema, objects, diagram)
    objects = {name: obj for name, obj in objects.items() if name not in TECHNIQUES}
    tables = [o for o in objects.values() if o["kind"] == "r"]
    fields = sum(len(o["fields"]) for o in tables)
    fks = sum(k == "f" for o in tables for k, _ in o["constraints"])
    views = len(objects) - len(tables)
    counts = (len(tables), fields, fks, views)
    if counts != (49, 500, 137, 7):
        raise ValueError(f"Installation incompatible avec la référence v{VERSION} : {counts}")
    flow = [paragraph("Modèle patrimonial GEMAPI", "Title"),
            paragraph(f"Dictionnaire PostgreSQL/PostGIS · version {VERSION}", "Heading2"),
            paragraph("Systèmes d’endiguement, digues et tronçons virtuels", "Heading1"),
            paragraph("Chaque digue appartient à un seul système. Un système peut regrouper plusieurs "
                      "digues. Sa suppression est refusée tant qu’une digue y est rattachée. Chaque digue porte son tracé orienté. Les débuts des tronçons sont stockés en mètres. Chaque fin est déduite du début suivant ou de la longueur totale."),
            Spacer(1, 5*mm),
            grid(("Tables", "Colonnes", "Clés étrangères internes", "Vues"),
                 [counts], (42, 42, 50, 42)),
            paragraph("Lecture du dictionnaire", "Heading2"),
            paragraph("Les rubriques suivent l’ordre alphabétique des tables puis des vues. "
                      "Les types, valeurs par défaut et contraintes proviennent du catalogue "
                      "PostgreSQL. Les géométries typées portent le CRS choisi à l’installation. "
                      "Le fichier references.sql contient les nomenclatures livrées.")]
    for name, obj in objects.items():
        is_table = obj["kind"] == "r"
        flow.extend([PageBreak(), paragraph("Table" if is_table else "Vue", "SmallTitle"),
                     paragraph(name, "Heading2")])
        if is_table:
            flow.append(grid(("Colonne", "Type PostgreSQL", "Présence", "Défaut ou calcul"),
                             obj["fields"], (47, 56, 24, 49)))
        else:
            flow.append(grid(("Colonne", "Type PostgreSQL"), [row[:2] for row in obj["fields"]], (83, 93)))
        if obj["constraints"]:
            flow.append(paragraph("Contraintes", "SmallTitle"))
            for _, description in obj["constraints"]:
                flow.append(paragraph(description, "Cell"))
    doc = SimpleDocTemplate(str(output), pagesize=A4, title=f"GEMAPI - Modèle v{VERSION}",
                            author="GEMAPI", invariant=True, leftMargin=17*mm, rightMargin=17*mm,
                            topMargin=16*mm, bottomMargin=20*mm)
    doc.build(flow, onFirstPage=footer, onLaterPages=footer)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--schema", default="gemapi")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--diagram", type=Path)
    args = parser.parse_args()
    build(args.database, args.schema, args.output, args.diagram)
