#!/usr/bin/env python3
"""Standalone AROME 0.01 WCS investigation; never imported by the webapp."""

from __future__ import annotations

import argparse
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
from xml.etree import ElementTree

if __package__:
    from . import arpege_precipitation_probe as shared
else:
    import arpege_precipitation_probe as shared


WCS_ENDPOINT = (
    "https://public-api.meteofrance.fr/public/arome/1.0/wcs/"
    "MF-NWP-HIGHRES-AROME-001-FRANCE-WCS"
)


def precipitation_ids(payload):
    """Inventory even identifiers whose duration the shared parser cannot read."""
    root = ElementTree.fromstring(payload)
    return sorted({
        element.text.strip()
        for element in root.iter()
        if shared._local_name(element.tag) == "CoverageId"
        and element.text and element.text.strip().startswith(shared.PRODUCT + "___")
    })


def time_inventory(coverage, description):
    """Keep discrete times, not an inferred interpolation of envelope bounds."""
    times = sorted(set(description.times))
    leads = [(value - coverage.run).total_seconds() / 3600 for value in times]
    return {
        "coverage_id": coverage.coverage_id,
        "run": shared._format_utc(coverage.run),
        "period": coverage.period,
        "unit": description.unit,
        "begin": description.begin,
        "end": description.end,
        "valid_times": [shared._format_utc(value) for value in times],
        "lead_hours": leads,
        "min_lead_hours": min(leads),
        "max_lead_hours": max(leads),
        "step_hours": sorted({(b - a).total_seconds() / 3600 for a, b in zip(times, times[1:])}),
    }


def timeline(coverage, description, *, anchor=None):
    """Mirror current targets/tolerance without importing the runtime.

    An explicit anchor permits checking AROME against the ARPEGE session's
    actual valid times even when model runs differ.
    """
    anchor = anchor or coverage.run
    available = sorted(set(description.times))
    used = set()
    result = []
    for hours in (24, 48, 72, 96):
        target = anchor + timedelta(hours=hours)
        candidates = [value for value in available if value not in used]
        nearest = min(candidates, key=lambda value: (abs(value - target), value)) if candidates else None
        selected = nearest if nearest is not None and abs(nearest - target) <= timedelta(hours=6) else None
        if selected:
            used.add(selected)
        result.append({
            "label": f"J+{hours // 24}",
            "target": target,
            "exact_available": target in available,
            "times_within_6h": [value for value in available if abs(value - target) <= timedelta(hours=6)],
            "selected_within_6h": selected,
            "offset_hours": (selected - target).total_seconds() / 3600 if selected else None,
        })
    return result


def accumulation_sample(coverage, daily, hourly):
    """Prefer H>24: H+24 alone cannot distinguish a rolling/run-total sum."""
    available = set(hourly.times)
    candidates = [
        value for value in sorted(set(daily.times))
        if value >= coverage.run + timedelta(hours=24)
        and all(value - timedelta(hours=offset) in available for offset in range(24))
    ]
    if not candidates:
        raise shared.ProbeError("Les 24 PT1H nécessaires à la vérification sont indisponibles.")
    after_24 = [value for value in candidates if value > coverage.run + timedelta(hours=24)]
    return after_24[0] if after_24 else candidates[0]


def select_complete_run(coverages, descriptions):
    """Empirical completeness, not a promise about future provider publication.

    Require the four historical probe products, H+24, and all P1D leads seen
    for this UTC cycle hour in the current catalogue. This avoids requiring
    H+48 from short cycles and avoids preferring a visibly truncated new run.
    Describe failures are omitted and must remain visible in the report.
    """
    by_run = {}
    reference = {}
    for coverage in coverages:
        by_run.setdefault(coverage.run, {})[coverage.period] = coverage
        description = descriptions.get(coverage.coverage_id)
        if coverage.period == "P1D" and description:
            reference.setdefault(coverage.run.hour, set()).update(
                (value - coverage.run).total_seconds() for value in description.times
            )
    for run, products in sorted(by_run.items(), reverse=True):
        if not all(period in products for period in shared.PERIODS):
            continue
        coverage = products["P1D"]
        description = descriptions.get(coverage.coverage_id)
        if not description:
            continue
        leads = {(value - run).total_seconds() for value in description.times}
        if 86400 in leads and leads == reference[run.hour]:
            return products
    raise shared.ProbeError("Aucun run AROME complet selon le critère empirique de la sonde.")


def inspect_catalog(client, model, output, report):
    payload = client.get_capabilities()
    (output / f"{model}-capabilities.xml").write_bytes(payload)
    coverages = shared.parse_capabilities(payload)
    inventory = report.setdefault(model, {})
    identifiers = precipitation_ids(payload)
    inventory["precipitation_ids"] = identifiers
    parsed_ids = {value.coverage_id for value in coverages}
    inventory["unparsed_precipitation_ids"] = [value for value in identifiers if value not in parsed_ids]
    if inventory["unparsed_precipitation_ids"]:
        report["errors"].append({"model": model, "error": "Identifiants de précipitation non reconnus : voir unparsed_precipitation_ids et XML brut."})
    inventory["periods"] = sorted({value.period for value in coverages})
    inventory["runs"] = [
        {"run": run, "periods": sorted(value.period for value in coverages if value.run == run)}
        for run in sorted({value.run for value in coverages}, reverse=True)
    ]
    inventory["p1d"] = []
    descriptions = {}
    for coverage in sorted(coverages, key=lambda value: value.run, reverse=True):
        if coverage.period != "P1D":
            continue
        try:
            description = describe(client, model, coverage, output)
            descriptions[coverage.coverage_id] = description
            inventory["p1d"].append(time_inventory(coverage, description))
        except shared.ProbeError as exc:
            report["errors"].append({"model": model, "coverage_id": coverage.coverage_id, "error": str(exc)})
    return coverages, descriptions


def describe(client, model, coverage, output):
    payload = client.describe_coverage(coverage.coverage_id)
    stamp = shared._filename_stamp(coverage.run)
    (output / f"{model}-{stamp}-{coverage.period}.xml").write_bytes(payload)
    result = shared.parse_description(payload, coverage.run)
    if result.coverage_id != coverage.coverage_id:
        raise shared.ProbeError("DescribeCoverage ne correspond pas au coverage demandé.")
    return result


def download(client, model, coverage, description, valid_time, bbox, output, report):
    path = output / f"{model}-{shared._filename_stamp(coverage.run)}-{coverage.period}-{shared._filename_stamp(valid_time)}.tif"
    client.download_coverage(coverage.coverage_id, valid_time, bbox, path)
    capture = shared.capture_raster(path, coverage.period, coverage.coverage_id, description.unit)
    product = shared._build_product_report(capture, run=coverage.run, valid_time=valid_time)
    product.update({"model": model, "download_bytes": path.stat().st_size, "file": path.name})
    report["rasters"].append(product)
    return capture


def run_probe(arome, arpege, bbox, output, report, *, verify_p1d_sum=False):
    coverages, descriptions = inspect_catalog(arome, "AROME", output, report)
    selected = select_complete_run(coverages, descriptions)
    coverage = selected["P1D"]
    description = descriptions[coverage.coverage_id]
    report["AROME"]["selected_run"] = coverage.run
    report["AROME"]["timeline_from_arome_run"] = timeline(coverage, description)
    report["AROME"]["selected_products"] = []
    for period, item in selected.items():
        try:
            if item.coverage_id not in descriptions:
                descriptions[item.coverage_id] = describe(arome, "AROME", item, output)
            report["AROME"]["selected_products"].append(time_inventory(item, descriptions[item.coverage_id]))
        except shared.ProbeError as exc:
            report["errors"].append({"model": "AROME", "coverage_id": item.coverage_id, "error": str(exc)})

    # Download J+1 and, if the real catalogue permits it, J+2 (including its
    # actual offset). A catalogue entry alone does not prove GetCoverage works.
    captures = {}
    for step in timeline(coverage, description)[:2]:
        valid = step["selected_within_6h"]
        if valid:
            captures[valid] = download(arome, "AROME", coverage, description, valid, bbox, output, report)

    if verify_p1d_sum:
        try:
            hourly = selected["PT1H"]
            hourly_description = descriptions.get(hourly.coverage_id)
            if not hourly_description:
                raise shared.ProbeError("Description PT1H indisponible pour vérifier le cumul.")
            valid = accumulation_sample(coverage, description, hourly_description)
            required = [valid - timedelta(hours=offset) for offset in range(24)]
            if valid not in captures:
                captures[valid] = download(arome, "AROME", coverage, description, valid, bbox, output, report)
            samples = [download(arome, "AROME", hourly, hourly_description, value, bbox, output, report) for value in required]
            report["p1d_vs_24_pt1h"] = asdict(shared._compare_sum(captures[valid], samples, 0.001))
            report["p1d_vs_24_pt1h"]["tolerance"] = 0.001
            report["p1d_vs_24_pt1h"]["nonzero_sample"] = captures[valid].summary.maximum > 0.001
            report["p1d_vs_24_pt1h"]["valid_time"] = valid
            report["p1d_vs_24_pt1h"]["lead_hours"] = (valid - coverage.run).total_seconds() / 3600
        except shared.ProbeError as exc:
            report["errors"].append({"model": "AROME", "operation": "verify_p1d_sum", "error": str(exc)})

    # ARPEGE comparison is optional evidence; failure must not erase AROME.
    try:
        others, other_descriptions = inspect_catalog(arpege, "ARPEGE", output, report)
        for other in sorted(others, key=lambda value: value.run, reverse=True):
            desc = other_descriptions.get(other.coverage_id)
            if other.period != "P1D" or not desc:
                continue
            if not all(step["selected_within_6h"] for step in timeline(other, desc)):
                continue
            common = sorted(set(description.times) & set(desc.times))
            if not common:
                continue
            valid = min(common, key=lambda value: (abs(value - (other.run + timedelta(hours=24))), value))
            if valid not in captures:
                captures[valid] = download(arome, "AROME", coverage, description, valid, bbox, output, report)
            download(arpege, "ARPEGE", other, desc, valid, bbox, output, report)
            report["comparison"] = {
                "valid_time": valid, "arome_run": coverage.run, "arpege_run": other.run,
                "nominal_accumulation_hours": 24, "bbox": bbox,
                "arpege_timeline": timeline(other, desc),
                "arome_at_arpege_targets": timeline(coverage, description, anchor=other.run),
                "note": "Comparer la sémantique et les unités, pas l'égalité des valeurs entre modèles. Ne pas convertir les tags GRIB de débit sans vérifier le cumul.",
            }
            break
        else:
            report["errors"].append({"error": "Aucun run ARPEGE complet avec valid_time P1D commune."})
    except shared.ProbeError as exc:
        report["errors"].append({"model": "ARPEGE", "error": str(exc)})


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bbox", type=shared._parse_bbox, default=shared.DEFAULT_BBOX)
    parser.add_argument("--bbox-source", default="Fenêtre historique CABBALR ; aucune lecture DB automatique")
    parser.add_argument("--output-dir", type=Path, required=True, help="Nouveau répertoire de preuves XML, GeoTIFF et JSON.")
    parser.add_argument("--verify-p1d-sum", action="store_true")
    parser.add_argument("--verbose", action="store_true")
    parser.add_argument("--env-file", type=Path, help="Fichier privé explicite (facultatif).")
    args = parser.parse_args(argv)
    if args.env_file is not None:
        try:
            shared.load_tool_environment(args.env_file)
        except ValueError as exc:
            print(str(exc), file=sys.stderr)
            return 2
    key = os.getenv(shared.API_KEY_ENV, "").strip()
    arome_key = os.getenv("AROME_API_KEY", "").strip() or key
    if not key or not arome_key:
        print("Erreur : définir AROME_API_KEY (ou ARPEGE_API_KEY) pour AROME et ARPEGE_API_KEY pour ARPEGE.", file=sys.stderr)
        return 2
    args.output_dir.mkdir(parents=True, exist_ok=False)
    report = {
        "started_at": datetime.now(timezone.utc), "arome_endpoint": WCS_ENDPOINT,
        "arpege_endpoint": shared.WCS_ENDPOINT, "product": shared.PRODUCT,
        "bbox": args.bbox, "bbox_source": args.bbox_source,
        "completeness_rule": "Quatre périodes P1D/PT1H/PT3H/PT6H présentes ; P1D H+24 et ensemble des leads observés à la même heure UTC de run. Critère empirique, sans garantie fournisseur de fin de publication.",
        "rasters": [], "errors": [], "status": "started",
    }
    try:
        run_probe(
            shared.WcsClient(arome_key, endpoint=WCS_ENDPOINT, verbose=args.verbose),
            shared.WcsClient(key, verbose=args.verbose),
            args.bbox, args.output_dir, report, verify_p1d_sum=args.verify_p1d_sum,
        )
        report["status"] = "partial" if report["errors"] else "complete"
    except (shared.ProbeError, RuntimeError, OSError) as exc:
        report["status"] = "failed"
        # GDAL and filesystem errors can mention paths; never emit credentials.
        report["errors"].append({"error": str(exc).replace(key, "[REDACTED]").replace(arome_key, "[REDACTED]")})
    report["finished_at"] = datetime.now(timezone.utc)
    (args.output_dir / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False, default=str), encoding="utf-8")
    print(f"Sonde {report['status']} ; preuves : {args.output_dir / 'report.json'}")
    return 0 if report["status"] == "complete" else 1


if __name__ == "__main__":
    raise SystemExit(main())
