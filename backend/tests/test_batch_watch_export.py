"""Tests for Issue #10: async multi-plot batch audit, Watchdog Sweep, RRISL ledger, photo check & TRACES export."""

from __future__ import annotations

import asyncio
import json
import time
import types
from typing import Any

from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.gis_index import GISIndex
from app.domain.pii import contains_unmasked_pii
from app.main import create_app
from app.services.ai_gateway import AIGateway
from app.services.satellite_gateway import SatelliteCheckResult, SatelliteProvider
from fastapi.testclient import TestClient
from shapely.geometry import Point, Polygon

KB_DB_PATH = REPO_ROOT / "backend" / "app" / "data" / "kb_fts.db"


class _TrackingSatelliteProvider(SatelliteProvider):
    """Fake GEE provider that tracks peak concurrent in-flight workers and returns realistic stats."""

    def __init__(self) -> None:
        self.in_flight = 0
        self.max_in_flight = 0
        self.calls = 0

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
        self.calls += 1
        self.in_flight += 1
        if self.in_flight > self.max_in_flight:
            self.max_in_flight = self.in_flight
        try:
            await asyncio.sleep(0.015)
        finally:
            self.in_flight -= 1

        coords = geometry.get("coordinates")
        lon = 80.12
        if geometry.get("type") == "Point" and isinstance(coords, list):
            lon = float(coords[0])
        elif geometry.get("type") == "Polygon" and isinstance(coords, list) and coords:
            lon = float(coords[0][0][0])

        # Replanted Kalutara RP coordinate band triggers post-2020 non-forest loss
        is_replanting = abs(lon - 80.1465) < 0.0005
        return SatelliteCheckResult(
            provider="GEE",
            geometry_hash=geometry_hash or "hash-test",
            status="ok",
            cache_hit=False,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.28 if is_replanting else 0.0,
            loss_year=2021 if is_replanting else None,
            thumb_2020_url="https://example.org/2020.png",
            thumb_2026_url="https://example.org/2026.png",
        )


def _make_gis_index() -> GISIndex:
    kalutara_poly = Polygon([(80.05, 6.50), (80.35, 6.50), (80.35, 6.75), (80.05, 6.75), (80.05, 6.50)])
    sinharaja_wdpa = Polygon([(80.42, 6.38), (80.50, 6.38), (80.50, 6.45), (80.42, 6.45), (80.42, 6.38)])
    return GISIndex(
        hdx_geoms=[kalutara_poly],
        hdx_meta=[
            {
                "adm1_name": "Western",
                "adm2_name": "Kalutara",
                "adm3_name": "Agalawatta",
                "adm4_name": "Dodangoda",
                "adm4_name1": None,
                "adm4_name2": None,
                "adm4_pcode": "LK1309001",
                "center_lat": 6.58,
                "center_lon": 80.12,
            }
        ],
        wdpa_geoms=[sinharaja_wdpa],
        wdpa_meta=[
            {
                "site_id": "99999",
                "name": "Sinharaja Forest Reserve",
                "desig_eng": "National Heritage Wilderness Area",
                "iucn_cat": "II",
            }
        ],
    )


def _make_settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = {
        "_env_file": None,
        "environment": "test",
        "auth_mode": "test",
        "gemini_api_key": "test-key",
        "gemini_vision_model": "vision-test-model",
        "gemini_explainer_model": "explainer-test-model",
        "gemini_atlas_model": "atlas-test-model",
        "gee_max_concurrency": 5,
        "daily_gemini_cap": 200,
        "kb_fts_db_path": str(KB_DB_PATH),
    }
    base.update(overrides)
    return Settings(**base)


def _poll_until_ready(client: TestClient, batch_id: str, headers: dict[str, str]) -> dict[str, Any]:
    for _ in range(100):
        res = client.get(f"/api/v1/workspace/batch/{batch_id}/status", headers=headers)
        assert res.status_code == 200
        data = res.json()
        if data["status"] in {"READY", "APPROVED", "FAILED"}:
            return data
        time.sleep(0.02)
    raise AssertionError(f"Batch {batch_id} did not finish polling in time.")


def test_async_20_plot_batch_bounded_concurrency_and_idempotency() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _TrackingSatelliteProvider()
    settings = _make_settings(gee_max_concurrency=5)
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=sat,
        ai_gateway=AIGateway(settings, repo),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    headers = {"Authorization": "Bearer test-uid:tenant_20"}

    features = [
        {
            "type": "Feature",
            "properties": {
                "plot_id": f"p-{i + 1}",
                "plot_ref": f"KL-{i + 1:03d}",
                "declared_area_ha": 1.2,
                "permit_code": f"2018/1/RP/04/S/KL/{100 + i:04d}",
                "owner_name": f"Farmer {i + 1} 851234567V",
                "legality_tier": 1,
                "country_iso": "LK",
            },
            "geometry": {
                "type": "Point",
                "coordinates": [80.10 + (i * 0.005), 6.56 + (i * 0.002)],
            },
        }
        for i in range(20)
    ]

    with TestClient(app) as client:
        # >50 plots rejected deterministically
        over_limit = {
            "idempotency_key": "idem-over-50",
            "label": "Too many plots",
            "plots_geojson": {"type": "FeatureCollection", "features": features * 3},
            "hs_code": "4001",
            "net_mass_kg": 1000.0,
            "commodity_content_ratio": 1.0,
        }
        assert client.post("/api/v1/workspace/batch/audit", headers=headers, json=over_limit).status_code == 422

        payload = {
            "idempotency_key": "idem-20-plots-1",
            "label": "Kalutara 20-Plot Batch",
            "plots_geojson": {"type": "FeatureCollection", "features": features},
            "hs_code": "4001",
            "net_mass_kg": 12000.0,
            "commodity_content_ratio": 1.0,
            "harvest_days": 365,
        }
        resp = client.post("/api/v1/workspace/batch/audit", headers=headers, json=payload)
        assert resp.status_code == 202
        accepted = resp.json()
        assert accepted["deduplicated"] is False
        assert accepted["total_plots"] == 20
        batch_id = accepted["batch_id"]

        # Duplicate idempotency_key returns existing batch without duplicating work
        dup = client.post("/api/v1/workspace/batch/audit", headers=headers, json=payload)
        assert dup.status_code == 202
        assert dup.json()["deduplicated"] is True
        assert dup.json()["batch_id"] == batch_id

        status_data = _poll_until_ready(client, batch_id, headers)
        assert status_data["status"] == "READY"
        assert status_data["completed_plots"] == 20
        assert status_data["total_plots"] == 20
        assert len(status_data["plots"]) == 20
        assert status_data["kpis"]["forest_free_verified_ha"] == 24.0
        assert not contains_unmasked_pii(json.dumps(status_data))
        assert 1 <= sat.max_in_flight <= 5
        assert sat.calls == 20


def test_integrity_watchdog_photo_inspection_and_cumulative_ledger_flow() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _TrackingSatelliteProvider()
    settings = _make_settings()
    fake_genai = types.SimpleNamespace(
        models=types.SimpleNamespace(
            generate_content=lambda *, model, contents, config: types.SimpleNamespace(
                text=json.dumps(
                    {
                        "canopy_assessment": "young_rubber",
                        "observation_note": "Young rubber rows visible near owner 851234567V fence.",
                    }
                )
            )
        )
    )
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=sat,
        ai_gateway=AIGateway(settings, repo, genai_client=fake_genai),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    headers = {"Authorization": "Bearer test-uid:exporter_1"}

    # Batch 1: 1 clean GREEN plot (1.0 ha), 1 AMBER RP replanting plot (1.0 ha), 1 RED Sinharaja overlap plot
    batch1_features = [
        {
            "type": "Feature",
            "properties": {
                "plot_id": "p-clean",
                "plot_ref": "KL-CLEAN-01",
                "declared_area_ha": 1.0,
                "permit_code": "2018/1/RP/04/S/KL/0088",
                "owner_name": "K. Perera 851234567V",
                "legality_tier": 1,
                "country_iso": "LK",
            },
            "geometry": {"type": "Point", "coordinates": [80.1200001, 6.5800001]},
        },
        {
            "type": "Feature",
            "properties": {
                "plot_id": "p-amber",
                "plot_ref": "KL-REPLANT-02",
                "declared_area_ha": 1.0,
                "permit_code": "2021/1/RP/04/S/KL/0142",
                "owner_name": "A. Gunasekara",
                "legality_tier": 1,
                "country_iso": "LK",
            },
            "geometry": {"type": "Point", "coordinates": [80.1465, 6.6697]},
        },
        {
            "type": "Feature",
            "properties": {
                "plot_id": "p-red",
                "plot_ref": "RT-SINH-03",
                "declared_area_ha": 1.0,
                "permit_code": "2019/1/NP/06/S/RT/0412",
                "owner_name": "M. Jayawardena 0771234567",
                "legality_tier": 1,
                "country_iso": "LK",
            },
            "geometry": {
                "type": "Polygon",
                "coordinates": [
                    [
                        [80.456, 6.418],
                        [80.457, 6.418],
                        [80.457, 6.419],
                        [80.456, 6.419],
                        [80.456, 6.418],
                    ]
                ],
            },
        },
    ]

    with TestClient(app) as client:
        b1_resp = client.post(
            "/api/v1/workspace/batch/audit",
            headers=headers,
            json={
                "idempotency_key": "idem-b1",
                "label": "Shipment 1 Mixed",
                "plots_geojson": {"type": "FeatureCollection", "features": batch1_features},
                "hs_code": "4011",
                "net_mass_kg": 18000.0,
                "commodity_content_ratio": 0.20,
                "harvest_days": 365,
                "supplementary_unit_value": None,
            },
        )
        assert b1_resp.status_code == 202
        b1_id = b1_resp.json()["batch_id"]
        b1_status = _poll_until_ready(client, b1_id, headers)
        assert b1_status["status"] == "READY"

        # Watchdog Sweep ranks RED overlap first, generates valid wa.me URL & zero-PII incident card
        sweep = client.post(
            "/api/v1/workspace/watchdog/sweep",
            headers=headers,
            json={"batch_id": b1_id},
        )
        assert sweep.status_code == 200
        sweep_data = sweep.json()
        assert sweep_data["total_alerts"] >= 2
        assert sweep_data["alerts"][0]["plot_ref"] == "RT-SINH-03"
        assert sweep_data["alerts"][0]["severity"] == "RED"
        assert sweep_data["alerts"][0]["is_buffer_monitoring"] is False
        assert sweep_data["alerts"][0]["wa_me_url"].startswith("https://wa.me/?text=")
        card_json = json.dumps(sweep_data["alerts"][0]["anonymized_incident_card"])
        assert "Jayawardena" not in card_json
        assert "2019/1/NP/06/S/RT/0412" not in card_json
        assert not contains_unmasked_pii(card_json)

        # RAM-only field photo check rejects bad MIME and never auto-approves AMBER
        bad_photo = client.post(
            "/api/v1/workspace/plot/p-amber/inspect-photo",
            headers=headers,
            data={"batch_id": b1_id, "language": "en"},
            files={"file": ("bad.txt", b"not-an-image", "text/plain")},
        )
        assert bad_photo.status_code == 415

        ok_photo = client.post(
            "/api/v1/workspace/plot/p-amber/inspect-photo",
            headers=headers,
            data={"batch_id": b1_id, "language": "en"},
            files={"file": ("canopy.jpg", b"fake-jpeg-bytes", "image/jpeg")},
        )
        assert ok_photo.status_code == 200
        photo_body = ok_photo.json()
        assert photo_body["verdict"] == "AMBER"
        assert photo_body["auto_approved"] is False
        assert photo_body["canopy_assessment"] == "young_rubber"
        assert not contains_unmasked_pii(photo_body["observation_note"])

        # RED plot cannot be overridden to CONFIRMED_REPLANTING
        red_override = client.patch(
            f"/api/v1/workspace/batch/{b1_id}/plots/p-red/resolution",
            headers=headers,
            json={"resolution": "CONFIRMED_REPLANTING"},
        )
        assert red_override.status_code == 403

        # Remove RED plot and confirm AMBER replanting
        rm_red = client.patch(
            f"/api/v1/workspace/batch/{b1_id}/plots/p-red/resolution",
            headers=headers,
            json={"resolution": "REMOVED"},
        )
        assert rm_red.status_code == 200
        conf_amber = client.patch(
            f"/api/v1/workspace/batch/{b1_id}/plots/p-amber/resolution",
            headers=headers,
            json={"resolution": "CONFIRMED_REPLANTING"},
        )
        assert conf_amber.status_code == 200
        assert conf_amber.json()["kpis"]["farmers_kept_selling"] == 1

        # HS 4011 missing NAR blocks sign-off until NAR is supplied
        missing_nar = client.post(
            f"/api/v1/workspace/batch/{b1_id}/sign-off",
            headers=headers,
            json={
                "officer_name": "R. Fernando",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
            },
        )
        assert missing_nar.status_code == 400

        # Supply NAR=500 -> 18,000 kg * 20% = 3,600 kg dry NR across 2.0 ha = 1,800 kg/ha/yr (AMBER zone, allowed)
        approved = client.post(
            f"/api/v1/workspace/batch/{b1_id}/sign-off",
            headers=headers,
            json={
                "officer_name": "R. Fernando",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
                "supplementary_unit_value": 500,
            },
        )
        assert approved.status_code == 200
        assert approved.json()["status"] == "APPROVED"

        # TRACES export includes 6-decimal geometry, Area property, CountryOfProduction=LK, <=25MB
        traces = client.get(f"/api/v1/workspace/batch/{b1_id}/export/traces", headers=headers)
        assert traces.status_code == 200
        traces_json = traces.json()
        assert len(traces_json["features"]) == 2
        assert traces_json["validation"]["valid"] is True
        for feat in traces_json["features"]:
            assert feat["properties"]["CountryOfProduction"] == "LK"
            assert feat["properties"]["Area"] > 0

        dossier = client.get(f"/api/v1/workspace/batch/{b1_id}/export/dossier", headers=headers)
        assert dossier.status_code == 200
        assert dossier.json()["dossier_sha256"] == approved.json()["dossier_sha256"]
        assert len(dossier.json()["citations"]) >= 1

        # Shipment 2 reusing p-clean (already has 1,800 kg/ha/yr in annual ledger) + 1,000 kg (HS 4001 100%)
        # Cumulative = 2,800 kg/ha/yr > 2,500 kg/ha/yr RRISL ceiling -> blocked!
        b2_resp = client.post(
            "/api/v1/workspace/batch/audit",
            headers=headers,
            json={
                "idempotency_key": "idem-b2-reuse",
                "label": "Shipment 2 Plot Reuse",
                "plots_geojson": {"type": "FeatureCollection", "features": [batch1_features[0]]},
                "hs_code": "4001",
                "net_mass_kg": 1000.0,
                "commodity_content_ratio": 1.0,
                "harvest_days": 365,
            },
        )
        assert b2_resp.status_code == 202
        b2_id = b2_resp.json()["batch_id"]
        b2_status = _poll_until_ready(client, b2_id, headers)
        assert b2_status["volume_check"]["cumulative_reuse_blocked"] is True
        assert b2_status["volume_check"]["zone"] == "RED"
        assert b2_status["volume_check"]["export_blocked"] is True

        b2_sign = client.post(
            f"/api/v1/workspace/batch/{b2_id}/sign-off",
            headers=headers,
            json={
                "officer_name": "R. Fernando",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
            },
        )
        assert b2_sign.status_code == 403

        # Workspace reset deletes unsigned Shipment 2 while preserving signed APPROVED Shipment 1
        reset_res = client.post("/api/v1/workspace/reset", headers=headers)
        assert reset_res.status_code == 200
        assert reset_res.json()["deleted_draft_batches"] == 1
        assert reset_res.json()["preserved_approved_batches"] == 1


def test_batch_integrity_catches_duplicate_permits_overlaps_and_country_mixing() -> None:
    from app.domain.batch import detect_batch_integrity_issues

    poly_a = Polygon([(80.10, 6.55), (80.12, 6.55), (80.12, 6.57), (80.10, 6.57), (80.10, 6.55)])
    poly_b = Polygon([(80.11, 6.56), (80.13, 6.56), (80.13, 6.58), (80.11, 6.58), (80.11, 6.56)])
    assert poly_a.intersection(poly_b).area > 0
    _ = Point(80.10, 6.55)

    issues = detect_batch_integrity_issues(
        [
            {
                "plot_id": "1",
                "plot_ref": "P-1",
                "permit_code": "2018/1/RP/04/S/KL/0088",
                "country_iso": "LK",
                "in_sri_lanka": True,
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[80.10, 6.55], [80.12, 6.55], [80.12, 6.57], [80.10, 6.57], [80.10, 6.55]]],
                },
            },
            {
                "plot_id": "2",
                "plot_ref": "P-2",
                "permit_code": "2018/1/RP/04/S/KL/0088",
                "country_iso": "TH",
                "in_sri_lanka": False,
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[80.11, 6.56], [80.13, 6.56], [80.13, 6.58], [80.11, 6.58], [80.11, 6.56]]],
                },
            },
        ]
    )
    codes = {item["code"] for item in issues}
    assert "DUPLICATE_PERMIT" in codes
    assert "COUNTRY_MIXING" in codes
    assert "OVERLAPPING_BOUNDARY" in codes


def test_group_crud_append_plots_and_owner_name_preservation() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _TrackingSatelliteProvider()
    settings = _make_settings()
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=sat,
        ai_gateway=AIGateway(settings, repo),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    headers_a = {"Authorization": "Bearer test-uid:tenant_crud_a"}

    with TestClient(app) as client:
        # Blank label rejected
        blank = client.post("/api/v1/workspace/batches", headers=headers_a, json={"label": "   "})
        assert blank.status_code == 422

        # 1. Create empty draft group
        created = client.post(
            "/api/v1/workspace/batches",
            headers=headers_a,
            json={"label": "Dec 2026 Shipment #15", "hs_code": "4001", "net_mass_kg": 1500.0},
        )
        assert created.status_code == 201
        created_data = created.json()
        batch_id = created_data["batch_id"]
        assert created_data["label"] == "Dec 2026 Shipment #15"
        assert created_data["status"] == "READY"
        assert created_data["total_plots"] == 0
        assert created_data["kpis"]["inside_protected_forest_ha"] == 0.0

        # Empty 0-plot group cannot be signed off (returns 400)
        empty_sign = client.post(
            f"/api/v1/workspace/batch/{batch_id}/sign-off",
            headers=headers_a,
            json={
                "officer_name": "A. Officer",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
            },
        )
        assert empty_sign.status_code == 400

        # Cannot mutate or delete a group while PROCESSING, with tailored 409 messages
        repo.update_batch("tenant_crud_a", batch_id, {"status": "PROCESSING"})
        repo.upsert_plot(
            "tenant_crud_a",
            batch_id,
            "processing-plot-1",
            {"plot_id": "processing-plot-1", "plot_ref": "PROC-1", "verdict": "AMBER"},
        )
        proc_rename = client.patch(
            f"/api/v1/workspace/batch/{batch_id}",
            headers=headers_a,
            json={"label": "Blocked Rename"},
        )
        assert proc_rename.status_code == 409
        assert "before renaming" in proc_rename.json()["detail"]

        proc_delete = client.delete(f"/api/v1/workspace/batch/{batch_id}", headers=headers_a)
        assert proc_delete.status_code == 409
        assert "before deleting" in proc_delete.json()["detail"]

        proc_append = client.post(
            f"/api/v1/workspace/batch/{batch_id}/plots",
            headers=headers_a,
            json={
                "plots_geojson": {
                    "type": "FeatureCollection",
                    "features": [
                        {
                            "type": "Feature",
                            "properties": {"plot_ref": "TMP-1", "declared_area_ha": 1.0},
                            "geometry": {"type": "Point", "coordinates": [80.12, 6.58]},
                        }
                    ],
                }
            },
        )
        assert proc_append.status_code == 409
        assert "before adding plots" in proc_append.json()["detail"]

        proc_customs = client.patch(
            f"/api/v1/workspace/batch/{batch_id}/customs",
            headers=headers_a,
            json={"net_mass_kg": 1200.0},
        )
        assert proc_customs.status_code == 409
        assert "before updating customs details" in proc_customs.json()["detail"]

        proc_resolve = client.patch(
            f"/api/v1/workspace/batch/{batch_id}/plots/processing-plot-1/resolution",
            headers=headers_a,
            json={"resolution": "CONFIRMED_REPLANTING"},
        )
        assert proc_resolve.status_code == 409
        assert "before updating plot resolution" in proc_resolve.json()["detail"]

        proc_sign = client.post(
            f"/api/v1/workspace/batch/{batch_id}/sign-off",
            headers=headers_a,
            json={
                "officer_name": "A. Officer",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
            },
        )
        assert proc_sign.status_code == 409
        assert "before signing off" in proc_sign.json()["detail"]

        repo.update_batch("tenant_crud_a", batch_id, {"status": "READY"})
        repo._plots["tenant_crud_a"].pop(batch_id, None)

        # 2. Rename draft group
        renamed = client.patch(
            f"/api/v1/workspace/batch/{batch_id}",
            headers=headers_a,
            json={"label": "Kalutara Group Renamed"},
        )
        assert renamed.status_code == 200
        assert renamed.json()["label"] == "Kalutara Group Renamed"

        # 3. Append single plot (Add-plot relay) with full owner_name + NIC/phone
        relay_payload = {
            "plots_geojson": {
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "properties": {
                            "plot_ref": "KL-DOD-001",
                            "declared_area_ha": 1.25,
                            "owner_name": "Kumara Perera 851234567V 0771234567",
                            "permit_code": "2018/1/RP/04/S/KL/0088",
                            "legality_tier": 1,
                        },
                        "geometry": {"type": "Point", "coordinates": [80.120001, 6.580001]},
                    }
                ],
            }
        }
        append_one = client.post(
            f"/api/v1/workspace/batch/{batch_id}/plots",
            headers=headers_a,
            json=relay_payload,
        )
        assert append_one.status_code == 202
        assert append_one.json()["total_plots"] == 1
        after_one = _poll_until_ready(client, batch_id, headers_a)
        assert after_one["status"] == "READY"
        assert len(after_one["plots"]) == 1
        plot_one = after_one["plots"][0]
        assert plot_one["owner_name"].startswith("Kumara Perera")
        assert "851234567V" not in plot_one["owner_name"]
        assert "0771234567" not in plot_one["owner_name"]
        assert not contains_unmasked_pii(json.dumps(after_one))

        # 4. Append 2 more plots (1 overlapping Sinharaja WDPA + 1 clean) -> inside_protected_forest_ha updates
        append_two = client.post(
            f"/api/v1/workspace/batch/{batch_id}/plots",
            headers=headers_a,
            json={
                "plots_geojson": {
                    "type": "FeatureCollection",
                    "features": [
                        {
                            "type": "Feature",
                            "properties": {
                                "plot_ref": "RT-SINH-002",
                                "declared_area_ha": 1.75,
                                "owner_name": "Nimali Jayawardena",
                                "permit_code": "2019/1/NP/06/S/RT/0412",
                            },
                            "geometry": {
                                "type": "Polygon",
                                "coordinates": [
                                    [
                                        [80.456, 6.418],
                                        [80.457, 6.418],
                                        [80.457, 6.419],
                                        [80.456, 6.419],
                                        [80.456, 6.418],
                                    ]
                                ],
                            },
                        },
                        {
                            "type": "Feature",
                            "properties": {
                                "plot_ref": "KL-DOD-001",
                                "declared_area_ha": 1.10,
                                "owner_name": "S. Silva",
                            },
                            "geometry": {"type": "Point", "coordinates": [80.130001, 6.590001]},
                        },
                    ],
                }
            },
        )
        assert append_two.status_code == 202
        after_two = _poll_until_ready(client, batch_id, headers_a)
        assert after_two["total_plots"] == 3
        assert len({p["plot_id"] for p in after_two["plots"]}) == 3
        assert after_two["kpis"]["inside_protected_forest_ha"] > 0

        # Watchdog sweep strips full owner_name completely
        sweep = client.post(
            "/api/v1/workspace/watchdog/sweep",
            headers=headers_a,
            json={"batch_id": batch_id},
        )
        assert sweep.status_code == 200
        sweep_dump = json.dumps(sweep.json())
        assert "Jayawardena" not in sweep_dump
        assert "Kumara Perera" not in sweep_dump

        # >50 total plots rejected deterministically
        too_many = [
            {
                "type": "Feature",
                "properties": {"plot_ref": f"EX-{i}", "declared_area_ha": 1.0, "owner_name": "Grower"},
                "geometry": {"type": "Point", "coordinates": [80.10 + (i * 0.001), 6.56]},
            }
            for i in range(48)
        ]
        over_cap = client.post(
            f"/api/v1/workspace/batch/{batch_id}/plots",
            headers=headers_a,
            json={"plots_geojson": {"type": "FeatureCollection", "features": too_many}},
        )
        assert over_cap.status_code == 422

        # Create a disposable draft and delete it
        temp = client.post(
            "/api/v1/workspace/batches",
            headers=headers_a,
            json={"label": "Disposable Draft"},
        )
        assert temp.status_code == 201
        temp_id = temp.json()["batch_id"]
        deleted = client.delete(f"/api/v1/workspace/batch/{temp_id}", headers=headers_a)
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True
        assert client.get(f"/api/v1/workspace/batches/{temp_id}", headers=headers_a).status_code == 404

        # Create clean group, approve it, then confirm rename/delete/append return 409 Conflict
        clean = client.post(
            "/api/v1/workspace/batches",
            headers=headers_a,
            json={"label": "Approved Lock Group", "hs_code": "4001", "net_mass_kg": 900.0},
        )
        clean_id = clean.json()["batch_id"]
        app_clean = client.post(
            f"/api/v1/workspace/batch/{clean_id}/plots",
            headers=headers_a,
            json=relay_payload,
        )
        assert app_clean.status_code == 202
        _poll_until_ready(client, clean_id, headers_a)
        sign_res = client.post(
            f"/api/v1/workspace/batch/{clean_id}/sign-off",
            headers=headers_a,
            json={
                "officer_name": "A. Officer",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
            },
        )
        assert sign_res.status_code == 200

        # TRACES export must not contain farmer personal names
        traces = client.get(f"/api/v1/workspace/batch/{clean_id}/export/traces", headers=headers_a)
        assert traces.status_code == 200
        assert "Kumara Perera" not in json.dumps(traces.json())

        assert (
            client.patch(
                f"/api/v1/workspace/batch/{clean_id}",
                headers=headers_a,
                json={"label": "Should Fail"},
            ).status_code
            == 409
        )
        assert client.delete(f"/api/v1/workspace/batch/{clean_id}", headers=headers_a).status_code == 409
        assert (
            client.post(
                f"/api/v1/workspace/batch/{clean_id}/plots",
                headers=headers_a,
                json=relay_payload,
            ).status_code
            == 409
        )


def test_duplicate_approved_batch_ledger_refresh_and_multipolygon_reserves() -> None:
    repo = InMemoryFirestoreRepository()
    sat = _TrackingSatelliteProvider()
    settings = _make_settings()
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=sat,
        ai_gateway=AIGateway(settings, repo),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    headers_a = {"Authorization": "Bearer test-uid:tenant_dup_a"}

    with TestClient(app) as client:
        # Start with empty annual ledger
        initial_ledger = client.get("/api/v1/workspace/ledger", headers=headers_a)
        assert initial_ledger.status_code == 200
        assert initial_ledger.json()["entries"] == []

        # Create draft with MultiPolygon + Point, resolve replanting, sign off
        created = client.post(
            "/api/v1/workspace/batches",
            headers=headers_a,
            json={"label": "Kalutara Shipment Q4", "hs_code": "4001", "net_mass_kg": 1000.0},
        )
        assert created.status_code == 201
        bid = created.json()["batch_id"]

        multi_geom = {
            "type": "MultiPolygon",
            "coordinates": [
                [
                    [
                        [80.120, 6.580],
                        [80.121, 6.580],
                        [80.121, 6.581],
                        [80.120, 6.581],
                        [80.120, 6.580],
                    ]
                ]
            ],
        }
        repo.upsert_plot(
            "tenant_dup_a",
            bid,
            "plot-multi-1",
            {
                "plot_id": "plot-multi-1",
                "plot_index": 0,
                "plot_ref": "KL-MP-01",
                "area_ha": 1.25,
                "permit_code": "2018/1/RP/04/S/KL/0999",
                "verdict": "AMBER",
                "geometry": multi_geom,
                "removed_from_shipment": False,
            },
        )

        # Reserves endpoint handles MultiPolygon geometries without skipping
        reserves_res = client.get(f"/api/v1/workspace/batch/{bid}/reserves", headers=headers_a)
        assert reserves_res.status_code == 200
        assert reserves_res.json()["type"] == "FeatureCollection"

        # Sign off batch -> ledger updates immediately
        sign_res = client.post(
            f"/api/v1/workspace/batch/{bid}/sign-off",
            headers=headers_a,
            json={
                "officer_name": "K. Perera",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
                "plot_resolutions": [
                    {"plot_id": "plot-multi-1", "resolution": "CONFIRMED_REPLANTING"}
                ],
            },
        )
        assert sign_res.status_code == 200
        approved_payload = sign_res.json()
        assert approved_payload["status"] == "APPROVED"
        orig_hash = approved_payload["dossier_sha256"]

        ledger_after = client.get("/api/v1/workspace/ledger", headers=headers_a)
        assert ledger_after.status_code == 200
        entries = ledger_after.json()["entries"]
        assert len(entries) == 1
        assert entries[0]["total_approved_dry_kg"] == 1000.0

        # Duplicate the APPROVED batch -> creates editable READY draft, keeps source immutable
        dup_res = client.post(
            f"/api/v1/workspace/batch/{bid}/duplicate",
            headers=headers_a,
            json={},
        )
        assert dup_res.status_code == 201
        dup_data = dup_res.json()
        assert dup_data["batch_id"] != bid
        assert dup_data["status"] == "READY"
        assert dup_data["label"] == "Kalutara Shipment Q4 (Draft copy)"
        assert dup_data["signed_by_name"] is None
        assert dup_data["dossier_sha256"] is None
        assert len(dup_data["plots"]) == 1
        # Officer override must be cleared on duplicate so AMBER replanting requires fresh review
        assert dup_data["plots"][0]["officer_override"] is None
        assert dup_data["volume_check"]["prior_approved_dry_kg"] == 1000.0
        assert dup_data["volume_check"]["cumulative_dry_nr_kg"] == 2000.0

        # Original APPROVED batch remains immutable and untouched
        orig_after = client.get(f"/api/v1/workspace/batch/{bid}/status", headers=headers_a).json()
        assert orig_after["status"] == "APPROVED"
        assert orig_after["dossier_sha256"] == orig_hash
        assert orig_after["plots"][0]["officer_override"] == "CONFIRMED_REPLANTING"
