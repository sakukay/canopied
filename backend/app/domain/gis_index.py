"""Startup-indexed shapely.STRtree spatial lookups for HDX ADM4 and WDPA reserves (F-08, F-09)."""

from __future__ import annotations

import io
import json
import math
import time
import zipfile
from pathlib import Path
from typing import Any, Literal

import shapefile
from pydantic import BaseModel, ConfigDict
from pyproj import Geod
from shapely import make_valid
from shapely.errors import GEOSException
from shapely.geometry import Point, box, mapping, shape
from shapely.geometry.base import BaseGeometry
from shapely.ops import nearest_points
from shapely.strtree import STRtree

_WGS84_GEOD = Geod(ellps="WGS84")


class HDXLookupResult(BaseModel):
    """Result of Sri Lanka HDX ADM4 Grama Niladhari lookup."""

    model_config = ConfigDict(frozen=True)

    in_sri_lanka: bool
    is_swapped_coords: bool = False
    province: str | None = None
    district: str | None = None
    ds_division: str | None = None
    gn_division: str | None = None
    gn_name_si: str | None = None
    gn_name_ta: str | None = None
    adm4_pcode: str | None = None
    center_lat: float | None = None
    center_lon: float | None = None
    error_code: str | None = None
    message: str
    latency_ms: float


class WDPAReserveMatch(BaseModel):
    """Metadata for an overlapping or nearest WDPA protected area."""

    model_config = ConfigDict(frozen=True)

    site_id: str | None = None
    name: str
    designation: str | None = None
    iucn_category: str | None = None


class WDPACheckResult(BaseModel):
    """Result of WDPA protected forest overlap and buffer distance check."""

    model_config = ConfigDict(frozen=True)

    wdpa_overlap: bool
    deterministic_verdict: Literal["RED"] | None = None
    overlapping_reserves: tuple[WDPAReserveMatch, ...] = ()
    nearest_reserve_name: str | None = None
    nearest_reserve_designation: str | None = None
    nearest_reserve_km: float | None = None
    within_buffer_3km: bool = False
    message: str
    latency_ms: float


def _to_shapely(geom_or_point: BaseGeometry | dict[str, Any] | tuple[float, float]) -> BaseGeometry:
    if isinstance(geom_or_point, BaseGeometry):
        return geom_or_point
    if isinstance(geom_or_point, tuple) and len(geom_or_point) == 2:
        return Point(float(geom_or_point[0]), float(geom_or_point[1]))
    if isinstance(geom_or_point, dict):
        raw = geom_or_point.get("geometry") if geom_or_point.get("type") == "Feature" else geom_or_point
        return shape(raw)
    raise TypeError("Expected Shapely geometry, GeoJSON dict, or (lon, lat) tuple.")


def _has_swapped_sri_lanka_coords(geom: BaseGeometry) -> bool:
    minx, miny, maxx, maxy = geom.bounds
    return (5.0 <= minx <= 10.5 and 5.0 <= maxx <= 10.5) and (
        79.0 <= miny <= 82.5 and 79.0 <= maxy <= 82.5
    )


def _load_hdx_adm4(hdx_path: Path) -> tuple[list[BaseGeometry], list[dict[str, Any]]]:
    if not hdx_path.is_file():
        raise FileNotFoundError(f"HDX ADM4 GeoJSON not found: {hdx_path}")
    with hdx_path.open("r", encoding="utf-8") as fh:
        fc = json.load(fh)

    geoms: list[BaseGeometry] = []
    meta: list[dict[str, Any]] = []
    for feat in fc.get("features", []):
        geom_raw = feat.get("geometry")
        if not geom_raw:
            continue
        props = feat.get("properties") or {}
        shp = shape(geom_raw)
        if shp.is_empty:
            continue
        centroid = shp.centroid
        center_lat = props.get("center_lat")
        center_lon = props.get("center_lon")
        geoms.append(shp)
        meta.append(
            {
                "adm1_name": str(props.get("adm1_name") or ""),
                "adm2_name": str(props.get("adm2_name") or ""),
                "adm3_name": str(props.get("adm3_name") or ""),
                "adm4_name": str(props.get("adm4_name") or ""),
                "adm4_name1": str(props.get("adm4_name1") or "") or None,
                "adm4_name2": str(props.get("adm4_name2") or "") or None,
                "adm4_pcode": str(props.get("adm4_pcode") or ""),
                "center_lat": float(center_lat) if center_lat is not None else round(float(centroid.y), 6),
                "center_lon": float(center_lon) if center_lon is not None else round(float(centroid.x), 6),
            }
        )
    return geoms, meta


def _extract_wdpa_records(
    reader: shapefile.Reader,
    geoms: list[BaseGeometry],
    meta: list[dict[str, Any]],
) -> None:
    fields = [f[0] for f in reader.fields[1:]]
    for sr in reader.iterShapeRecords():
        geom_raw = sr.shape.__geo_interface__
        if not geom_raw or not geom_raw.get("coordinates"):
            continue
        shp = shape(geom_raw)
        if shp.is_empty:
            continue
        rec = dict(zip(fields, sr.record))
        site_id = rec.get("SITE_ID") or rec.get("WDPAID")
        name = str(rec.get("NAME_ENG") or rec.get("NAME") or rec.get("ORIG_NAME") or "").strip()
        desig = str(rec.get("DESIG_ENG") or rec.get("DESIG") or "").strip()
        iucn = str(rec.get("IUCN_CAT") or "").strip()
        geoms.append(shp)
        meta.append(
            {
                "site_id": str(site_id) if site_id is not None else None,
                "name": name or "Protected Area",
                "desig_eng": desig or None,
                "iucn_cat": iucn or None,
            }
        )


def _load_wdpa_polygons(wdpa_dir: Path) -> tuple[list[BaseGeometry], list[dict[str, Any]]]:
    if not wdpa_dir.is_dir():
        raise FileNotFoundError(f"WDPA directory not found: {wdpa_dir}")

    geoms: list[BaseGeometry] = []
    meta: list[dict[str, Any]] = []

    shp_files = sorted(wdpa_dir.rglob("*-polygons.shp"))
    if shp_files:
        for shp_file in shp_files:
            with shapefile.Reader(str(shp_file), encoding="utf-8", encodingErrors="replace") as reader:
                _extract_wdpa_records(reader, geoms, meta)
        return geoms, meta

    zip_files = sorted(wdpa_dir.glob("*.zip"))
    if not zip_files:
        raise FileNotFoundError(f"No WDPA polygon shapefiles or zip archives found in {wdpa_dir}")

    for zip_path in zip_files:
        with zipfile.ZipFile(zip_path, "r") as zf:
            names = zf.namelist()
            lower_map = {n.lower(): n for n in names}
            poly_shp_names = [n for n in names if n.lower().endswith("-polygons.shp")]
            for shp_name in poly_shp_names:
                stem_lower = shp_name[:-4].lower()
                shx_name = lower_map.get(f"{stem_lower}.shx")
                dbf_name = lower_map.get(f"{stem_lower}.dbf")
                if not shx_name or not dbf_name:
                    continue
                shp_buf = io.BytesIO(zf.read(shp_name))
                shx_buf = io.BytesIO(zf.read(shx_name))
                dbf_buf = io.BytesIO(zf.read(dbf_name))
                with shapefile.Reader(
                    shp=shp_buf,
                    shx=shx_buf,
                    dbf=dbf_buf,
                    encoding="utf-8",
                    encodingErrors="replace",
                ) as reader:
                    _extract_wdpa_records(reader, geoms, meta)
    return geoms, meta


class GISIndex:
    """In-memory STRtree spatial index for Sri Lanka HDX ADM4 and WDPA protected areas."""

    def __init__(
        self,
        *,
        hdx_geoms: list[BaseGeometry],
        hdx_meta: list[dict[str, Any]],
        wdpa_geoms: list[BaseGeometry],
        wdpa_meta: list[dict[str, Any]],
    ) -> None:
        self.hdx_geoms = hdx_geoms
        self.hdx_meta = hdx_meta
        self.wdpa_geoms = wdpa_geoms
        self.wdpa_meta = wdpa_meta
        self.hdx_tree = STRtree(hdx_geoms) if hdx_geoms else None
        self.wdpa_tree = STRtree(wdpa_geoms) if wdpa_geoms else None
        self.is_loaded = bool(self.hdx_tree is not None and self.wdpa_tree is not None)

    @classmethod
    def from_data_dir(cls, data_dir: Path) -> GISIndex:
        """Load local git-ignored HDX ADM4 and WDPA Sri Lanka polygons into STRtree."""
        hdx_path = data_dir / "hdx_adm" / "lka_admin4.geojson"
        wdpa_dir = data_dir / "wdpa_lka"
        hdx_geoms, hdx_meta = _load_hdx_adm4(hdx_path)
        wdpa_geoms, wdpa_meta = _load_wdpa_polygons(wdpa_dir)
        if not hdx_geoms:
            raise RuntimeError(f"Loaded 0 polygons from HDX dataset: {hdx_path}")
        if not wdpa_geoms:
            raise RuntimeError(f"Loaded 0 polygons from WDPA dataset: {wdpa_dir}")
        return cls(
            hdx_geoms=hdx_geoms,
            hdx_meta=hdx_meta,
            wdpa_geoms=wdpa_geoms,
            wdpa_meta=wdpa_meta,
        )

    def lookup_hdx_adm4(
        self,
        geom_or_point: BaseGeometry | dict[str, Any] | tuple[float, float],
    ) -> HDXLookupResult:
        """Resolve Sri Lanka Province, District, DS Division, and GN Division in < 5 ms."""
        started = time.perf_counter()
        geom = _to_shapely(geom_or_point)

        if _has_swapped_sri_lanka_coords(geom):
            latency = round((time.perf_counter() - started) * 1000.0, 4)
            return HDXLookupResult(
                in_sri_lanka=False,
                is_swapped_coords=True,
                error_code="SWAPPED_COORDINATES",
                message=(
                    "Coordinates fall in the ocean because latitude and longitude appear swapped. "
                    "Use [longitude, latitude] order (around 79-82 E, 5-10 N for Sri Lanka)."
                ),
                latency_ms=latency,
            )

        if self.hdx_tree is None:
            raise RuntimeError("HDX STRtree index is not loaded.")

        idxs = self.hdx_tree.query(geom, predicate="intersects")
        latency = round((time.perf_counter() - started) * 1000.0, 4)
        if len(idxs) == 0:
            return HDXLookupResult(
                in_sri_lanka=False,
                is_swapped_coords=False,
                error_code="OUTSIDE_SRI_LANKA",
                message="Location falls outside Sri Lanka land boundaries (ocean or foreign territory).",
                latency_ms=latency,
            )

        best_idx = int(idxs[0])
        if len(idxs) > 1 and geom.area > 0:
            safe_geom = geom if geom.is_valid else make_valid(geom)
            best_area = -1.0
            for raw_idx in idxs:
                idx = int(raw_idx)
                try:
                    inter_area = safe_geom.intersection(self.hdx_geoms[idx]).area
                except GEOSException:
                    continue
                if inter_area > best_area:
                    best_area = inter_area
                    best_idx = idx

        rec = self.hdx_meta[best_idx]
        return HDXLookupResult(
            in_sri_lanka=True,
            is_swapped_coords=False,
            province=rec["adm1_name"],
            district=rec["adm2_name"],
            ds_division=rec["adm3_name"],
            gn_division=rec["adm4_name"],
            gn_name_si=rec["adm4_name1"],
            gn_name_ta=rec["adm4_name2"],
            adm4_pcode=rec["adm4_pcode"],
            center_lat=rec["center_lat"],
            center_lon=rec["center_lon"],
            message=f"Matched {rec['adm4_name']} GN, {rec['adm3_name']} DS, {rec['adm2_name']} District.",
            latency_ms=latency,
        )

    def check_wdpa_protected_forest(
        self,
        geom_or_point: BaseGeometry | dict[str, Any] | tuple[float, float],
    ) -> WDPACheckResult:
        """Check WDPA protected area overlap and compute exact WGS84 buffer distance in km."""
        started = time.perf_counter()
        if self.wdpa_tree is None:
            raise RuntimeError("WDPA STRtree index is not loaded.")

        geom = _to_shapely(geom_or_point)
        idxs = self.wdpa_tree.query(geom, predicate="intersects")

        if len(idxs) > 0:
            matches: list[WDPAReserveMatch] = []
            seen: set[str] = set()
            for raw_idx in idxs:
                rec = self.wdpa_meta[int(raw_idx)]
                key = f"{rec.get('site_id')}:{rec['name']}"
                if key in seen:
                    continue
                seen.add(key)
                matches.append(
                    WDPAReserveMatch(
                        site_id=rec.get("site_id"),
                        name=rec["name"],
                        designation=rec.get("desig_eng"),
                        iucn_category=rec.get("iucn_cat"),
                    )
                )
            primary = matches[0]
            latency = round((time.perf_counter() - started) * 1000.0, 4)
            return WDPACheckResult(
                wdpa_overlap=True,
                deterministic_verdict="RED",
                overlapping_reserves=tuple(matches),
                nearest_reserve_name=primary.name,
                nearest_reserve_designation=primary.designation,
                nearest_reserve_km=0.0,
                within_buffer_3km=True,
                message=f"Plot overlaps protected forest reserve: {primary.name}.",
                latency_ms=latency,
            )

        nearest_idx = int(self.wdpa_tree.nearest(geom))
        nearest_geom = self.wdpa_geoms[nearest_idx]
        nearest_rec = self.wdpa_meta[nearest_idx]
        p1, p2 = nearest_points(geom, nearest_geom)
        _, _, dist_m = _WGS84_GEOD.inv(p1.x, p1.y, p2.x, p2.y)
        dist_km = round(abs(dist_m) / 1000.0, 3)
        within_3km = dist_km <= 3.0
        latency = round((time.perf_counter() - started) * 1000.0, 4)

        return WDPACheckResult(
            wdpa_overlap=False,
            deterministic_verdict=None,
            overlapping_reserves=(),
            nearest_reserve_name=nearest_rec["name"],
            nearest_reserve_designation=nearest_rec.get("desig_eng"),
            nearest_reserve_km=dist_km,
            within_buffer_3km=within_3km,
            message=f"Outside protected forests; nearest reserve is {nearest_rec['name']} ({dist_km:.3f} km away).",
            latency_ms=latency,
        )

    def find_gn_centroid(
        self,
        gn_name: str,
        district: str | None = None,
    ) -> dict[str, Any] | None:
        """Look up GN centroid coordinates by village/GN name and optional district."""
        target_gn = (gn_name or "").strip().casefold()
        if not target_gn:
            return None
        target_dist = (district or "").strip().casefold()

        for rec in self.hdx_meta:
            if rec["adm4_name"].strip().casefold() != target_gn:
                continue
            if target_dist and target_dist not in rec["adm2_name"].strip().casefold():
                continue
            return {
                "gn_division": rec["adm4_name"],
                "ds_division": rec["adm3_name"],
                "district": rec["adm2_name"],
                "province": rec["adm1_name"],
                "adm4_pcode": rec["adm4_pcode"],
                "center_lat": rec["center_lat"],
                "center_lon": rec["center_lon"],
            }
        return None

    def search_gn_divisions(
        self,
        query: str,
        *,
        district: str | None = None,
        limit: int = 8,
    ) -> list[dict[str, Any]]:
        """Search GN divisions by English, Sinhala, Tamil name or district with prefix ranking."""
        q = (query or "").strip().casefold()
        if len(q) < 2:
            return []

        clamped_limit = max(1, min(10, int(limit)))
        target_dist = (district or "").strip().casefold()

        scored: list[tuple[int, str, dict[str, Any]]] = []
        seen_pcodes: set[str] = set()

        for rec in self.hdx_meta:
            dist_name = rec["adm2_name"]
            if target_dist and target_dist not in dist_name.strip().casefold():
                continue

            gn_en = rec["adm4_name"]
            gn_en_cf = gn_en.strip().casefold()
            gn_si_cf = (rec.get("adm4_name1") or "").strip().casefold()
            gn_ta_cf = (rec.get("adm4_name2") or "").strip().casefold()
            dist_cf = dist_name.strip().casefold()

            rank: int | None = None
            if gn_en_cf == q or gn_si_cf == q or gn_ta_cf == q:
                rank = 0
            elif gn_en_cf.startswith(q) or gn_si_cf.startswith(q) or gn_ta_cf.startswith(q):
                rank = 1
            elif q in gn_en_cf or q in gn_si_cf or q in gn_ta_cf:
                rank = 2
            elif q in dist_cf:
                rank = 3

            if rank is None:
                continue

            pcode = rec["adm4_pcode"]
            if pcode and pcode in seen_pcodes:
                continue
            if pcode:
                seen_pcodes.add(pcode)

            scored.append(
                (
                    rank,
                    gn_en_cf,
                    {
                        "gn_division": gn_en,
                        "ds_division": rec["adm3_name"],
                        "district": dist_name,
                        "province": rec["adm1_name"],
                        "adm4_pcode": pcode,
                        "center_lat": rec["center_lat"],
                        "center_lon": rec["center_lon"],
                    },
                )
            )

        scored.sort(key=lambda item: (item[0], item[1]))
        return [item[2] for item in scored[:clamped_limit]]

    def get_nearby_wdpa_geojson(
        self,
        lon: float,
        lat: float,
        *,
        radius_km: float = 15.0,
        max_features: int = 20,
        simplify_tolerance: float = 0.0005,
    ) -> dict[str, Any]:
        """Return bounded, simplified nearby WDPA reserve polygons as a GeoJSON FeatureCollection."""
        if not (math.isfinite(lon) and -180.0 <= lon <= 180.0):
            raise ValueError("Longitude must be finite and between -180 and 180.")
        if not (math.isfinite(lat) and -90.0 <= lat <= 90.0):
            raise ValueError("Latitude must be finite and between -90 and 90.")

        clamped_radius = max(1.0, min(25.0, float(radius_km)))
        clamped_max = max(1, min(25, int(max_features)))
        attribution = "UNEP-WCMC and IUCN, WDPA"

        if self.wdpa_tree is None:
            return {
                "type": "FeatureCollection",
                "attribution": attribution,
                "features": [],
            }

        deg = clamped_radius / 111.0
        search_box = box(lon - deg, lat - deg, lon + deg, lat + deg)
        center_pt = Point(lon, lat)
        idxs = self.wdpa_tree.query(search_box, predicate="intersects")

        ranked: list[tuple[float, int]] = []
        for raw_idx in idxs:
            idx = int(raw_idx)
            dist = float(center_pt.distance(self.wdpa_geoms[idx]))
            ranked.append((dist, idx))
        ranked.sort(key=lambda item: item[0])

        features: list[dict[str, Any]] = []
        for _, idx in ranked[:clamped_max]:
            rec = self.wdpa_meta[idx]
            geom = self.wdpa_geoms[idx]
            simplified = geom.simplify(simplify_tolerance, preserve_topology=True)
            if simplified.is_empty:
                simplified = geom
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "site_id": rec.get("site_id"),
                        "name": rec.get("name") or "Protected Area",
                        "designation": rec.get("desig_eng"),
                        "iucn_category": rec.get("iucn_cat"),
                    },
                    "geometry": mapping(simplified),
                }
            )

        return {
            "type": "FeatureCollection",
            "attribution": attribution,
            "features": features,
        }
