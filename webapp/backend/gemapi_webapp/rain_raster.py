"""IDW métrique aux centres des pixels de l'image Leaflet (EPSG:3857)."""
import base64
import io
import math
import statistics

import numpy as np
from osgeo import gdal, ogr, osr
from PIL import Image, ImageColor

from . import infoclimat as ic


def pixel_mask(geometry, width, height, transform):
    reference = osr.SpatialReference()
    reference.ImportFromEPSG(3857)
    projected = geometry.Clone()
    projected.Transform(ic.transform(2154, 3857))
    source = ogr.GetDriverByName("Memory").CreateDataSource("")
    layer = source.CreateLayer("contour", reference, projected.GetGeometryType())
    feature = ogr.Feature(layer.GetLayerDefn())
    feature.SetGeometry(projected)
    layer.CreateFeature(feature)
    target = gdal.GetDriverByName("MEM").Create("", width, height, 1, gdal.GDT_Byte)
    target.SetGeoTransform(transform)
    target.SetProjection(reference.ExportToWkt())
    if gdal.RasterizeLayer(target, [1], layer, burn_values=[1]) != 0:
        raise ValueError("Échec du découpage raster.")
    return np.frombuffer(target.ReadRaster(), dtype=np.uint8).reshape(height, width).astype(bool)


def idw(boundary, sites, hull, classes):
    projected = boundary.Clone()
    projected.Transform(ic.transform(2154, 3857))
    west, east, south, north = projected.GetEnvelope()
    xmin, xmax, ymin, ymax = boundary.GetEnvelope()
    span_m = max(xmax-xmin, ymax-ymin)
    nearest = statistics.median(min(math.hypot(s["x"]-t["x"], s["y"]-t["y"])
                                    for t in sites if t is not s) for s in sites)
    # Densité d'affichage bornée indépendamment du zoom et de la taille de l'écran.
    length = max(128, min(320, math.ceil(32*span_m/nearest)))
    step = max(east-west, north-south)/length
    width, height = math.ceil((east-west)/step), math.ceil((north-south)/step)
    affine = (west, step, 0, north, 0, -step)
    inside = pixel_mask(boundary, width, height, affine)
    coverage = pixel_mask(hull, width, height, affine)
    rows, cols = np.nonzero(inside)
    pixels = np.column_stack((west+(cols+.5)*step, north-(rows+.5)*step))
    values = np.full((height, width), np.nan, dtype="<f4")
    colors = np.zeros((height, width, 4), dtype=np.uint8)
    if len(pixels):
        x, y, _ = np.asarray(ic.transform(3857, 2154).TransformPoints(pixels)).T
        numerator, denominator = np.zeros_like(x), np.zeros_like(x)
        exact = np.full_like(x, np.nan)
        for site in sites:
            squared = (x-site["x"])**2 + (y-site["y"])**2
            weights = np.divide(1, squared, out=np.zeros_like(x), where=squared != 0)
            numerator += weights*site["mm"]
            denominator += weights
            exact[squared == 0] = site["mm"]
        samples = np.where(np.isnan(exact), numerator/denominator, exact)
        values[inside] = samples
        palette = np.array([ImageColor.getrgb(c["color"])+(255,) for c in classes])
        indices = np.searchsorted([c["max"] for c in classes], samples)
        colors[inside] = palette[np.minimum(indices, len(palette)-1)]
    image = io.BytesIO()
    Image.fromarray(colors).save(image, format="PNG")
    to_geo = ic.transform(3857, 4326)
    sw = to_geo.TransformPoint(west, north-height*step)
    ne = to_geo.TransformPoint(west+width*step, north)
    def encoded(buffer):
        return base64.b64encode(buffer).decode("ascii")
    return dict(width=width, height=height, bounds=[[sw[1], sw[0]], [ne[1], ne[0]]],
                west=west, north=north, pixel_3857=step, step_m=round(span_m/length, 2),
                power=2, median_neighbour_m=round(nearest), cells=len(rows),
                png=encoded(image.getvalue()), values=encoded(values.tobytes()),
                coverage=encoded(np.packbits(coverage).tobytes()))
