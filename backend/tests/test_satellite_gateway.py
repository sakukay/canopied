"""Unit and integration-style tests for SatelliteProvider, GEESatelliteProvider, and Firestore cache (F-10)."""

from __future__ import annotations

import asyncio
import logging
import threading
import time
import types
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from app.core.config import Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.domain.geometry import validate_traces_geometry
from app.domain.rule_pack import load_rule_pack
from app.domain.verdict import VerdictInput, evaluate_deterministic_verdict
from app.main import create_app
from app.services.satellite_gateway import (
    GEESatelliteProvider,
    SatelliteCheckResult,
    SatelliteProvider,
    _fetch_thumbnail_as_data_uri,
    build_satellite_provider,
    normalize_geojson_geometry,
)
from fastapi.testclient import TestClient

RULE_PACK = load_rule_pack(Path(__file__).resolve().parents[1] / "rule_packs" / "EUDR_SL_RUBBER_2026.json")

KALUTARA_POINT: dict[str, Any] = {"type": "Point", "coordinates": [80.12000012, 6.58000034]}
KALUTARA_POLYGON: dict[str, Any] = {
    "type": "Polygon",
    "coordinates": [
        [
            [80.1190001, 6.5790001],
            [80.1210001, 6.5790001],
            [80.1210001, 6.5810001],
            [80.1190001, 6.5810001],
            [80.1190001, 6.5790001],
        ]
    ],
}


def _make_fake_ee(
    *,
    jrc_fraction: float = 0.0,
    jrc_asset_type: str = "IMAGE",
    hansen_loss_m2: float = 0.0,
    hansen_max_ly: int | None = None,
    radd_tile_count: int = 0,
    radd_alert_count: int = 0,
    radd_alert_m2: float = 0.0,
    radd_max_date: int | None = None,
    s2_2020_usable: int = 12,
    s2_2020_cloud_mean: float = 28.0,
    s2_2020_valid_frac: float = 0.88,
    s2_2026_usable: int = 10,
    s2_2026_cloud_mean: float = 31.0,
    s2_2026_valid_frac: float = 0.85,
    sleep_seconds: float = 0.0,
    raise_on_get_info: Exception | None = None,
) -> tuple[Any, dict[str, Any]]:
    state: dict[str, Any] = {
        "init_calls": 0,
        "deadlines": [],
        "get_asset_calls": 0,
        "get_info_calls": 0,
        "thumb_calls": [],
        "mask_calls": 0,
        "buffer_calls": [],
        "reduce_regions": [],
    }

    class _Expr:
        def __init__(self, value: Any = None, tag: str = "") -> None:
            self.value = value
            self.tag = tag

        def gt(self, other: Any) -> _Expr:
            return _Expr(bool((self.value or 0) > other), f"{self.tag}>0")

        def get(self, _key: str) -> _Expr:
            return self

    class _FakeGeometry:
        def __init__(self, gtype: str, coords: Any, buffer_m: float | None = None) -> None:
            self.gtype = gtype
            self.coords = coords
            self.buffer_m = buffer_m

        def buffer(self, meters: float) -> _FakeGeometry:
            state["buffer_calls"].append(meters)
            return _FakeGeometry(f"{self.gtype}_buf", self.coords, meters)

        def bounds(self) -> dict[str, Any]:
            return {"type": "Polygon", "coordinates": [], "buffer_m": self.buffer_m}

    class _FakeImage:
        def __init__(self, name: str = "img") -> None:
            self.name = name

        def select(self, bands: Any) -> _FakeImage:
            if isinstance(bands, str):
                return _FakeImage(f"{self.name}.{bands}")
            return _FakeImage(f"{self.name}.rgb")

        def unmask(self, _val: int = 0) -> _FakeImage:
            return self

        def updateMask(self, _mask: Any) -> _FakeImage:
            return self

        def mask(self) -> _FakeImage:
            return self

        def gte(self, _val: Any) -> _FakeImage:
            return self

        def neq(self, _val: Any) -> _FakeImage:
            return self

        def eq(self, _val: Any) -> _FakeImage:
            return self

        def bitwiseAnd(self, _val: int) -> _FakeImage:
            return self

        def And(self, _other: Any) -> _FakeImage:
            return self

        def multiply(self, _other: Any) -> _FakeImage:
            return self

        def reduceRegion(self, reducer: Any, **kwargs: Any) -> _Expr:
            key = f"{self.name}:{reducer}"
            state["reduce_regions"].append({"name": self.name, "geometry": kwargs.get("geometry")})
            if "JRC" in self.name:
                return _Expr(jrc_fraction, key)
            if "hansen" in self.name and "sum" in str(reducer):
                return _Expr(hansen_loss_m2, key)
            if "hansen" in self.name and "max" in str(reducer):
                return _Expr(hansen_max_ly, key)
            if "radd" in self.name and "sum" in str(reducer):
                return _Expr(radd_alert_count, key)
            if "radd" in self.name and "max" in str(reducer):
                return _Expr(radd_max_date, key)
            if "S2_2020" in self.name:
                return _Expr(s2_2020_valid_frac, key)
            if "S2_2026" in self.name:
                return _Expr(s2_2026_valid_frac, key)
            return _Expr(None, key)

        def getThumbURL(self, params: dict[str, Any]) -> str:
            window_tag = "2020" if "2020" in self.name else "2026"
            state["thumb_calls"].append({"window": window_tag, "params": params})
            return f"https://earthengine.googleapis.com/v1/projects/test/thumbnails/{window_tag}-abc"

    class _FakeCollection:
        def __init__(self, dataset: str, window_tag: str = "") -> None:
            self.dataset = dataset
            self.window_tag = window_tag

        def filterBounds(self, _roi: Any) -> _FakeCollection:
            return self

        def filterDate(self, start: str, _end: str) -> _FakeCollection:
            tag = "2020" if start.startswith("2020") else "2026"
            return _FakeCollection(self.dataset, tag)

        def filter(self, _flt: Any) -> _FakeCollection:
            return self

        def filterMetadata(self, _prop: str, _op: str, _val: Any) -> _FakeCollection:
            return self

        def linkCollection(self, _other: Any, _bands: list[str]) -> _FakeCollection:
            return self

        def map(self, fn: Any) -> _FakeCollection:
            state["mask_calls"] += 1
            _ = fn(_FakeImage(f"S2_{self.window_tag}"))
            return self

        def median(self) -> _FakeImage:
            return _FakeImage(f"S2_{self.window_tag}")

        def mosaic(self) -> _FakeImage:
            if "radd" in self.dataset:
                return _FakeImage("radd")
            return _FakeImage(self.dataset)

        def size(self) -> _Expr:
            if "radd" in self.dataset:
                return _Expr(radd_tile_count, "radd_size")
            if self.window_tag == "2020":
                return _Expr(s2_2020_usable, "s2_2020_size")
            return _Expr(s2_2026_usable, "s2_2026_size")

        def aggregate_mean(self, _prop: str) -> _Expr:
            val = s2_2020_cloud_mean if self.window_tag == "2020" else s2_2026_cloud_mean
            return _Expr(val, f"cloud_mean_{self.window_tag}")

    class _FakeDict:
        def __init__(self, payload: dict[str, Any]) -> None:
            self.payload = payload

        def getInfo(self) -> dict[str, Any]:
            state["get_info_calls"] += 1
            if sleep_seconds > 0:
                time.sleep(sleep_seconds)
            if raise_on_get_info is not None:
                raise raise_on_get_info
            return {
                "jrc_fraction": jrc_fraction,
                "hansen_loss_m2": hansen_loss_m2,
                "hansen_max_ly": hansen_max_ly,
                "radd_tile_count": radd_tile_count,
                "radd_alert_count": radd_alert_count if radd_tile_count > 0 else 0,
                "radd_alert_m2": radd_alert_m2 if radd_tile_count > 0 else 0.0,
                "radd_max_date": radd_max_date if radd_tile_count > 0 else None,
                "s2_2020_usable": s2_2020_usable,
                "s2_2020_cloud_mean": s2_2020_cloud_mean,
                "s2_2020_valid_frac": s2_2020_valid_frac if s2_2020_usable > 0 else 0.0,
                "s2_2026_usable": s2_2026_usable,
                "s2_2026_cloud_mean": s2_2026_cloud_mean,
                "s2_2026_valid_frac": s2_2026_valid_frac if s2_2026_usable > 0 else 0.0,
            }

    def _initialize(**_kwargs: Any) -> None:
        state["init_calls"] += 1

    def _set_deadline(ms: int) -> None:
        state["deadlines"].append(ms)

    def _alg_if(cond: Any, true_val: Any, false_val: Any) -> Any:
        truthy = cond.value if isinstance(cond, _Expr) else bool(cond)
        return true_val if truthy else false_val

    def _get_asset(_asset: str) -> dict[str, str]:
        state["get_asset_calls"] += 1
        return {"type": jrc_asset_type}

    fake_ee = types.SimpleNamespace(
        Initialize=_initialize,
        ServiceAccountCredentials=lambda email, path: (email, path),
        Geometry=types.SimpleNamespace(
            Point=lambda coords: _FakeGeometry("Point", coords),
            Polygon=lambda coords: _FakeGeometry("Polygon", coords),
            MultiPolygon=lambda coords: _FakeGeometry("MultiPolygon", coords),
        ),
        data=types.SimpleNamespace(
            setDeadline=_set_deadline,
            getAsset=_get_asset,
        ),
        Image=types.SimpleNamespace(
            __call__=lambda _self, name: _FakeImage(name),
            pixelArea=lambda: _FakeImage("pixelArea"),
        ),
        ImageCollection=lambda dataset: _FakeCollection(dataset),
        Filter=types.SimpleNamespace(lt=lambda _k, _v: "lt"),
        Reducer=types.SimpleNamespace(
            mean=lambda: "mean",
            sum=lambda: "sum",
            max=lambda: "max",
        ),
        Algorithms=types.SimpleNamespace(If=_alg_if),
        Dictionary=lambda payload: _FakeDict(payload),
    )
    # Replace Image callable cleanly
    fake_ee.Image = lambda name: _FakeImage(name)
    fake_ee.Image.pixelArea = lambda: _FakeImage("pixelArea")
    return fake_ee, state


def test_pluggable_provider_factory_and_phase2_swap() -> None:
    repo = InMemoryFirestoreRepository()
    gee_settings = Settings(_env_file=None, environment="test", auth_mode="test", satellite_provider="GEE")
    provider = build_satellite_provider(gee_settings, repo)
    assert isinstance(provider, GEESatelliteProvider)
    assert provider.provider_name == "GEE"

    class _MockCopernicusProvider(SatelliteProvider):
        @property
        def provider_name(self) -> str:
            return "GFW_COPERNICUS"

        async def check_plot(
            self,
            geometry: dict[str, Any],
            *,
            geometry_hash: str | None = None,
            declared_area_ha: float | None = None,
            bypass_cache: bool = False,
        ) -> SatelliteCheckResult:
            _, computed = normalize_geojson_geometry(geometry)
            return SatelliteCheckResult(
                provider=self.provider_name,
                geometry_hash=geometry_hash or computed,
                jrc_2020_forest=False,
                post_2020_loss_ha=0.0,
            )

    swap = _MockCopernicusProvider()
    res = asyncio.run(swap.check_plot(KALUTARA_POINT))
    assert res.provider == "GFW_COPERNICUS"

    bad_settings = Settings(_env_file=None, environment="test", auth_mode="test", satellite_provider="unknown")
    with pytest.raises(ValueError, match="Unsupported satellite provider"):
        build_satellite_provider(bad_settings, repo)


def test_gee_provider_live_flow_radd_empty_and_populated_and_deadline() -> None:
    repo = InMemoryFirestoreRepository()
    settings = Settings(_env_file=None, environment="test", auth_mode="test", gee_project_id="proj-123")

    # 1. Empty RADD collection (matches Sri Lanka today) + clean JRC/Hansen + 6-mo S2 composites
    fake_ee_empty, state_empty = _make_fake_ee(
        jrc_fraction=0.0,
        hansen_loss_m2=0.0,
        radd_tile_count=0,
        s2_2020_valid_frac=0.90,
        s2_2026_valid_frac=0.86,
    )
    sample_jpeg = b"\xff\xd8\xff\xe0" + b"\x00" * 64
    provider_empty = GEESatelliteProvider(
        settings=settings,
        repo=repo,
        ee_module=fake_ee_empty,
        reference_date_fn=lambda: date(2026, 12, 7),
        thumb_fetcher=lambda _url, _timeout: (sample_jpeg, "image/jpeg"),
    )
    res_clean = asyncio.run(provider_empty.check_plot(KALUTARA_POINT, declared_area_ha=0.8))
    assert res_clean.status == "ok"
    assert res_clean.jrc_2020_forest is False
    assert res_clean.post_2020_loss_ha == 0.0
    assert res_clean.radd_coverage_available is False
    assert res_clean.radd_alert_count == 0
    assert res_clean.thumb_2020_url and res_clean.thumb_2020_url.startswith("data:image/jpeg;base64,")
    assert res_clean.thumb_2026_url and res_clean.thumb_2026_url.startswith("data:image/jpeg;base64,")
    assert state_empty["thumb_calls"][0]["params"]["dimensions"] == 256
    assert state_empty["thumb_calls"][0]["params"]["format"] == "jpg"
    assert res_clean.window_2020 == "2020-07-01..2020-12-31"
    assert res_clean.window_2026 == "2026-06-07..2026-12-07"
    assert res_clean.cloud_pct_2020 == 10.0
    assert res_clean.cloud_pct_2026 == 14.0
    assert state_empty["deadlines"] == [15000]
    assert state_empty["mask_calls"] == 2

    # 2. Populated RADD alerts + Hansen loss + JRC forest baseline
    fake_ee_radd, _ = _make_fake_ee(
        jrc_fraction=0.92,
        jrc_asset_type="IMAGE_COLLECTION",
        hansen_loss_m2=1800.0,  # 0.18 ha
        hansen_max_ly=23,  # 2023
        radd_tile_count=2,
        radd_alert_count=5,
        radd_alert_m2=2500.0,  # 0.25 ha
        radd_max_date=24115,  # 2024
    )
    provider_radd = GEESatelliteProvider(settings=settings, repo=repo, ee_module=fake_ee_radd)
    res_loss = asyncio.run(provider_radd.check_plot(KALUTARA_POLYGON, bypass_cache=True))
    assert res_loss.status == "ok"
    assert res_loss.jrc_2020_forest is True
    assert res_loss.hansen_loss_ha == 0.18
    assert res_loss.radd_coverage_available is True
    assert res_loss.radd_alert_count == 5
    assert res_loss.radd_alert_ha == 0.25
    assert res_loss.post_2020_loss_ha == 0.25
    assert res_loss.loss_year == 2024


def test_firestore_cache_schema_l1_l2_under_50ms_ttl_and_bypass() -> None:
    repo = InMemoryFirestoreRepository()
    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    fake_ee, state = _make_fake_ee(jrc_fraction=0.0, s2_2020_valid_frac=0.91, s2_2026_valid_frac=0.89)

    sample_jpeg = b"\xff\xd8\xff\xe0" + b"\x00" * 64
    provider_1 = GEESatelliteProvider(
        settings=settings,
        repo=repo,
        ee_module=fake_ee,
        thumb_fetcher=lambda _url, _timeout: (sample_jpeg, "image/jpeg"),
    )
    first = asyncio.run(provider_1.check_plot(KALUTARA_POLYGON))
    assert first.cache_hit is False
    assert state["get_info_calls"] == 1

    # Verify FRD §6.1 satellite_cache/{geometry_hash} schema
    cached_doc = repo.get_satellite_cache(first.geometry_hash)
    assert cached_doc is not None
    assert cached_doc["provider"] == "GEE"
    assert cached_doc["thumb_2020_url"] == first.thumb_2020_url
    assert cached_doc["thumb_2026_url"] == first.thumb_2026_url
    assert cached_doc["cloud_pct_2020"] == first.cloud_pct_2020
    assert cached_doc["cloud_pct_2026"] == first.cloud_pct_2026
    assert "cached_at" in cached_doc
    assert isinstance(cached_doc["payload"], dict)

    # L1 cache hit (<50 ms, zero extra GEE calls)
    second_l1 = asyncio.run(provider_1.check_plot(KALUTARA_POLYGON))
    assert second_l1.cache_hit is True
    assert second_l1.latency_ms < 50.0
    assert state["get_info_calls"] == 1

    # Fresh provider instance with empty L1 hits Firestore L2 cache in <50 ms
    provider_2 = GEESatelliteProvider(settings=settings, repo=repo, ee_module=fake_ee)
    second_l2 = asyncio.run(provider_2.check_plot(KALUTARA_POLYGON))
    assert second_l2.cache_hit is True
    assert second_l2.latency_ms < 50.0
    assert second_l2.thumb_2020_url == first.thumb_2020_url
    assert state["get_info_calls"] == 1

    # bypass_cache=True forces live GEE call; getAsset stays cached per provider instance
    forced = asyncio.run(provider_2.check_plot(KALUTARA_POLYGON, bypass_cache=True))
    assert forced.cache_hit is False
    assert state["get_info_calls"] == 2
    assert state["get_asset_calls"] == 2
    forced_again = asyncio.run(provider_2.check_plot(KALUTARA_POLYGON, bypass_cache=True))
    assert forced_again.cache_hit is False
    assert state["get_info_calls"] == 3
    assert state["get_asset_calls"] == 2

    # Expired TTL entry triggers refresh
    repo._satellite_cache[first.geometry_hash]["cached_at"] = (
        datetime.now(timezone.utc) - timedelta(hours=12)
    ).isoformat()
    provider_3 = GEESatelliteProvider(
        settings=settings,
        repo=repo,
        ee_module=fake_ee,
        cache_ttl_seconds=3600,
    )
    refreshed = asyncio.run(provider_3.check_plot(KALUTARA_POLYGON))
    assert refreshed.cache_hit is False
    assert state["get_info_calls"] == 4


def test_timeout_degrades_calmly_without_caching_and_preserves_deterministic_checks() -> None:
    assert Settings(_env_file=None, environment="test", auth_mode="test").gee_timeout_seconds == 15.0

    repo = InMemoryFirestoreRepository()
    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    fake_ee, _ = _make_fake_ee(sleep_seconds=0.35)
    provider = GEESatelliteProvider(
        settings=settings,
        repo=repo,
        ee_module=fake_ee,
        timeout_seconds=0.05,
    )

    res = asyncio.run(provider.check_plot(KALUTARA_POLYGON))
    assert res.status == "degraded_timeout"
    assert res.degraded is True
    assert res.degraded_reason is not None and "timed out" in res.degraded_reason.lower()
    assert res.cache_hit is False
    assert repo.get_satellite_cache(res.geometry_hash) is None

    # Deterministic WDPA check still returns RED cleanly alongside degraded satellite status
    det_verdict = evaluate_deterministic_verdict(VerdictInput(wdpa_overlap=True), RULE_PACK)
    assert det_verdict.verdict == "RED"
    assert det_verdict.rule_id == "CASE_1_WDPA_OVERLAP"


def test_over_80_pct_cloud_cover_surfaces_explicit_fallback_note() -> None:
    repo = InMemoryFirestoreRepository()
    settings = Settings(_env_file=None, environment="test", auth_mode="test")

    # Case A: Low valid pixel fraction (<20% valid -> >80% cloud)
    fake_ee_cloudy, _ = _make_fake_ee(
        jrc_fraction=0.0,
        hansen_loss_m2=0.0,
        s2_2020_usable=5,
        s2_2020_valid_frac=0.12,  # 88% cloud
        s2_2026_usable=6,
        s2_2026_valid_frac=0.75,  # 25% cloud
    )
    provider_a = GEESatelliteProvider(settings=settings, repo=repo, ee_module=fake_ee_cloudy)
    res_a = asyncio.run(provider_a.check_plot(KALUTARA_POLYGON))
    assert res_a.status == "degraded_cloud"
    assert res_a.cloud_fallback is True
    assert res_a.cloud_pct_2020 == 88.0
    assert res_a.cloud_fallback_note is not None and "80%" in res_a.cloud_fallback_note
    assert res_a.jrc_2020_forest is False
    assert res_a.post_2020_loss_ha == 0.0

    # Case B: Zero usable scenes in 2026 window -> >80% cloud and no 2026 thumb URL
    fake_ee_zero_scenes, _ = _make_fake_ee(
        jrc_fraction=0.0,
        s2_2020_usable=8,
        s2_2020_valid_frac=0.90,
        s2_2026_usable=0,
        s2_2026_cloud_mean=94.5,
    )
    provider_b = GEESatelliteProvider(settings=settings, repo=repo, ee_module=fake_ee_zero_scenes)
    res_b = asyncio.run(provider_b.check_plot(KALUTARA_POLYGON, bypass_cache=True))
    assert res_b.status == "degraded_cloud"
    assert res_b.cloud_fallback is True
    assert res_b.cloud_pct_2026 == 94.5
    assert res_b.thumb_2026_url is None


def test_unexpected_gee_error_degrades_calmly_and_redacts_secrets(
    caplog: pytest.LogCaptureFixture,
) -> None:
    repo = InMemoryFirestoreRepository()
    secret_key_path = "C:/secret/keys/gee-sa-private.json"
    settings = Settings(
        _env_file=None,
        environment="test",
        auth_mode="test",
        gee_service_account_key_path=secret_key_path,
    )
    fake_ee, _ = _make_fake_ee(
        raise_on_get_info=RuntimeError(
            f"GEE transport error for {secret_key_path} owner NIC 199012345678"
        )
    )
    provider = GEESatelliteProvider(settings=settings, repo=repo, ee_module=fake_ee)

    with caplog.at_level(logging.WARNING):
        res = asyncio.run(provider.check_plot(KALUTARA_POLYGON))

    assert res.status == "degraded_error"
    assert res.degraded is True
    assert res.degraded_reason is not None
    assert secret_key_path not in res.degraded_reason
    assert repo.get_satellite_cache(res.geometry_hash) is None
    assert secret_key_path not in caplog.text
    assert "199012345678" not in caplog.text


def test_batch_checks_enforce_bounded_concurrency_of_5() -> None:
    repo = InMemoryFirestoreRepository()
    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    provider = GEESatelliteProvider(settings=settings, repo=repo, max_concurrency=5)

    active = 0
    peak = 0

    async def _fake_check(
        geometry: dict[str, Any],
        *,
        geometry_hash: str | None = None,
        declared_area_ha: float | None = None,
        bypass_cache: bool = False,
    ) -> SatelliteCheckResult:
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0.02)
        active -= 1
        _, computed = normalize_geojson_geometry(geometry)
        return SatelliteCheckResult(
            provider="GEE",
            geometry_hash=geometry_hash or computed,
            status="degraded_timeout" if computed.endswith("0") else "ok",
            degraded=computed.endswith("0"),
        )

    provider.check_plot = _fake_check  # type: ignore[method-assign]
    items = [
        (f"plot_{idx}", {"type": "Point", "coordinates": [80.1 + idx * 0.001, 6.5]})
        for idx in range(12)
    ]
    results = asyncio.run(provider.check_plots_batch(items, max_concurrency=5))
    assert len(results) == 12
    assert peak <= 5


def test_geometry_hash_parity_across_point_polygon_multipolygon_and_feature() -> None:
    # Point
    val_pt = validate_traces_geometry({"type": "Point", "coordinates": [80.1234567, 6.5432109]}, declared_area_ha=1.0)
    _, hash_pt = normalize_geojson_geometry({"type": "Point", "coordinates": [80.1234567, 6.5432109]})
    assert hash_pt == val_pt.geometry_hash

    # Polygon & Feature wrapper
    val_poly = validate_traces_geometry(KALUTARA_POLYGON)
    _, hash_poly = normalize_geojson_geometry(KALUTARA_POLYGON)
    _, hash_feat = normalize_geojson_geometry({"type": "Feature", "properties": {}, "geometry": KALUTARA_POLYGON})
    assert hash_poly == val_poly.geometry_hash
    assert hash_feat == val_poly.geometry_hash

    # MultiPolygon
    multipoly = {
        "type": "MultiPolygon",
        "coordinates": [KALUTARA_POLYGON["coordinates"]],
    }
    val_mp = validate_traces_geometry(multipoly)
    _, hash_mp = normalize_geojson_geometry(multipoly)
    assert hash_mp == val_mp.geometry_hash


def test_create_app_attaches_satellite_provider_lazily() -> None:
    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    app = create_app(settings=settings, repo=InMemoryFirestoreRepository())
    assert isinstance(app.state.satellite_provider, GEESatelliteProvider)
    assert app.state.satellite_provider._ee_initialized is False

    with TestClient(app) as client:
        res = client.get("/api/v1/health")
    assert res.status_code == 200
    assert app.state.satellite_provider._ee_initialized is False


def test_malformed_coords_point_cache_key_isolation_and_default_concurrency() -> None:
    with pytest.raises(ValueError, match="finite"):
        normalize_geojson_geometry({"type": "Point", "coordinates": [80.12, float("nan")]})
    with pytest.raises(ValueError, match="finite"):
        normalize_geojson_geometry({"type": "Point", "coordinates": [80.12, "bad"]})

    repo = InMemoryFirestoreRepository()
    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    fake_ee, state = _make_fake_ee(jrc_fraction=0.0)
    provider = GEESatelliteProvider(settings=settings, repo=repo, ee_module=fake_ee, max_concurrency=3)

    # Same Point with different declared_area_ha buffers must not collide in cache
    res_small = asyncio.run(provider.check_plot(KALUTARA_POINT, declared_area_ha=0.3))
    res_large = asyncio.run(provider.check_plot(KALUTARA_POINT, declared_area_ha=3.5))
    assert res_small.geometry_hash == res_large.geometry_hash
    assert res_large.cache_hit is False
    assert state["get_info_calls"] == 2
    assert state["get_asset_calls"] == 1

    # Omitting max_concurrency or requesting > max_concurrency stays bounded to provider max_concurrency
    active = 0
    peak = 0

    async def _tracked_check(
        geometry: dict[str, Any],
        *,
        geometry_hash: str | None = None,
        declared_area_ha: float | None = None,
        bypass_cache: bool = False,
    ) -> SatelliteCheckResult:
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0.015)
        active -= 1
        _, computed = normalize_geojson_geometry(geometry)
        return SatelliteCheckResult(provider="GEE", geometry_hash=geometry_hash or computed)

    provider.check_plot = _tracked_check  # type: ignore[method-assign]
    items = [(f"p{i}", {"type": "Point", "coordinates": [80.1 + i * 0.001, 6.5]}) for i in range(8)]
    asyncio.run(provider.check_plots_batch(items, max_concurrency=12))
    assert peak <= 3


def test_thumbnail_inline_base64_conversion_size_cap_and_error_fallback() -> None:
    sample_jpeg = b"\xff\xd8\xff\xe0" + b"\xab" * 48
    uri = _fetch_thumbnail_as_data_uri(
        "https://earthengine.googleapis.com/v1/projects/test/thumbnails/1",
        fetcher=lambda _url, _timeout: (sample_jpeg, "image/jpeg"),
    )
    assert uri is not None and uri.startswith("data:image/jpeg;base64,")

    # Size cap exceeded (> max_bytes) falls back cleanly to None
    oversized = _fetch_thumbnail_as_data_uri(
        "https://earthengine.googleapis.com/v1/projects/test/thumbnails/2",
        max_bytes=120,
        fetcher=lambda _url, _timeout: (b"\xff\xd8\xff\xe0" + b"\x00" * 200, "image/jpeg"),
    )
    assert oversized is None

    # Non-image payload (e.g. HTML error page) falls back cleanly to None
    html_payload = _fetch_thumbnail_as_data_uri(
        "https://earthengine.googleapis.com/v1/projects/test/thumbnails/3",
        fetcher=lambda _url, _timeout: (b"<html>403 Forbidden</html>", "text/html"),
    )
    assert html_payload is None

    # Timeout / network exception falls back cleanly to None
    def _boom(_url: str, _timeout: float) -> tuple[bytes, str]:
        raise TimeoutError("thumbnail timed out")

    timed_out = _fetch_thumbnail_as_data_uri(
        "https://earthengine.googleapis.com/v1/projects/test/thumbnails/4",
        fetcher=_boom,
    )
    assert timed_out is None

    # Disallowed host without mock fetcher is blocked (SSRF protection)
    assert _fetch_thumbnail_as_data_uri("https://example.com/thumb.jpg") is None
    assert _fetch_thumbnail_as_data_uri("http://earthengine.googleapis.com/thumb.jpg") is None

    # Provider integrates fallback gracefully without failing satellite check
    repo = InMemoryFirestoreRepository()
    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    fake_ee, _ = _make_fake_ee(jrc_fraction=0.0, s2_2020_valid_frac=0.90, s2_2026_valid_frac=0.90)
    provider = GEESatelliteProvider(
        settings=settings,
        repo=repo,
        ee_module=fake_ee,
        thumb_fetcher=_boom,
    )
    res = asyncio.run(provider.check_plot(KALUTARA_POLYGON))
    assert res.status == "ok"
    assert res.thumb_2020_url is None
    assert res.thumb_2026_url is None


def test_parallel_best_effort_thumbnails_and_550m_visual_crop() -> None:
    repo = InMemoryFirestoreRepository()
    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    sample_jpeg = b"\xff\xd8\xff\xe0" + b"\xab" * 48

    # 1. Parallel fetch + 550m visual buffer (without altering Polygon roi math)
    fake_ee, state = _make_fake_ee(
        jrc_fraction=0.0,
        hansen_loss_m2=0.0,
        s2_2020_valid_frac=0.90,
        s2_2026_valid_frac=0.88,
    )
    both_running_barrier = threading.Barrier(2, timeout=1.5)
    lock = threading.Lock()
    active = 0
    peak = 0

    def _parallel_barrier_fetcher(_url: str, _timeout: float) -> tuple[bytes, str]:
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        try:
            both_running_barrier.wait()
            return sample_jpeg, "image/jpeg"
        finally:
            with lock:
                active -= 1

    provider = GEESatelliteProvider(
        settings=settings,
        repo=repo,
        ee_module=fake_ee,
        timeout_seconds=5.0,
        thumb_budget_seconds=2.0,
        thumb_fetcher=_parallel_barrier_fetcher,
    )
    res = asyncio.run(provider.check_plot(KALUTARA_POLYGON))
    assert res.status == "ok"
    assert res.thumb_2020_url and res.thumb_2020_url.startswith("data:image/jpeg;base64,")
    assert res.thumb_2026_url and res.thumb_2026_url.startswith("data:image/jpeg;base64,")
    assert peak == 2
    assert state["buffer_calls"] == [550]
    assert state["thumb_calls"][0]["params"]["region"]["buffer_m"] == 550
    for rr in state["reduce_regions"]:
        assert rr["geometry"] is not None
        assert rr["geometry"].buffer_m is None

    # 2. One hung thumbnail exceeds best-effort budget -> fast thumbnail + verified stats still returned
    fake_ee_hang, _ = _make_fake_ee(
        jrc_fraction=0.85,
        hansen_loss_m2=1500.0,
        hansen_max_ly=24,
        s2_2020_valid_frac=0.92,
        s2_2026_valid_frac=0.91,
    )

    def _one_hung_fetcher(url: str, _timeout: float) -> tuple[bytes, str]:
        if "2026-" in url:
            time.sleep(0.45)
        return sample_jpeg, "image/jpeg"

    provider_budget = GEESatelliteProvider(
        settings=settings,
        repo=repo,
        ee_module=fake_ee_hang,
        timeout_seconds=2.0,
        thumb_budget_seconds=0.12,
        thumb_fetcher=_one_hung_fetcher,
    )
    res_partial = asyncio.run(provider_budget.check_plot(KALUTARA_POLYGON, bypass_cache=True))
    assert res_partial.status == "ok"
    assert res_partial.degraded is False
    assert res_partial.jrc_2020_forest is True
    assert res_partial.post_2020_loss_ha == 0.15
    assert res_partial.thumb_2020_url is not None
    assert res_partial.thumb_2026_url is None
