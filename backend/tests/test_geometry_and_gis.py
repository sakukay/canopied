"""Unit and local-GIS tests for TRACES NT v3.0 geometry (F-07), HDX ADM4 (F-08), and WDPA (F-09)."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

import pytest
import shapefile
from app.core.config import Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.domain.geometry import (
    validate_traces_feature_collection,
    validate_traces_geometry,
)
from app.domain.gis_index import GISIndex
from app.domain.rule_pack import load_rule_pack
from app.main import create_app
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]
RULE_PACK_PATH = Path(__file__).resolve().parents[1] / "rule_packs" / "EUDR_SL_RUBBER_2026.json"
RULE_PACK = load_rule_pack(RULE_PACK_PATH)
REAL_DATA_DIR = REPO_ROOT / "backend" / "data"
HAS_REAL_GIS = (REAL_DATA_DIR / "hdx_adm" / "lka_admin4.geojson").is_file() and any(
    (REAL_DATA_DIR / "wdpa_lka").glob("*.zip")
)


def _kalutara_square(delta: float = 0.002) -> dict:
    lon, lat = 80.12, 6.58
    return {
        "type": "Polygon",
        "coordinates": [
            [
                [lon, lat],
                [lon + delta, lat],
                [lon + delta, lat + delta],
                [lon, lat + delta],
                [lon, lat],
            ]
        ],
    }


def test_traces_point_blank_4ha_trap_and_thresholds() -> None:
    blank_point = {"type": "Point", "coordinates": [80.12345678, 6.58123456]}
    res_blank = validate_traces_geometry(blank_point, rule_pack=RULE_PACK)
    assert res_blank.valid is False
    assert res_blank.is_blank_point_trap is True
    assert res_blank.effective_area_ha == 4.0
    assert any(err.code == "BLANK_POINT_4HA_TRAP" for err in res_blank.errors)
    assert res_blank.normalized_geometry == {"type": "Point", "coordinates": [80.123457, 6.581235]}

    over_4ha = validate_traces_geometry(blank_point, declared_area_ha=4.2, rule_pack=RULE_PACK)
    assert over_4ha.valid is False
    assert over_4ha.requires_polygon is True
    assert any(err.code == "POINT_EXCEEDS_4HA_LIMIT" for err in over_4ha.errors)

    under_min = validate_traces_geometry(blank_point, declared_area_ha=0.08, rule_pack=RULE_PACK)
    assert under_min.valid is False
    assert any(err.code == "AREA_BELOW_MIN_0_1HA" for err in under_min.errors)

    valid_point = validate_traces_geometry(blank_point, declared_area_ha=1.5, rule_pack=RULE_PACK)
    assert valid_point.valid is True
    assert valid_point.effective_area_ha == 1.5


def test_traces_polygon_checks_crs_swapped_min_area_and_self_intersection() -> None:
    # Tiny < 0.1 ha polygon
    tiny_poly = _kalutara_square(delta=0.0001)
    res_tiny = validate_traces_geometry(tiny_poly, rule_pack=RULE_PACK)
    assert res_tiny.valid is False
    assert res_tiny.area_ha is not None and res_tiny.area_ha < 0.1
    assert any(err.code == "AREA_BELOW_MIN_0_1HA" for err in res_tiny.errors)

    # Valid polygon (~4.9 ha)
    valid_poly = _kalutara_square(delta=0.002)
    res_valid = validate_traces_geometry(valid_poly, rule_pack=RULE_PACK)
    assert res_valid.valid is True
    assert res_valid.area_ha is not None and 4.0 < res_valid.area_ha < 6.0
    assert res_valid.geometry_hash is not None

    # Non-EPSG:4326 CRS rejected
    bad_crs = {
        "type": "Polygon",
        "crs": {"type": "name", "properties": {"name": "EPSG:3857"}},
        "coordinates": valid_poly["coordinates"],
    }
    res_crs = validate_traces_geometry(bad_crs, rule_pack=RULE_PACK)
    assert res_crs.valid is False
    assert any(err.code == "INVALID_CRS" for err in res_crs.errors)

    # Swapped (lat, lon) coordinates caught
    swapped = {"type": "Point", "coordinates": [6.58, 80.12]}
    res_swapped = validate_traces_geometry(swapped, declared_area_ha=1.2, rule_pack=RULE_PACK)
    assert res_swapped.valid is False
    assert res_swapped.is_swapped_coords is True
    assert any(err.code == "SWAPPED_COORDINATES" for err in res_swapped.errors)

    # Self-intersecting bow-tie polygon rejected by default, repaired when auto_repair=True
    bowtie = {
        "type": "Polygon",
        "coordinates": [
            [
                [80.12, 6.58],
                [80.124, 6.584],
                [80.124, 6.58],
                [80.12, 6.584],
                [80.12, 6.58],
            ]
        ],
    }
    res_bowtie = validate_traces_geometry(bowtie, auto_repair=False, rule_pack=RULE_PACK)
    assert res_bowtie.valid is False
    assert res_bowtie.was_self_intersecting is True
    assert any(err.code == "SELF_INTERSECTING_POLYGON" for err in res_bowtie.errors)

    res_repaired = validate_traces_geometry(bowtie, auto_repair=True, rule_pack=RULE_PACK)
    assert res_repaired.valid is True
    assert res_repaired.was_self_intersecting is True
    assert res_repaired.auto_repaired is True


def test_traces_feature_collection_limits() -> None:
    fc = {
        "type": "FeatureCollection",
        "features": [{"type": "Feature", "geometry": _kalutara_square(), "properties": {}}],
    }
    ok = validate_traces_feature_collection(fc, rule_pack=RULE_PACK)
    assert ok.valid is True

    too_many = {
        "type": "FeatureCollection",
        "features": [{"type": "Feature", "geometry": _kalutara_square(), "properties": {}}] * 1001,
    }
    bad = validate_traces_feature_collection(too_many, rule_pack=RULE_PACK)
    assert bad.valid is False
    assert any(err.code == "EXCEEDS_MAX_PRODUCERS" for err in bad.errors)


def _build_synthetic_gis_dir(tmp_path: Path) -> Path:
    gis_dir = tmp_path / "gis_data"
    hdx_dir = gis_dir / "hdx_adm"
    wdpa_dir = gis_dir / "wdpa_lka"
    hdx_dir.mkdir(parents=True)
    wdpa_dir.mkdir(parents=True)

    hdx_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "adm4_name": "Ihala Kudaligama",
                    "adm4_name1": "ඉහළ කුඩලිගම",
                    "adm4_name2": "இஹல குடலிகம",
                    "adm3_name": "Agalawatta",
                    "adm2_name": "Kalutara",
                    "adm1_name": "Western",
                    "adm4_pcode": "LK1309001",
                    "center_lat": 6.58,
                    "center_lon": 80.12,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[80.05, 6.50], [80.20, 6.50], [80.20, 6.65], [80.05, 6.65], [80.05, 6.50]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "adm4_name": "Sinharaja Edge",
                    "adm3_name": "Neluwa",
                    "adm2_name": "Galle",
                    "adm1_name": "Southern",
                    "adm4_pcode": "LK3101001",
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[80.40, 6.35], [80.55, 6.35], [80.55, 6.48], [80.40, 6.48], [80.40, 6.35]]],
                },
            },
        ],
    }
    (hdx_dir / "lka_admin4.geojson").write_text(json.dumps(hdx_geojson), encoding="utf-8")

    shp_prefix = tmp_path / "WDPA_Synth-polygons"
    with shapefile.Writer(str(shp_prefix)) as writer:
        writer.field("SITE_ID", "N", decimal=0)
        writer.field("NAME_ENG", "C", size=80)
        writer.field("DESIG_ENG", "C", size=60)
        writer.field("IUCN_CAT", "C", size=10)
        writer.poly([[[80.42, 6.38], [80.50, 6.38], [80.50, 6.45], [80.42, 6.45], [80.42, 6.38]]])
        writer.record(99999, "Sinharaja Forest Reserve", "National Heritage Wilderness Area", "II")

    zip_path = wdpa_dir / "WDPA_Synth_LKA_shp_0.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.write(tmp_path / "WDPA_Synth-polygons.shp", arcname="WDPA_Synth-polygons.shp")
        # Uppercase extensions verify case-insensitive archive member lookup.
        zf.write(tmp_path / "WDPA_Synth-polygons.shx", arcname="WDPA_Synth-polygons.SHX")
        zf.write(tmp_path / "WDPA_Synth-polygons.dbf", arcname="WDPA_Synth-polygons.DBF")

    return gis_dir


def test_synthetic_gis_index_strtree_and_health_wiring(tmp_path: Path) -> None:
    gis_dir = _build_synthetic_gis_dir(tmp_path)
    idx = GISIndex.from_data_dir(gis_dir)
    assert idx.is_loaded is True

    # Kalutara match
    kal = idx.lookup_hdx_adm4((80.12, 6.58))
    assert kal.in_sri_lanka is True
    assert kal.district == "Kalutara"
    assert kal.gn_division == "Ihala Kudaligama"
    assert kal.latency_ms < 5.0

    # Swapped coordinates caught
    swapped = idx.lookup_hdx_adm4((6.58, 80.12))
    assert swapped.in_sri_lanka is False
    assert swapped.is_swapped_coords is True
    assert swapped.error_code == "SWAPPED_COORDINATES"
    assert swapped.latency_ms < 5.0

    # Ocean coordinates caught
    ocean = idx.lookup_hdx_adm4((78.0, 5.0))
    assert ocean.in_sri_lanka is False
    assert ocean.error_code == "OUTSIDE_SRI_LANKA"

    # Sinharaja WDPA overlap -> deterministic RED
    sinharaja = idx.check_wdpa_protected_forest((80.46, 6.41))
    assert sinharaja.wdpa_overlap is True
    assert sinharaja.deterministic_verdict == "RED"
    assert sinharaja.nearest_reserve_km == 0.0
    assert "sinharaja" in (sinharaja.nearest_reserve_name or "").lower()
    assert sinharaja.latency_ms < 5.0

    # Kalutara distance to Sinharaja (> 30 km)
    kal_wdpa = idx.check_wdpa_protected_forest((80.12, 6.58))
    assert kal_wdpa.wdpa_overlap is False
    assert kal_wdpa.deterministic_verdict is None
    assert kal_wdpa.nearest_reserve_km is not None and kal_wdpa.nearest_reserve_km > 30.0
    assert kal_wdpa.within_buffer_3km is False

    # GN centroid lookup
    centroid = idx.find_gn_centroid("Ihala Kudaligama", district="Kalutara")
    assert centroid is not None
    assert centroid["center_lat"] == 6.58
    assert centroid["center_lon"] == 80.12

    # App wiring reports gis_loaded=True when GISIndex is supplied
    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    app = create_app(settings=settings, repo=InMemoryFirestoreRepository(), gis_index=idx)
    with TestClient(app) as client:
        resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    assert resp.json()["gis_loaded"] is True


@pytest.mark.skipif(not HAS_REAL_GIS, reason="Local git-ignored HDX/WDPA datasets not present.")
def test_real_sri_lanka_hdx_and_wdpa_strtree_under_5ms() -> None:
    idx = GISIndex.from_data_dir(REAL_DATA_DIR)
    assert len(idx.hdx_geoms) >= 14000
    assert len(idx.wdpa_geoms) >= 650

    # Warm-up query
    _ = idx.lookup_hdx_adm4((80.12, 6.58))
    _ = idx.check_wdpa_protected_forest((80.12, 6.58))

    kal_hdx = idx.lookup_hdx_adm4((80.12, 6.58))
    assert kal_hdx.in_sri_lanka is True
    assert kal_hdx.district == "Kalutara"
    assert kal_hdx.latency_ms < 5.0

    kal_wdpa = idx.check_wdpa_protected_forest((80.12, 6.58))
    assert kal_wdpa.wdpa_overlap is False
    assert kal_wdpa.nearest_reserve_km is not None and kal_wdpa.nearest_reserve_km > 0.0
    assert kal_wdpa.latency_ms < 5.0

    sinharaja = idx.check_wdpa_protected_forest((80.46, 6.41))
    assert sinharaja.wdpa_overlap is True
    assert sinharaja.deterministic_verdict == "RED"
    assert "sinharaja" in (sinharaja.nearest_reserve_name or "").lower()
    assert sinharaja.latency_ms < 5.0

    swapped = idx.lookup_hdx_adm4((6.58, 80.12))
    assert swapped.in_sri_lanka is False
    assert swapped.is_swapped_coords is True
    assert swapped.latency_ms < 5.0


def test_nearby_wdpa_reserves_overlay_endpoint(tmp_path: Path) -> None:
    gis_dir = _build_synthetic_gis_dir(tmp_path)
    idx = GISIndex.from_data_dir(gis_dir)

    fc = idx.get_nearby_wdpa_geojson(80.46, 6.41, radius_km=15.0, max_features=20)
    assert fc["type"] == "FeatureCollection"
    assert fc["attribution"] == "UNEP-WCMC and IUCN, WDPA"
    assert len(fc["features"]) == 1
    assert fc["features"][0]["properties"]["name"] == "Sinharaja Forest Reserve"

    with pytest.raises(ValueError):
        idx.get_nearby_wdpa_geojson(float("nan"), 6.41)

    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    app = create_app(settings=settings, repo=InMemoryFirestoreRepository(), gis_index=idx)
    with TestClient(app) as client:
        ok_resp = client.get("/api/v1/plot/nearby-reserves?lat=6.41&lon=80.46&radius_km=15")
        assert ok_resp.status_code == 200
        body = ok_resp.json()
        assert body["attribution"] == "UNEP-WCMC and IUCN, WDPA"
        assert len(body["features"]) == 1

        bad_resp = client.get("/api/v1/plot/nearby-reserves?lat=6.41&lon=80.46&radius_km=99")
        assert bad_resp.status_code == 422

    app_no_gis = create_app(settings=settings, repo=InMemoryFirestoreRepository(), gis_index=None)
    with TestClient(app_no_gis) as client_no_gis:
        empty_resp = client_no_gis.get("/api/v1/plot/nearby-reserves?lat=6.41&lon=80.46")
        assert empty_resp.status_code == 200
        assert empty_resp.json() == {
            "type": "FeatureCollection",
            "attribution": "UNEP-WCMC and IUCN, WDPA",
            "features": [],
        }


def test_gn_search_index_and_endpoint(tmp_path: Path) -> None:
    gis_dir = _build_synthetic_gis_dir(tmp_path)
    idx = GISIndex.from_data_dir(gis_dir)

    assert idx.search_gn_divisions("I") == []
    assert idx.search_gn_divisions("NoSuchVillage") == []

    matches = idx.search_gn_divisions("Ihala")
    assert len(matches) == 1
    assert matches[0]["gn_division"] == "Ihala Kudaligama"
    assert matches[0]["district"] == "Kalutara"

    filtered_empty = idx.search_gn_divisions("Ihala", district="Ratnapura")
    assert filtered_empty == []

    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    app = create_app(settings=settings, repo=InMemoryFirestoreRepository(), gis_index=idx)
    with TestClient(app) as client:
        ok_resp = client.get("/api/v1/plot/gn-search?q=Sinharaja")
        assert ok_resp.status_code == 200
        results = ok_resp.json()["results"]
        assert len(results) == 1
        assert results[0]["gn_division"] == "Sinharaja Edge"
        assert results[0]["district"] == "Galle"

        bad_resp = client.get("/api/v1/plot/gn-search?q=a")
        assert bad_resp.status_code == 422

    app_no_gis = create_app(settings=settings, repo=InMemoryFirestoreRepository(), gis_index=None)
    with TestClient(app_no_gis) as client_no_gis:
        empty_resp = client_no_gis.get("/api/v1/plot/gn-search?q=Ihala")
        assert empty_resp.status_code == 200
        assert empty_resp.json() == {"results": []}
