GRANT SELECT ON gemapi.web_revisions TO milieux_consultation;
GRANT SELECT ON gemapi.web_recus TO milieux_prestations;
GRANT INSERT (dossier, operation, intention, resultat) ON gemapi.web_recus TO milieux_prestations;
