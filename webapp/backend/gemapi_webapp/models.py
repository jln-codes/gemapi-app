"""Champs sélectionnables et limites des requêtes de Vues."""

from pydantic import BaseModel, ConfigDict, Field


DATA_VIEW_MAX_FIELDS = 100
DATA_VIEW_MAX_PAGE_SIZE = 2_000
DATA_VIEW_DEFAULT_PAGE_SIZE = 2_000


class DataViewFieldSelection(BaseModel):
    """Champ fermé demandé au constructeur de vues."""

    model_config = ConfigDict(extra="forbid")

    table: str = Field(min_length=1, max_length=40, pattern=r"^[a-z_]+$")
    field: str = Field(min_length=1, max_length=40, pattern=r"^[a-z_][a-z0-9_]*$")
