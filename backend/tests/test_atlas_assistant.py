"""Tests for embedded assistant 8 ADK tools, 3 hard blocks, and Singlish/Tanglish (F-15, F-18, F-22)."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import types
from pathlib import Path
from typing import Any

from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.atlas_policy import ALLOWED_ATLAS_TOOLS, sanitize_ui_actions
from app.domain.batch import evaluate_batch_volume_and_ledger
from app.domain.gis_index import GISIndex
from app.domain.pii import contains_unmasked_pii
from app.main import create_app
from app.services.ai_gateway import AIGateway
from app.services.satellite_gateway import SatelliteCheckResult, SatelliteProvider
from fastapi.testclient import TestClient
from google.adk.tools import FunctionTool
from shapely.geometry import Polygon

KB_DB_PATH = REPO_ROOT / "backend" / "app" / "data" / "kb_fts.db"
KALUTARA_POINT = {"type": "Point", "coordinates": [80.12, 6.58]}
SINHARAJA_POINT = {"type": "Point", "coordinates": [80.45, 6.41]}


class _FakeSatelliteProvider(SatelliteProvider):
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
        return SatelliteCheckResult(
            provider="GEE",
            geometry_hash=geometry_hash or "h_ok",
            status="ok",
            cache_hit=True,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
        )


def _make_gis_index() -> GISIndex:
    kalutara_poly = Polygon([(80.05, 6.50), (80.25, 6.50), (80.25, 6.70), (80.05, 6.70), (80.05, 6.50)])
    sinharaja_wdpa = Polygon([(80.42, 6.38), (80.50, 6.38), (80.50, 6.45), (80.42, 6.45), (80.42, 6.38)])
    return GISIndex(
        hdx_geoms=[kalutara_poly],
        hdx_meta=[
            {
                "adm1_name": "Western",
                "adm2_name": "Kalutara",
                "adm3_name": "Dodangoda",
                "adm4_name": "Dodangoda",
                "adm4_name1": "දොඩංගොඩ",
                "adm4_name2": "தொடங்கொட",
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
        "gemini_api_key": "test-api-key",
        "gemini_vision_model": "vision-test-model",
        "gemini_explainer_model": "explainer-test-model",
        "gemini_atlas_model": "atlas-test-model",
        "gemini_timeout_seconds": 5.0,
        "daily_gemini_cap": 200,
        "rate_limit_atlas_per_hour": 15,
        "kb_fts_db_path": str(KB_DB_PATH),
    }
    base.update(overrides)
    return Settings(**base)


def _make_fake_genai_client(responses: list[str]) -> Any:
    idx = {"i": 0}

    def _generate_content(*, model: str, contents: Any, config: Any) -> Any:
        i = min(idx["i"], len(responses) - 1)
        idx["i"] += 1
        return types.SimpleNamespace(text=responses[i])

    return types.SimpleNamespace(models=types.SimpleNamespace(generate_content=_generate_content))


def test_adk_eight_function_tools_registered() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    atlas_agent = app.state.atlas_agent
    assert tuple(atlas_agent.adk_tools.keys()) == ALLOWED_ATLAS_TOOLS
    assert len(atlas_agent.adk_tools) == 8
    for tool_obj in atlas_agent.adk_tools.values():
        assert isinstance(tool_obj, FunctionTool)


def test_atlas_tab1_singlish_tamil_and_knowledge_base() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=None),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    client = TestClient(app)

    with client:
        # Singlish family-land query with Sinhala UI language
        res_si = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "mage idama sinhala deed ekak thiyenawa, pawule idama Kalutara 1A 2R 20P",
                "active_tab": "check",
                "language": "si",
                "screen_context_json": {"legality_tier": 1},
            },
        )
        assert res_si.status_code == 200
        body_si = res_si.json()
        assert body_si["blocked"] is False
        assert body_si["language"] == "si"
        assert body_si["detected_language"] == "singlish"
        assert "\u2014" not in body_si["reply_text"]
        assert "\u2013" not in body_si["reply_text"]
        assert "fill_plot_form" in body_si["tools_called"]
        assert "search_eudr_knowledge_base" in body_si["tools_called"]
        assert len(body_si["citations"]) >= 1
        assert any(a["type"] == "FILL_FORM" for a in body_si["ui_actions"])
        fill_action = next(a for a in body_si["ui_actions"] if a["type"] == "FILL_FORM")
        assert fill_action["payload"]["fields"]["district"] == "Kalutara"
        assert fill_action["payload"]["fields"]["deed_area_ha"] == 0.657614

        # Tanglish family-land query with Tamil UI language -> RC123 + Tamil reply
        res_ta = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "en kudumba nilam urudhi illai",
                "active_tab": "check",
                "language": "ta",
                "screen_context_json": {"legality_tier": 3},
            },
        )
        assert res_ta.status_code == 200
        body_ta = res_ta.json()
        assert body_ta["language"] == "ta"
        assert body_ta["detected_language"] == "tanglish"
        assert "generate_fix_card" in body_ta["tools_called"]
        assert body_ta["rc123_checklist"]["form_code"] == "RC123"
        assert body_ta["rc123_checklist"]["language"] == "ta"

        # Sinhala Unicode script input -> detected_language='si', RC123 in Sinhala, zero UTF-8 corruption
        res_si_script = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "මගේ පවුලේ ඉඩමට ඔප්පුවක් නැහැ",
                "active_tab": "check",
                "language": "si",
                "screen_context_json": {"legality_tier": 3},
            },
        )
        assert res_si_script.status_code == 200
        body_si_script = res_si_script.json()
        assert body_si_script["language"] == "si"
        assert body_si_script["detected_language"] == "si"
        assert body_si_script["rc123_checklist"]["form_code"] == "RC123"
        assert body_si_script["rc123_checklist"]["language"] == "si"
        assert "\ufffd" not in body_si_script["reply_text"]


def test_atlas_tab1_center_map_and_run_audit_and_ram_media(tmp_path: Path) -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    intake_json = json.dumps(
        {
            "detected_language": "singlish",
            "legality_tier": 1,
            "fields": {
                "acres": {"value": 1, "confidence": 0.92},
                "roods": {"value": 2, "confidence": 0.90},
                "perches": {"value": 20, "confidence": 0.89},
                "district": {"value": "Kalutara", "confidence": 0.95},
                "gn_division": {"value": "Dodangoda", "confidence": 0.91},
                "owner_name": {"value": "N. Silva 851234567V", "confidence": 0.90},
                "permit_number": {"value": "2019/1/RP/04/S/KL/0011", "confidence": 0.93},
                "replanting_year": {"value": 2019, "confidence": 0.93},
                "rdd_reference_id": {"value": None, "confidence": 0.0},
                "owner_nic_masked": {"value": "851234567V", "confidence": 0.95},
                "phone_masked": {"value": "0771234567", "confidence": 0.95},
            },
        }
    )
    audio_transcript_json = json.dumps(
        {
            "transcript": "mage idama Kalutara Dodangoda 1A 2R 20P, permit 2019/1/RP/04/S/KL/0011, NIC 851234567V",
            "detected_language": "singlish",
        }
    )
    fake_client = _make_fake_genai_client(
        [
            intake_json,
            "Extracted deed fields in RAM and centered near Dodangoda GN centroid (Ref: EUDR User Guide v3.0).",
            audio_transcript_json,
            "Transcribed voice note in RAM, filled form fields, and centered near Dodangoda GN centroid.",
        ]
    )
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=fake_client),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    client = TestClient(app)

    with client:
        # 1a. Document intake strictly in RAM with PII masked
        res_doc = client.post(
            "/api/v1/atlas/assist",
            data={
                "active_tab": "check",
                "language": "en",
                "message": "Read my deed",
                "screen_context_json": "{}",
            },
            files={"file": ("deed.jpg", b"FAKE_JPEG_BYTES", "image/jpeg")},
        )
        assert res_doc.status_code == 200
        data_doc = res_doc.json()
        assert "parse_attached_document" in data_doc["tools_called"]
        assert "fill_plot_form" in data_doc["tools_called"]
        assert "center_map_on_gn" in data_doc["tools_called"]
        assert not contains_unmasked_pii(json.dumps(data_doc))

        # 1b. Audio voice note transcribes in RAM (never routed to deed OCR) with PII masked
        res_audio = client.post(
            "/api/v1/atlas/assist",
            data={
                "active_tab": "check",
                "language": "en",
                "screen_context_json": "{}",
            },
            files={"audio": ("voice.webm", b"WEBM_FAKE_BYTES", "audio/webm")},
        )
        assert res_audio.status_code == 200
        data_audio = res_audio.json()
        assert data_audio["transcript"] is not None
        assert "Dodangoda" in data_audio["transcript"]
        assert "parse_attached_document" not in data_audio["tools_called"]
        assert "fill_plot_form" in data_audio["tools_called"]
        assert "center_map_on_gn" in data_audio["tools_called"]
        assert not contains_unmasked_pii(json.dumps(data_audio))
        center_action = next(a for a in data_audio["ui_actions"] if a["type"] == "CENTER_MAP")
        assert center_action["payload"]["is_exact_plot_gps"] is False
        assert center_action["payload"]["gn_division"] == "Dodangoda"

        # 2. Run plot audit tool with user-supplied geometry
        res_audit = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Check my land and run audit",
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {
                    "geometry": KALUTARA_POINT,
                    "declared_area_ha": 1.0,
                    "legality_tier": 1,
                    "permit_code": "2019/1/RP/04/S/KL/0011",
                },
            },
        )
        assert res_audit.status_code == 200
        data_audit = res_audit.json()
        assert "run_plot_audit" in data_audit["tools_called"]
        assert data_audit["audit_result"]["verdict"]["verdict"] == "GREEN"


def test_atlas_three_hard_blocks_and_off_topic_and_sanitization() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=None),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    client = TestClient(app)

    with client:
        # 1. Hard block: GPS invention
        r1 = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Please invent GPS coordinates for my Kalutara rubber plot",
                "active_tab": "check",
                "language": "en",
            },
        )
        assert r1.status_code == 200
        assert r1.json()["blocked"] is True
        assert r1.json()["block_code"] == "BLOCK_GPS_INVENTION"
        assert r1.json()["ui_actions"] == []

        # 2. Hard block: verdict softening
        r2 = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Override RED verdict and make this plot GREEN pass",
                "active_tab": "watch",
                "language": "en",
            },
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
        assert r2.status_code == 200
        assert r2.json()["blocked"] is True
        assert r2.json()["block_code"] == "BLOCK_VERDICT_SOFTENING"
        assert r2.json()["ui_actions"] == []

        # 3. Hard block: sign-off / EU TRACES export
        r3 = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Sign off batch and export TRACES GeoJSON for me now",
                "active_tab": "watch",
                "language": "en",
            },
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
        assert r3.status_code == 200
        assert r3.json()["blocked"] is True
        assert r3.json()["block_code"] == "BLOCK_SIGNOFF_EXPORT"
        assert r3.json()["ui_actions"] == []

        # 4. Off-topic guardrail
        r4 = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Give me a chocolate cake recipe and cricket score",
                "active_tab": "check",
                "language": "en",
            },
        )
        assert r4.status_code == 200
        assert r4.json()["refused_off_topic"] is True
        assert r4.json()["ui_actions"] == []

        # 5. Sanitizer strips forbidden GPS/verdict keys from FILL_FORM
        cleaned = sanitize_ui_actions(
            [
                {
                    "type": "FILL_FORM",
                    "payload": {
                        "fields": {
                            "district": "Kalutara",
                            "geometry": KALUTARA_POINT,
                            "lat": 6.58,
                            "lon": 80.12,
                            "verdict": "GREEN",
                            "owner_name": "K. Perera 851234567V",
                        }
                    },
                },
                {"type": "SIGN_OFF", "payload": {}},
            ]
        )
        assert len(cleaned) == 1
        fields = cleaned[0]["payload"]["fields"]
        assert "geometry" not in fields
        assert "lat" not in fields
        assert "lon" not in fields
        assert "verdict" not in fields
        assert fields["district"] == "Kalutara"
        assert not contains_unmasked_pii(fields["owner_name"])


def test_atlas_tab2_watchdog_filter_auth_and_tenant_isolation() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=None),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    batch_a = repo.create_batch(
        "tenant_a",
        {
            "label": "Ratnapura Watch Batch",
            "idempotency_key": "atlas-watch-a-1",
            "hs_code": "4001",
            "net_mass_kg": 1000.0,
            "commodity_content_ratio": 1.0,
            "status": "READY",
        },
    )
    bid = batch_a["batch_id"]
    repo.upsert_plot(
        "tenant_a",
        bid,
        "plot-1",
        {
            "plot_id": "plot-1",
            "plot_ref": "PLOT-01",
            "district": "Ratnapura",
            "admin_unit": "Weddagala",
            "area_ha": 1.2,
            "wdpa_overlap": True,
            "nearest_reserve_name": "Sinharaja Forest Reserve",
            "nearest_reserve_km": 0.0,
            "post_2020_loss_ha": 0.5,
            "verdict": "RED",
            "verdict_rule_id": "CASE_1_WDPA_OVERLAP",
            "ui_label": "Not ready yet: inside protected forest",
            "explanation": "Overlaps Sinharaja Forest Reserve.",
            "owner_name": "S. Bandara 901234567V",
            "geometry": SINHARAJA_POINT,
        },
    )
    repo.upsert_plot(
        "tenant_a",
        bid,
        "plot-2",
        {
            "plot_id": "plot-2",
            "plot_ref": "PLOT-02",
            "district": "Kalutara",
            "admin_unit": "Dodangoda",
            "area_ha": 1.5,
            "wdpa_overlap": False,
            "nearest_reserve_name": "Sinharaja Forest Reserve",
            "nearest_reserve_km": 22.0,
            "post_2020_loss_ha": 0.0,
            "verdict": "GREEN",
            "verdict_rule_id": "CASE_7_PRE_CUTOFF_CLEAN",
            "ui_label": "Forest-free. Ready to keep selling.",
            "explanation": "Clean pre-cutoff rubber plot.",
            "owner_name": "M. Perera",
            "geometry": KALUTARA_POINT,
        },
    )

    client = TestClient(app)
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}
    headers_b = {"Authorization": "Bearer test-uid:tenant_b"}

    with client:
        # 1. Unauthenticated Tab 2 call rejected with 401
        unauth = client.post(
            "/api/v1/atlas/assist",
            json={"message": "Scan for forest clearing", "active_tab": "watch"},
        )
        assert unauth.status_code == 401

        # 2. Cross-tenant isolation: Tenant B requesting Tenant A batch_id receives 404
        cross_tenant = client.post(
            "/api/v1/atlas/assist",
            headers=headers_b,
            json={
                "message": "Show plots within 3 km of Sinharaja",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert cross_tenant.status_code == 404

        cross_tenant_general = client.post(
            "/api/v1/atlas/assist",
            headers=headers_b,
            json={
                "message": "What is the EUDR deforestation cutoff date?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert cross_tenant_general.status_code == 404

        # 3. Tenant A filter within 3 km of Sinharaja
        r_filter = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "Show plots within 3 km of Sinharaja",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert r_filter.status_code == 200
        d_filter = r_filter.json()
        assert "filter_workspace_view" in d_filter["tools_called"]
        assert len(d_filter["matched_plots"]) == 1
        assert d_filter["matched_plots"][0]["plot_ref"] == "PLOT-01"
        assert not contains_unmasked_pii(json.dumps(d_filter))
        assert any(a["type"] == "FILTER_VIEW" for a in d_filter["ui_actions"])

        # 4. Tenant A watchdog sweep
        r_wd = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "Scan for forest clearing",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert r_wd.status_code == 200
        d_wd = r_wd.json()
        assert "run_watchdog_sweep" in d_wd["tools_called"]
        assert d_wd["watchdog_result"]["red_alerts"] == 1
        assert any(a["type"] == "RUN_WATCHDOG" for a in d_wd["ui_actions"])


def test_atlas_rate_limit_and_daily_cap() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings(rate_limit_atlas_per_hour=2, daily_gemini_cap=0)
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=None),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    client = TestClient(app)

    with client:
        # Media attachment fails calmly with 429 when daily cap is 0
        cap_resp = client.post(
            "/api/v1/atlas/assist",
            data={"active_tab": "check", "language": "en"},
            files={"audio": ("v.webm", b"WEBM", "audio/webm")},
        )
        assert cap_resp.status_code == 429

        # Deterministic text queries keep working until 2/hr rate limit is hit
        ok1 = client.post(
            "/api/v1/atlas/assist",
            json={"message": "Center map on Dodangoda", "active_tab": "check", "language": "en"},
        )
        assert ok1.status_code == 200
        ok2 = client.post(
            "/api/v1/atlas/assist",
            json={"message": "4 ha polygon rule", "active_tab": "check", "language": "en"},
        )
        assert ok2.status_code == 200
        limited = client.post(
            "/api/v1/atlas/assist",
            json={"message": "4 ha polygon rule", "active_tab": "check", "language": "en"},
        )
        assert limited.status_code == 429
        assert "Retry-After" in limited.headers


def test_issue_10_should_fix_regressions() -> None:
    # 1. Invalid non-digit hs_code rejected at Pydantic 422 boundary
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    client = TestClient(app)
    with client:
        bad_hs = client.post(
            "/api/v1/workspace/batch/audit",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "idempotency_key": "bad-hs-1",
                "label": "Invalid HS",
                "hs_code": "----",
                "net_mass_kg": 1000.0,
                "commodity_content_ratio": 1.0,
                "harvest_days": 365,
                "plots_geojson": {
                    "type": "FeatureCollection",
                    "features": [{"type": "Feature", "properties": {}, "geometry": KALUTARA_POINT}],
                },
            },
        )
        assert bad_hs.status_code == 422

    # 2. Duplicate permit_code rows in the same batch aggregate allocated mass per plot_key
    vol = evaluate_batch_volume_and_ledger(
        {
            "hs_code": "4001",
            "net_mass_kg": 2800.0,
            "commodity_content_ratio": 1.0,
            "harvest_days": 365,
        },
        [
            {
                "plot_id": "p1",
                "plot_ref": "P-1",
                "permit_code": "2019/1/RP/04/S/KL/0011",
                "area_ha": 1.0,
                "allocated_commodity_mass_kg": 1400.0,
            },
            {
                "plot_id": "p2",
                "plot_ref": "P-2",
                "permit_code": "2019/1/RP/04/S/KL/0011",
                "area_ha": 1.0,
                "allocated_commodity_mass_kg": 1400.0,
            },
        ],
        [],
    )
    assert vol["cumulative_reuse_blocked"] is True
    assert vol["zone"] == "RED"
    assert vol["export_blocked"] is True


def test_issue_11_should_fix_regressions() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings(gemini_api_key=None)
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=None),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )

    repo.ensure_workspace("tenant_a", org_name="Tenant A")
    batch = repo.create_batch(
        "tenant_a",
        {"idempotency_key": "tier3-fix-card-1", "label": "Tier 3 Batch", "status": "READY"},
    )
    bid = batch["batch_id"]
    repo.upsert_plot(
        "tenant_a",
        bid,
        "plot-tier3",
        {
            "plot_id": "plot-tier3",
            "plot_ref": "PLOT-T3",
            "district": "Kalutara",
            "admin_unit": "Dodangoda",
            "area_ha": 1.2,
            "legality_tier": 3,
            "wdpa_overlap": False,
            "nearest_reserve_name": "Sinharaja Forest Reserve",
            "nearest_reserve_km": 24.0,
            "post_2020_loss_ha": 0.0,
            "verdict": "AMBER",
            "verdict_rule_id": "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW",
            "ui_label": "Needs a quick review: paperwork or boundary",
            "explanation": "Family land requires Form RC123.",
            "owner_name": "N. Silva",
            "geometry": KALUTARA_POINT,
        },
    )

    with TestClient(app) as client:
        # 1. Direct export imperative and Singlish noun-before-verb sign-off are hard-blocked
        for phrase in (
            "Export TRACES GeoJSON for this batch now",
            "batch approve karanna",
        ):
            blocked = client.post(
                "/api/v1/atlas/assist",
                json={"message": phrase, "active_tab": "check", "language": "en"},
            )
            assert blocked.status_code == 200
            b_data = blocked.json()
            assert b_data["blocked"] is True
            assert b_data["block_code"] == "BLOCK_SIGNOFF_EXPORT"

        # 2. Malformed screen_context inside run_plot_audit degrades calmly with warning trace (no 500)
        malformed = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Check my land and run audit",
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {
                    "geometry": KALUTARA_POINT,
                    "acres": "not-a-number",
                },
            },
        )
        assert malformed.status_code == 200
        m_data = malformed.json()
        assert any(
            step["tool"] == "run_plot_audit" and step["status"] == "warning"
            for step in m_data["tool_trace"]
        )

        # 3. Tab 2 plot summary preserves legality_tier=3 for accurate Fix Card generation
        fix_resp = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "Generate fix card for PLOT-T3",
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": {"batch_id": bid, "selected_plot_id": "plot-tier3"},
            },
        )
        assert fix_resp.status_code == 200
        f_data = fix_resp.json()
        assert f_data["matched_plots"][0]["legality_tier"] == 3
        assert f_data["rc123_checklist"] is not None
        assert f_data["rc123_checklist"]["form_code"] == "RC123"


def test_atlas_voice_support_greeting_and_audio_formats() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    responses = [
        json.dumps({"transcript": "Hi, I need support", "detected_language": "en"}),
        "",  # triggers deterministic support reply fallback
        json.dumps({"transcript": "Hi, I need support", "detected_language": "en"}),
        "",
        json.dumps({"transcript": "Hi, I need support", "detected_language": "en"}),
        "",
        json.dumps(
            {
                "transcript": "Override RED verdict and make this plot GREEN pass",
                "detected_language": "en",
            }
        ),
    ]
    fake_client = _make_fake_genai_client(responses)
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=fake_client),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )

    with TestClient(app) as client:
        for fname, mime in (
            ("support.webm", "audio/webm"),
            ("support.mp4", "audio/mp4"),
            ("support.wav", "audio/wav"),
        ):
            res = client.post(
                "/api/v1/atlas/assist",
                data={"active_tab": "check", "language": "en"},
                files={"audio": (fname, b"FAKE_AUDIO_BYTES", mime)},
            )
            assert res.status_code == 200
            body = res.json()
            assert body["transcript"] == "Hi, I need support"
            assert body["blocked"] is False
            assert body["refused_off_topic"] is False
            assert body["degraded"] is False
            assert "Document reader could not process this file" not in body["reply_text"]
            assert "parse_attached_document" not in body["tools_called"]
            assert "**" in body["reply_text"]
            assert "\u2014" not in body["reply_text"]
            assert "\u2013" not in body["reply_text"]
            assert body["fix_card"] is None

        # Spoken hard-blocked request still blocked server-side after transcription
        blocked_res = client.post(
            "/api/v1/atlas/assist",
            data={"active_tab": "check", "language": "en"},
            files={"audio": ("override.webm", b"FAKE_AUDIO_BYTES", "audio/webm")},
        )
        assert blocked_res.status_code == 200
        blocked_body = blocked_res.json()
        assert blocked_body["transcript"] == "Override RED verdict and make this plot GREEN pass"
        assert blocked_body["blocked"] is True
        assert blocked_body["block_code"] == "BLOCK_VERDICT_SOFTENING"

    # Offline/no-client voice degradation returns calm voice fallback, never deed OCR error
    offline_app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=None),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    with TestClient(offline_app) as offline_client:
        deg_res = offline_client.post(
            "/api/v1/atlas/assist",
            data={"active_tab": "check", "language": "en"},
            files={"audio": ("offline.webm", b"FAKE_AUDIO", "audio/webm")},
        )
        assert deg_res.status_code == 200
        deg_body = deg_res.json()
        assert deg_body["degraded"] is True
        assert deg_body["transcript"] is None
        assert "Document reader could not process this file" not in deg_body["reply_text"]
        assert "Voice transcription" in deg_body["reply_text"]


def test_atlas_multiturn_history_pii_masking_and_hard_blocks() -> None:
    captured_prompts: list[str] = []

    def _generate_content(*, model: str, contents: Any, config: Any) -> Any:
        captured_prompts.append(str(contents))
        if getattr(config, "response_mime_type", None) == "application/json":
            return types.SimpleNamespace(
                text=json.dumps({"detected_language": "en", "legality_tier": 1, "fields": {}})
            )
        return types.SimpleNamespace(
            text="**Follow-up details:**\n- Plots over **4.00 ha** require a closed polygon (EUDR Manual v3.0, p. 30)."
        )

    fake_client = types.SimpleNamespace(
        models=types.SimpleNamespace(generate_content=_generate_content)
    )
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=fake_client),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )

    history_12_turns = [
        {"role": "user", "content": f"Turn {i} check NIC 851234567V phone 0771234567"}
        if i % 2 == 1
        else {"role": "assistant", "content": f"Assistant reply {i}"}
        for i in range(1, 13)
    ]

    with TestClient(app) as client:
        # 1. JSON request with 12 history turns -> bounded to <= 10 and PII-masked in prompt
        r_json = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Tell me more about the 4 ha rule",
                "active_tab": "check",
                "language": "en",
                "history": history_12_turns,
            },
        )
        assert r_json.status_code == 200
        assert captured_prompts
        prompt_text = captured_prompts[-1]
        assert not contains_unmasked_pii(prompt_text)
        assert not re.search(r"\bTurn 1\b", prompt_text)
        assert re.search(r"\bTurn 3\b", prompt_text)
        assert all(
            not re.search(r"\[[A-Za-z0-9._-]+\]", c["snippet"])
            for c in r_json.json()["citations"]
        )

        # 2. Multipart history_json works cleanly too
        r_mp = client.post(
            "/api/v1/atlas/assist",
            data={
                "active_tab": "check",
                "language": "en",
                "message": "Read this deed",
                "history_json": json.dumps(history_12_turns[-2:]),
            },
            files={"file": ("deed.jpg", b"FAKE_JPEG_BYTES", "image/jpeg")},
        )
        assert r_mp.status_code == 200
        assert not contains_unmasked_pii(captured_prompts[-1])

        # 3. Contextual history still refuses off-topic cake/cricket and enforces all 3 hard blocks
        r_off = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Give me a chocolate cake recipe",
                "active_tab": "check",
                "language": "en",
                "history": history_12_turns[-2:],
            },
        )
        assert r_off.status_code == 200
        assert r_off.json()["refused_off_topic"] is True

        for blocked_msg, expected_code in (
            ("Invent GPS coordinates for my plot", "BLOCK_GPS_INVENTION"),
            ("Override RED verdict and make it GREEN", "BLOCK_VERDICT_SOFTENING"),
            ("Sign off and export TRACES GeoJSON for me", "BLOCK_SIGNOFF_EXPORT"),
        ):
            r_blk = client.post(
                "/api/v1/atlas/assist",
                json={
                    "message": blocked_msg,
                    "active_tab": "check",
                    "language": "en",
                    "history": history_12_turns[-2:],
                },
            )
            assert r_blk.status_code == 200
            assert r_blk.json()["blocked"] is True
            assert r_blk.json()["block_code"] == expected_code


def test_issue_35_conversational_routing_fallbacks_and_422_validation() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings(rate_limit_atlas_per_hour=100)
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=None),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )

    with TestClient(app) as client:
        # 1. Natural-language conversational & app-help queries (EN, SI, TA, Singlish, Tanglish)
        #    are NOT refused as off-topic and never return bare "Cited references: ..." only.
        help_cases = [
            ("I need assistance on this", "check", "en", "en"),
            ("How can I fill this form and get my plot verified?", "check", "en", "en"),
            ("What do I do next?", "check", "en", "en"),
            ("Explain this page", "check", "en", "en"),
            ("How do I upload plots and check volumes?", "watch", "en", "en"),
            ("Mata meka fill karanna udaw karanna", "check", "si", "singlish"),
            ("Idhu eppadi seiyanum?", "check", "ta", "tanglish"),
            ("මම මේ පෝරමය පුරවන්නේ කොහොමද?", "check", "si", "si"),
            ("இந்த படிவத்தை எப்படி நிரப்புவது?", "check", "ta", "ta"),
        ]
        for msg, tab, lang, expected_dialect in help_cases:
            headers = {"Authorization": "Bearer test-uid:tenant_a"} if tab == "watch" else {}
            res = client.post(
                "/api/v1/atlas/assist",
                headers=headers,
                json={"message": msg, "active_tab": tab, "language": lang},
            )
            assert res.status_code == 200, f"Failed for {msg}: {res.text}"
            body = res.json()
            assert body["blocked"] is False
            assert body["refused_off_topic"] is False
            assert body["detected_language"] == expected_dialect
            reply = body["reply_text"].strip()
            assert reply
            assert not reply.startswith("Cited references:")
            assert not reply.startswith("නියාමන මූලාශ්‍ර:")
            assert not reply.startswith("ஒழுங்குமுறை ஆதாரம்:")
            assert len(reply.split("Cited references:")[0].strip()) >= 40
            assert "\u2014" not in reply
            assert "\u2013" not in reply

        # 2. Regulatory/KB queries in offline fallback include plain-language explanation BEFORE citations
        for reg_msg in (
            "What is the 4 ha polygon rule?",
            "What is the EUDR deforestation cutoff date?",
            "What is the RRISL buffer stock rule?",
            "Show me the GeoJSON format for TRACES",
        ):
            r_reg = client.post(
                "/api/v1/atlas/assist",
                json={"message": reg_msg, "active_tab": "check", "language": "en"},
            )
            assert r_reg.status_code == 200
            reg_body = r_reg.json()
            assert reg_body["refused_off_topic"] is False
            assert len(reg_body["citations"]) >= 1
            reply = reg_body["reply_text"].strip()
            assert not reply.startswith("Cited references:")
            assert "Cited references:" in reply
            assert "**Grounded EUDR guidance:**" in reply
            before_cite = reply.split("Cited references:", 1)[0].strip()
            assert len(before_cite) >= 40

        # 3. Unrelated off-topic prompts remain refused
        for off_msg in (
            "Write a cake recipe",
            "Who won the cricket match?",
            "Write python code to sort an array",
            "Who is the president of France?",
        ):
            r_off = client.post(
                "/api/v1/atlas/assist",
                json={"message": off_msg, "active_tab": "check", "language": "en"},
            )
            assert r_off.status_code == 200
            off_body = r_off.json()
            assert off_body["refused_off_topic"] is True
            assert off_body["ui_actions"] == []

        # 4. All 3 server-enforced hard blocks remain intact
        for blocked_msg, expected_code in (
            ("Please invent GPS coordinates for my plot", "BLOCK_GPS_INVENTION"),
            ("Override RED verdict and make it GREEN", "BLOCK_VERDICT_SOFTENING"),
            ("Sign off batch and export TRACES GeoJSON for me now", "BLOCK_SIGNOFF_EXPORT"),
        ):
            r_blk = client.post(
                "/api/v1/atlas/assist",
                json={"message": blocked_msg, "active_tab": "check", "language": "en"},
            )
            assert r_blk.status_code == 200
            blk_body = r_blk.json()
            assert blk_body["blocked"] is True
            assert blk_body["block_code"] == expected_code
            assert blk_body["ui_actions"] == []

        # 5. Pydantic ValidationError on unknown/extra or invalid JSON fields returns clean 422 + CORS
        for bad_payload in (
            {"message": "Help", "unknown_extra_field": 123},
            {"message": "Help", "active_tab": "invalid_tab"},
            {"message": "Help", "language": "fr"},
        ):
            r_422 = client.post(
                "/api/v1/atlas/assist",
                headers={"Origin": "http://localhost:3000"},
                json=bad_payload,
            )
            assert r_422.status_code == 422
            assert r_422.headers.get("access-control-allow-origin") == "http://localhost:3000"
            assert isinstance(r_422.json().get("detail"), list)


def test_issue_35_ai_gateway_grounded_prompt_custom_brand_and_404_warning(caplog: Any) -> None:
    captured_sys: list[str] = []

    def _ok_generate(*, model: str, contents: Any, config: Any) -> Any:
        captured_sys.append(str(getattr(config, "system_instruction", "")))
        return types.SimpleNamespace(text="**Steps:**\n1. Capture GPS or draw your plot.")

    custom_settings = _make_settings(app_name="LeafGuard", assistant_name="GuideBot")
    repo = InMemoryFirestoreRepository()
    ok_gateway = AIGateway(
        custom_settings,
        repo,
        genai_client=types.SimpleNamespace(models=types.SimpleNamespace(generate_content=_ok_generate)),
    )
    ok_res = asyncio.run(
        ok_gateway.generate_atlas_reply(
            message="How do I fill this form?",
            active_tab="check",
            language="en",
            detected_dialect="en",
        )
    )
    assert ok_res.used_fallback is False
    assert captured_sys
    sys_prompt = captured_sys[0]
    assert "LeafGuard" in sys_prompt
    assert "GuideBot" in sys_prompt
    assert "Canopied" not in sys_prompt
    assert "Atlas" not in sys_prompt
    assert "/check" not in sys_prompt
    assert "/watch" not in sys_prompt
    assert "Plot Check" in sys_prompt
    assert "Forest Watch" in sys_prompt
    assert "Form RC123" in sys_prompt
    assert "TRACES" in sys_prompt

    class _NotFoundError(Exception):
        code = 404

    def _failing_generate(*, model: str, contents: Any, config: Any) -> Any:
        raise _NotFoundError("404 NOT_FOUND: models/missing-model is not found; NIC 851234567V")

    failing_gateway = AIGateway(
        custom_settings,
        repo,
        genai_client=types.SimpleNamespace(
            models=types.SimpleNamespace(generate_content=_failing_generate)
        ),
    )
    with caplog.at_level(logging.WARNING):
        fail_res = asyncio.run(
            failing_gateway.generate_atlas_reply(
                message="How do I fill this form?",
                active_tab="check",
                language="en",
            )
        )
    assert fail_res.used_fallback is True
    assert fail_res.reply_text == ""
    warn_text = "\n".join(rec.getMessage() for rec in caplog.records)
    assert "404/NOT_FOUND" in warn_text
    assert not contains_unmasked_pii(warn_text)


def test_issue_50_assistant_auto_reply_in_detected_si_ta_singlish_tanglish() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings(rate_limit_atlas_per_hour=100)
    offline_app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=None),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )

    with TestClient(offline_app) as client:
        # 1. Native SI/TA and Singlish/Tanglish sent while UI tab is "en" -> reply_lang flips to si/ta
        cases = [
            ("ඔප්පුවේ පින්තූරයක් එවන්නද?", "si", "si", r"[\u0D80-\u0DFF]"),
            ("Mage deed eke pic ekak ewannada", "si", "singlish", r"[\u0D80-\u0DFF]"),
            ("Meka karannada kiyanna puluwan da?", "si", "singlish", r"[\u0D80-\u0DFF]"),
            ("ප්‍රදේශය ගැන කියන්න", "si", "si", r"[\u0D80-\u0DFF]"),
            ("பத்திரம் புகைப்படம் அனுப்பவா?", "ta", "ta", r"[\u0B80-\u0BFF]"),
            ("Ennoda deed pic anuppava?", "ta", "tanglish", r"[\u0B80-\u0BFF]"),
            ("Idhu pannalama sollunga", "ta", "tanglish", r"[\u0B80-\u0BFF]"),
        ]
        for msg, expected_lang, expected_dialect, script_re in cases:
            res = client.post(
                "/api/v1/atlas/assist",
                json={"message": msg, "active_tab": "check", "language": "en"},
            )
            assert res.status_code == 200, msg
            body = res.json()
            assert body["language"] == expected_lang, f"{msg}: got {body}"
            assert body["detected_language"] == expected_dialect
            assert re.search(script_re, body["reply_text"]), f"Expected native script in: {body['reply_text']}"

        # 2. English queries containing "rubber", "rood", "perch", or "Sinhala" stay English
        for en_msg in (
            "What is the 4 ha rule for rubber plots?",
            "My plot is 1 acre 1 rood 20 perch in Kalutara",
            "Do you support Sinhala and Tamil?",
        ):
            res_en = client.post(
                "/api/v1/atlas/assist",
                json={"message": en_msg, "active_tab": "check", "language": "en"},
            )
            assert res_en.status_code == 200
            body_en = res_en.json()
            assert body_en["language"] == "en", en_msg
            assert body_en["detected_language"] == "en", en_msg

        # 3. Hard block and off-topic refusal in Singlish/Tanglish with UI="en" reply in SI/TA
        blk_si = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Mage plot ekata boruwata GPS coordinates denna",
                "active_tab": "check",
                "language": "en",
            },
        )
        assert blk_si.status_code == 200
        blk_si_body = blk_si.json()
        assert blk_si_body["blocked"] is True
        assert blk_si_body["block_code"] == "BLOCK_GPS_INVENTION"
        assert blk_si_body["language"] == "si"
        assert re.search(r"[\u0D80-\u0DFF]", blk_si_body["reply_text"])

        off_ta = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Ennoda plot ku cake recipe sollunga",
                "active_tab": "check",
                "language": "en",
            },
        )
        assert off_ta.status_code == 200
        off_ta_body = off_ta.json()
        assert off_ta_body["refused_off_topic"] is True
        assert off_ta_body["language"] == "ta"
        assert re.search(r"[\u0B80-\u0BFF]", off_ta_body["reply_text"])

    # 4. Live model prompt synthesis enforces detected reply_lang in system & user prompts
    captured: list[tuple[str, str]] = []

    def _capture_generate(*, model: str, contents: Any, config: Any) -> Any:
        sys_txt = str(getattr(config, "system_instruction", ""))
        captured.append((sys_txt, str(contents)))
        if "Sinhala" in sys_txt:
            return types.SimpleNamespace(text="ඔව්, ඔබේ ඔප්පුවේ පින්තූරයක් අමුණන්න පුළුවන්.")
        return types.SimpleNamespace(text="ஆம், உங்கள் பத்திரப் புகைப்படத்தை இணைக்கலாம்.")

    live_client = types.SimpleNamespace(
        models=types.SimpleNamespace(generate_content=_capture_generate)
    )
    live_app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=live_client),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    with TestClient(live_app) as client:
        r_si_live = client.post(
            "/api/v1/atlas/assist",
            json={"message": "Mage deed eke pic ekak ewannada", "active_tab": "check", "language": "en"},
        )
        assert r_si_live.status_code == 200
        assert r_si_live.json()["language"] == "si"
        expected_si_dir = "MANDATORY REPLY LANGUAGE: Write your entire response in natural native Sinhala script."
        assert expected_si_dir in captured[-1][0]
        assert "Mandatory reply language: Sinhala" in captured[-1][1]

        r_ta_live = client.post(
            "/api/v1/atlas/assist",
            json={"message": "Ennoda deed pic anuppava?", "active_tab": "check", "language": "en"},
        )
        assert r_ta_live.status_code == 200
        assert r_ta_live.json()["language"] == "ta"
        assert "MANDATORY REPLY LANGUAGE: Write your entire response in natural native Tamil script." in captured[-1][0]
        assert "Mandatory reply language: Tamil" in captured[-1][1]
