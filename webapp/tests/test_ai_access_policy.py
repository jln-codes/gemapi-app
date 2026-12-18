"""Séparation SQL et IA, en échec fermé sans base externe."""
import os
import unittest
from unittest.mock import Mock, patch

from gemapi_webapp.ai_sql_policy import validate_ai_select_security
from gemapi_webapp import database, ai


class AiAccessPolicyTest(unittest.TestCase):
    def test_ai_never_uses_dotenv_sql_or_runtime(self):
        with patch.dict(os.environ, {'DATABASE_READONLY_URL': 'unused', 'DATABASE_URL': 'unused'}, clear=True), \
                patch('psycopg.connect') as connect, patch('builtins.open', side_effect=AssertionError('No file input')) as config_file:
            with self.assertRaisesRegex(database.WebDatabaseConfigurationError, "DATABASE_AI_READONLY_URL"):
                with database.open_ai_connection():
                    self.fail('Missing AI credential')
            connect.assert_not_called()
            config_file.assert_not_called()

    def test_sql_tool_also_uses_ai_factory(self):
        call = {'function': {'name': ai.BUSINESS_DATABASE_TOOL_NAME, 'arguments': '{"sql":"SELECT 1"}'}}
        with patch.object(ai, 'execute_readonly_query', return_value={}) as execute:
            ai._run_sql_tool(call)
        execute.assert_called_once_with('SELECT 1', connection_factory=database.open_ai_connection)

    def test_policy_rejects_sensitive_new_columns_and_other_schemas(self):
        for row in (('public', 'contacts', 'nom', False), ('public', 'photos', 'id', False),
                    ('public', 'observations', 'observateur_id', False),
                    ('public', 'systemes', 'new_personal_column', False),
                    ('private', 'systemes', 'id', False), ('public', 'systemes', 'id', True)):
            cur = Mock()
            cur.fetchall.return_value = [row]
            with self.subTest(row=row), self.assertRaises(ValueError):
                validate_ai_select_security(cur)
