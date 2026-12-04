"""Contrôles bloquants sur les paquets effectivement installés."""
import argparse
import json
import socket
import subprocess
import sys
from importlib.metadata import distributions, requires, version
from urllib.request import urlopen

import numpy as np
from osgeo import gdal
from packaging.requirements import Requirement

parser = argparse.ArgumentParser()
parser.add_argument("--runner-numpy")
args = parser.parse_args()
print(json.dumps({"python": sys.version, "packages": sorted(
    (dist.metadata["Name"], dist.version) for dist in distributions() if dist.metadata["Name"]
)}, indent=2), flush=True)

if args.runner_numpy:
    from qgis.core import QgsDataSourceUri

    assert np.__version__ == args.runner_numpy, (np.__version__, args.runner_numpy)
requirement = next(Requirement(spec) for spec in
                   requires("gemapi-webapp")
                   if spec.startswith("opentelemetry-api"))
assert version("opentelemetry-api") in requirement.specifier

gdal.UseExceptions()
array = np.arange(6, dtype=np.float64).reshape(2, 3)
raster = gdal.GetDriverByName("MEM").Create("", 3, 2, 1, gdal.GDT_Float64)
raster.GetRasterBand(1).WriteArray(array)
np.testing.assert_array_equal(raster.ReadAsArray(), array)
print("Raster GDAL/NumPy OK", flush=True)

# Le lifespan SQL est qualifié séparément sur le cluster jetable.
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    listener.listen()
    port = listener.getsockname()[1]
    server = subprocess.Popen([sys.executable, "-m", "uvicorn", "gemapi_webapp.app:app",
                               "--fd", str(listener.fileno()), "--lifespan", "off"],
                              pass_fds=(listener.fileno(),))
    try:
        # La socket écoute déjà pendant l'import de l'application.
        with urlopen(f"http://127.0.0.1:{port}/api/health", timeout=90) as response:
            assert response.status == 200 and json.load(response) == {"status": "ok"}
        print("HTTP GET /api/health 200", flush=True)
    finally:
        server.terminate()
        try:
            server.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()
