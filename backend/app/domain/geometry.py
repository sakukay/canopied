"""Strict EU TRACES NT v3.0 GeoJSON geometry validator and geodesic math (F-07)."""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict
from pyproj import Geod
from shapely import make_valid
from shapely.geometry import MultiPolygon, Point, Polygon, mapping, shape
from shapely.geometry.base import BaseGeometry

_WGS84_GEOD = Geod(ellps="WGS84")

DEFAULT_MIN_AREA_HA = 0.1
DEFAULT_POLYGON_THRESHOLD_HA = 4.0
DEFAULT_BLANK_POINT_HA = 4.0
DEFAULT_DECIMAL_PRECISION = 6
DEFAULT_MAX_FILE_MB = 25.0
DEFAULT_MAX_PRODUCERS_COMMODITY = 1000
DEFAULT_MAX_PRODUCERS_DDS = 10000

_ALLOWED_CRS_TOKENS = {"EPSG:4326", "OGC:1.3:CRS84", "URN:OGC:DEF:CRS:OGC:1.3:CRS84", "CRS84"}


class GeometryIssue(BaseModel):
    """Structured geometry validation error or warning."""

    model_config = ConfigDict(frozen=True)

    code: str
    severity: Literal["ERROR", "WARNING"]
    message: str


class GeometryValidationResult(BaseModel):
    """Result of deterministic TRACES NT v3.0 geometry validation."""

    model_config = ConfigDict(frozen=True)

    valid: bool
    geometry_type: str | None = None
    normalized_geometry: dict[str, Any] | None = None
    geometry_hash: str | None = None
    area_ha: float | None = None
    declared_area_ha: float | None = None
    effective_area_ha: float | None = None
    centroid_lon: float | None = None
    centroid_lat: float | None = None
    is_swapped_coords: bool = False
    is_blank_point_trap: bool = False
    was_self_intersecting: bool = False
    auto_repaired: bool = False
    requires_polygon: bool = False
    errors: tuple[GeometryIssue, ...] = ()
    warnings: tuple[GeometryIssue, ...] = ()


class FeatureCollectionValidationResult(BaseModel):
    """TRACES NT v3.0 batch-level file size and producer-count check."""

    model_config = ConfigDict(frozen=True)

    valid: bool
    feature_count: int
    estimated_size_mb: float
    errors: tuple[GeometryIssue, ...] = ()


def _traces_cfg(rule_pack: dict[str, Any] | None) -> dict[str, Any]:
    return (rule_pack or {}).get("traces_geometry") or {}


def _is_sri_lanka_swapped(x: float, y: float) -> bool:
    """Detect swapped (lat, lon) pairs around Sri Lanka."""
    return (5.0 <= x <= 10.5) and (79.0 <= y <= 82.5)


def _iter_coords(coords: Any):
    if isinstance(coords, (list, tuple)) and len(coords) >= 2 and isinstance(coords[0], (int, float)):
        yield coords
    elif isinstance(coords, (list, tuple)):
        for item in coords:
            yield from _iter_coords(item)


def _round_coords(coords: Any, precision: int) -> Any:
    if isinstance(coords, (list, tuple)) and len(coords) >= 2 and isinstance(coords[0], (int, float)):
        return [round(float(coords[0]), precision), round(float(coords[1]), precision)]
    if isinstance(coords, (list, tuple)):
        return [_round_coords(item, precision) for item in coords]
    return coords


def _ensure_ring_closed(ring: list[list[float]]) -> tuple[list[list[float]], bool]:
    if len(ring) < 3:
        return ring, False
    if ring[0] != ring[-1]:
        return [*ring, list(ring[0])], True
    return ring, False


def _close_polygon_rings(geom_dict: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    gtype = geom_dict.get("type")
    coords = geom_dict.get("coordinates")
    repaired = False
    if gtype == "Polygon" and isinstance(coords, list):
        new_rings = []
        for ring in coords:
            closed, changed = _ensure_ring_closed(ring)
            repaired = repaired or changed
            new_rings.append(closed)
        return {"type": "Polygon", "coordinates": new_rings}, repaired
    if gtype == "MultiPolygon" and isinstance(coords, list):
        new_polys = []
        for poly in coords:
            new_rings = []
            for ring in poly:
                closed, changed = _ensure_ring_closed(ring)
                repaired = repaired or changed
                new_rings.append(closed)
            new_polys.append(new_rings)
        return {"type": "MultiPolygon", "coordinates": new_polys}, repaired
    return geom_dict, False


def _has_open_ring(geom_dict: dict[str, Any]) -> bool:
    gtype = geom_dict.get("type")
    coords = geom_dict.get("coordinates")
    if gtype == "Polygon" and isinstance(coords, list):
        return any(len(r) >= 3 and r[0] != r[-1] for r in coords)
    if gtype == "MultiPolygon" and isinstance(coords, list):
        return any(len(r) >= 3 and r[0] != r[-1] for poly in coords for r in poly)
    return False


def compute_geodesic_area_ha(geom: BaseGeometry) -> float:
    """Compute exact WGS84 geodesic area in hectares (6 decimal places)."""
    if geom.is_empty or geom.geom_type == "Point":
        return 0.0
    area_m2, _ = _WGS84_GEOD.geometry_area_perimeter(geom)
    return round(abs(area_m2) / 10_000.0, 6)


def compute_geometry_hash(normalized_geometry: dict[str, Any]) -> str:
    """Return deterministic SHA-256 hash of a normalized GeoJSON geometry."""
    canonical = json.dumps(normalized_geometry, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _extract_polygonal(geom: BaseGeometry) -> Polygon | MultiPolygon | None:
    if isinstance(geom, (Polygon, MultiPolygon)):
        return geom
    if hasattr(geom, "geoms"):
        polys = [g for g in geom.geoms if isinstance(g, (Polygon, MultiPolygon)) and not g.is_empty]
        if len(polys) == 1:
            return polys[0]
        if len(polys) > 1:
            flat: list[Polygon] = []
            for p in polys:
                if isinstance(p, Polygon):
                    flat.append(p)
                else:
                    flat.extend(list(p.geoms))
            return MultiPolygon(flat)
    return None


def _validate_crs_property(payload: dict[str, Any]) -> GeometryIssue | None:
    crs_obj = payload.get("crs")
    if crs_obj is None:
        return None
    name = ""
    if isinstance(crs_obj, dict):
        props = crs_obj.get("properties") or {}
        name = str(props.get("name") or crs_obj.get("name") or "").strip().upper()
    elif isinstance(crs_obj, str):
        name = crs_obj.strip().upper()
    if name in _ALLOWED_CRS_TOKENS or "EPSG::4326" in name or "EPSG:4326" in name:
        return None
    return GeometryIssue(
        code="INVALID_CRS",
        severity="ERROR",
        message=f"Unsupported coordinate reference system {name or crs_obj!r}; EU TRACES requires EPSG:4326.",
    )


def validate_traces_geometry(
    geojson_input: dict[str, Any],
    declared_area_ha: float | None = None,
    auto_repair: bool = False,
    rule_pack: dict[str, Any] | None = None,
) -> GeometryValidationResult:
    """Validate and normalize a GeoJSON geometry/Feature against EU TRACES NT v3.0 rules."""
    cfg = _traces_cfg(rule_pack)
    precision = int(cfg.get("decimal_precision", DEFAULT_DECIMAL_PRECISION))
    min_area_ha = float(cfg.get("min_area_ha", DEFAULT_MIN_AREA_HA))
    poly_threshold_ha = float(cfg.get("polygon_threshold_ha", DEFAULT_POLYGON_THRESHOLD_HA))
    blank_point_ha = float(cfg.get("blank_point_default_ha", DEFAULT_BLANK_POINT_HA))

    errors: list[GeometryIssue] = []
    warnings: list[GeometryIssue] = []

    if not isinstance(geojson_input, dict):
        return GeometryValidationResult(
            valid=False,
            errors=(
                GeometryIssue(
                    code="INVALID_GEOJSON",
                    severity="ERROR",
                    message="Geometry must be a GeoJSON object.",
                ),
            ),
        )

    crs_err = _validate_crs_property(geojson_input)
    if crs_err:
        errors.append(crs_err)

    raw_geom = geojson_input
    resolved_declared = declared_area_ha
    if geojson_input.get("type") == "Feature":
        props = geojson_input.get("properties") or {}
        if resolved_declared is None and props.get("Area") is not None:
            try:
                resolved_declared = float(props["Area"])
            except (TypeError, ValueError):
                errors.append(
                    GeometryIssue(
                        code="INVALID_DECLARED_AREA",
                        severity="ERROR",
                        message="Feature properties.Area must be numeric.",
                    )
                )
        raw_geom = geojson_input.get("geometry") or {}
        if not crs_err:
            inner_crs_err = _validate_crs_property(raw_geom)
            if inner_crs_err:
                errors.append(inner_crs_err)

    gtype = raw_geom.get("type") if isinstance(raw_geom, dict) else None
    if gtype not in {"Point", "Polygon", "MultiPolygon"}:
        errors.append(
            GeometryIssue(
                code="UNSUPPORTED_GEOMETRY_TYPE",
                severity="ERROR",
                message=f"Unsupported geometry type {gtype!r}; EU TRACES accepts Point, Polygon, or MultiPolygon.",
            )
        )
        return GeometryValidationResult(valid=False, geometry_type=str(gtype) if gtype else None, errors=tuple(errors))

    coords = raw_geom.get("coordinates")
    coord_list = list(_iter_coords(coords))
    if not coord_list:
        errors.append(
            GeometryIssue(code="EMPTY_COORDINATES", severity="ERROR", message="Geometry contains no coordinates.")
        )
        return GeometryValidationResult(valid=False, geometry_type=gtype, errors=tuple(errors))

    swapped = False
    for pt in coord_list:
        lon, lat = pt[0], pt[1]
        if not (isinstance(lon, (int, float)) and isinstance(lat, (int, float))):
            errors.append(
                GeometryIssue(code="NON_NUMERIC_COORDS", severity="ERROR", message="Coordinates must be numbers.")
            )
            return GeometryValidationResult(valid=False, geometry_type=gtype, errors=tuple(errors))
        if not (math.isfinite(lon) and math.isfinite(lat)):
            errors.append(
                GeometryIssue(code="NON_FINITE_COORDS", severity="ERROR", message="Coordinates must be finite.")
            )
            return GeometryValidationResult(valid=False, geometry_type=gtype, errors=tuple(errors))
        if _is_sri_lanka_swapped(float(lon), float(lat)):
            swapped = True
        if not (-180.0 <= float(lon) <= 180.0 and -90.0 <= float(lat) <= 90.0):
            errors.append(
                GeometryIssue(
                    code="OUT_OF_WGS84_BOUNDS",
                    severity="ERROR",
                    message=f"Coordinate [{lon}, {lat}] is outside valid WGS84 lon/lat bounds.",
                )
            )
            return GeometryValidationResult(valid=False, geometry_type=gtype, errors=tuple(errors))

    if swapped:
        errors.append(
            GeometryIssue(
                code="SWAPPED_COORDINATES",
                severity="ERROR",
                message=(
                    "Coordinates appear to be in [latitude, longitude] order instead of "
                    "[longitude, latitude] (EPSG:4326). Swap lat and lon."
                ),
            )
        )

    rounded_geom = {"type": gtype, "coordinates": _round_coords(coords, precision)}
    auto_repaired = False
    was_self_intersecting = False

    if gtype in {"Polygon", "MultiPolygon"}:
        if _has_open_ring(rounded_geom):
            if auto_repair:
                rounded_geom, ring_repaired = _close_polygon_rings(rounded_geom)
                auto_repaired = auto_repaired or ring_repaired
                warnings.append(
                    GeometryIssue(
                        code="AUTO_CLOSED_RING",
                        severity="WARNING",
                        message="Polygon ring was unclosed and automatically closed.",
                    )
                )
            else:
                errors.append(
                    GeometryIssue(
                        code="UNCLOSED_RING",
                        severity="ERROR",
                        message="Polygon linear ring is not closed (first coordinate must equal last coordinate).",
                    )
                )

    try:
        shp_geom = shape(rounded_geom)
    except Exception as exc:
        errors.append(
            GeometryIssue(code="INVALID_SHAPE", severity="ERROR", message=f"Cannot parse GeoJSON shape: {exc}")
        )
        return GeometryValidationResult(
            valid=False,
            geometry_type=gtype,
            is_swapped_coords=swapped,
            errors=tuple(errors),
        )

    if shp_geom.is_empty:
        errors.append(GeometryIssue(code="EMPTY_GEOMETRY", severity="ERROR", message="Geometry is empty."))
        return GeometryValidationResult(
            valid=False,
            geometry_type=gtype,
            is_swapped_coords=swapped,
            errors=tuple(errors),
        )

    if gtype in {"Polygon", "MultiPolygon"} and not shp_geom.is_valid:
        was_self_intersecting = True
        if auto_repair:
            repaired_candidate = _extract_polygonal(make_valid(shp_geom))
            if repaired_candidate is None or not repaired_candidate.is_valid or repaired_candidate.is_empty:
                errors.append(
                    GeometryIssue(
                        code="SELF_INTERSECTING_POLYGON",
                        severity="ERROR",
                        message="Polygon self-intersects and could not be safely repaired.",
                    )
                )
            else:
                rounded_coords = _round_coords(mapping(repaired_candidate)["coordinates"], precision)
                rounded_candidate = {"type": repaired_candidate.geom_type, "coordinates": rounded_coords}
                shp_rechecked = shape(rounded_candidate)
                if not shp_rechecked.is_valid or shp_rechecked.is_empty:
                    shp_geom = repaired_candidate
                    rounded_geom = {
                        "type": repaired_candidate.geom_type,
                        "coordinates": mapping(repaired_candidate)["coordinates"],
                    }
                else:
                    shp_geom = shp_rechecked
                    rounded_geom = rounded_candidate
                auto_repaired = True
                warnings.append(
                    GeometryIssue(
                        code="AUTO_REPAIRED_SELF_INTERSECTION",
                        severity="WARNING",
                        message="Self-intersecting polygon boundary was safely repaired.",
                    )
                )
        else:
            errors.append(
                GeometryIssue(
                    code="SELF_INTERSECTING_POLYGON",
                    severity="ERROR",
                    message="Polygon has a self-intersection or bow-tie ring. Fix corners or enable auto-repair.",
                )
            )

    area_ha: float | None = None
    effective_area_ha: float | None = None
    is_blank_point_trap = False
    requires_polygon = False

    if isinstance(shp_geom, Point):
        if resolved_declared is None:
            is_blank_point_trap = True
            effective_area_ha = blank_point_ha
            errors.append(
                GeometryIssue(
                    code="BLANK_POINT_4HA_TRAP",
                    severity="ERROR",
                    message=(
                        f"Point geometry has no declared plot area. EU TRACES NT v3.0 (User Manual p. 30) "
                        f"defaults blank point areas to {blank_point_ha:.1f} ha, which can misclassify smallholders."
                    ),
                )
            )
        else:
            effective_area_ha = round(float(resolved_declared), 6)
            if resolved_declared > poly_threshold_ha:
                requires_polygon = True
                errors.append(
                    GeometryIssue(
                        code="POINT_EXCEEDS_4HA_LIMIT",
                        severity="ERROR",
                        message=(
                            f"Plot area ({resolved_declared:.2f} ha) exceeds {poly_threshold_ha:.1f} ha; "
                            "EU TRACES requires a full Polygon boundary instead of a single Point."
                        ),
                    )
                )
            elif resolved_declared < min_area_ha:
                errors.append(
                    GeometryIssue(
                        code="AREA_BELOW_MIN_0_1HA",
                        severity="ERROR",
                        message=(
                            f"Declared plot area ({resolved_declared:.4f} ha) is below "
                            f"minimum {min_area_ha:.1f} ha."
                        ),
                    )
                )
    else:
        area_ha = compute_geodesic_area_ha(shp_geom)
        effective_area_ha = area_ha
        if area_ha < min_area_ha:
            errors.append(
                GeometryIssue(
                    code="AREA_BELOW_MIN_0_1HA",
                    severity="ERROR",
                    message=f"Measured geodesic area ({area_ha:.4f} ha) is below minimum {min_area_ha:.1f} ha.",
                )
            )

    centroid = shp_geom.centroid
    geom_hash = compute_geometry_hash(rounded_geom)

    return GeometryValidationResult(
        valid=len(errors) == 0,
        geometry_type=shp_geom.geom_type,
        normalized_geometry=rounded_geom,
        geometry_hash=geom_hash,
        area_ha=area_ha,
        declared_area_ha=round(float(resolved_declared), 6) if resolved_declared is not None else None,
        effective_area_ha=effective_area_ha,
        centroid_lon=round(float(centroid.x), precision),
        centroid_lat=round(float(centroid.y), precision),
        is_swapped_coords=swapped,
        is_blank_point_trap=is_blank_point_trap,
        was_self_intersecting=was_self_intersecting,
        auto_repaired=auto_repaired,
        requires_polygon=requires_polygon,
        errors=tuple(errors),
        warnings=tuple(warnings),
    )


def validate_traces_feature_collection(
    feature_collection: dict[str, Any],
    rule_pack: dict[str, Any] | None = None,
) -> FeatureCollectionValidationResult:
    """Validate EU TRACES NT v3.0 FeatureCollection payload size and producer limits."""
    cfg = _traces_cfg(rule_pack)
    max_mb = float(cfg.get("max_file_mb", DEFAULT_MAX_FILE_MB))
    max_per_commodity = int(cfg.get("max_producers_per_commodity", DEFAULT_MAX_PRODUCERS_COMMODITY))

    errors: list[GeometryIssue] = []
    if feature_collection.get("type") != "FeatureCollection":
        errors.append(
            GeometryIssue(
                code="INVALID_FEATURE_COLLECTION",
                severity="ERROR",
                message="TRACES export must be a GeoJSON FeatureCollection.",
            )
        )
    features = feature_collection.get("features") or []
    feature_count = len(features) if isinstance(features, list) else 0
    if feature_count > max_per_commodity:
        errors.append(
            GeometryIssue(
                code="EXCEEDS_MAX_PRODUCERS",
                severity="ERROR",
                message=f"Feature count ({feature_count}) exceeds {max_per_commodity} per commodity limit.",
            )
        )

    payload_bytes = len(json.dumps(feature_collection, separators=(",", ":")).encode("utf-8"))
    size_mb = round(payload_bytes / (1024.0 * 1024.0), 4)
    if size_mb > max_mb:
        errors.append(
            GeometryIssue(
                code="EXCEEDS_MAX_FILE_SIZE",
                severity="ERROR",
                message=f"TRACES GeoJSON size ({size_mb:.2f} MB) exceeds {max_mb:.0f} MB limit.",
            )
        )

    return FeatureCollectionValidationResult(
        valid=len(errors) == 0,
        feature_count=feature_count,
        estimated_size_mb=size_mb,
        errors=tuple(errors),
    )
