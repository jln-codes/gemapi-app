"""Exercise the publication boundary with a fake registry; never contact Docker."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("publish-rebaseline.sh").resolve()
DOCKER = r'''#!/usr/bin/env python3
import json, os, pathlib, sys
a = sys.argv[1:]
root = pathlib.Path(os.environ['TEST_STATE'])
with (root / 'calls').open('a') as f: f.write(json.dumps(a) + '\n')
mode = os.environ.get('TEST_MODE', '')
if a[0] == 'login': sys.stdin.read(); sys.exit(0)
if a[:2] == ['image', 'inspect']:
    if '--format' in a:
        value = {'manifest-id': 'b', 'different-image': 'e'}.get(mode, 'a')
        print('sha256:' + value * 64)
    else: print(json.dumps([{'Os': 'linux', 'Architecture': 'amd64', 'Config': {'Labels': {
        'org.opencontainers.image.revision': os.environ['GITHUB_SHA'],
        'org.opencontainers.image.source': 'https://github.com/jln-codes/gemapi-app'}}}]))
elif a[:3] == ['buildx', 'imagetools', 'inspect']:
    ref = a[3]
    if ref.endswith(':latest'):
        print(json.dumps({'digest': 'sha256:' + ('d' if mode == 'latest-moved' and (root / 'pushed').exists() else 'c') * 64}))
    elif '--raw' in a: print(json.dumps({'config': {'digest': 'sha256:' + 'a' * 64}}))
    elif (root / ref.split('/')[-1].split(':')[0]).exists() or mode == 'exists': print(json.dumps({'digest': 'sha256:' + 'b' * 64}))
    else:
        print('permission denied' if mode == 'denied' else 'manifest unknown', file=sys.stderr)
        sys.exit(1)
elif a[0] == 'push':
    (root / a[1].split('/')[-1].split(':')[0]).touch()
    (root / 'pushed').touch()
elif a[0] != 'tag': sys.exit(2)
'''


class PublicationBoundary(unittest.TestCase):
    def invoke(self, **overrides):
        with tempfile.TemporaryDirectory(prefix="gemapi-publication-test-") as temp:
            root = Path(temp)
            docker = root / "docker"
            docker.write_text(DOCKER)
            docker.chmod(0o755)
            env = dict(os.environ, PATH=str(root) + os.pathsep + os.environ["PATH"],
                       TEST_STATE=temp, RUNNER_TEMP=temp, GH_TOKEN="synthetic",
                       GITHUB_REF="refs/heads/development", GITHUB_REPOSITORY="jln-codes/gemapi-app",
                       GITHUB_SHA="1" * 40, GITHUB_RUN_ID="123", GITHUB_RUN_ATTEMPT="1",
                       GITHUB_ACTOR="synthetic")
            env.update(overrides)
            result = subprocess.run(["bash", str(SCRIPT)], env=env, capture_output=True, text=True)
            calls = [json.loads(line) for line in (root / "calls").read_text().splitlines()] if (root / "calls").exists() else []
            report = (root / "ghcr-rebaseline.tsv").read_text() if (root / "ghcr-rebaseline.tsv").exists() else ""
            return result, calls, report

    def test_only_unique_temporary_tags_are_written(self):
        result, calls, report = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        writes = [c for c in calls if c[0] in ("tag", "push")]
        self.assertEqual(len(writes), 4)
        for call in writes:
            self.assertRegex(call[-1], r"^ghcr.io/jln-codes/gemapi-(app|basemap):rebaseline-01-1{40}-123-1$")
        self.assertEqual(len(report.splitlines()), 3)

    def test_main_and_other_repositories_are_rejected_before_login(self):
        for override in ({"GITHUB_REF": "refs/heads/main"}, {"GITHUB_REPOSITORY": "jln-codes/gemapi-app-legacy"}):
            with self.subTest(override=override):
                result, calls, _ = self.invoke(**override)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(calls, [])

    def test_existing_tags_and_registry_errors_prevent_all_writes(self):
        for mode in ("exists", "denied"):
            with self.subTest(mode=mode):
                result, calls, _ = self.invoke(TEST_MODE=mode)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(any(c[0] in ("tag", "push") for c in calls))

    def test_local_manifest_id_matches_published_manifest(self):
        result, _, report = self.invoke(TEST_MODE="manifest-id")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(report.splitlines()), 3)

    def test_different_image_is_rejected(self):
        result, calls, _ = self.invoke(TEST_MODE="different-image")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(sum(call[0] == "push" for call in calls), 1)

    def test_external_latest_change_fails_qualification(self):
        result, _, _ = self.invoke(TEST_MODE="latest-moved")
        self.assertNotEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main()
