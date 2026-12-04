"""Générer le dictionnaire PDF depuis une installation de référence et son Mermaid."""
import argparse
import json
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
VERSION = "0.8.0"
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
        objects[name]["constraints"].append((kind, definition))
    return objects


def mermaid_metadata():
    rules, values = [], {}
    source = (MODEL / f"schema_v{VERSION}.mmd").read_text()
    aliases = dict(re.findall(r'(\w+)\["gemapi\.(\w+)"\]', source))
    for line in source.splitlines():
        if "%% RULE " in line:
            rules.append(json.loads(line.split("%% RULE ", 1)[1]))
        if "%% VALUE " in line:
            entry = json.loads(line.split("%% VALUE ", 1)[1])
            table = aliases[entry.pop("table")]
            values.setdefault(table, []).append(entry)
    return rules, values


def footer(canvas, document):
    canvas.saveState()
    canvas.setFillColor(INK)
    canvas.setFont("Helvetica", 9)
    canvas.drawString(17 * mm, 12 * mm, f"GEMAPI  /  Modèle commun v{VERSION}")
    canvas.drawRightString(193 * mm, 12 * mm, str(document.page))
    canvas.restoreState()


def build(database, schema, output):
    with psycopg2.connect(dbname=database) as db:
        db.set_session(readonly=True)
        with db.cursor() as cur:
            objects = catalogue(cur, schema)
    rules, values = mermaid_metadata()
    tables = [o for o in objects.values() if o["kind"] == "r"]
    fields = sum(len(o["fields"]) for o in tables)
    fks = sum(k == "f" for o in tables for k, _ in o["constraints"])
    views = len(objects) - len(tables)
    counts = (len(tables), fields, fks, views, sum(map(len, values.values())))
    if counts != (46, 441, 107, 6, 298):
        raise ValueError(f"Installation incompatible avec la référence v{VERSION} : {counts}")
    flow = [paragraph("Modèle patrimonial GEMAPI", "Title"),
            paragraph(f"Dictionnaire PostgreSQL/PostGIS · version {VERSION}", "Heading2"),
            paragraph("Systèmes d’endiguement, digues et tronçons", "Heading1"),
            paragraph("Chaque digue appartient à un seul système. Un système peut regrouper plusieurs "
                      "digues. Sa suppression est refusée tant qu’une digue y est rattachée. Sa "
                      "localisation repose sur les descendants disposant d’une géométrie."),
            Spacer(1, 5*mm),
            grid(("Tables", "Colonnes", "Clés étrangères internes", "Vues", "Valeurs de référence"),
                 [counts], (30, 30, 42, 25, 45)),
            paragraph("Lecture du dictionnaire", "Heading2"),
            paragraph("Les rubriques suivent l’ordre alphabétique des tables puis des vues. "
                      "Les types, valeurs par défaut et contraintes proviennent du catalogue "
                      "PostgreSQL. Les géométries typées portent le CRS choisi à l’installation. "
                      "Les règles transversales et valeurs de référence figurent en annexe.")]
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
    flow.extend([PageBreak(), paragraph("Règles transversales", "Heading1")])
    for rule in rules:
        flow.extend([paragraph(rule["title"], "SmallTitle"), paragraph(rule["body"])])
    flow.extend([PageBreak(), paragraph("Valeurs des référentiels", "Heading1")])
    for name, entries in sorted(values.items()):
        headers = list(dict.fromkeys(key for entry in entries for key in entry))
        flow.extend([paragraph(name, "SmallTitle"), grid(headers, [
            [entry.get(key, "") for key in headers] for entry in entries
        ], [176 / len(headers)] * len(headers))])
    doc = SimpleDocTemplate(str(output), pagesize=A4, title=f"GEMAPI - Modèle v{VERSION}",
                            author="GEMAPI", invariant=True, leftMargin=17*mm, rightMargin=17*mm,
                            topMargin=16*mm, bottomMargin=20*mm)
    doc.build(flow, onFirstPage=footer, onLaterPages=footer)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--schema", default="gemapi")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    build(args.database, args.schema, args.output)
