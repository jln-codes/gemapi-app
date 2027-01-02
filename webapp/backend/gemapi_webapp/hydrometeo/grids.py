"""Grilles sans interpolation. Géotransformation depuis le coin externe NO."""
from datetime import datetime, timezone
from functools import lru_cache
import math
import numpy as np
from osgeo import gdal, ogr, osr

from .archive import digest, encode, unpack, utc
from ..weather import PRODUCT

DURATIONS = {"PT1H": 1, "P1D": 24}
MAX_CELLS = 250000


def check(condition):
    if not condition:
        raise ValueError("Grille ou convention non qualifiée")


def transform(src, dst):
    def reference(crs):
        s = osr.SpatialReference()
        check(s.SetFromUserInput(crs) == 0)
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        return s
    return osr.CoordinateTransformation(reference(src), reference(dst))


def grid(crs, x, y, step, shape):
    return dict(crs=crs, transform=[round(x,9),step,0,round(y,9),0,-step], shape=list(shape))


def model_field(path, source, coverage, end, bbox):
    ds = gdal.OpenEx(str(path), gdal.OF_RASTER, allowed_drivers=["GTiff"])
    check(ds and ds.RasterCount == 1 and ds.RasterXSize * ds.RasterYSize <= MAX_CELLS)
    band = ds.GetRasterBand(1)
    tags = band.GetMetadata()
    p = list(map(int, tags["GRIB_PDS_TEMPLATE_ASSEMBLED_VALUES"].split()))
    hours = DURATIONS[coverage.period]
    run = int(coverage.run.timestamp())
    start = end - 3600*hours
    check(tags["GRIB_DISCIPLINE"].startswith("0(") and tags["GRIB_ELEMENT"] == "RPRATE"
          and tags["GRIB_IDS"].startswith("CENTER=85(") and tags["GRIB_SHORT_NAME"] == "0-SFC"
          and tags["GRIB_UNIT"] == "[kg/(m^2*s)]" and len(p) == 29
          and p[:2] == [1,65] and p[4] == {"arome":204, "arpege":211}[source]
          and p[7] == 1 and p[9] == 1 and p[21:27] == [1,0,1,2,1,hours]
          and p[15:21] == list(utc(end).timetuple()[:6])
          and int(tags["GRIB_REF_TIME"]) == run and int(tags["GRIB_VALID_TIME"]) == end
          and int(tags["GRIB_FORECAST_SECONDS"]) == start-run == p[8]*3600 >= 0)
    x,step,a,y,b,dy = ds.GetGeoTransform()
    res = {"arome":.01, "arpege":.1}[source]
    west,south,east,north = bbox
    # La grille WCS est angulaire. Le TIFF conserve la sphère GRIB et
    # les centres aux multiples de la maille, sous-ensemble sans interpolation.
    ref = ds.GetSpatialRef()
    check(ref and ref.IsGeographic() and ref.GetSemiMajor()==ref.GetSemiMinor()==6371229
          and abs(x/res%1-.5)<1e-6 and abs(y/res%1-.5)<1e-6
          and a == b == 0 and abs(step-res)<1e-8
          and abs(dy+res)<1e-8 and abs(x-west)<=2*res and abs(y-north)<=2*res
          and abs(x+step*ds.RasterXSize-east)<=2*res and abs(y+dy*ds.RasterYSize-south)<=2*res)
    values = band.ReadAsArray().astype("<f8")
    mask = (band.GetMaskBand().ReadAsArray()!=0) & np.isfinite(values)
    info = dict(grid=grid("EPSG:4326",x,y,res,values.shape), projection=ds.GetProjection(),
                parameter=PRODUCT, coverage=coverage.coverage_id, start=start, unit="mm",
                source_unit="kg/m²", base_unit=tags["GRIB_UNIT"], pds=p, encoding="f64le+mask/v1")
    return info, values.tobytes()+mask.tobytes(), mask


def radar_valid(values, quality):
    return (values<65534) & (quality>0) & (quality<=100)


def radar_windows(path, geometries):
    """Un seul corps national, lectures GDAL limitées aux découpes autorisées."""
    ds = gdal.OpenEx(str(path), gdal.OF_RASTER, allowed_drivers=["HDF5"])
    meta = ds.GetMetadata()
    def instant(key):
        stamp = meta[f"dataset1_what_{key}date"] + meta[f"dataset1_what_{key}time"]
        return int(datetime.strptime(stamp,"%Y%m%d%H%M%S").replace(tzinfo=timezone.utc).timestamp())
    end = instant("end")
    check(end % 300 == 0 and end-instant("start")==300 and meta["Conventions"].startswith("ODIM_H5/"))
    width,height = (int(meta[f"where_{a}size"]) for a in "xy")
    check(float(meta["where_xscale"]) == float(meta["where_yscale"]) == 500)
    crs = meta["where_projdef"]
    check(crs.startswith("+proj=stere ") and "+units=m" in crs and "WGS84" in crs)
    project = transform("EPSG:4326",crs)
    def corner(key):
        return project.TransformPoint(float(meta[f"where_{key}_lon"]),float(meta[f"where_{key}_lat"]))[:2]
    x,y = corner("UL")
    for key in ("UR","LL","LR"):
        u,v = corner(key)
        check(abs(u-x-500*width*(key[1]=="R"))<1 and abs(v-y+500*height*(key[0]=="L"))<1)
    layers = []
    for suffix,name,nodata,dtype in (("","ACRR",65535,gdal.GDT_UInt16),("/quality1","QIND",255,gdal.GDT_Byte)):
        prefix = "dataset1_data1"+suffix.replace("/","_")+"_what_"
        check(meta[prefix+"quantity"]==name and float(meta[prefix+"gain"])==.01
              and float(meta[prefix+"offset"])==0 and float(meta[prefix+"nodata"])==nodata
              and float(meta[prefix+"undetect"])==nodata-1)
        sub = gdal.Open(f'HDF5:"{path}"://dataset1/data1{suffix}/data')
        check(sub.RasterXSize==width and sub.RasterYSize==height and sub.RasterCount==1
              and sub.GetRasterBand(1).DataType==dtype)
        layers.append(sub)
    for area, geometry in geometries.items():
        poly = ogr.CreateGeometryFromJson(encode(geometry).decode())
        poly.Segmentize(.005)
        check(poly.Transform(project)==0)
        left,right,bottom,top = poly.GetEnvelope()
        i,j = max(0,math.floor((left-x)/500)),max(0,math.floor((y-top)/500))
        w,h = min(width,math.ceil((right-x)/500))-i,min(height,math.ceil((y-bottom)/500))-j
        check(w>0 and h>0 and w*h<=MAX_CELLS)
        values,quality = [layer.ReadAsArray(i,j,w,h) for layer in layers]
        mask = radar_valid(values,quality)
        info = dict(grid=grid(crs,x+i*500,y-j*500,500,(h,w)), parameter="ACRR",unit="mm",
                    start=end-300,encoding="ACRR-u16le+QIND-u8/v1",gain=.01, quality_gain=.01,
                    missing=[65535,255],censored=[65534,254],odim=meta["Conventions"])
        yield area,end,(info,values.astype("<u2").tobytes()+quality.tobytes(),mask)


def store_field(store, db, area, source, product, end, field, **kwargs):
    info, raw, mask = field
    return store.save(db,area,source,product,end,info,raw,grid=digest(info["grid"]),
                      cells=mask.size,invalid=int(mask.size-mask.sum()),**kwargs)


def decode(row):
    info,raw = unpack(row)
    shape = info["grid"]["shape"]
    count = math.prod(shape)
    if row["source"] == "radar":
        values = np.frombuffer(raw,"<u2",count).reshape(shape)
        quality = np.frombuffer(raw,"u1",offset=count*2).reshape(shape)
        return info,values*.01,radar_valid(values,quality),quality
    return (info, np.frombuffer(raw,"<f8",count).reshape(shape),
            np.frombuffer(raw,"?",offset=count*8).reshape(shape),None)


@lru_cache(maxsize=12)
def weights(grid_json, geometry_json):
    """Aire intersectée en Lambert-93, rapportée à toute la surface demandée."""
    import json
    g,geometry = json.loads(grid_json),json.loads(geometry_json)
    crs = g["crs"]
    x,step,_,y,_,_ = g["transform"]
    result = np.zeros(g["shape"])
    project = transform("EPSG:4326",crs)
    if geometry["type"]=="Point":
        u,v,_ = project.TransformPoint(*geometry["coordinates"])
        i,j = math.floor((u-x)/step),math.floor((y-v)/step)
        if 0<=i<result.shape[1] and 0<=j<result.shape[0]:
            result[j,i] = 1
        return result
    check(geometry["type"] in ("Polygon","MultiPolygon"))
    poly = ogr.CreateGeometryFromJson(geometry_json.decode())
    check(poly and poly.IsValid() and not poly.IsEmpty())
    poly.Segmentize(.002)
    metric = transform(crs,"EPSG:2154")
    check(poly.Transform(project)==0)
    base = poly.Clone()
    check(base.Transform(metric)==0 and base.GetArea()>0)
    prepared = poly.CreatePreparedGeometry()
    for j,i in np.ndindex(result.shape):
        u,v = x+i*step,y-j*step
        ring = ogr.Geometry(ogr.wkbLinearRing)
        for dx,dy in ((0,0),(1,0),(1,-1),(0,-1),(0,0)):
            ring.AddPoint_2D(u+dx*step,v+dy*step)
        cell = ogr.Geometry(ogr.wkbPolygon)
        cell.AddGeometry(ring)
        if not prepared.Intersects(cell):
            continue
        overlap = cell if prepared.Contains(cell) else cell.Intersection(poly)
        if overlap and overlap.GetDimension()==2:
            overlap.Segmentize(.002 if crs=="EPSG:4326" else 200)
            check(overlap.Transform(metric)==0)
            result[j,i] = overlap.GetArea()/base.GetArea()
    return result
