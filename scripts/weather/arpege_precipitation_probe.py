#!/usr/bin/env python3
"""Compare ARPEGE precipitation coverages on one small common space-time subset."""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import re
import struct
import sys
import time
from tempfile import TemporaryDirectory
from typing import Iterable
from xml.etree import ElementTree

import requests
from gemapi.tool_environment import load_tool_environment
from osgeo import gdal, osr


API_KEY_ENV = "ARPEGE_API_KEY"
WCS_ENDPOINT = (
    "https://public-api.meteofrance.fr/public/arpege/1.0/wcs/"
    "MF-NWP-GLOBAL-ARPEGE-01-EUROPE-WCS"
)
PRODUCT = "TOTAL_WATER_PRECIPITATION__GROUND_OR_WATER_SURFACE"
PERIODS = ("P1D", "PT1H", "PT3H", "PT6H")
DEFAULT_BBOX = (2.45, 50.40, 2.75, 50.60)
HTTP_TIMEOUT = (15, 120)
HTTP_RETRY_STATUSES = {502, 503, 504}
HTTP_NO_RETRY_STATUSES = {400, 401, 403, 404}
HTTP_RETRY_DELAYS = (1, 2, 4)
MAX_XML_BYTES = 25 * 1024 * 1024
MAX_TIFF_BYTES = 50 * 1024 * 1024

gdal.UseExceptions()


class ProbeError(RuntimeError):
    """Expected failure reported without exposing credentials."""


@dataclass(frozen=True)
class Coverage:
    coverage_id: str
    run: datetime
    period: str


@dataclass(frozen=True)
class CoverageDescription:
    coverage_id: str
    times: tuple[datetime, ...]
    unit: str | None
    begin: datetime | None
    end: datetime | None


@dataclass(frozen=True)
class RasterSummary:
    product: str
    coverage_id: str
    width: int
    height: int
    crs: str
    bounds: tuple[float, float, float, float]
    resolution: tuple[float, float]
    data_type: str
    nodata: float | None
    minimum: float
    maximum: float
    mean: float
    center: float
    describe_unit: str | None
    dataset_tags: dict[str, dict[str, str]]
    band_tags: dict[str, dict[str, str]]
    run: datetime | None = None
    valid_time: datetime | None = None
    forecast_seconds: int | None = None
    pds_values: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class RasterCapture:
    summary: RasterSummary
    values: tuple[tuple[float | None, ...], ...]
    geotransform: tuple[float, float, float, float, float, float]
    projection_wkt: str


@dataclass(frozen=True)
class ComparisonResult:
    compatible: bool | None
    checked_pixels: int
    max_absolute_error: float | None
    mean_absolute_error: float | None
    center_difference: float | None
    max_relative_error: float | None
    mismatch_reason: str | None = None


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _parse_utc(value: str) -> datetime:
    normalized = value.strip().replace("Z", "+00:00")
    parsed = datetime.fromisoformat(normalized)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _format_utc(value: datetime) -> str:
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_coverage_id(coverage_id: str) -> Coverage | None:
    prefix = f"{PRODUCT}___"
    if not coverage_id.startswith(prefix):
        return None
    remainder = coverage_id[len(prefix) :]
    try:
        run_text, period = remainder.rsplit("_", 1)
    except ValueError:
        return None
    if not re.fullmatch(r"P(?:\d+D|T\d+H)", period):
        return None
    run_match = re.fullmatch(
        r"(\d{4}-\d{2}-\d{2})T(\d{2})[.:](\d{2})[.:](\d{2})Z",
        run_text,
    )
    if not run_match:
        return None
    run = datetime.strptime(
        "".join(run_match.groups()), "%Y-%m-%d%H%M%S"
    ).replace(tzinfo=timezone.utc)
    return Coverage(coverage_id=coverage_id, run=run, period=period)


def parse_capabilities(payload: bytes) -> list[Coverage]:
    try:
        root = ElementTree.fromstring(payload)
    except ElementTree.ParseError as exc:
        raise ProbeError(f"GetCapabilities XML invalide : {exc}") from exc
    coverages: list[Coverage] = []
    for element in root.iter():
        if _local_name(element.tag) != "CoverageId" or not element.text:
            continue
        parsed = parse_coverage_id(element.text.strip())
        if parsed:
            coverages.append(parsed)
    if not coverages:
        raise ProbeError(f"Aucun coverage trouvé pour {PRODUCT}.")
    return coverages


def select_latest_complete_run(
    coverages: Iterable[Coverage], periods: Iterable[str] = PERIODS
) -> dict[str, Coverage]:
    required = tuple(periods)
    by_run: dict[datetime, dict[str, Coverage]] = {}
    for coverage in coverages:
        by_run.setdefault(coverage.run, {})[coverage.period] = coverage
    complete_runs = [
        run for run, values in by_run.items() if all(period in values for period in required)
    ]
    if not complete_runs:
        raise ProbeError(
            "Aucun run ARPEGE ne contient tous les produits requis : "
            + ", ".join(required)
        )
    selected = by_run[max(complete_runs)]
    return {period: selected[period] for period in required}


def _first_text(root: ElementTree.Element, name: str) -> str | None:
    for element in root.iter():
        if _local_name(element.tag) == name and element.text and element.text.strip():
            return element.text.strip()
    return None


def parse_description(payload: bytes, run: datetime) -> CoverageDescription:
    try:
        root = ElementTree.fromstring(payload)
    except ElementTree.ParseError as exc:
        raise ProbeError(f"DescribeCoverage XML invalide : {exc}") from exc
    coverage_id = _first_text(root, "CoverageId")
    if not coverage_id:
        raise ProbeError("DescribeCoverage ne contient aucun CoverageId.")

    coefficients: list[int] = []
    for axis in root.iter():
        if _local_name(axis.tag) != "GeneralGridAxis":
            continue
        axis_name = _first_text(axis, "gridAxesSpanned")
        if axis_name != "time":
            continue
        values = _first_text(axis, "coefficients") or ""
        try:
            coefficients = [int(float(value)) for value in values.split()]
        except ValueError as exc:
            raise ProbeError("Coefficients temporels ARPEGE invalides.") from exc
        break
    if not coefficients:
        raise ProbeError(
            f"Aucune échéance discrète trouvée dans DescribeCoverage pour {coverage_id}."
        )

    begin_text = _first_text(root, "beginPosition")
    end_text = _first_text(root, "endPosition")
    unit = None
    for element in root.iter():
        if _local_name(element.tag) == "uom":
            unit = element.attrib.get("code")
            if unit:
                break
    return CoverageDescription(
        coverage_id=coverage_id,
        times=tuple(run + timedelta(seconds=value) for value in coefficients),
        unit=unit,
        begin=_parse_utc(begin_text) if begin_text else None,
        end=_parse_utc(end_text) if end_text else None,
    )


def select_common_time(descriptions: Iterable[CoverageDescription]) -> datetime:
    return select_common_times(descriptions)[0]


def select_common_times(descriptions: Iterable[CoverageDescription]) -> tuple[datetime, ...]:
    values = list(descriptions)
    if not values:
        raise ProbeError("Aucune description de coverage disponible.")
    common = set(values[0].times)
    for description in values[1:]:
        common.intersection_update(description.times)
    if not common:
        raise ProbeError("Aucune échéance valide commune aux produits demandés.")
    return tuple(sorted(common))


class WcsClient:
    def __init__(
        self,
        api_key: str,
        session: requests.Session | None = None,
        *,
        verbose: bool = False,
        sleep=time.sleep,
        endpoint: str = WCS_ENDPOINT,
    ) -> None:
        self._session = session or requests.Session()
        self._headers = {"apikey": api_key}
        self._verbose = verbose
        self._sleep = sleep
        self._endpoint = endpoint.rstrip("/")

    def _request_with_retries(
        self,
        operation: str,
        params: list[tuple[str, str]],
        *,
        stream: bool,
        context: str | None = None,
        retry_statuses: set[int] = HTTP_RETRY_STATUSES,
        no_retry_statuses: set[int] = HTTP_NO_RETRY_STATUSES,
        max_attempts: int = 3,
    ):
        label = operation if context is None else f"{operation} {context}"
        for attempt in range(1, max_attempts + 1):
            try:
                response = self._session.get(
                    f"{self._endpoint}/{operation}",
                    params=params,
                    headers=self._headers,
                    timeout=HTTP_TIMEOUT,
                    stream=stream,
                )
            except requests.RequestException as exc:
                status = getattr(exc.response, "status_code", None)
                suffix = f" (HTTP {status})" if status else ""
                raise ProbeError(f"Échec de {label}{suffix}.") from exc
            status = response.status_code
            print(f"{label} : tentative {attempt}/{max_attempts}, HTTP {status}")
            if self._verbose:
                logical_params = "&".join(
                    f"{name}={value}" for name, value in params
                )
                print(f"  WCS {operation} paramètres : {logical_params}")
            if status < 400:
                return response
            if status in no_retry_statuses:
                raise ProbeError(f"Échec de {label} (HTTP {status}).")
            if status not in retry_statuses:
                raise ProbeError(f"Échec de {label} (HTTP {status}).")
            if attempt == max_attempts:
                raise ProbeError(
                    f"Service WCS temporairement indisponible pour {label} "
                    f"(HTTP {status})."
                )
            self._sleep(HTTP_RETRY_DELAYS[attempt - 1])

        raise ProbeError(f"Échec de {label}.")

    def _xml(
        self,
        operation: str,
        params: list[tuple[str, str]],
        *,
        context: str | None = None,
    ) -> bytes:
        response = self._request_with_retries(
            operation,
            params,
            stream=False,
            context=context,
        )
        payload = response.content
        if len(payload) > MAX_XML_BYTES:
            raise ProbeError(f"Réponse {operation} trop volumineuse.")
        return payload

    def get_capabilities(self) -> bytes:
        return self._xml(
            "GetCapabilities",
            [("service", "WCS"), ("version", "2.0.1"), ("language", "fre")],
        )

    def describe_coverage(self, coverage_id: str) -> bytes:
        return self._xml(
            "DescribeCoverage",
            [
                ("service", "WCS"),
                ("version", "2.0.1"),
                ("coverageID", coverage_id),
            ],
            context=coverage_id,
        )

    def download_coverage(
        self,
        coverage_id: str,
        valid_time: datetime,
        bbox: tuple[float, float, float, float],
        destination: Path,
    ) -> None:
        west, south, east, north = bbox
        params = [
            ("service", "WCS"),
            ("version", "2.0.1"),
            ("coverageid", coverage_id),
            ("subset", f"long({west},{east})"),
            ("subset", f"lat({south},{north})"),
            ("subset", f"time({_format_utc(valid_time)})"),
            ("format", "image/tiff"),
        ]
        response = self._request_with_retries(
            "GetCoverage",
            params,
            stream=True,
            context=f"produit {coverage_id}",
        )
        size = 0
        with destination.open("wb") as output:
            for chunk in response.iter_content(64 * 1024):
                if not chunk:
                    continue
                size += len(chunk)
                if size > MAX_TIFF_BYTES:
                    raise ProbeError("GeoTIFF ARPEGE trop volumineux pour cette sonde.")
                output.write(chunk)
        if size == 0:
            raise ProbeError("GetCoverage a retourné un fichier vide.")


def _metadata_by_domain(item) -> dict[str, dict[str, str]]:
    domains = item.GetMetadataDomainList() or [""]
    result: dict[str, dict[str, str]] = {}
    for domain in domains:
        metadata = item.GetMetadata(domain) or {}
        if metadata:
            result[domain or "default"] = dict(sorted(metadata.items()))
    return result


def _metadata_lookup(metadata_by_domain: dict[str, dict[str, str]], name: str) -> str:
    for metadata in metadata_by_domain.values():
        if name in metadata:
            return metadata[name]
    return ""


def _parse_optional_int(text: str | None) -> int | None:
    if text is None:
        return None
    stripped = text.strip()
    if not stripped:
        return None
    try:
        return int(float(stripped))
    except ValueError:
        return None


def _read_pixel(band, x: int, y: int) -> float:
    formats = {
        gdal.GDT_Byte: "B",
        gdal.GDT_UInt16: "H",
        gdal.GDT_Int16: "h",
        gdal.GDT_UInt32: "I",
        gdal.GDT_Int32: "i",
        gdal.GDT_Float32: "f",
        gdal.GDT_Float64: "d",
    }
    if hasattr(gdal, "GDT_UInt64"):
        formats[gdal.GDT_UInt64] = "Q"
        formats[gdal.GDT_Int64] = "q"
    value_format = formats.get(band.DataType)
    if not value_format:
        raise ProbeError(f"Type raster non pris en charge : {band.DataType}.")
    payload = band.ReadRaster(x, y, 1, 1, buf_type=band.DataType)
    if not payload:
        raise ProbeError("Lecture du pixel central impossible.")
    return float(struct.unpack(f"={value_format}", payload)[0])


def _read_raster_values(band, width: int, height: int) -> tuple[tuple[float | None, ...], ...]:
    formats = {
        gdal.GDT_Byte: "B",
        gdal.GDT_UInt16: "H",
        gdal.GDT_Int16: "h",
        gdal.GDT_UInt32: "I",
        gdal.GDT_Int32: "i",
        gdal.GDT_Float32: "f",
        gdal.GDT_Float64: "d",
    }
    if hasattr(gdal, "GDT_UInt64"):
        formats[gdal.GDT_UInt64] = "Q"
        formats[gdal.GDT_Int64] = "q"
    value_format = formats.get(band.DataType)
    if not value_format:
        raise ProbeError(f"Type raster non pris en charge : {band.DataType}.")
    nodata = band.GetNoDataValue()
    rows: list[tuple[float | None, ...]] = []
    for y in range(height):
        payload = band.ReadRaster(0, y, width, 1, buf_type=band.DataType)
        if not payload:
            raise ProbeError(f"Lecture de la ligne {y} impossible.")
        unpacked = struct.unpack(f"={value_format * width}", payload)
        row: list[float | None] = []
        for value in unpacked:
            numeric = float(value)
            if nodata is not None and (
                (math.isnan(nodata) and math.isnan(numeric))
                or numeric == nodata
            ):
                row.append(None)
            else:
                row.append(numeric)
        rows.append(tuple(row))
    return tuple(rows)


def _summarize_dataset(
    dataset,
    product: str,
    coverage_id: str,
    describe_unit: str | None,
    *,
    run: datetime | None = None,
    valid_time: datetime | None = None,
) -> RasterSummary:
    if dataset is None or dataset.RasterCount != 1:
        raise ProbeError(f"GeoTIFF invalide ou multibande pour {product}.")
    band = dataset.GetRasterBand(1)
    statistics = band.ComputeStatistics(False)
    if not statistics or any(not math.isfinite(value) for value in statistics[:3]):
        raise ProbeError(f"Statistiques raster invalides pour {product}.")
    transform = dataset.GetGeoTransform()
    corners = [
        gdal.ApplyGeoTransform(transform, x, y)
        for x, y in (
            (0, 0),
            (dataset.RasterXSize, 0),
            (0, dataset.RasterYSize),
            (dataset.RasterXSize, dataset.RasterYSize),
        )
    ]
    xs = [point[0] for point in corners]
    ys = [point[1] for point in corners]
    spatial_reference = osr.SpatialReference(wkt=dataset.GetProjectionRef())
    authority = spatial_reference.GetAuthorityName(None)
    authority_code = spatial_reference.GetAuthorityCode(None)
    crs = (
        f"{authority}:{authority_code}"
        if authority and authority_code
        else spatial_reference.GetName() or dataset.GetProjectionRef() or "inconnu"
    )
    dataset_tags = _metadata_by_domain(dataset)
    band_tags = _metadata_by_domain(band)
    forecast_seconds = _parse_optional_int(_metadata_lookup(band_tags, "GRIB_FORECAST_SECONDS"))
    pds_values = {
        key: value
        for metadata in band_tags.values()
        for key, value in metadata.items()
        if key.startswith("GRIB_PDS_TEMPLATE_ASSEMBLED_VALUES")
    }
    return RasterSummary(
        product=product,
        coverage_id=coverage_id,
        width=dataset.RasterXSize,
        height=dataset.RasterYSize,
        crs=crs,
        bounds=(min(xs), min(ys), max(xs), max(ys)),
        resolution=(abs(transform[1]), abs(transform[5])),
        data_type=gdal.GetDataTypeName(band.DataType),
        nodata=band.GetNoDataValue(),
        minimum=float(statistics[0]),
        maximum=float(statistics[1]),
        mean=float(statistics[2]),
        center=_read_pixel(
            band, dataset.RasterXSize // 2, dataset.RasterYSize // 2
        ),
        describe_unit=describe_unit,
        dataset_tags=dataset_tags,
        band_tags=band_tags,
        run=run,
        valid_time=valid_time,
        forecast_seconds=forecast_seconds,
        pds_values=pds_values,
    )


def capture_raster(
    path: Path,
    product: str,
    coverage_id: str,
    describe_unit: str | None,
) -> RasterCapture:
    dataset = gdal.Open(str(path), gdal.GA_ReadOnly)
    if dataset is None:
        raise ProbeError(f"GeoTIFF invalide pour {product}.")
    summary = _summarize_dataset(dataset, product, coverage_id, describe_unit)
    band = dataset.GetRasterBand(1)
    values = _read_raster_values(band, dataset.RasterXSize, dataset.RasterYSize)
    return RasterCapture(
        summary=summary,
        values=values,
        geotransform=dataset.GetGeoTransform(),
        projection_wkt=dataset.GetProjectionRef(),
    )


def analyze_raster(
    path: Path,
    product: str,
    coverage_id: str,
    describe_unit: str | None,
) -> RasterSummary:
    return capture_raster(path, product, coverage_id, describe_unit).summary


def _parse_bbox(value: str) -> tuple[float, float, float, float]:
    try:
        west, south, east, north = (float(part) for part in value.split(","))
    except ValueError as exc:
        raise argparse.ArgumentTypeError(
            "La bbox doit être west,south,east,north."
        ) from exc
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        raise argparse.ArgumentTypeError("BBox géographique invalide.")
    return west, south, east, north


def _grib_tag(summary: RasterSummary, name: str) -> str:
    for metadata in summary.band_tags.values():
        if name in metadata:
            return metadata[name]
    return ""


def _print_table(summaries: list[RasterSummary]) -> None:
    headers = ("produit", "centre", "min", "max", "unité", "ref time", "valid time")
    rows = [headers]
    for summary in summaries:
        rows.append(
            (
                summary.product,
                f"{summary.center:.10g}",
                f"{summary.minimum:.10g}",
                f"{summary.maximum:.10g}",
                _grib_tag(summary, "GRIB_UNIT") or summary.describe_unit or "",
                _grib_tag(summary, "GRIB_REF_TIME"),
                _grib_tag(summary, "GRIB_VALID_TIME"),
            )
        )
    widths = [max(len(row[index]) for row in rows) for index in range(len(headers))]
    for row_index, row in enumerate(rows):
        print(" | ".join(value.ljust(widths[index]) for index, value in enumerate(row)))
        if row_index == 0:
            print("-+-".join("-" * width for width in widths))


def _filename_stamp(value: datetime) -> str:
    return value.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _capture_key(period: str, valid_time: datetime) -> tuple[str, datetime]:
    return period, valid_time.astimezone(timezone.utc)


def _capture_coverage(
    client: WcsClient,
    coverage: Coverage,
    valid_time: datetime,
    bbox: tuple[float, float, float, float],
    describe_unit: str | None,
    temporary_directory: Path,
    cache: dict[tuple[str, datetime], RasterCapture],
) -> RasterCapture:
    key = _capture_key(coverage.period, valid_time)
    if key in cache:
        return cache[key]
    destination = temporary_directory / f"{coverage.period}-{_filename_stamp(valid_time)}.tif"
    client.download_coverage(coverage.coverage_id, valid_time, bbox, destination)
    capture = capture_raster(destination, coverage.period, coverage.coverage_id, describe_unit)
    cache[key] = capture
    return capture


def _find_rainy_valid_time(
    client: WcsClient,
    coverage: Coverage,
    valid_times: Iterable[datetime],
    bbox: tuple[float, float, float, float],
    describe_unit: str | None,
    temporary_directory: Path,
    cache: dict[tuple[str, datetime], RasterCapture],
    *,
    rain_threshold: float,
    max_search_samples: int,
    required_history_hours: int = 0,
    allowed_times: set[datetime] | None = None,
    available_pt1h_times: set[datetime] | None = None,
) -> tuple[datetime | None, int, float | None]:
    samples_checked = 0
    if available_pt1h_times is None:
        available_pt1h_times = set(valid_times)
    for valid_time in valid_times:
        if allowed_times is not None and valid_time not in allowed_times:
            continue
        if not _has_consecutive_pt1h_history(
            valid_time, available_pt1h_times, required_history_hours
        ):
            continue
        if samples_checked >= max_search_samples:
            break
        try:
            capture = _capture_coverage(
                client,
                coverage,
                valid_time,
                bbox,
                describe_unit,
                temporary_directory,
                cache,
            )
            samples_checked += 1
            if capture.summary.maximum > rain_threshold:
                return valid_time, samples_checked, capture.summary.maximum
        except ProbeError:
            samples_checked += 1
    return None, samples_checked, None


def _has_consecutive_pt1h_history(
    valid_time: datetime,
    available_times: set[datetime],
    hours_back: int,
) -> bool:
    for offset in range(hours_back + 1):
        if valid_time - timedelta(hours=offset) not in available_times:
            return False
    return True


def _capture_signature(capture: RasterCapture) -> tuple:
    summary = capture.summary
    return (
        summary.width,
        summary.height,
        summary.crs,
        summary.bounds,
        summary.resolution,
        capture.geotransform,
        summary.nodata,
    )


def _compare_sum(
    target: RasterCapture,
    sources: list[RasterCapture],
    tolerance: float,
) -> ComparisonResult:
    if not sources:
        return ComparisonResult(
            compatible=None,
            checked_pixels=0,
            max_absolute_error=None,
            mean_absolute_error=None,
            center_difference=None,
            max_relative_error=None,
            mismatch_reason="Aucune source de somme disponible.",
        )

    reference_signature = _capture_signature(target)
    for source in sources:
        if _capture_signature(source) != reference_signature:
            return ComparisonResult(
                compatible=None,
                checked_pixels=0,
                max_absolute_error=None,
                mean_absolute_error=None,
                center_difference=None,
                max_relative_error=None,
                mismatch_reason="Les rasters comparés ne sont pas alignés.",
            )

    width = target.summary.width
    height = target.summary.height
    absolute_errors: list[float] = []
    relative_errors: list[float] = []
    center_difference: float | None = None
    center_x = width // 2
    center_y = height // 2

    for y in range(height):
        for x in range(width):
            source_values = [source.values[y][x] for source in sources]
            target_value = target.values[y][x]
            if target_value is None or any(value is None for value in source_values):
                continue
            expected = sum(value for value in source_values if value is not None)
            error = abs(target_value - expected)
            absolute_errors.append(error)
            if expected != 0:
                relative_errors.append(error / abs(expected))
            if x == center_x and y == center_y:
                center_difference = target_value - expected

    if not absolute_errors:
        return ComparisonResult(
            compatible=None,
            checked_pixels=0,
            max_absolute_error=None,
            mean_absolute_error=None,
            center_difference=center_difference,
            max_relative_error=None,
            mismatch_reason="Aucun pixel valide commun pour la comparaison.",
        )

    max_absolute_error = max(absolute_errors)
    mean_absolute_error = sum(absolute_errors) / len(absolute_errors)
    max_relative_error = max(relative_errors) if relative_errors else None
    return ComparisonResult(
        compatible=max_absolute_error <= tolerance,
        checked_pixels=len(absolute_errors),
        max_absolute_error=max_absolute_error,
        mean_absolute_error=mean_absolute_error,
        center_difference=center_difference,
        max_relative_error=max_relative_error,
    )


def _format_float(value: float | None) -> str:
    if value is None:
        return "n/a"
    if math.isfinite(value):
        return f"{value:.10g}"
    return str(value)


def _comparison_to_dict(result: ComparisonResult, *, tolerance: float) -> dict[str, object]:
    return {
        "compatible": result.compatible,
        "tolerance": tolerance,
        "checked_pixels": result.checked_pixels,
        "max_absolute_error": result.max_absolute_error,
        "mean_absolute_error": result.mean_absolute_error,
        "center_difference": result.center_difference,
        "max_relative_error": result.max_relative_error,
        "mismatch_reason": result.mismatch_reason,
    }


def _build_product_report(
    capture: RasterCapture,
    *,
    run: datetime,
    valid_time: datetime,
) -> dict[str, object]:
    summary = capture.summary
    return {
        "product": summary.product,
        "coverage_id": summary.coverage_id,
        "run": _format_utc(run),
        "valid_time": _format_utc(valid_time),
        "lead_hours": (valid_time - run).total_seconds() / 3600,
        "statistics": {
            "width": summary.width,
            "height": summary.height,
            "crs": summary.crs,
            "bounds": summary.bounds,
            "resolution": summary.resolution,
            "data_type": summary.data_type,
            "nodata": summary.nodata,
            "minimum": summary.minimum,
            "maximum": summary.maximum,
            "mean": summary.mean,
            "center": summary.center,
        },
        "metadata": {
            "describe_unit": summary.describe_unit,
            "grib_unit": _grib_tag(summary, "GRIB_UNIT"),
            "grib_ref_time": _grib_tag(summary, "GRIB_REF_TIME"),
            "grib_valid_time": _grib_tag(summary, "GRIB_VALID_TIME"),
            "grib_forecast_seconds": summary.forecast_seconds,
            "grib_pds_template_assembled_values": summary.pds_values,
            "dataset_tags": summary.dataset_tags,
            "band_tags": summary.band_tags,
        },
    }


def _describe_comparison(label: str, result: ComparisonResult, *, tolerance: float) -> None:
    print(f"\n{label} :")
    if result.mismatch_reason:
        print(f"- indisponible : {result.mismatch_reason}")
        return
    print(f"- pixels comparés : {result.checked_pixels}")
    print(
        f"- erreur absolue max : {_format_float(result.max_absolute_error)}"
    )
    print(
        f"- erreur absolue moyenne : {_format_float(result.mean_absolute_error)}"
    )
    print(f"- différence au centre : {_format_float(result.center_difference)}")
    if result.max_relative_error is None:
        print("- erreur relative max : n/a")
    else:
        print(f"- erreur relative max : {_format_float(result.max_relative_error)}")
    print(f"- compatible à tolérance {tolerance:g} : {'oui' if result.compatible else 'non'}")


def _interpret_results(
    products: dict[str, dict[str, object]],
    comparisons: dict[str, ComparisonResult],
) -> dict[str, object]:
    describe_unit = products["PT1H"]["metadata"]["describe_unit"] if "PT1H" in products else None
    grib_unit = products["PT1H"]["metadata"]["grib_unit"] if "PT1H" in products else None
    unit_conflict = bool(describe_unit and grib_unit and describe_unit != grib_unit)

    def interpretation_for(label: str, comparison: ComparisonResult, hours: int) -> dict[str, object]:
        if comparison.mismatch_reason:
            meaning = "non concluante"
            confidence = "faible"
        elif comparison.compatible:
            meaning = f"forte indication d'un cumul glissant de {hours} h"
            confidence = "forte"
        else:
            meaning = f"écart trop important pour un cumul glissant de {hours} h"
            confidence = "faible"
        return {
            "label": label,
            "meaning": meaning,
            "confidence": confidence,
            "compatible": comparison.compatible,
            "mismatch_reason": comparison.mismatch_reason,
        }

    interpretation = {
        "describe_vs_grib_unit_conflict": unit_conflict,
        "unit_comment": (
            "DescribeCoverage annonce kg m-2 alors que GDAL/GRIB expose kg/(m^2*s)."
            if unit_conflict
            else "Pas de contradiction d'unité détectée entre DescribeCoverage et GRIB."
        ),
    }
    if "PT3H" in comparisons:
        interpretation["PT3H"] = interpretation_for("PT3H", comparisons["PT3H"], 3)
    if "PT6H" in comparisons:
        interpretation["PT6H"] = interpretation_for("PT6H", comparisons["PT6H"], 6)
    if "P1D" in comparisons:
        interpretation["P1D"] = interpretation_for("P1D", comparisons["P1D"], 24)
    return interpretation


def run_probe(
    client: WcsClient,
    bbox: tuple[float, float, float, float],
    *,
    json_output: Path | None = None,
    find_rain: bool = False,
    rain_threshold: float = 0.001,
    max_search_samples: int = 48,
    comparison_tolerance: float = 0.001,
    verify_p1d_sum: bool = False,
    temporal_samples: int = 0,
) -> dict[str, object]:
    selected = select_latest_complete_run(parse_capabilities(client.get_capabilities()))
    run = next(iter(selected.values())).run
    print(f"Run choisi : {_format_utc(run)}")
    for period in PERIODS:
        print(f"- {period}: {selected[period].coverage_id}")

    descriptions = {
        period: parse_description(
            client.describe_coverage(coverage.coverage_id), coverage.run
        )
        for period, coverage in selected.items()
    }
    common_times = select_common_times(descriptions.values())
    common_times_set = set(common_times)
    pt1h_times = tuple(sorted(descriptions["PT1H"].times))
    pt1h_times_set = set(pt1h_times)
    history_hours = 23 if verify_p1d_sum else 5

    report: dict[str, object] = {
        "run": _format_utc(run),
        "bbox": bbox,
        "rain_search": {
            "samples_checked": 0,
            "threshold": rain_threshold,
            "selected_valid_time": None,
            "lead_hours": None,
            "pt1h_max": None,
            "search_limit": max_search_samples,
            "required_history_hours": history_hours,
            "method": "rain_search" if find_rain else "first_common_time",
        },
        "products": {},
        "comparisons": {},
        "interpretation": {},
    }

    selected_valid_time: datetime | None = None
    rain_search_max: float | None = None
    cache: dict[tuple[str, datetime], RasterCapture] = {}

    with TemporaryDirectory(prefix="gemapi-arpege-probe-") as directory:
        temporary_directory = Path(directory)
        if find_rain:
            print(
                "\nRecherche d'une échéance pluvieuse PT1H "
                f"(seuil > {rain_threshold:g}, max {max_search_samples} échantillons) :"
            )
            for valid_time in pt1h_times:
                if valid_time not in common_times_set:
                    continue
                if not _has_consecutive_pt1h_history(
                    valid_time, pt1h_times_set, history_hours
                ):
                    continue
                if report["rain_search"]["samples_checked"] >= max_search_samples:
                    break
                try:
                    capture = _capture_coverage(
                        client,
                        selected["PT1H"],
                        valid_time,
                        bbox,
                        descriptions["PT1H"].unit,
                        temporary_directory,
                        cache,
                    )
                    report["rain_search"]["samples_checked"] += 1
                    print(
                        f"- {_format_utc(valid_time)} : max PT1H={capture.summary.maximum:.10g}"
                    )
                    if capture.summary.maximum > rain_threshold:
                        selected_valid_time = valid_time
                        rain_search_max = capture.summary.maximum
                        break
                except ProbeError as exc:
                    report["rain_search"]["samples_checked"] += 1
                    print(f"- {_format_utc(valid_time)} : échec PT1H ({exc})")
            if selected_valid_time is None:
                print("\nAucune échéance pluvieuse trouvée dans la fenêtre examinée.")
                if json_output:
                    json_output.write_text(
                        json.dumps(report, indent=2, ensure_ascii=False, default=str),
                        encoding="utf-8",
                    )
                    print(f"Rapport JSON écrit dans {json_output}")
                return report
        else:
            selected_valid_time = common_times[0]

        lead_hours = (selected_valid_time - run).total_seconds() / 3600
        report["rain_search"].update(
            {
                "selected_valid_time": _format_utc(selected_valid_time),
                "lead_hours": lead_hours,
                "pt1h_max": rain_search_max,
            }
        )
        if find_rain:
            print(
                f"\nÉchéance pluvieuse trouvée : {_format_utc(selected_valid_time)} "
                f"(H+{lead_hours:g})"
            )
            if rain_search_max is not None:
                print(f"Max PT1H observé : {rain_search_max:.10g}")
        else:
            print(
                f"Heure valide commune : {_format_utc(selected_valid_time)} "
                f"(H+{lead_hours:g})"
            )
        print(f"BBox : {bbox[0]},{bbox[1]},{bbox[2]},{bbox[3]}")

        captures: dict[str, RasterCapture] = {}
        failed_products: list[tuple[str, str, str]] = []
        for period in PERIODS:
            coverage = selected[period]
            try:
                captures[period] = _capture_coverage(
                    client,
                    coverage,
                    selected_valid_time,
                    bbox,
                    descriptions[period].unit,
                    temporary_directory,
                    cache,
                )
                report["products"][period] = _build_product_report(
                    captures[period],
                    run=run,
                    valid_time=selected_valid_time,
                )
            except ProbeError as exc:
                failed_products.append((period, coverage.coverage_id, str(exc)))
                print(f"Produit non obtenu : {period} ({coverage.coverage_id}) : {exc}")

        summaries = [capture.summary for capture in captures.values()]
        if summaries:
            print()
            _print_table(summaries)

        print("\nComparaisons numériques :")
        if "PT3H" in captures:
            sources_pt3h = []
            missing_pt3h = None
            for offset in range(3):
                source_time = selected_valid_time - timedelta(hours=offset)
                if source_time not in pt1h_times_set:
                    missing_pt3h = (
                        f"PT1H manquant pour {_format_utc(source_time)}"
                    )
                    break
                try:
                    sources_pt3h.append(
                        _capture_coverage(
                            client,
                            selected["PT1H"],
                            source_time,
                            bbox,
                            descriptions["PT1H"].unit,
                            temporary_directory,
                            cache,
                        )
                    )
                except ProbeError as exc:
                    missing_pt3h = f"PT1H manquant pour {_format_utc(source_time)} : {exc}"
                    break
            result_pt3h = (
                _compare_sum(captures["PT3H"], sources_pt3h, comparison_tolerance)
                if missing_pt3h is None
                else ComparisonResult(
                    compatible=None,
                    checked_pixels=0,
                    max_absolute_error=None,
                    mean_absolute_error=None,
                    center_difference=None,
                    max_relative_error=None,
                    mismatch_reason=missing_pt3h,
                )
            )
            report["comparisons"]["pt3h_vs_sum_pt1h"] = _comparison_to_dict(
                result_pt3h,
                tolerance=comparison_tolerance,
            )
            _describe_comparison(
                "PT3H vs somme 3×PT1H",
                result_pt3h,
                tolerance=comparison_tolerance,
            )
        else:
            result_pt3h = ComparisonResult(
                compatible=None,
                checked_pixels=0,
                max_absolute_error=None,
                mean_absolute_error=None,
                center_difference=None,
                max_relative_error=None,
                mismatch_reason="PT3H indisponible.",
            )
            report["comparisons"]["pt3h_vs_sum_pt1h"] = _comparison_to_dict(
                result_pt3h,
                tolerance=comparison_tolerance,
            )
            _describe_comparison(
                "PT3H vs somme 3×PT1H",
                result_pt3h,
                tolerance=comparison_tolerance,
            )

        if "PT6H" in captures:
            sources_pt6h = []
            missing_pt6h = None
            for offset in range(6):
                source_time = selected_valid_time - timedelta(hours=offset)
                if source_time not in pt1h_times_set:
                    missing_pt6h = (
                        f"PT1H manquant pour {_format_utc(source_time)}"
                    )
                    break
                try:
                    sources_pt6h.append(
                        _capture_coverage(
                            client,
                            selected["PT1H"],
                            source_time,
                            bbox,
                            descriptions["PT1H"].unit,
                            temporary_directory,
                            cache,
                        )
                    )
                except ProbeError as exc:
                    missing_pt6h = f"PT1H manquant pour {_format_utc(source_time)} : {exc}"
                    break
            result_pt6h = (
                _compare_sum(captures["PT6H"], sources_pt6h, comparison_tolerance)
                if missing_pt6h is None
                else ComparisonResult(
                    compatible=None,
                    checked_pixels=0,
                    max_absolute_error=None,
                    mean_absolute_error=None,
                    center_difference=None,
                    max_relative_error=None,
                    mismatch_reason=missing_pt6h,
                )
            )
            report["comparisons"]["pt6h_vs_sum_pt1h"] = _comparison_to_dict(
                result_pt6h,
                tolerance=comparison_tolerance,
            )
            _describe_comparison(
                "PT6H vs somme 6×PT1H",
                result_pt6h,
                tolerance=comparison_tolerance,
            )
        else:
            result_pt6h = ComparisonResult(
                compatible=None,
                checked_pixels=0,
                max_absolute_error=None,
                mean_absolute_error=None,
                center_difference=None,
                max_relative_error=None,
                mismatch_reason="PT6H indisponible.",
            )
            report["comparisons"]["pt6h_vs_sum_pt1h"] = _comparison_to_dict(
                result_pt6h,
                tolerance=comparison_tolerance,
            )
            _describe_comparison(
                "PT6H vs somme 6×PT1H",
                result_pt6h,
                tolerance=comparison_tolerance,
            )

        if verify_p1d_sum:
            required_times = [
                selected_valid_time - timedelta(hours=offset) for offset in range(24)
            ]
            missing_p1d = next(
                (value for value in required_times if value not in pt1h_times_set),
                None,
            )
            if missing_p1d is None and "P1D" in captures:
                sources_p1d = [
                    _capture_coverage(
                        client,
                        selected["PT1H"],
                        source_time,
                        bbox,
                        descriptions["PT1H"].unit,
                        temporary_directory,
                        cache,
                    )
                    for source_time in required_times
                ]
                result_p1d = _compare_sum(captures["P1D"], sources_p1d, comparison_tolerance)
            else:
                result_p1d = ComparisonResult(
                    compatible=None,
                    checked_pixels=0,
                    max_absolute_error=None,
                    mean_absolute_error=None,
                    center_difference=None,
                    max_relative_error=None,
                    mismatch_reason=(
                        f"PT1H manquant pour {_format_utc(missing_p1d)}"
                        if missing_p1d is not None
                        else "P1D indisponible."
                    ),
                )
            report["comparisons"]["p1d_vs_sum_pt1h"] = _comparison_to_dict(
                result_p1d,
                tolerance=comparison_tolerance,
            )
            _describe_comparison(
                "P1D vs somme 24×PT1H",
                result_p1d,
                tolerance=comparison_tolerance,
            )
        else:
            result_p1d = ComparisonResult(
                compatible=None,
                checked_pixels=0,
                max_absolute_error=None,
                mean_absolute_error=None,
                center_difference=None,
                max_relative_error=None,
                mismatch_reason="Option --verify-p1d-sum désactivée.",
            )
            report["comparisons"]["p1d_vs_sum_pt1h"] = _comparison_to_dict(
                result_p1d,
                tolerance=comparison_tolerance,
            )
            _describe_comparison(
                "P1D vs somme 24×PT1H",
                result_p1d,
                tolerance=comparison_tolerance,
            )

        report["interpretation"] = _interpret_results(report["products"], {
            "PT3H": result_pt3h,
            "PT6H": result_pt6h,
            "P1D": result_p1d,
        })

        if temporal_samples:
            candidates = [
                value
                for value in descriptions["P1D"].times
                if value > selected_valid_time
            ][:temporal_samples]
            print("\nÉchantillons temporels P1D supplémentaires :")
            for index, sample_time in enumerate(candidates, start=1):
                try:
                    sample = _capture_coverage(
                        client,
                        selected["P1D"],
                        sample_time,
                        bbox,
                        descriptions["P1D"].unit,
                        temporary_directory,
                        cache,
                    )
                    print(f"- {_format_utc(sample_time)} : centre={sample.summary.center:.10g}")
                except ProbeError as exc:
                    failed_products.append(
                        (f"P1D temporal {index}", selected["P1D"].coverage_id, str(exc))
                    )
                    print(
                        f"- {_format_utc(sample_time)} : produit non obtenu "
                        f"({selected['P1D'].coverage_id}) : {exc}"
                    )

    if failed_products:
        print("\nProduits non obtenus :")
        for period, coverage_id, error in failed_products:
            print(f"- {period} ({coverage_id}) : {error}")
    print("\nMétadonnées complètes :")
    print(json.dumps(report, indent=2, ensure_ascii=False, default=str))
    if json_output:
        json_output.write_text(
            json.dumps(report, indent=2, ensure_ascii=False, default=str),
            encoding="utf-8",
        )
        print(f"Rapport JSON écrit dans {json_output}")
    return report


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Compare P1D, PT1H, PT3H et PT6H sur une petite bbox ARPEGE "
            "et peut chercher automatiquement une échéance pluvieuse."
        )
    )
    parser.add_argument(
        "--bbox",
        type=_parse_bbox,
        default=DEFAULT_BBOX,
        metavar="WEST,SOUTH,EAST,NORTH",
        help="Petite bbox WGS84 (défaut : centre approximatif CABBALR).",
    )
    parser.add_argument("--json-output", type=Path, help="Écrire aussi le détail en JSON.")
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Afficher les paramètres WCS utilisés sans secret.",
    )
    parser.add_argument(
        "--find-rain",
        action="store_true",
        help="Parcourir les échéances PT1H et s'arrêter à la première pluvieuse.",
    )
    parser.add_argument(
        "--rain-threshold",
        type=float,
        default=0.001,
        help="Seuil minimal pour considérer une échéance PT1H comme pluvieuse.",
    )
    parser.add_argument(
        "--max-search-samples",
        type=int,
        default=48,
        help="Nombre maximal d'échéances PT1H à examiner lors de la recherche.",
    )
    parser.add_argument(
        "--comparison-tolerance",
        type=float,
        default=0.001,
        help="Tolérance absolue utilisée pour comparer les sommes de rasters.",
    )
    parser.add_argument(
        "--verify-p1d-sum",
        action="store_true",
        help="Vérifier aussi P1D contre la somme des 24 PT1H nécessaires.",
    )
    parser.add_argument(
        "--temporal-samples",
        type=int,
        default=0,
        choices=range(0, 4),
        metavar="0..3",
        help="Télécharger jusqu'à trois échéances P1D suivantes (défaut : 0).",
    )
    parser.add_argument("--env-file", type=Path, help="Fichier privé explicite (facultatif).")
    return parser


def main(argv: list[str] | None = None) -> int:
    arguments = build_parser().parse_args(argv)
    if arguments.env_file is not None:
        try:
            load_tool_environment(arguments.env_file)
        except ValueError as exc:
            print(str(exc), file=sys.stderr)
            return 2
    api_key = os.getenv(API_KEY_ENV, "").strip()
    if not api_key:
        print(
            f"Erreur : définissez {API_KEY_ENV} dans l'environnement ou fournissez --env-file.",
            file=sys.stderr,
        )
        return 2
    try:
        run_probe(
            WcsClient(api_key, verbose=arguments.verbose),
            arguments.bbox,
            json_output=arguments.json_output,
            find_rain=arguments.find_rain,
            rain_threshold=arguments.rain_threshold,
            max_search_samples=arguments.max_search_samples,
            comparison_tolerance=arguments.comparison_tolerance,
            verify_p1d_sum=arguments.verify_p1d_sum,
            temporal_samples=arguments.temporal_samples,
        )
    except ProbeError as exc:
        print(f"Erreur : {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
