"""Deterministic RAM-only parser for CSV, GeoJSON, and KML supplier plot uploads."""

from __future__ import annotations

import csv
import io
import json
import re
import xml.etree.ElementTree as ET
from typing import Any

from pydantic import BaseModel, ConfigDict

from app.domain.geometry import validate_traces_geometry
from app.domain.pii import redact_pii, redact_pii_in_text

_MAX_STRUCTURED_PLOTS = 50
_XML_UNSAFE_DECL_RE = re.compile(r"<!\s*(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)
_SAFE_PLOT_ID_RE = re.compile(r"[^A-Za-z0-9_-]+")


class RejectedImportRow(BaseModel):
    """Single rejected row/feature from deterministic file import with exact reason."""

    model_config = ConfigDict(frozen=True)

    file: str
    row: int
    plot_ref: str | None = None
    reason: str


class DeterministicImportParseResult(BaseModel):
    """Deterministic parse preview and validated FeatureCollection for confirmed batch import."""

    model_config = ConfigDict(frozen=True)

    valid_count: int
    rejected_count: int
    rejected_rows: list[RejectedImportRow] = []
    file_summaries: list[dict[str, Any]] = []
    sample_plots: list[dict[str, Any]] = []
    bounds: dict[str, float] | None = None
    plots_geojson: dict[str, Any]
    truncated_to_max: bool = False


def _norm_col(name: str) -> str:
    return re.sub(r"[\s-]+", "_", (name or "").strip().lower())


def _safe_float(raw: Any) -> float | None:
    if raw is None or isinstance(raw, bool):
        return None
    text = str(raw).strip()
    if not text:
        return None
    try:
        val = float(text)
    except (TypeError, ValueError):
        return None
    return val if val == val else None


def _safe_int(raw: Any) -> int | None:
    val = _safe_float(raw)
    return int(round(val)) if val is not None else None


def _clean_text(raw: Any) -> str | None:
    if raw is None:
        return None
    cleaned = redact_pii_in_text(" ".join(str(raw).split())).strip()
    return cleaned or None


def _sanitize_plot_id(raw: Any, idx: int) -> str:
    candidate = _SAFE_PLOT_ID_RE.sub("-", str(raw or "").strip()).strip("-_")
    if candidate and len(candidate) <= 64:
        return candidate
    return f"plot-{idx + 1:03d}"


def _local_tag(tag: str) -> str:
    if "}" in tag:
        return tag.rsplit("}", 1)[-1]
    return tag


def _parse_kml_coords(raw_text: str) -> list[list[float]]:
    coords: list[list[float]] = []
    for token in (raw_text or "").strip().split():
        parts = token.split(",")
        if len(parts) < 2:
            continue
        lon = _safe_float(parts[0])
        lat = _safe_float(parts[1])
        if lon is None or lat is None:
            continue
        coords.append([round(lon, 6), round(lat, 6)])
    return coords


def _extract_feature_center(geom: dict[str, Any]) -> tuple[float, float] | None:
    gtype = geom.get("type")
    coords = geom.get("coordinates")
    if gtype == "Point" and isinstance(coords, list) and len(coords) >= 2:
        return float(coords[1]), float(coords[0])
    if gtype == "Polygon" and isinstance(coords, list) and coords and isinstance(coords[0], list):
        ring = coords[0]
        if ring:
            n = len(ring) - 1 if len(ring) > 1 and ring[0] == ring[-1] else len(ring)
            if n > 0:
                lat = sum(float(pt[1]) for pt in ring[:n]) / n
                lon = sum(float(pt[0]) for pt in ring[:n]) / n
                return round(lat, 6), round(lon, 6)
    if gtype == "MultiPolygon" and isinstance(coords, list) and coords and coords[0]:
        ring = coords[0][0]
        if ring:
            n = len(ring) - 1 if len(ring) > 1 and ring[0] == ring[-1] else len(ring)
            if n > 0:
                lat = sum(float(pt[1]) for pt in ring[:n]) / n
                lon = sum(float(pt[0]) for pt in ring[:n]) / n
                return round(lat, 6), round(lon, 6)
    return None


def _validate_candidate_feature(
    *,
    filename: str,
    row_num: int,
    geometry: dict[str, Any],
    properties: dict[str, Any],
    rule_pack: dict[str, Any] | None,
) -> tuple[dict[str, Any] | None, RejectedImportRow | None]:
    plot_ref = _clean_text(
        properties.get("plot_ref") or properties.get("name") or properties.get("plot_id")
    )
    declared_area: float | None = None
    for key in ("declared_area_ha", "area_ha", "area", "hectares"):
        val = _safe_float(properties.get(key))
        if val is not None and val > 0:
            declared_area = round(val, 6)
            break

    geom_res = validate_traces_geometry(
        geometry,
        declared_area_ha=declared_area,
        auto_repair=True,
        rule_pack=rule_pack,
    )
    if not geom_res.valid or geom_res.normalized_geometry is None:
        reasons = "; ".join(err.message for err in geom_res.errors) or "Invalid geometry."
        return None, RejectedImportRow(
            file=filename,
            row=row_num,
            plot_ref=plot_ref,
            reason=redact_pii_in_text(reasons),
        )

    safe_props = redact_pii(dict(properties))
    if geom_res.effective_area_ha is not None:
        safe_props["declared_area_ha"] = geom_res.effective_area_ha
    return (
        {
            "type": "Feature",
            "properties": safe_props,
            "geometry": geom_res.normalized_geometry,
        },
        None,
    )


def _parse_csv_bytes(
    filename: str,
    raw_bytes: bytes,
    *,
    rule_pack: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], list[RejectedImportRow]]:
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(text))
    rows = [r for r in reader if any(cell.strip() for cell in r)]
    if len(rows) < 2:
        return [], [
            RejectedImportRow(
                file=filename,
                row=1,
                reason="CSV must include a header row and at least one plot row.",
            )
        ]

    headers = [_norm_col(h) for h in rows[0]]

    def _find_col(*aliases: str) -> int:
        for alias in aliases:
            if alias in headers:
                return headers.index(alias)
        return -1

    lat_idx = _find_col("lat", "latitude", "y")
    lon_idx = _find_col("lon", "lng", "long", "longitude", "x")
    if lat_idx == -1 or lon_idx == -1:
        return [], [
            RejectedImportRow(
                file=filename,
                row=1,
                reason="CSV is missing required 'lat' and 'lon' columns.",
            )
        ]

    ref_idx = _find_col("plot_ref", "plot_id", "ref", "name", "id")
    area_idx = _find_col("area_ha", "declared_area_ha", "area", "hectares")
    permit_idx = _find_col("permit_code", "permit_number", "permit")
    owner_idx = _find_col("owner_name", "farmer_name", "farmer", "owner")
    district_idx = _find_col("district", "deed_district")
    gn_idx = _find_col("gn_division", "deed_gn", "gn", "village")
    tier_idx = _find_col("legality_tier", "tier")
    country_idx = _find_col("country", "country_iso", "countryofproduction")
    arp_idx = _find_col("deed_arp", "arp")
    alloc_idx = _find_col("allocated_commodity_mass_kg", "allocated_mass_kg", "mass_kg")

    def _cell(row: list[str], idx: int) -> str | None:
        if idx < 0 or idx >= len(row):
            return None
        val = row[idx].strip()
        return val or None

    valid_features: list[dict[str, Any]] = []
    rejected: list[RejectedImportRow] = []

    for row_num, row in enumerate(rows[1:], start=2):
        raw_ref = _clean_text(_cell(row, ref_idx))
        lat = _safe_float(_cell(row, lat_idx))
        lon = _safe_float(_cell(row, lon_idx))
        if lat is None or lon is None:
            rejected.append(
                RejectedImportRow(
                    file=filename,
                    row=row_num,
                    plot_ref=raw_ref,
                    reason="Missing or non-numeric lat/lon coordinates.",
                )
            )
            continue

        area_ha = _safe_float(_cell(row, area_idx))
        raw_tier = _safe_int(_cell(row, tier_idx))
        tier = raw_tier if raw_tier in (1, 2, 3) else 2
        alloc_kg = _safe_float(_cell(row, alloc_idx))

        props: dict[str, Any] = {
            "plot_ref": raw_ref,
            "declared_area_ha": area_ha,
            "permit_code": _clean_text(_cell(row, permit_idx)),
            "owner_name": _clean_text(_cell(row, owner_idx)),
            "deed_district": _clean_text(_cell(row, district_idx)),
            "deed_gn": _clean_text(_cell(row, gn_idx)),
            "legality_tier": tier,
            "country_iso": (_clean_text(_cell(row, country_idx)) or "LK").upper(),
            "deed_arp": _clean_text(_cell(row, arp_idx)),
            "allocated_commodity_mass_kg": alloc_kg,
        }
        geom = {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]}
        feat, err = _validate_candidate_feature(
            filename=filename,
            row_num=row_num,
            geometry=geom,
            properties=props,
            rule_pack=rule_pack,
        )
        if err is not None:
            rejected.append(err)
        elif feat is not None:
            valid_features.append(feat)

    return valid_features, rejected


def _parse_geojson_bytes(
    filename: str,
    raw_bytes: bytes,
    *,
    rule_pack: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], list[RejectedImportRow]]:
    try:
        parsed = json.loads(raw_bytes.decode("utf-8-sig", errors="replace"))
    except Exception:
        return [], [RejectedImportRow(file=filename, row=1, reason="Invalid GeoJSON syntax.")]

    if not isinstance(parsed, dict):
        return [], [RejectedImportRow(file=filename, row=1, reason="GeoJSON must be an object.")]

    raw_features: list[dict[str, Any]] = []
    ptype = parsed.get("type")
    if ptype == "FeatureCollection" and isinstance(parsed.get("features"), list):
        raw_features = [f for f in parsed["features"] if isinstance(f, dict)]
    elif ptype == "Feature":
        raw_features = [parsed]
    elif ptype in {"Point", "Polygon", "MultiPolygon"}:
        raw_features = [{"type": "Feature", "properties": {}, "geometry": parsed}]
    else:
        return [], [
            RejectedImportRow(
                file=filename,
                row=1,
                reason="GeoJSON must be a FeatureCollection, Feature, or Geometry.",
            )
        ]

    if not raw_features:
        return [], [RejectedImportRow(file=filename, row=1, reason="GeoJSON contains 0 features.")]

    valid_features: list[dict[str, Any]] = []
    rejected: list[RejectedImportRow] = []
    for idx, feat in enumerate(raw_features, start=1):
        geom = feat.get("geometry")
        if not isinstance(geom, dict) or not geom.get("type"):
            rejected.append(
                RejectedImportRow(file=filename, row=idx, reason="Feature is missing geometry.")
            )
            continue
        props = feat.get("properties") if isinstance(feat.get("properties"), dict) else {}
        validated, err = _validate_candidate_feature(
            filename=filename,
            row_num=idx,
            geometry=geom,
            properties=props,
            rule_pack=rule_pack,
        )
        if err is not None:
            rejected.append(err)
        elif validated is not None:
            valid_features.append(validated)

    return valid_features, rejected


def _parse_kml_bytes(
    filename: str,
    raw_bytes: bytes,
    *,
    rule_pack: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], list[RejectedImportRow]]:
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    if _XML_UNSAFE_DECL_RE.search(text):
        return [], [
            RejectedImportRow(
                file=filename,
                row=1,
                reason="Unsafe XML declarations (DOCTYPE/ENTITY) are not allowed in KML.",
            )
        ]
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        return [], [RejectedImportRow(file=filename, row=1, reason="Invalid KML XML file.")]

    placemarks = [el for el in root.iter() if _local_tag(el.tag) == "Placemark"]
    if not placemarks:
        # Support standalone Point/Polygon outside Placemark if present
        placemarks = [root]

    valid_features: list[dict[str, Any]] = []
    rejected: list[RejectedImportRow] = []

    for idx, pm in enumerate(placemarks, start=1):
        name_val: str | None = None
        props: dict[str, Any] = {}
        poly_coords_text: str | None = None
        point_coords_text: str | None = None

        for child in pm.iter():
            tag = _local_tag(child.tag)
            if tag == "name" and child.text and not name_val:
                name_val = _clean_text(child.text)
            elif tag == "SimpleData" and child.attrib.get("name") and child.text:
                key = _norm_col(child.attrib["name"])
                props[key] = _clean_text(child.text)
            elif tag == "Data" and child.attrib.get("name"):
                val_el = next((c for c in child if _local_tag(c.tag) == "value"), None)
                if val_el is not None and val_el.text:
                    props[_norm_col(child.attrib["name"])] = _clean_text(val_el.text)
            elif tag == "Polygon":
                coord_el = next((c for c in child.iter() if _local_tag(c.tag) == "coordinates"), None)
                if coord_el is not None and coord_el.text:
                    poly_coords_text = coord_el.text
            elif tag == "Point":
                coord_el = next((c for c in child.iter() if _local_tag(c.tag) == "coordinates"), None)
                if coord_el is not None and coord_el.text:
                    point_coords_text = coord_el.text

        if name_val and not props.get("plot_ref"):
            props["plot_ref"] = name_val

        geom: dict[str, Any] | None = None
        if poly_coords_text:
            ring = _parse_kml_coords(poly_coords_text)
            if len(ring) >= 3:
                if ring[0] != ring[-1]:
                    ring.append(list(ring[0]))
                geom = {"type": "Polygon", "coordinates": [ring]}
        elif point_coords_text:
            pts = _parse_kml_coords(point_coords_text)
            if pts:
                geom = {"type": "Point", "coordinates": pts[0]}

        if geom is None:
            rejected.append(
                RejectedImportRow(
                    file=filename,
                    row=idx,
                    plot_ref=props.get("plot_ref"),
                    reason="KML placemark contains no valid Point or Polygon coordinates.",
                )
            )
            continue

        validated, err = _validate_candidate_feature(
            filename=filename,
            row_num=idx,
            geometry=geom,
            properties=props,
            rule_pack=rule_pack,
        )
        if err is not None:
            rejected.append(err)
        elif validated is not None:
            valid_features.append(validated)

    return valid_features, rejected


def parse_structured_plot_files(
    files: list[tuple[str, bytes]],
    *,
    max_plots: int = _MAX_STRUCTURED_PLOTS,
    rule_pack: dict[str, Any] | None = None,
) -> DeterministicImportParseResult:
    """Deterministically parse uploaded CSV, GeoJSON, and KML files in RAM with row-level rejections."""
    all_valid: list[dict[str, Any]] = []
    all_rejected: list[RejectedImportRow] = []
    file_summaries: list[dict[str, Any]] = []

    for filename, raw_bytes in files:
        lower = (filename or "").lower()
        if lower.endswith(".csv"):
            valid, rejected = _parse_csv_bytes(filename, raw_bytes, rule_pack=rule_pack)
        elif lower.endswith(".kml"):
            valid, rejected = _parse_kml_bytes(filename, raw_bytes, rule_pack=rule_pack)
        elif lower.endswith((".geojson", ".json")):
            valid, rejected = _parse_geojson_bytes(filename, raw_bytes, rule_pack=rule_pack)
        else:
            valid = []
            rejected = [
                RejectedImportRow(
                    file=filename,
                    row=1,
                    reason="Unsupported structured format; expected CSV, GeoJSON, or KML.",
                )
            ]

        file_summaries.append(
            {
                "file": filename,
                "valid_count": len(valid),
                "rejected_count": len(rejected),
            }
        )
        all_valid.extend(valid)
        all_rejected.extend(rejected)

    truncated = False
    if len(all_valid) > max_plots:
        overflow = all_valid[max_plots:]
        all_valid = all_valid[:max_plots]
        truncated = True
        for idx, feat in enumerate(overflow, start=max_plots + 1):
            props = feat.get("properties") or {}
            all_rejected.append(
                RejectedImportRow(
                    file="batch_limit",
                    row=idx,
                    plot_ref=props.get("plot_ref"),
                    reason=f"Exceeds Phase 1 maximum of {max_plots} plots per group.",
                )
            )

    # Ensure sequential unique plot_id & plot_ref defaults
    seen_ids: set[str] = set()
    sample_plots: list[dict[str, Any]] = []
    lats: list[float] = []
    lons: list[float] = []

    for idx, feat in enumerate(all_valid):
        props = dict(feat.get("properties") or {})
        base_id = _sanitize_plot_id(
            props.get("plot_id") or props.get("plot_ref"),
            idx,
        )
        pid = base_id
        suffix = idx + 1
        while pid in seen_ids:
            pid = f"{base_id}-{suffix}"
            suffix += 1
        seen_ids.add(pid)
        props["plot_id"] = pid
        if not props.get("plot_ref"):
            props["plot_ref"] = f"PLOT-{idx + 1:03d}"
        feat["properties"] = redact_pii(props)

        center = _extract_feature_center(feat["geometry"])
        if center is not None:
            lats.append(center[0])
            lons.append(center[1])
        if len(sample_plots) < 8:
            sample_plots.append(
                {
                    "plot_ref": props["plot_ref"],
                    "owner_name": props.get("owner_name") or "Unnamed grower",
                    "area_ha": round(float(props.get("declared_area_ha") or 0.0), 2),
                    "geometry_type": feat["geometry"].get("type"),
                    "lat": center[0] if center else None,
                    "lon": center[1] if center else None,
                }
            )

    bounds: dict[str, float] | None = None
    if lats and lons:
        bounds = {
            "min_lat": round(min(lats), 6),
            "max_lat": round(max(lats), 6),
            "min_lon": round(min(lons), 6),
            "max_lon": round(max(lons), 6),
        }

    return DeterministicImportParseResult(
        valid_count=len(all_valid),
        rejected_count=len(all_rejected),
        rejected_rows=all_rejected[:25],
        file_summaries=file_summaries,
        sample_plots=sample_plots,
        bounds=bounds,
        plots_geojson={
            "type": "FeatureCollection",
            "features": all_valid,
        },
        truncated_to_max=truncated,
    )
