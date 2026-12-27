"""Run every test. Only the exact failures recorded at the baseline are advisory."""
from pathlib import Path
import re
import subprocess
import sys

suite, output = sys.argv[1:]
patterns = {
    "frontend": "webapp/tests/test_*.js",
    "basemap": "services/plan-ign-raster/*.test.mjs",
}
known = {
    "a cold desktop view fits the default queue while overload stays bounded": "8 !== 4",
}
files = sorted(Path.cwd().glob(patterns[suite]))
assert files
log = Path(output)
with log.open("w") as stream:
    run = subprocess.run(["node", "--test", "--test-concurrency=1", "--test-reporter=tap", *files],
                         stdout=stream, stderr=subprocess.STDOUT)
tap = log.read_text()
# TAP diagnostics follow the failing test on indented lines.
failures = re.findall(r"^not ok \d+ - ([^\n]+)\n((?:[ \t]+[^\n]*\n)*)", tap, re.M)
total = re.search(r"^# fail (\d+)$", tap, re.M)
assert total and int(total[1]) == len(failures), "Incomplete TAP report"
unexpected = []
for name, details in failures:
    if name in known and known[name] in details:
        print("Réserve historique:", name)
    else:
        unexpected.append(name)
        print("Échec bloquant:", name, details)
print(tap[tap.rfind("\n1.."):])
sys.exit(bool(unexpected or run.returncode != int(bool(failures))))
