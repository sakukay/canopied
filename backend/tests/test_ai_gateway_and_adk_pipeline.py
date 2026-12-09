"""Tests for RAM-only AIGateway, 3-level ADK pipeline, SSE streaming, and endpoints (F-03, F-06, F-15, F-18)."""

from __future__ import annotations

import asyncio
import json
import logging
import tempfile
import time
import types
from pathlib import Path
from typing import Any

import pytest
from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.gis_index import GISIndex
from app.domain.pii import PIIRedactingLogFilter, contains_unmasked_pii
from app.domain.rule_pack import load_rule_pack
from app.main import create_app
from app.services.adk_pipeline import PlotAuditPipeline, PlotPipelineRequest
from app.services.ai_gateway import AIGateway, UnsupportedMediaTypeError
from app.services.satellite_gateway import SatelliteCheckResult, SatelliteProvider
from fastapi.testclient import TestClient
from shapely.geometry import Polygon

RULE_PACK = load_rule_pack(Path(__file__).resolve().parents[1] / "rule_packs" / "EUDR_SL_RUBBER_2026.json")
KB_DB_PATH = REPO_ROOT / "backend" / "app" / "data" / "kb_fts.db"

KALUTARA_POINT = {"type": "Point", "coordinates": [80.12, 6.58]}
SINHARAJA_POINT = {"type": "Point", "coordinates": [80.46, 6.41]}


class _FakeSatelliteProvider(SatelliteProvider):
    def __init__(self, result_by_lat: dict[str, SatelliteCheckResult] | None = None) -> None:
        self._by_key = result_by_lat or {}
        self.calls: list[dict[str, Any]] = []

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
        self.calls.append(
            {
                "geometry": geometry,
                "geometry_hash": geometry_hash,
                "declared_area_ha": declared_area_ha,
                "bypass_cache": bypass_cache,
            }
        )
        coords = geometry.get("coordinates") or [0.0, 0.0]
        if isinstance(coords[0], (int, float)) and coords[0] > 80.35:
            key = "sinharaja"
        else:
            key = "kalutara"
        if key in self._by_key:
            return self._by_key[key]
        return SatelliteCheckResult(
            provider="GEE",
            geometry_hash=geometry_hash or "hash",
            status="ok",
            jrc_2020_forest=False,
            jrc_2020_forest_fraction=0.0,
            post_2020_loss_ha=0.0,
            thumb_2020_url="https://example.test/2020.png",
            thumb_2026_url="https://example.test/2026.png",
            cloud_pct_2020=12.0,
            cloud_pct_2026=15.0,
        )


def _make_fake_gis_index() -> GISIndex:
    kalutara_poly = Polygon([(80.05, 6.50), (80.20, 6.50), (80.20, 6.65), (80.05, 6.65), (80.05, 6.50)])
    galle_poly = Polygon([(80.40, 6.35), (80.55, 6.35), (80.55, 6.48), (80.40, 6.48), (80.40, 6.35)])
    sinharaja_wdpa = Polygon([(80.42, 6.38), (80.50, 6.38), (80.50, 6.45), (80.42, 6.45), (80.42, 6.38)])
    return GISIndex(
        hdx_geoms=[kalutara_poly, galle_poly],
        hdx_meta=[
            {
                "adm1_name": "Western",
                "adm2_name": "Kalutara",
                "adm3_name": "Agalawatta",
                "adm4_name": "Ihala Kudaligama",
                "adm4_name1": "ඉහළ කුඩලිගම",
                "adm4_name2": "இஹல குடலிகம",
                "adm4_pcode": "LK1309001",
                "center_lat": 6.58,
                "center_lon": 80.12,
            },
            {
                "adm1_name": "Southern",
                "adm2_name": "Galle",
                "adm3_name": "Neluwa",
                "adm4_name": "Sinharaja Edge",
                "adm4_name1": None,
                "adm4_name2": None,
                "adm4_pcode": "LK3101001",
                "center_lat": 6.41,
                "center_lon": 80.46,
            },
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


def _make_fake_genai_client(
    *,
    response_text: str | None = None,
    sleep_seconds: float = 0.0,
    raise_exc: Exception | None = None,
) -> tuple[Any, list[dict[str, Any]]]:
    calls: list[dict[str, Any]] = []

    def _generate_content(*, model: str, contents: Any, config: Any) -> Any:
        calls.append({"model": model, "contents": contents, "config": config})
        if sleep_seconds > 0:
            time.sleep(sleep_seconds)
        if raise_exc is not None:
            raise raise_exc
        return types.SimpleNamespace(text=response_text or "{}")

    client = types.SimpleNamespace(models=types.SimpleNamespace(generate_content=_generate_content))
    return client, calls


def _test_settings(**overrides: Any) -> Settings:
    base = {
        "_env_file": None,
        "environment": "test",
        "auth_mode": "test",
        "assistant_name": "FieldGuide",
        "app_name": "RubberGuard",
        "gemini_api_key": "test-secret-api-key-123",
        "gemini_vision_model": "vision-test-model",
        "gemini_explainer_model": "explainer-test-model",
        "gemini_atlas_model": "atlas-test-model",
        "gemini_timeout_seconds": 5.0,
        "kb_fts_db_path": str(KB_DB_PATH),
    }
    base.update(overrides)
    return Settings(**base)


def test_ram_only_vision_intake_masks_pii_and_flags_low_confidence(
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO)
    for handler in logging.getLogger().handlers:
        handler.addFilter(PIIRedactingLogFilter())

    repo = InMemoryFirestoreRepository()
    settings = _test_settings()
    payload = {
        "detected_language": "si",
        "legality_tier": 1,
        "fields": {
            "acres": {"value": 1, "confidence": 0.96},
            "roods": {"value": 2, "confidence": 0.94},
            "perches": {"value": 20, "confidence": 0.62},
            "district": {"value": "Kalutara", "confidence": 0.95},
            "gn_division": {"value": "Ihala Kudaligama", "confidence": 0.71},
            "owner_name": {"value": "S. Silva NIC 851234567V / 199012345678", "confidence": 0.88},
            "permit_number": {"value": "2022/1/RP/04/S/KL/0142", "confidence": 0.92},
            "replanting_year": {"value": 2022, "confidence": 0.91},
            "owner_nic_masked": {"value": "851234567V", "confidence": 0.90},
            "phone_masked": {"value": "0771234567", "confidence": 0.85},
        },
    }
    client, calls = _make_fake_genai_client(response_text=json.dumps(payload))
    gateway = AIGateway(settings, repo, genai_client=client)

    before_tmp = set(Path(tempfile.gettempdir()).iterdir())
    fake_pdf = b"%PDF-1.4\n%fake deed image bytes in RAM\n"
    res = asyncio.run(gateway.extract_document_fields(fake_pdf, "application/pdf", language="si"))
    after_tmp = set(Path(tempfile.gettempdir()).iterdir())

    assert before_tmp == after_tmp
    assert list(tmp_path.iterdir()) == []
    assert len(calls) == 1
    assert res.degraded is False
    assert res.badge_text == "Filled by FieldGuide. Please check."
    assert res.deed_arp_formatted == "1A 2R 20P"
    assert res.deed_area_ha == pytest.approx(0.657614, rel=0, abs=1e-6)
    assert "perches" in res.low_confidence_fields
    assert "gn_division" in res.low_confidence_fields
    assert res.fields["perches"].needs_review is True
    assert res.fields["acres"].needs_review is False

    serialized = res.model_dump_json()
    assert not contains_unmasked_pii(serialized)
    assert "85*****67V" in serialized
    assert "1990******78" in serialized
    assert "07******67" in serialized
    assert repo.get_rate_limit_count(gateway._daily_bucket_key()) == 1
    assert not contains_unmasked_pii(caplog.text)


def test_vision_timeout_does_not_burn_quota_or_crash(caplog: pytest.LogCaptureFixture) -> None:
    repo = InMemoryFirestoreRepository()
    settings = _test_settings(gemini_timeout_seconds=0.05)
    client, _ = _make_fake_genai_client(sleep_seconds=0.25)
    gateway = AIGateway(settings, repo, genai_client=client)

    res = asyncio.run(gateway.extract_document_fields(b"fake-jpeg-bytes", "image/jpeg", language="en"))
    assert res.degraded is True
    assert "timed out" in (res.degraded_reason or "").lower()
    assert repo.get_rate_limit_count(gateway._daily_bucket_key()) == 0
    assert "test-secret-api-key-123" not in caplog.text


def test_field_photo_inspection_is_ram_only_and_rejects_bad_mime() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _test_settings()
    client, _ = _make_fake_genai_client(
        response_text=json.dumps(
            {
                "canopy_assessment": "young_rubber",
                "observation_note": "Rows of young rubber saplings visible for NIC 851234567V.",
            }
        )
    )
    gateway = AIGateway(settings, repo, genai_client=client)

    with pytest.raises(UnsupportedMediaTypeError):
        asyncio.run(gateway.inspect_field_photo(b"pdf-bytes", "application/pdf"))

    obs = asyncio.run(gateway.inspect_field_photo(b"jpeg-bytes", "image/jpeg", language="en"))
    assert obs.degraded is False
    assert obs.canopy_assessment == "young_rubber"
    assert not contains_unmasked_pii(obs.observation_note)
    assert "85*****67V" in obs.observation_note


def test_intake_endpoint_enforces_mime_size_and_daily_cap() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _test_settings(max_upload_bytes=128, daily_gemini_cap=1)
    client, _ = _make_fake_genai_client(
        response_text=json.dumps(
            {
                "detected_language": "en",
                "legality_tier": 2,
                "fields": {
                    "gn_division": {"value": "Ihala Kudaligama", "confidence": 0.91},
                    "district": {"value": "Kalutara", "confidence": 0.92},
                    "permit_number": {"value": "2019/1/RP/04/S/KL/0009", "confidence": 0.95},
                },
            }
        )
    )
    gateway = AIGateway(settings, repo, genai_client=client)
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_fake_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=gateway,
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    http = TestClient(app)

    with http:
        bad_mime = http.post(
            "/api/v1/plot/intake-document",
            files={"file": ("evil.html", b"<script>alert(1)</script>", "text/html")},
        )
        assert bad_mime.status_code == 415

        too_big = http.post(
            "/api/v1/plot/intake-document",
            files={"file": ("big.jpg", b"x" * 200, "image/jpeg")},
        )
        assert too_big.status_code == 413

        ok = http.post(
            "/api/v1/plot/intake-document",
            files={"file": ("deed.jpg", b"jpeg-bytes", "image/jpeg")},
            data={"language": "en"},
        )
        assert ok.status_code == 200
        body = ok.json()
        assert body["gn_centroid"]["gn_division"] == "Ihala Kudaligama"
        assert body["gn_centroid"]["center_lat"] == 6.58

        cap_hit = http.post(
            "/api/v1/plot/intake-document",
            files={"file": ("deed2.jpg", b"jpeg-bytes", "image/jpeg")},
        )
        assert cap_hit.status_code == 429


def test_adk_pipeline_locks_verdict_against_ai_softening_and_covers_key_scenarios() -> None:
    async def _run_scenarios() -> None:
        repo = InMemoryFirestoreRepository()
        settings = _test_settings()
        # Hostile explainer tries to soften RED into GREEN and leak a NIC
        hostile_client, _ = _make_fake_genai_client(
            response_text='{"verdict": "GREEN"} All clear for NIC 851234567V.'
        )
        gateway = AIGateway(settings, repo, genai_client=hostile_client)
        gis_idx = _make_fake_gis_index()
        kb_store = KnowledgeBaseStore(KB_DB_PATH)

        sat_provider = _FakeSatelliteProvider(
            result_by_lat={
                "kalutara": SatelliteCheckResult(
                    provider="GEE",
                    geometry_hash="h_kal",
                    status="ok",
                    jrc_2020_forest=False,
                    post_2020_loss_ha=0.0,
                ),
                "sinharaja": SatelliteCheckResult(
                    provider="GEE",
                    geometry_hash="h_sin",
                    status="ok",
                    jrc_2020_forest=True,
                    post_2020_loss_ha=0.35,
                    loss_year=2023,
                ),
            }
        )
        pipeline = PlotAuditPipeline(
            settings=settings,
            rule_pack=RULE_PACK,
            gis_index=gis_idx,
            satellite_provider=sat_provider,
            ai_gateway=gateway,
            kb_store=kb_store,
        )

        # 1. Sinharaja WDPA overlap -> MUST stay RED despite hostile explainer output
        sin_res = await pipeline.run_audit(
            PlotPipelineRequest(
                geometry=SINHARAJA_POINT,
                declared_area_ha=1.2,
                permit_code="2022/1/RP/04/S/GL/0100",
                language="en",
            )
        )
        assert sin_res.verdict.verdict == "RED"
        assert sin_res.verdict.rule_id == "CASE_1_WDPA_OVERLAP"
        assert not contains_unmasked_pii(sin_res.verdict.explanation_text)
        assert {s.level for s in sin_res.trace_steps} == {1, 2, 3}

        # 2. Kalutara clean plot -> GREEN
        kal_res = await pipeline.run_audit(
            PlotPipelineRequest(
                geometry=KALUTARA_POINT,
                declared_area_ha=0.66,
                deed_arp="1A 2R 20P",
                deed_district="Kalutara",
                deed_gn="Ihala Kudaligama",
                permit_code="2019/1/RP/04/S/KL/0011",
                legality_tier=1,
                language="si",
            )
        )
        assert kal_res.verdict.verdict == "GREEN"
        assert kal_res.verdict.rule_id == "CASE_7_PRE_CUTOFF_CLEAN"
        assert kal_res.rrisl_capacity is not None
        assert kal_res.rrisl_capacity.normal_annual_capacity_kg == pytest.approx(990.0)
        assert any("Art. 13" in c.section_ref for c in kal_res.citations)

        # 3. Post-2020 loss outside reserve with valid RP -> AMBER Case 4
        replant_sat = _FakeSatelliteProvider(
            result_by_lat={
                "kalutara": SatelliteCheckResult(
                    provider="GEE",
                    geometry_hash="h_rep",
                    status="ok",
                    jrc_2020_forest=False,
                    post_2020_loss_ha=0.45,
                    loss_year=2023,
                )
            }
        )
        replant_pipeline = PlotAuditPipeline(
            settings=settings,
            rule_pack=RULE_PACK,
            gis_index=gis_idx,
            satellite_provider=replant_sat,
            ai_gateway=gateway,
            kb_store=kb_store,
        )
        rep_res = await replant_pipeline.run_audit(
            PlotPipelineRequest(
                geometry=KALUTARA_POINT,
                declared_area_ha=1.2,
                permit_code="2022/1/RP/04/S/KL/0142",
                legality_tier=2,
                language="en",
            )
        )
        assert rep_res.verdict.verdict == "AMBER"
        assert rep_res.verdict.rule_id == "CASE_4_RP_REPLANTING_REVIEW"

        # 4. Tier 3 family land -> AMBER Case 8 + Form RC123 checklist in Tamil
        tier3_res = await pipeline.run_audit(
            PlotPipelineRequest(
                geometry=KALUTARA_POINT,
                declared_area_ha=1.0,
                legality_tier=3,
                language="ta",
                owner_name="M. Fernando 851234567V",
            )
        )
        assert tier3_res.verdict.verdict == "AMBER"
        assert tier3_res.verdict.rule_id == "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW"
        assert tier3_res.rc123_checklist is not None
        assert tier3_res.rc123_checklist.form_code == "RC123"
        assert tier3_res.rc123_checklist.language == "ta"
        assert not contains_unmasked_pii(tier3_res.rc123_checklist.printable_summary)

        # 5. Blank-point 4 ha trap -> RED + p. 30 citation
        trap_res = await pipeline.run_audit(
            PlotPipelineRequest(
                geometry=KALUTARA_POINT,
                declared_area_ha=None,
                legality_tier=1,
                language="en",
            )
        )
        assert trap_res.verdict.verdict == "RED"
        assert trap_res.verdict.rule_id == "GEOMETRY_INVALID"
        assert trap_res.geometry.is_blank_point_trap is True
        assert any("p. 30" in c.section_ref for c in trap_res.citations)

        # 6. Satellite timeout -> fail-closed (never false GREEN), while WDPA RED stays RED
        degraded_sat = _FakeSatelliteProvider(
            result_by_lat={
                "kalutara": SatelliteCheckResult(
                    provider="GEE",
                    geometry_hash="h_deg",
                    status="degraded_timeout",
                    degraded=True,
                    degraded_reason="Satellite check timed out after 15s.",
                ),
                "sinharaja": SatelliteCheckResult(
                    provider="GEE",
                    geometry_hash="h_deg_sin",
                    status="degraded_timeout",
                    degraded=True,
                    degraded_reason="Satellite check timed out after 15s.",
                ),
            }
        )
        deg_pipeline = PlotAuditPipeline(
            settings=settings,
            rule_pack=RULE_PACK,
            gis_index=gis_idx,
            satellite_provider=degraded_sat,
            ai_gateway=gateway,
            kb_store=kb_store,
        )
        deg_kal = await deg_pipeline.run_audit(
            PlotPipelineRequest(geometry=KALUTARA_POINT, declared_area_ha=1.0, legality_tier=1)
        )
        assert deg_kal.verdict.verdict == "AMBER"
        assert deg_kal.verdict.rule_id == "SATELLITE_UNVERIFIED_REVIEW"

        deg_sin = await deg_pipeline.run_audit(
            PlotPipelineRequest(geometry=SINHARAJA_POINT, declared_area_ha=1.0, legality_tier=1)
        )
        assert deg_sin.verdict.verdict == "RED"
        assert deg_sin.verdict.rule_id == "CASE_1_WDPA_OVERLAP"

        # 7. Level 1 RAM-only document_bytes inside ADK Workflow
        intake_client, _ = _make_fake_genai_client(
            response_text=json.dumps(
                {
                    "detected_language": "en",
                    "legality_tier": 1,
                    "fields": {
                        "acres": {"value": 1, "confidence": 0.95},
                        "roods": {"value": 2, "confidence": 0.95},
                        "perches": {"value": 20, "confidence": 0.95},
                        "district": {"value": "Kalutara", "confidence": 0.95},
                        "gn_division": {"value": "Ihala Kudaligama", "confidence": 0.95},
                        "permit_number": {"value": "2019/1/RP/04/S/KL/0011", "confidence": 0.95},
                    },
                }
            )
        )
        doc_pipeline = PlotAuditPipeline(
            settings=settings,
            rule_pack=RULE_PACK,
            gis_index=gis_idx,
            satellite_provider=sat_provider,
            ai_gateway=AIGateway(settings, repo, genai_client=intake_client),
            kb_store=kb_store,
        )
        doc_res = await doc_pipeline.run_audit(
            PlotPipelineRequest(geometry=KALUTARA_POINT, declared_area_ha=0.66, language="en"),
            document_bytes=b"jpeg-in-ram",
            document_mime="image/jpeg",
        )
        assert doc_res.intake is not None
        assert doc_res.intake.gn_centroid is not None
        assert doc_res.deed_area_ha == pytest.approx(0.657614, rel=0, abs=1e-6)
        assert doc_res.verdict.verdict == "GREEN"

    asyncio.run(_run_scenarios())


def test_plot_audit_and_sse_stream_endpoints() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _test_settings()
    client, _ = _make_fake_genai_client(response_text="Plot verified outside protected forest.")
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_fake_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=client),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    http = TestClient(app)
    req_body = {
        "geometry": KALUTARA_POINT,
        "declared_area_ha": 1.1,
        "legality_tier": 1,
        "language": "en",
    }

    with http:
        res = http.post("/api/v1/plot/audit", json=req_body)
        assert res.status_code == 200
        body = res.json()
        assert body["verdict"]["verdict"] == "GREEN"
        assert body["watermarked_notice"] == "Pre-check only. Your buyer completes the EU export check."
        assert len(body["trace_steps"]) >= 10

        stream_res = http.post("/api/v1/plot/audit/stream", json=req_body)
        assert stream_res.status_code == 200
        assert "text/event-stream" in stream_res.headers["content-type"]
        raw = stream_res.text
        assert "event: trace" in raw
        assert "event: result" in raw
        assert "L1_PERCEPTION_INTAKE" in raw
        assert "L2_DETERMINISTIC_VERDICT" in raw
        assert "L3_VERDICT_EXPLANATION" in raw


def test_large_upload_between_1mb_and_5mb_never_spills_to_disk_and_sanitizes_nonfinite_numbers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import starlette.formparsers as formparsers

    def _forbid_spooled_tempfile(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("SpooledTemporaryFile must not be used for RAM-only uploads.")

    monkeypatch.setattr(formparsers, "SpooledTemporaryFile", _forbid_spooled_tempfile)

    repo = InMemoryFirestoreRepository()
    settings = _test_settings(max_upload_bytes=5 * 1024 * 1024)
    client, _ = _make_fake_genai_client(
        response_text=json.dumps(
            {
                "detected_language": "en",
                "legality_tier": 1,
                "fields": {
                    "acres": {"value": "NaN", "confidence": 0.90},
                    "roods": {"value": "Infinity", "confidence": 0.90},
                    "perches": {"value": 20, "confidence": 0.90},
                    "district": {"value": "Kalutara", "confidence": 0.92},
                    "gn_division": {"value": "Ihala Kudaligama", "confidence": 0.91},
                    "replanting_year": {"value": "Infinity", "confidence": 0.85},
                },
            }
        )
    )
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_fake_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=client),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    http = TestClient(app)

    payload_1_5mb = b"J" * (1536 * 1024)  # 1.5 MB (> 1 MB Starlette spooler threshold)
    before_tmp = set(Path(tempfile.gettempdir()).iterdir())
    with http:
        ok = http.post(
            "/api/v1/plot/intake-document",
            files={"file": ("deed_1_5mb.jpg", payload_1_5mb, "image/jpeg")},
            data={"language": "en"},
        )
        assert ok.status_code == 200
        body = ok.json()
        assert body["fields"]["acres"]["value"] is None
        assert body["fields"]["roods"]["value"] is None
        assert body["fields"]["perches"]["value"] == 20
        assert body["fields"]["replanting_year"]["value"] is None
    after_tmp = set(Path(tempfile.gettempdir()).iterdir())
    assert before_tmp == after_tmp


def test_pipeline_masks_rdd_reference_id_and_photo_strips_long_dashes() -> None:
    async def _run() -> None:
        repo = InMemoryFirestoreRepository()
        settings = _test_settings()
        client, _ = _make_fake_genai_client(
            response_text=json.dumps(
                {
                    "canopy_assessment": "young_rubber",
                    "observation_note": "Healthy rows \u2014 verified \u2013 no issue for 0771234567.",
                }
            )
        )
        gateway = AIGateway(settings, repo, genai_client=client)
        obs = await gateway.inspect_field_photo(b"jpeg", "image/jpeg", language="en")
        assert "\u2014" not in obs.observation_note
        assert "\u2013" not in obs.observation_note
        assert not contains_unmasked_pii(obs.observation_note)

        pipeline = PlotAuditPipeline(
            settings=settings,
            rule_pack=RULE_PACK,
            gis_index=_make_fake_gis_index(),
            satellite_provider=_FakeSatelliteProvider(),
            ai_gateway=gateway,
            kb_store=KnowledgeBaseStore(KB_DB_PATH),
        )
        res = await pipeline.run_audit(
            PlotPipelineRequest(
                geometry=KALUTARA_POINT,
                declared_area_ha=1.0,
                permit_code="2019/1/RP/04/S/KL/0011",
                rdd_reference_id="REF-851234567V-0771234567",
                include_ai_explanation=False,
            )
        )
        assert res.permit is not None
        assert not contains_unmasked_pii(res.permit.rdd_reference_id or "")

    asyncio.run(_run())


def test_issue_45_402_429_resource_exhausted_returns_calm_temporary_unavailability(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING)
    repo = InMemoryFirestoreRepository()
    settings = _test_settings()

    class _ProviderError(Exception):
        def __init__(self, code: int, msg: str) -> None:
            super().__init__(msg)
            self.code = code

    for code, msg in (
        (
            402,
            "402 RESOURCE_EXHAUSTED: prepay credits depleted key=test-secret-api-key-123 NIC 851234567V",
        ),
        (
            429,
            "429 RESOURCE_EXHAUSTED: rate limit exceeded for quota tier",
        ),
    ):
        err_client, _ = _make_fake_genai_client(raise_exc=_ProviderError(code, msg))
        gateway = AIGateway(settings, repo, genai_client=err_client)

        doc_res = asyncio.run(gateway.extract_document_fields(b"fake-jpeg", "image/jpeg", language="en"))
        assert doc_res.degraded is True
        assert doc_res.degraded_reason == "Document reader is temporarily unavailable. Please enter fields manually."
        assert "could not process this file" not in (doc_res.degraded_reason or "").lower()
        assert "resource_exhausted" not in (doc_res.degraded_reason or "").lower()
        assert "test-secret-api-key-123" not in (doc_res.degraded_reason or "")
        assert "851234567V" not in (doc_res.degraded_reason or "")

        audio_res = asyncio.run(gateway.transcribe_audio(b"fake-webm", "audio/webm", language="en"))
        assert audio_res.degraded is True
        assert audio_res.degraded_reason == (
            "Voice transcription is temporarily unavailable. Please type your message instead."
        )
        assert "could not process this audio" not in (audio_res.degraded_reason or "").lower()
        assert "test-secret-api-key-123" not in (audio_res.degraded_reason or "")
        assert repo.get_rate_limit_count(gateway._daily_bucket_key()) == 0

    assert "test-secret-api-key-123" not in caplog.text
    assert not contains_unmasked_pii(caplog.text)
