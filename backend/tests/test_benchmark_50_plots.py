"""Automated 50-plot Sri Lankan benchmark suite, system API, and PDPA/RAM tests (F-20)."""

from __future__ import annotations

import json
import types
from pathlib import Path
from typing import Any

import pytest
from app.core.config import Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.benchmark_suite import build_benchmark_gis_fallback, run_50_plot_benchmark
from app.domain.gis_index import GISIndex
from app.domain.pii import contains_unmasked_pii
from app.domain.rule_pack import load_rule_pack
from app.main import create_app
from app.services.ai_gateway import AIGateway
from app.services.satellite_gateway import SatelliteCheckResult, SatelliteProvider
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]
RULE_PACK_PATH = Path(__file__).resolve().parents[1] / "rule_packs" / "EUDR_SL_RUBBER_2026.json"
RULE_PACK = load_rule_pack(RULE_PACK_PATH)
REAL_DATA_DIR = REPO_ROOT / "backend" / "data"
KB_DB_PATH = REPO_ROOT / "backend" / "app" / "data" / "kb_fts.db"
HAS_REAL_GIS = (REAL_DATA_DIR / "hdx_adm" / "lka_admin4.geojson").is_file() and any(
    (REAL_DATA_DIR / "wdpa_lka").glob("*.zip")
)

_MINIMAL_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc```\x00\x00"
    b"\x00\x04\x00\x01\xf6\x178U\x00\x00\x00\x00IEND\xaeB`\x82"
)


class _StubSatelliteProvider(SatelliteProvider):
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
            geometry_hash=geometry_hash or "bench-stub",
            status="ok",
            cache_hit=True,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
        )


def _assert_scorecard_perfect(scorecard: Any, expected_mode: str) -> None:
    assert scorecard.gis_mode == expected_mode
    assert scorecard.total_cases == 50
    assert scorecard.passed_cases == 50
    assert scorecard.failed_cases == 0
    assert scorecard.precision_pct == 100.0
    assert scorecard.recall_pct == 100.0
    assert scorecard.f1_pct == 100.0
    assert scorecard.exact_verdict_accuracy_pct == 100.0
    assert scorecard.math_error_rate_pct == 0.0
    assert scorecard.pii_leakage_rate_pct == 0.0
    assert scorecard.cross_tenant_isolation_pct == 100.0
    assert scorecard.gis_avg_latency_ms < 5.0

    counts = {c.key: (c.total, c.passed) for c in scorecard.categories}
    assert counts == {
        "clean_rubber": (20, 20),
        "wdpa_encroachment": (8, 8),
        "rp_replanting": (6, 6),
        "unverified_clearing": (4, 4),
        "anti_laundering_ledger": (6, 6),
        "geometry_privacy_traps": (6, 6),
    }


def test_50_plot_benchmark_suite_end_to_end_fallback_gis() -> None:
    scorecard, case_results = run_50_plot_benchmark(RULE_PACK, gis_index=None)
    assert len(case_results) == 50
    assert all(case.passed for case in case_results)
    _assert_scorecard_perfect(scorecard, "synthetic_fallback_strtree")


@pytest.mark.skipif(not HAS_REAL_GIS, reason="Local git-ignored HDX/WDPA datasets not present.")
def test_50_plot_benchmark_against_real_sri_lanka_hdx_and_wdpa() -> None:
    gis_index = GISIndex.from_data_dir(REAL_DATA_DIR)
    scorecard, case_results = run_50_plot_benchmark(RULE_PACK, gis_index=gis_index)
    assert len(case_results) == 50
    assert all(case.passed for case in case_results)
    assert scorecard.hdx_polygon_count >= 14000
    assert scorecard.wdpa_polygon_count >= 650
    _assert_scorecard_perfect(scorecard, "real_hdx_wdpa_strtree")


def test_synthetic_wrinkled_deed_ram_only_intake_and_arp_math(tmp_path: Path) -> None:
    repo = InMemoryFirestoreRepository()
    settings = Settings(
        _env_file=None,
        environment="test",
        auth_mode="test",
        gemini_api_key="test-key",
        gemini_vision_model="gemini-test-vision",
    )
    payload_json = json.dumps(
        {
            "detected_language": "si",
            "legality_tier": 1,
            "fields": {
                "acres": {"value": 1, "confidence": 0.94},
                "roods": {"value": 2, "confidence": 0.91},
                "perches": {"value": 20, "confidence": 0.89},
                "district": {"value": "Kalutara", "confidence": 0.96},
                "gn_division": {"value": "Kotigamgoda", "confidence": 0.72},
                "owner_name": {"value": "K. Perera (NIC 851234567V)", "confidence": 0.88},
                "permit_number": {"value": "2018/1/RP/02/S/KL/101", "confidence": 0.93},
                "owner_nic_masked": {"value": "851234567V", "confidence": 0.95},
                "phone_masked": {"value": "0771234567", "confidence": 0.92},
            },
        }
    )
    fake_genai = types.SimpleNamespace(
        models=types.SimpleNamespace(
            generate_content=lambda *, model, contents, config: types.SimpleNamespace(text=payload_json)
        )
    )
    ai_gateway = AIGateway(settings, repo, genai_client=fake_genai)
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=build_benchmark_gis_fallback(),
        satellite_provider=_StubSatelliteProvider(),
        ai_gateway=ai_gateway,
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )

    before_tmp = set(tmp_path.iterdir())
    with TestClient(app) as client:
        resp = client.post(
            "/api/v1/plot/intake-document",
            data={"language": "si", "legality_tier_hint": "1"},
            files={"file": ("wrinkled_deed.png", _MINIMAL_PNG, "image/png")},
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["degraded"] is False
    assert body["deed_arp_formatted"] == "1A 2R 20P"
    assert body["deed_area_ha"] == pytest.approx(0.657614, abs=1e-6)
    assert "gn_division" in body["low_confidence_fields"]
    assert body["gn_centroid"]["district"] == "Kalutara"
    assert not contains_unmasked_pii(json.dumps(body))
    assert "85*****67V" in body["fields"]["owner_nic_masked"]["value"]
    assert "07******67" in body["fields"]["phone_masked"]["value"]
    assert set(tmp_path.iterdir()) == before_tmp


def test_system_benchmark_endpoint_and_api_cross_tenant_isolation() -> None:
    repo = InMemoryFirestoreRepository()
    settings = Settings(
        _env_file=None,
        environment="test",
        auth_mode="test",
        gemini_billed_tier=True,
    )
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=build_benchmark_gis_fallback(),
        satellite_provider=_StubSatelliteProvider(),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )

    with TestClient(app) as client:
        resp = client.get("/api/v1/system/benchmark")
        assert resp.status_code == 200
        data = resp.json()
        assert data["scorecard"]["total_cases"] == 50
        assert data["scorecard"]["passed_cases"] == 50
        assert data["scorecard"]["precision_pct"] == 100.0
        assert data["scorecard"]["recall_pct"] == 100.0
        assert data["scorecard"]["math_error_rate_pct"] == 0.0
        assert data["scorecard"]["pii_leakage_rate_pct"] == 0.0
        assert data["scorecard"]["cross_tenant_isolation_pct"] == 100.0
        assert data["rule_pack"]["rule_pack_id"] == "EUDR_SL_RUBBER_2026"
        assert data["rule_pack"]["verdict_cases_count"] == 8
        assert "PDPA" in data["privacy_notice"]["statute"]
        assert "2022" in data["privacy_notice"]["statute"]
        assert data["privacy_notice"]["billed_api_zero_training"] is True
        assert [r["phase"] for r in data["roadmap"]] == ["Phase 1", "Phase 2", "Phase 3"]
        assert data["roadmap"][0]["status"] == "Active"
        assert data["roadmap"][1]["status"] == "Planned"

        # Verify Tenant B cannot access Tenant A's batch endpoints
        repo.ensure_workspace("tenant_a", org_name="Tenant A")
        created = repo.create_batch(
            "tenant_a",
            {"idempotency_key": "iso-api-1", "label": "Tenant A Private", "status": "READY"},
        )
        bid = created["batch_id"]
        b_status = client.get(
            f"/api/v1/workspace/batch/{bid}/status",
            headers={"Authorization": "Bearer test-uid:tenant_b"},
        )
        assert b_status.status_code == 404

    # Verify unbilled API flag surfaces calm non-billed notice
    dev_settings = Settings(
        _env_file=None,
        environment="test",
        auth_mode="test",
        gemini_billed_tier=False,
    )
    dev_app = create_app(
        settings=dev_settings,
        repo=InMemoryFirestoreRepository(),
        gis_index=build_benchmark_gis_fallback(),
        satellite_provider=_StubSatelliteProvider(),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    with TestClient(dev_app) as dev_client:
        dev_resp = dev_client.get("/api/v1/system/benchmark")
        assert dev_resp.status_code == 200
        assert dev_resp.json()["privacy_notice"]["billed_api_zero_training"] is False
