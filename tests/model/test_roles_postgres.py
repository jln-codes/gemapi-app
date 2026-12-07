"""Qualifier les trois identités sur des clusters PostGIS privés."""
import unittest

if __name__ == "__main__":
    from test_sirs_postgis import PostgisDedie, PostgisPublic
    suite = unittest.TestSuite(cls(method) for cls in (PostgisDedie, PostgisPublic)
                               for method in ("test_catalogue_et_profils","test_historique_et_identite"))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if result.wasSuccessful() else 1)
