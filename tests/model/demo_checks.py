"""Témoins de captures historiques sur les données fictives de Montagny."""
def check_captures(cursor):
    cursor.execute("""
        SELECT origine_mesures, count(*) FROM prestations GROUP BY 1
    """)
    assert dict(cursor) == {"Objets associés": 5, "Prestation": 83, "Patrimoine de rattachement": 12}
    cursor.execute("""
        SELECT p.id FROM prestations p JOIN cheminements c ON p.cheminement_id=c.id
         WHERE ST_Dimension(c.geometry)=1 AND ST_Dimension(p.geom)=2
           AND p.origine_mesures='Patrimoine de rattachement' LIMIT 1
    """)
    assert cursor.fetchone(), "Capture historique surfacique d'un cheminement devenu linéaire absente"

    cursor.execute("""
        SELECT p.id, p.cheminement_id, ST_AsBinary(p.geom), p.surface_m2, p.capture_le, p.date_modification
          FROM prestations p WHERE p.cheminement_id IS NOT NULL
           AND p.origine_mesures='Patrimoine de rattachement' ORDER BY p.id LIMIT 1
    """)
    uid, parent, shape, area, capture, revision = cursor.fetchone()
    cursor.execute("UPDATE cheminements SET geometry=ST_Translate(geometry,1,1) WHERE id=%s", (parent,))
    cursor.execute("SELECT ST_AsBinary(geom), surface_m2, capture_le, date_modification FROM prestations WHERE id=%s",
                   (uid,))
    assert cursor.fetchone() == (shape, area, capture, revision)
    cursor.execute("UPDATE prestations SET description='Édition de recette' WHERE id=%s", (uid,))
    cursor.execute("SELECT ST_AsBinary(geom), surface_m2, capture_le FROM prestations WHERE id=%s", (uid,))
    assert cursor.fetchone() == (shape, area, capture)
