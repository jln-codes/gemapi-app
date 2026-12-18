import json
import unittest
from unittest.mock import patch

from gemapi_webapp.ai import (
    AiExternalSource,
    EXTERNAL_SOURCES_TOOL_NAME,
    _run_external_tool,
)


LEGIFRANCE_RESULT = {
    "results": [{
        "title": "Code de l'environnement — Article R. 214-1",
        "organization": "Légifrance",
        "url": "https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000012345678",
        "source_id": "legifrance",
        "category": "LEGAL_PRIMARY",
        "document_date": "2024-02-03",
        "retrieved_at": "2026-09-07T12:00:00+00:00",
        "excerpt": "Disposition juridique vérifiée.",
        "metadata": {
            "legifrance_id": "LEGIARTI000012345678",
            "legal_status": "VIGUEUR",
        },
    }]
}


class LegifranceAiIntegrationTest(unittest.TestCase):
    def test_legifrance_result_is_transmitted_to_mistral_tool_result(self):
        tool_call = {
            "id": "external-legifrance",
            "type": "function",
            "function": {
                "name": EXTERNAL_SOURCES_TOOL_NAME,
                "arguments": json.dumps({"query": "article R. 214-1"}),
            },
        }
        with patch(
            "gemapi_webapp.ai.search_external_sources", return_value=LEGIFRANCE_RESULT
        ) as search:
            name, result, sources = _run_external_tool(tool_call)
        search.assert_called_once_with("article R. 214-1")
        self.assertEqual(name, EXTERNAL_SOURCES_TOOL_NAME)
        self.assertEqual(result, LEGIFRANCE_RESULT)
        self.assertEqual(len(sources), 1)
        self.assertEqual(sources[0][1].source_id, "legifrance")
