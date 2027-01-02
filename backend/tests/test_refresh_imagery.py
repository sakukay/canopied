"""Tests for Issue #76: on-demand single-plot Sentinel-2 thumbnail backfill and cache protection."""

from __future__ import annotations

import asyncio
import copy
import json
import types
from datetime import date
from typing import Any

from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.main import create_app
from app.services.satellite_gateway import (
    GEESatelliteProvider,
    SatelliteCheckResult,
    SatelliteProvider,
    compute_satellite_cache_key,
    normalize_geojson_geometry,
)
from fastapi.testclient import TestClient

KB_DB_PATH = REPO_ROOT / "backend" / "app" / "data" / "kb_fts.db"
SAMPLE_JPEG_2020 = b"\xff\xd8\xff\xe0" + b"\x11" * 40
SAMPLE_JPEG_2026 = b"\xff\xd8\xff\xe0" + b"\x22" * 40
DATA_URI_2020 = "data:image/jpeg;base64,existing2020"
DATA_URI_2026 = "data:image/jpeg;base64,existing2026"
FETCHED_URI_2020 = "data:image/jpeg;base64,fetched2020"
FETCHED_URI_2026 = "data:image/jpeg;base64,fetched2026"

KALUTARA_POINT: dict[str, Any] = {"type": "Point", "coordinates": [80.12, 6.58]}
KALUTARA_POLYGON: dict[str, Any] = {
    "type": "Polygon",
    "coordinates": [
        [
            [80.119, 6.579],
            [80.121, 6.579],
            [80.121, 6.581],
            [80.119, 6.581],
            [80.119, 6.579],
        ]
    ],
}


class _RecordingSatelliteProvider(SatelliteProvider):
    def __init__(
        self,
        *,
        thumb_2020: str | None = FETCHED_URI_2020,
        thumb_2026: str | None = FETCHED_URI_2026,
        raise_exc: Exception | None = None,
    ) -> None:
        self.thumb_2020 = thumb_2020
        self.thumb_2026 = thumb_2026
        self.raise_exc = raise_exc
        self.fetch_calls: list[dict[str, Any]] = []
        self.check_calls = 0

    @property
    def provider_name(self) -> str:
        return "GEE"

    async def check_plot(
        self,
        geometry: dict[str, Any],
        *,
        geometry_hash: str | None = None,
        declared_area_ha: float | None = None,
        bypass_cache: bool = False,
    ) -> SatelliteCheckResult:
        self.check_calls += 1
        return SatelliteCheckResult(
            provider="GEE",
            geometry_hash=geometry_hash or "hash-stub",
            status="ok",
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
            thumb_2020_url=self.thumb_2020,
            thumb_2026_url=self.thumb_2026,
        )

    async def fetch_plot_thumbnails(
        self,
        geometry: dict[str, Any],
        *,
        declared_area_ha: float | None = None,
        need_2020: bool = True,
        need_2026: bool = True,
        thumb_timeout_seconds: float = 12.0,
        thumb_budget_seconds: float = 14.0,
    ) -> tuple[str | None, str | None]:
        self.fetch_calls.append(
            {
                "geometry": geometry,
                "declared_area_ha": declared_area_ha,
                "need_2020": need_2020,
                "need_2026": need_2026,
                "thumb_timeout_seconds": thumb_timeout_seconds,
                "thumb_budget_seconds": thumb_budget_seconds,
            }
        )
        if self.raise_exc is not None:
            raise self.raise_exc
        return (
            self.thumb_2020 if need_2020 else None,
            self.thumb_2026 if need_2026 else None,
        )


def _make_settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = {
        "_env_file": None,
        "environment": "test",
        "auth_mode": "test",
        "kb_fts_db_path": str(KB_DB_PATH),
    }
    base.update(overrides)
    return Settings(**base)


def _seed_batch_and_plot(
    repo: InMemoryFirestoreRepository,
    *,
    tenant_uid: str = "tenant_a",
    batch_id: str = "batch_01",
    status: str = "READY",
    plot_id: str = "plot_01",
    geometry: dict[str, Any] | None = None,
    thumb_2020_url: str | None = None,
    thumb_2026_url: str | None = None,
    verdict: str = "AMBER",
    verdict_rule_id: str = "CASE_5_PRE2020_RUBBER_REPLANTING",
    post_2020_loss_ha: float = 0.28,
    baseline_2020_forest: bool = False,
) -> tuple[dict[str, Any], dict[str, Any], str]:
    geom = geometry or KALUTARA_POINT
    _, geom_hash = normalize_geojson_geometry(geom)
    batch = repo.create_batch(
        tenant_uid,
        {
            "batch_id": batch_id,
            "label": "Kalutara Test Batch",
            "status": "READY",
            "hs_code": "4001",
            "net_mass_kg": 1000.0,
            "commodity_content_ratio": 1.0,
        },
    )
    plot = repo.upsert_plot(
        tenant_uid,
        batch_id,
        plot_id,
        {
            "plot_id": plot_id,
            "plot_index": 0,
            "plot_ref": "KL-DOD-001",
            "geometry_hash": geom_hash,
            "geojson_text": json.dumps(geom),
            "area_ha": 1.25,
            "baseline_2020_forest": baseline_2020_forest,
            "post_2020_loss_ha": post_2020_loss_ha,
            "thumb_2020_url": thumb_2020_url,
            "thumb_2026_url": thumb_2026_url,
            "verdict": verdict,
            "verdict_rule_id": verdict_rule_id,
            "officer_override": "CONFIRMED_REPLANTING",
        },
    )
    if status == "APPROVED":
        batch = repo.approve_batch(tenant_uid, batch_id, "Officer Test", "deadbeef" * 8) or batch
    elif status != "READY":
        batch = repo.update_batch(tenant_uid, batch_id, {"status": status}) or batch
    return batch, plot, geom_hash


def _make_fake_ee_for_thumbs(
    *,
    s2_2020_usable: int = 8,
    s2_2026_usable: int = 6,
    jrc_fraction: float = 0.0,
) -> tuple[Any, dict[str, Any]]:
    state: dict[str, Any] = {
        "thumb_calls": [],
        "dict_keys": [],
        "jrc_accessed": False,
        "hansen_accessed": False,
        "radd_accessed": False,
    }

    class _Expr:
        def __init__(self, value: Any) -> None:
            self.value = value

        def gt(self, other: Any) -> _Expr:
            return _Expr(bool((self.value or 0) > other))

        def get(self, _key: str) -> _Expr:
            return self

    class _FakeGeometry:
        def __init__(self, gtype: str, coords: Any, buffer_m: float | None = None) -> None:
            self.gtype = gtype
            self.coords = coords
            self.buffer_m = buffer_m

        def buffer(self, meters: float) -> _FakeGeometry:
            return _FakeGeometry(f"{self.gtype}_buf", self.coords, meters)

        def bounds(self) -> dict[str, Any]:
            return {"type": "Polygon", "coordinates": [], "buffer_m": self.buffer_m}

    class _FakeImage:
        def __init__(self, name: str = "img") -> None:
            self.name = name

        def select(self, bands: Any) -> _FakeImage:
            return _FakeImage(f"{self.name}.{bands}" if isinstance(bands, str) else f"{self.name}.rgb")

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

        def reduceRegion(self, reducer: Any, **_kwargs: Any) -> _Expr:
            if "JRC" in self.name:
                return _Expr(jrc_fraction)
            if "S2_2020" in self.name:
                return _Expr(0.9)
            if "S2_2026" in self.name:
                return _Expr(0.85)
            return _Expr(0.0)

        def getThumbURL(self, params: dict[str, Any]) -> str:
            tag = "2020" if "2020" in self.name else "2026"
            state["thumb_calls"].append({"tag": tag, "params": params})
            return f"https://earthengine.googleapis.com/v1/thumbnails/{tag}"

    class _FakeCollection:
        def __init__(self, dataset: str, tag: str = "") -> None:
            self.dataset = dataset
            self.tag = tag
            if "radd" in dataset:
                state["radd_accessed"] = True

        def filterBounds(self, _roi: Any) -> _FakeCollection:
            return self

        def filterDate(self, start: str, _end: str) -> _FakeCollection:
            return _FakeCollection(self.dataset, "2020" if start.startswith("2020") else "2026")

        def filter(self, _flt: Any) -> _FakeCollection:
            return self

        def filterMetadata(self, _p: str, _op: str, _v: Any) -> _FakeCollection:
            return self

        def linkCollection(self, _other: Any, _bands: list[str]) -> _FakeCollection:
            return self

        def map(self, fn: Any) -> _FakeCollection:
            _ = fn(_FakeImage(f"S2_{self.tag}"))
            return self

        def median(self) -> _FakeImage:
            return _FakeImage(f"S2_{self.tag}")

        def mosaic(self) -> _FakeImage:
            return _FakeImage(self.dataset)

        def size(self) -> _Expr:
            if "radd" in self.dataset:
                return _Expr(0)
            return _Expr(s2_2020_usable if self.tag == "2020" else s2_2026_usable)

        def aggregate_mean(self, _prop: str) -> _Expr:
            return _Expr(20.0)

    class _FakeDict:
        def __init__(self, payload: dict[str, Any]) -> None:
            self.payload = payload
            state["dict_keys"].append(sorted(payload.keys()))

        def getInfo(self) -> dict[str, Any]:
            out: dict[str, Any] = {}
            for key in self.payload:
                if key == "s2_2020_usable":
                    out[key] = s2_2020_usable
                elif key == "s2_2026_usable":
                    out[key] = s2_2026_usable
                elif key == "jrc_fraction":
                    out[key] = jrc_fraction
                elif key.endswith("valid_frac"):
                    out[key] = 0.9
                elif key.endswith("cloud_mean"):
                    out[key] = 20.0
                else:
                    out[key] = 0
            return out

    def _image_ctor(name: str) -> _FakeImage:
        if "JRC" in name:
            state["jrc_accessed"] = True
        if "hansen" in name:
            state["hansen_accessed"] = True
        return _FakeImage(name)

    fake_ee = types.SimpleNamespace(
        Initialize=lambda **_kwargs: None,
        ServiceAccountCredentials=lambda email, path: (email, path),
        Geometry=types.SimpleNamespace(
            Point=lambda coords: _FakeGeometry("Point", coords),
            Polygon=lambda coords: _FakeGeometry("Polygon", coords),
            MultiPolygon=lambda coords: _FakeGeometry("MultiPolygon", coords),
        ),
        data=types.SimpleNamespace(
            setDeadline=lambda _ms: None,
            getAsset=lambda _asset: {"type": "IMAGE"},
        ),
        Image=_image_ctor,
        ImageCollection=lambda dataset: _FakeCollection(dataset),
        Filter=types.SimpleNamespace(lt=lambda _k, _v: "lt"),
        Reducer=types.SimpleNamespace(mean=lambda: "mean", sum=lambda: "sum", max=lambda: "max"),
        Algorithms=types.SimpleNamespace(If=lambda c, t, f: t if (c.value if isinstance(c, _Expr) else bool(c)) else f),
        Dictionary=lambda payload: _FakeDict(payload),
    )
    fake_ee.Image.pixelArea = lambda: _FakeImage("pixelArea")
    return fake_ee, state


def test_short_circuit_when_both_thumbnails_present_and_force_false() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _RecordingSatelliteProvider()
    _seed_batch_and_plot(repo, thumb_2020_url=DATA_URI_2020, thumb_2026_url=DATA_URI_2026)
    app = create_app(settings=_make_settings(), repo=repo, satellite_provider=sat)

    with TestClient(app) as client:
        res = client.post(
            "/api/v1/workspace/batch/batch_01/plots/plot_01/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
    assert res.status_code == 200
    assert res.json() == {
        "plot_id": "plot_01",
        "thumb_2020_url": DATA_URI_2020,
        "thumb_2026_url": DATA_URI_2026,
        "refreshed": False,
        "persisted": False,
    }
    assert sat.fetch_calls == []
    assert sat.check_calls == 0
    assert repo._rate_limits == {}


def test_backfill_missing_today_persists_without_altering_verdict_or_existing_2020() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _RecordingSatelliteProvider(thumb_2020=FETCHED_URI_2020, thumb_2026=FETCHED_URI_2026)
    _, before_plot, geom_hash = _seed_batch_and_plot(
        repo,
        thumb_2020_url=DATA_URI_2020,
        thumb_2026_url=None,
    )
    repo.set_satellite_cache(
        geom_hash,
        {
            "provider": "GEE",
            "payload": {
                "provider": "GEE",
                "geometry_hash": geom_hash,
                "status": "ok",
                "jrc_2020_forest": False,
                "post_2020_loss_ha": 0.28,
                "thumb_2020_url": DATA_URI_2020,
                "thumb_2026_url": None,
            },
            "thumb_2020_url": DATA_URI_2020,
            "thumb_2026_url": None,
        },
    )
    app = create_app(settings=_make_settings(), repo=repo, satellite_provider=sat)

    with TestClient(app) as client:
        res = client.post(
            "/api/v1/workspaces/batch/batch_01/plots/plot_01/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
    assert res.status_code == 200
    assert res.json() == {
        "plot_id": "plot_01",
        "thumb_2020_url": DATA_URI_2020,
        "thumb_2026_url": FETCHED_URI_2026,
        "refreshed": True,
        "persisted": True,
    }
    assert len(sat.fetch_calls) == 1
    call = sat.fetch_calls[0]
    assert call["need_2020"] is False
    assert call["need_2026"] is True
    assert call["thumb_timeout_seconds"] == 12.0
    assert call["thumb_budget_seconds"] == 14.0

    saved = repo.get_plot("tenant_a", "batch_01", "plot_01")
    assert saved is not None
    assert saved["thumb_2020_url"] == DATA_URI_2020
    assert saved["thumb_2026_url"] == FETCHED_URI_2026
    for field in ("verdict", "verdict_rule_id", "post_2020_loss_ha", "baseline_2020_forest", "officer_override"):
        assert saved[field] == before_plot[field]

    cached = repo.get_satellite_cache(geom_hash)
    assert cached is not None
    assert cached["thumb_2020_url"] == DATA_URI_2020
    assert cached["thumb_2026_url"] == FETCHED_URI_2026
    assert cached["payload"]["thumb_2026_url"] == FETCHED_URI_2026

    # force=true via JSON body re-fetches both thumbnails
    with TestClient(app) as client:
        forced = client.post(
            "/api/v1/workspace/batch/batch_01/plots/plot_01/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={"force": True},
        )
    assert forced.status_code == 200
    assert sat.fetch_calls[-1]["need_2020"] is True
    assert sat.fetch_calls[-1]["need_2026"] is True
    assert forced.json()["thumb_2020_url"] == FETCHED_URI_2020
    assert forced.json()["thumb_2026_url"] == FETCHED_URI_2026

    # force=true via query param also works
    with TestClient(app) as client:
        forced_q = client.post(
            "/api/v1/workspace/batch/batch_01/plots/plot_01/refresh-imagery?force=true",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
    assert forced_q.status_code == 200
    assert sat.fetch_calls[-1]["need_2020"] is True
    assert sat.fetch_calls[-1]["need_2026"] is True


def test_approved_batch_returns_transient_thumbnails_without_mutating_firestore() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _RecordingSatelliteProvider(thumb_2020=FETCHED_URI_2020, thumb_2026=FETCHED_URI_2026)
    _, _, geom_hash = _seed_batch_and_plot(
        repo,
        status="APPROVED",
        thumb_2020_url=None,
        thumb_2026_url=None,
    )
    repo.set_satellite_cache(
        geom_hash,
        {
            "provider": "GEE",
            "payload": {"provider": "GEE", "geometry_hash": geom_hash, "status": "ok"},
            "thumb_2020_url": None,
            "thumb_2026_url": None,
        },
    )
    batches_before = copy.deepcopy(repo._batches)
    plots_before = copy.deepcopy(repo._plots)
    cache_before = copy.deepcopy(repo._satellite_cache)
    app = create_app(settings=_make_settings(), repo=repo, satellite_provider=sat)

    with TestClient(app) as client:
        res = client.post(
            "/api/v1/workspace/batch/batch_01/plots/plot_01/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
    assert res.status_code == 200
    assert res.json() == {
        "plot_id": "plot_01",
        "thumb_2020_url": FETCHED_URI_2020,
        "thumb_2026_url": FETCHED_URI_2026,
        "refreshed": True,
        "persisted": False,
    }
    assert repo._batches == batches_before
    assert repo._plots == plots_before
    assert repo._satellite_cache == cache_before


def test_cross_tenant_isolation_blocks_access_with_zero_gee_calls() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _RecordingSatelliteProvider()
    _seed_batch_and_plot(repo, tenant_uid="tenant_a", batch_id="batch_a", plot_id="plot_a")
    app = create_app(settings=_make_settings(), repo=repo, satellite_provider=sat)

    with TestClient(app) as client:
        r1 = client.post(
            "/api/v1/workspace/batch/batch_a/plots/plot_a/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_b"},
        )
        r2 = client.post(
            "/api/v1/workspaces/batch/batch_a/plots/plot_a/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_b"},
        )
    assert r1.status_code == 404
    assert r2.status_code == 404
    assert sat.fetch_calls == []


def test_gee_returning_none_degrades_gracefully_and_refunds_rate_limit() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _RecordingSatelliteProvider(thumb_2020=None, thumb_2026=None)
    _seed_batch_and_plot(repo, thumb_2020_url=DATA_URI_2020, thumb_2026_url=None)
    app = create_app(settings=_make_settings(), repo=repo, satellite_provider=sat)

    with TestClient(app) as client:
        res = client.post(
            "/api/v1/workspace/batch/batch_01/plots/plot_01/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
    assert res.status_code == 200
    assert res.json() == {
        "plot_id": "plot_01",
        "thumb_2020_url": DATA_URI_2020,
        "thumb_2026_url": None,
        "refreshed": False,
        "persisted": False,
    }
    saved = repo.get_plot("tenant_a", "batch_01", "plot_01")
    assert saved is not None
    assert saved["thumb_2020_url"] == DATA_URI_2020
    assert saved["thumb_2026_url"] is None
    assert all(count == 0 for count in repo._rate_limits.values())


def test_rate_limiting_and_processing_conflict() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _RecordingSatelliteProvider(thumb_2020=FETCHED_URI_2020, thumb_2026=FETCHED_URI_2026)
    _seed_batch_and_plot(repo, batch_id="batch_ready", status="READY")
    _seed_batch_and_plot(repo, batch_id="batch_proc", status="PROCESSING")
    app = create_app(
        settings=_make_settings(rate_limit_imagery_refresh_per_hour=1),
        repo=repo,
        satellite_provider=sat,
    )

    with TestClient(app) as client:
        proc_res = client.post(
            "/api/v1/workspace/batch/batch_proc/plots/plot_01/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
        assert proc_res.status_code == 409

        first = client.post(
            "/api/v1/workspace/batch/batch_ready/plots/plot_01/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={"force": True},
        )
        assert first.status_code == 200

        second = client.post(
            "/api/v1/workspace/batch/batch_ready/plots/plot_01/refresh-imagery",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={"force": True},
        )
        assert second.status_code == 429
        assert "retry-after" in {k.lower() for k in second.headers}


def test_gee_fetch_plot_thumbnails_and_cache_poisoning_guard() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    fake_ee, state = _make_fake_ee_for_thumbs(s2_2020_usable=5, s2_2026_usable=7)

    provider = GEESatelliteProvider(
        settings=settings,
        repo=repo,
        ee_module=fake_ee,
        reference_date_fn=lambda: date(2026, 12, 7),
        thumb_fetcher=lambda url, _timeout: (
            SAMPLE_JPEG_2020 if "2020" in url else SAMPLE_JPEG_2026,
            "image/jpeg",
        ),
    )

    t20, t26 = asyncio.run(
        provider.fetch_plot_thumbnails(
            KALUTARA_POLYGON,
            need_2020=False,
            need_2026=True,
            thumb_timeout_seconds=12.0,
            thumb_budget_seconds=14.0,
        )
    )
    assert t20 is None
    assert t26 is not None and t26.startswith("data:image/jpeg;base64,")
    assert state["dict_keys"] == [["s2_2026_usable"]]
    assert len(state["thumb_calls"]) == 1
    assert state["thumb_calls"][0]["tag"] == "2026"
    assert state["jrc_accessed"] is False
    assert state["hansen_accessed"] is False
    assert state["radd_accessed"] is False

    # Zero usable scenes short-circuits cleanly
    fake_ee_empty, state_empty = _make_fake_ee_for_thumbs(s2_2020_usable=0, s2_2026_usable=0)
    provider_empty = GEESatelliteProvider(settings=settings, repo=repo, ee_module=fake_ee_empty)
    assert asyncio.run(provider_empty.fetch_plot_thumbnails(KALUTARA_POLYGON)) == (None, None)
    assert state_empty["thumb_calls"] == []

    # _write_cached never poisons an existing valid cached thumbnail with None
    norm_geom, geom_hash = normalize_geojson_geometry(KALUTARA_POLYGON)
    cache_key = compute_satellite_cache_key(norm_geom, geom_hash, None)
    repo.set_satellite_cache(
        cache_key,
        {
            "provider": "GEE",
            "payload": {
                "provider": "GEE",
                "geometry_hash": geom_hash,
                "status": "ok",
                "thumb_2020_url": DATA_URI_2020,
                "thumb_2026_url": DATA_URI_2026,
            },
            "thumb_2020_url": DATA_URI_2020,
            "thumb_2026_url": DATA_URI_2026,
        },
    )
    provider_fresh = GEESatelliteProvider(settings=settings, repo=repo, ee_module=fake_ee)
    partial_result = SatelliteCheckResult(
        provider="GEE",
        geometry_hash=geom_hash,
        status="ok",
        thumb_2020_url=None,
        thumb_2026_url=None,
    )
    asyncio.run(provider_fresh._write_cached(cache_key, partial_result))
    doc = repo.get_satellite_cache(cache_key)
    assert doc is not None
    assert doc["thumb_2020_url"] == DATA_URI_2020
    assert doc["thumb_2026_url"] == DATA_URI_2026
    assert doc["payload"]["thumb_2020_url"] == DATA_URI_2020
    assert doc["payload"]["thumb_2026_url"] == DATA_URI_2026
