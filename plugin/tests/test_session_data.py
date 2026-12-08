"""Session cache scope and invalidation, without a running PostgreSQL server."""

import sys
from pathlib import Path
from unittest import TestCase
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from gemapi_app import session_data  # noqa: E402


class Signal:
    def __init__(self):
        self.callbacks = []

    def connect(self, callback):
        self.callbacks.append(callback)

    def disconnect(self, callback):
        self.callbacks.remove(callback)

    def emit(self):
        for callback in self.callbacks:
            callback()


class Project:
    def __init__(self):
        self.cleared = Signal()
        self.readProject = Signal()
        self.fileNameChanged = Signal()


def test_cache_scope():
    def layer(schema, table, service="gemapi_demo"):
        item = Mock()
        item.isValid.return_value = True
        item.providerType.return_value = "postgres"
        item.source.return_value = f"""service='{service}' table="{schema}"."{table}" """
        return item

    project_layers = Mock()
    anchor = layer("gemapi", "prestations_fiches")
    project_layers.mapLayers.return_value = {"a": anchor, "b": layer("gemapi", "ouvrages_particuliers")}
    assert "gemapi_demo" in session_data._connection_info(project_layers)
    project_layers.mapLayers.return_value["b"] = layer("autre", "ouvrages_particuliers")
    with TestCase().assertRaisesRegex(ValueError, "Plusieurs destinations"):
        session_data._connection_info(project_layers)
    project_layers.mapLayers.return_value["b"] = layer("gemapi", "ouvrages_particuliers", "autre")
    with TestCase().assertRaisesRegex(ValueError, "Plusieurs destinations"):
        session_data._connection_info(project_layers)

    source = ["host=one user=alice"]
    role = ["alice"]
    opened = []
    project = Project()
    cache = session_data.SessionData(project)
    loads = []

    def load():
        loads.append(True)
        return (len(loads),)

    def open_provider(info):
        opened.append(info)
        return SimpleNamespace(login=role[0])

    with patch.object(session_data, 'destination', side_effect=lambda _: (source[0], "Patrimoine")), \
         patch.object(session_data, '_open', side_effect=open_provider), \
         patch.object(session_data, 'inspect', side_effect=lambda provider, schema: provider), \
         patch.object(session_data, 'CACHE_ENABLED', True):
        assert cache.get("reference.providers", load) == (1,)
        assert cache.get("reference.providers", load) == (1,)
        assert len(loads) == len(opened) == 1
        assert cache._identity == "alice"
        cache.get("filters.years", load)
        cache.invalidate_prestations()
        assert cache.get("reference.providers", load) == (1,)
        assert cache.get("filters.years", load) == (3,)
        source[0] = "host=two user=bob"
        role[0] = "bob"
        assert cache.get("reference.providers", load) == (4,)
        assert cache._identity == "bob"
        assert len(opened) == 2 and cache.scope_generation >= 2
        cache.clear("manual")
        assert cache.get("reference.providers", load) == (5,)
        project.readProject.emit()
        assert cache.get("reference.providers", load) == (6,)
        session_data.CACHE_ENABLED = False
        assert cache.get("reference.providers", load) == (7,)
        assert cache.get("reference.providers", load) == (8,)
        cache.close()
        assert not project.cleared.callbacks
        assert not project.readProject.callbacks
        assert not project.fileNameChanged.callbacks
    print("Cache session : réutilisation, invalidation, rôles et désactivation OK")


if __name__ == "__main__":
    test_cache_scope()
