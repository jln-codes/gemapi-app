"""Privilèges PostgreSQL effectifs de la fiche dans le projet connecté."""

from .postgres_901 import granted, identifier, literal


def prestation_permissions(connection):
    schema = identifier(connection.schema)
    table = literal(f"{schema}.prestations")
    rows = connection.executeSql(
        f"SELECT has_table_privilege({table}, 'SELECT'), has_table_privilege({table}, 'INSERT'), "
        f"has_table_privilege({table}, 'UPDATE'), has_table_privilege({table}, 'DELETE')")
    if len(rows) != 1 or len(rows[0]) != 4:
        raise ValueError("Droits PostgreSQL indisponibles.")
    return dict(zip(("select", "insert", "update", "delete"), map(granted, rows[0])))
