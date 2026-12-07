"""Contrat de lecture du fournisseur QGIS PostgreSQL pour une instance 901."""
from dataclasses import dataclass

try:
    from ._compatibility import MODEL_SIGNATURE, MODEL_STRUCTURE
except ModuleNotFoundError as error:
    if error.name != __package__ + "._compatibility":
        raise
    from gemapi.compatibility import MODEL_SIGNATURE, MODEL_STRUCTURE


def identifier(value):
    if not value or "\x00" in value:
        raise ValueError("Identifiant PostgreSQL invalide.")
    return '"' + value.replace('"', '""') + '"'


def literal(value):
    if "\x00" in value:
        raise ValueError("Valeur PostgreSQL invalide.")
    return "E'" + value.replace("\\", "\\\\").replace("'", "''") + "'"


def granted(value):
    return value is True or str(value).lower() in ("t", "true", "1")


@dataclass(frozen=True)
class Connection901:
    provider: object
    schema: str
    postgis: str
    login: str
    srid: int

    def executeSql(self, query):
        return self.provider.executeSql(query)


def inspect(provider, schema):
    """Lire le contrat commun sans dépendre du search_path libpq ni des données."""
    name = literal(schema)
    info = provider.executeSql(f"""
        SELECT n.nspname, session_user::text, current_user=session_user,
               pg_catalog.has_schema_privilege(n.oid,'USAGE') AND
               pg_catalog.has_schema_privilege(a.oid,'USAGE'),
               NOT pg_catalog.has_schema_privilege(n.oid,'CREATE') AND
               NOT pg_catalog.has_schema_privilege(a.oid,'CREATE')
        FROM pg_catalog.pg_extension e
        JOIN pg_catalog.pg_namespace n ON e.extnamespace=n.oid
        CROSS JOIN pg_catalog.pg_namespace a
        WHERE e.extname='postgis' AND a.nspname={name}
    """)
    if len(info) != 1 or not all(granted(value) for value in info[0][2:]):
        raise ValueError("Connexion individuelle PostgreSQL et accès au schéma GEMAPI requis.")
    extension, login = info[0][:2]
    postgis = identifier(str(extension))
    # Les noms sont insérés dans le gabarit avant d'y introduire les valeurs SQL.
    structure = MODEL_STRUCTURE.replace("postgis_typmod_type(", "{postgis}.postgis_typmod_type(")
    structure = structure.replace("postgis_typmod_dims(", "{postgis}.postgis_typmod_dims(")
    structure = structure.replace("%s", "{schema}").format(postgis=postgis, schema=name)
    rows = provider.executeSql(structure)
    if len(rows) != 1 or rows[0][0] != MODEL_SIGNATURE:
        raise ValueError("Le projet nécessite un modèle PostgreSQL/PostGIS GEMAPI 901 compatible.")
    if not granted(rows[0][1]):
        raise ValueError("Droits de lecture insuffisants sur le modèle GEMAPI 901.")
    srids = provider.executeSql(f"""
        SELECT DISTINCT {postgis}.postgis_typmod_srid(a.atttypmod)
        FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
        JOIN pg_catalog.pg_namespace x ON x.oid=t.typnamespace
        WHERE n.nspname={name} AND x.nspname={literal(str(extension))} AND t.typname='geometry'
          AND a.attnum>0 AND NOT a.attisdropped
          AND (c.relkind IN ('r','p') OR (c.relkind IN ('v','m') AND a.atttypmod>=0))
    """)
    if len(srids) != 1 or int(srids[0][0]) not in (2154, *range(3942, 3951)):
        raise ValueError("Le schéma GEMAPI requiert un seul SCR métier qualifié.")
    return Connection901(provider, schema, str(extension), str(login), int(srids[0][0]))
