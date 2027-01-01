"""Unit tests for the detached env-gated dual-model document cross-verifier (#70)."""

from __future__ import annotations

import asyncio
import json
import logging
import tempfile
import threading
import time
import types
from pathlib import Path
from typing import Any

import httpx
import pytest
from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.gis_index import GISIndex
from app.domain.pii import PIIRedactingLogFilter, contains_unmasked_pii
from app.main import create_app
from app.services.ai_gateway import AIGateway
from app.services.external_ai_verifier import (
    CROSS_CHECK_DISCREPANCY_NOTE,
    CROSS_CHECK_FALLBACK_NOTE,
    CROSS_CHECK_MATCHED_NOTE,
    ExternalAIVerifier,
    reconcile_critical_fields,
)
from app.services.satellite_gateway import SatelliteCheckResult, SatelliteProvider
from fastapi.testclient import TestClient
from shapely.geometry import Polygon

KB_DB_PATH = REPO_ROOT / "backend" / "app" / "data" / "kb_fts.db"
TEST_GATEWAY_URL = "https://verifier.example.test/v1"
TEST_GATEWAY_KEY = "test-ext-secret-key-987"
TEST_SECONDARY_MODEL = "secondary-test-vision"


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
        _ = (geometry, declared_area_ha, bypass_cache)
        return SatelliteCheckResult(
            provider="GEE",
            geometry_hash=geometry_hash or "hash",
            status="ok",
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
        )


def _make_fake_gis_index() -> GISIndex:
    kalutara_poly = Polygon([(80.05, 6.50), (80.20, 6.50), (80.20, 6.65), (80.05, 6.65), (80.05, 6.50)])
    return GISIndex(
        hdx_geoms=[kalutara_poly],
        hdx_meta=[
            {
                "adm1_name": "Western",
                "adm2_name": "Kalutara",
                "adm3_name": "Agalawatta",
                "adm4_name": "Ihala Kudaligama",
                "adm4_name1": None,
                "adm4_name2": None,
                "adm4_pcode": "LK1309001",
                "center_lat": 6.58,
                "center_lon": 80.12,
            }
        ],
        wdpa_geoms=[],
        wdpa_meta=[],
    )


def _test_settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = {
        "_env_file": None,
        "environment": "test",
        "auth_mode": "test",
        "assistant_name": "FieldGuide",
        "app_name": "RubberGuard",
        "gemini_api_key": "test-primary-secret-key-123",
        "gemini_vision_model": "primary-test-vision",
        "gemini_explainer_model": "explainer-test-model",
        "gemini_atlas_model": "atlas-test-model",
        "gemini_timeout_seconds": 5.0,
        "kb_fts_db_path": str(KB_DB_PATH),
    }
    base.update(overrides)
    return Settings(**base)


def _enabled_settings(**overrides: Any) -> Settings:
    cfg: dict[str, Any] = {
        "external_ai_gateway_url": TEST_GATEWAY_URL,
        "external_ai_gateway_key": TEST_GATEWAY_KEY,
        "secondary_verifier_model": TEST_SECONDARY_MODEL,
        "external_ai_timeout_seconds": 4.0,
    }
    cfg.update(overrides)
    return _test_settings(**cfg)


def _chat_json_response(payload: dict[str, Any], *, status_code: int = 200) -> httpx.Response:
    return httpx.Response(
        status_code=status_code,
        json={
            "choices": [
                {
                    "message": {
                        "content": json.dumps(payload),
                    }
                }
            ]
        },
    )


def _make_fake_genai_client(
    *,
    response_text: str | None = None,
    raise_exc: Exception | None = None,
    on_call: Any = None,
) -> tuple[Any, list[dict[str, Any]]]:
    calls: list[dict[str, Any]] = []

    def _generate_content(*, model: str, contents: Any, config: Any) -> Any:
        calls.append({"model": model, "contents": contents, "config": config})
        if on_call is not None:
            on_call()
        if raise_exc is not None:
            raise raise_exc
        return types.SimpleNamespace(text=response_text or "{}")

    client = types.SimpleNamespace(models=types.SimpleNamespace(generate_content=_generate_content))
    return client, calls


def test_settings_defaults_and_disabled_verifier_are_strict_noop() -> None:
    defaults = Settings(_env_file=None)
    assert defaults.external_ai_gateway_url == ""
    assert defaults.external_ai_gateway_key is None
    assert defaults.secondary_verifier_model == ""
    assert defaults.external_ai_timeout_seconds == 8.0

    # Missing any one required field disables the adapter
    assert ExternalAIVerifier(_test_settings()).is_enabled is False
    assert (
        ExternalAIVerifier(
            _test_settings(
                external_ai_gateway_url=TEST_GATEWAY_URL,
                external_ai_gateway_key=TEST_GATEWAY_KEY,
                secondary_verifier_model="",
            )
        ).is_enabled
        is False
    )
    assert (
        ExternalAIVerifier(
            _test_settings(
                external_ai_gateway_url="not-a-url",
                external_ai_gateway_key=TEST_GATEWAY_KEY,
                secondary_verifier_model=TEST_SECONDARY_MODEL,
            )
        ).is_enabled
        is False
    )

    request_count = 0

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal request_count
        request_count += 1
        return _chat_json_response({})

    async def _run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
            settings = _test_settings()
            verifier = ExternalAIVerifier(settings, http_client=http_client)
            primary_payload = {
                "detected_language": "en",
                "legality_tier": 1,
                "fields": {
                    "acres": {"value": 1, "confidence": 0.95},
                    "roods": {"value": 2, "confidence": 0.95},
                    "perches": {"value": 20, "confidence": 0.95},
                    "district": {"value": "Kalutara", "confidence": 0.95},
                    "gn_division": {"value": "Ihala Kudaligama", "confidence": 0.95},
                    "permit_number": {"value": "2022/1/RP/04/S/KL/0142", "confidence": 0.95},
                    "replanting_year": {"value": 2022, "confidence": 0.95},
                },
            }
            genai_client, _ = _make_fake_genai_client(response_text=json.dumps(primary_payload))
            gateway = AIGateway(
                settings,
                InMemoryFirestoreRepository(),
                genai_client=genai_client,
                external_verifier=verifier,
            )
            res = await gateway.extract_document_fields(b"fake-jpeg", "image/jpeg", language="en")
            assert res.degraded is False
            assert res.cross_check_status is None
            assert res.cross_check_mismatches == ()
            assert res.cross_check_note is None

    asyncio.run(_run())
    assert request_count == 0


def test_reconcile_critical_fields_normalization_and_partial_presence() -> None:
    matched = reconcile_critical_fields(
        {
            "permit_number": {"value": " 2022/1/rp/04/s/kl/0142 "},
            "replanting_year": {"value": "2022"},
            "acres": {"value": 2},
            "roods": {"value": 1.0},
            "perches": {"value": 10},
            "district": {"value": "Kalutara District"},
            "gn_division": {"value": "Dodangoda GN Division"},
        },
        {
            "fields": {
                "permit_number": {"value": "2022/1/RP/04/S/KL/0142"},
                "replanting_year": {"value": 2022},
                "acres": {"value": "2.0"},
                "roods": {"value": 1},
                "perches": {"value": 10},
                "district": {"value": "kalutara"},
                "gn_division": {"value": "Dodangoda"},
            }
        },
    )
    assert matched.status == "matched"
    assert matched.mismatched_fields == ()
    assert matched.note == CROSS_CHECK_MATCHED_NOTE

    # Only one side provides a value -> not a discrepancy
    one_sided = reconcile_critical_fields(
        {"permit_number": "2022/1/RP/04/S/KL/0142"},
        {"fields": {"permit_number": None, "district": "Kalutara"}},
    )
    assert one_sided.status == "skipped"
    assert one_sided.mismatched_fields == ()

    # None secondary -> skipped
    assert reconcile_critical_fields({"acres": 2}, None).status == "skipped"

    diff = reconcile_critical_fields(
        {
            "permit_number": "2022/1/RP/04/S/KL/0142",
            "replanting_year": 2021,
            "acres": 2,
            "district": "Kalutara",
            "gn_division": "Dodangoda",
        },
        {
            "fields": {
                "permit_number": "2022/1/RP/04/S/KL/0199",
                "replanting_year": 2023,
                "acres": 3,
                "district": "Ratnapura",
                "gn_division": "Dodangoda",
            }
        },
    )
    assert diff.status == "discrepancy"
    assert diff.mismatched_fields == ("permit_number", "replanting_year", "acres", "district")
    assert diff.note == CROSS_CHECK_DISCREPANCY_NOTE


def test_parallel_cross_check_match_runs_concurrently_and_leaves_no_temp_files() -> None:
    lock = threading.Lock()
    in_flight = 0
    max_in_flight = 0
    seen_requests: list[httpx.Request] = []

    def _enter() -> None:
        nonlocal in_flight, max_in_flight
        with lock:
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)

    def _exit() -> None:
        nonlocal in_flight
        with lock:
            in_flight -= 1

    def _primary_hook() -> None:
        _enter()
        time.sleep(0.08)
        _exit()

    primary_payload = {
        "detected_language": "en",
        "legality_tier": 1,
        "fields": {
            "acres": {"value": 1, "confidence": 0.96},
            "roods": {"value": 2, "confidence": 0.95},
            "perches": {"value": 20, "confidence": 0.92},
            "district": {"value": "Kalutara", "confidence": 0.97},
            "gn_division": {"value": "Ihala Kudaligama", "confidence": 0.94},
            "permit_number": {"value": "2022/1/RP/04/S/KL/0142", "confidence": 0.95},
            "replanting_year": {"value": 2022, "confidence": 0.93},
            "owner_name": {"value": "K. Silva", "confidence": 0.91},
        },
    }
    secondary_payload = {
        "detected_language": "en",
        "legality_tier": 1,
        "fields": {
            "acres": {"value": 1.0, "confidence": 0.91},
            "roods": {"value": 2, "confidence": 0.90},
            "perches": {"value": 20, "confidence": 0.90},
            "district": {"value": "Kalutara District", "confidence": 0.95},
            "gn_division": {"value": "Ihala Kudaligama GN", "confidence": 0.90},
            "permit_number": {"value": "2022/1/rp/04/s/kl/0142", "confidence": 0.92},
            "replanting_year": {"value": 2022, "confidence": 0.91},
        },
    }

    async def _handler(request: httpx.Request) -> httpx.Response:
        seen_requests.append(request)
        _enter()
        await asyncio.sleep(0.08)
        _exit()
        return _chat_json_response(secondary_payload)

    async def _run() -> None:
        settings = _enabled_settings()
        repo = InMemoryFirestoreRepository()
        before_tmp = set(Path(tempfile.gettempdir()).iterdir())
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
            verifier = ExternalAIVerifier(settings, http_client=http_client)
            genai_client, _ = _make_fake_genai_client(
                response_text=json.dumps(primary_payload),
                on_call=_primary_hook,
            )
            gateway = AIGateway(
                settings,
                repo,
                genai_client=genai_client,
                external_verifier=verifier,
            )
            res = await gateway.extract_document_fields(b"fake-image-bytes", "image/jpeg", language="en")

        after_tmp = set(Path(tempfile.gettempdir()).iterdir())
        assert before_tmp == after_tmp
        assert max_in_flight == 2
        assert len(seen_requests) == 1
        assert str(seen_requests[0].url) == f"{TEST_GATEWAY_URL}/chat/completions"
        assert seen_requests[0].headers["authorization"] == f"Bearer {TEST_GATEWAY_KEY}"
        body = json.loads(seen_requests[0].content.decode("utf-8"))
        assert body["model"] == TEST_SECONDARY_MODEL
        assert res.degraded is False
        assert res.cross_check_status == "matched"
        assert res.cross_check_mismatches == ()
        assert res.cross_check_note == CROSS_CHECK_MATCHED_NOTE
        assert res.fields["permit_number"].value == "2022/1/RP/04/S/KL/0142"
        assert res.fields["permit_number"].needs_review is False
        assert res.deed_arp_formatted == "1A 2R 20P"
        assert res.deed_area_ha == pytest.approx(0.657614, rel=0, abs=1e-6)
        assert repo.get_rate_limit_count(gateway._daily_bucket_key()) == 1

    asyncio.run(_run())


def test_discrepancy_forces_needs_review_and_adds_to_low_confidence_fields() -> None:
    primary_payload = {
        "detected_language": "en",
        "legality_tier": 1,
        "fields": {
            "acres": {"value": 2, "confidence": 0.99},
            "roods": {"value": 0, "confidence": 0.95},
            "perches": {"value": 0, "confidence": 0.95},
            "district": {"value": "Kalutara", "confidence": 0.98},
            "gn_division": {"value": "Dodangoda", "confidence": 0.98},
            "permit_number": {"value": "2022/1/RP/04/S/KL/0142", "confidence": 0.99},
            "replanting_year": {"value": 2022, "confidence": 0.99},
        },
    }
    secondary_payload = {
        "detected_language": "en",
        "legality_tier": 1,
        "fields": {
            "acres": {"value": 3, "confidence": 0.90},
            "roods": {"value": 0, "confidence": 0.90},
            "perches": {"value": 0, "confidence": 0.90},
            "district": {"value": "Kalutara", "confidence": 0.90},
            "gn_division": {"value": "Dodangoda", "confidence": 0.90},
            "permit_number": {"value": "2021/1/RP/04/S/KL/0199", "confidence": 0.90},
            "replanting_year": {"value": 2019, "confidence": 0.90},
        },
    }

    async def _handler(_request: httpx.Request) -> httpx.Response:
        return _chat_json_response(secondary_payload)

    async def _run() -> None:
        settings = _enabled_settings()
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
            verifier = ExternalAIVerifier(settings, http_client=http_client)
            genai_client, _ = _make_fake_genai_client(response_text=json.dumps(primary_payload))
            gateway = AIGateway(
                settings,
                InMemoryFirestoreRepository(),
                genai_client=genai_client,
                external_verifier=verifier,
            )
            res = await gateway.extract_document_fields(b"fake-png-bytes", "image/png", language="en")

        assert res.degraded is False
        assert res.cross_check_status == "discrepancy"
        assert set(res.cross_check_mismatches) == {"permit_number", "replanting_year", "acres"}
        assert res.cross_check_note == CROSS_CHECK_DISCREPANCY_NOTE
        for key in ("permit_number", "replanting_year", "acres"):
            assert res.fields[key].needs_review is True
            assert key in res.low_confidence_fields
        # Agreeing high-confidence fields remain unflagged
        assert res.fields["district"].needs_review is False
        assert res.fields["gn_division"].needs_review is False

    asyncio.run(_run())


def test_primary_failure_falls_back_to_secondary_with_math_pii_and_centroid() -> None:
    secondary_payload = {
        "detected_language": "si",
        "legality_tier": 1,
        "fields": {
            "acres": {"value": 1, "confidence": 0.92},
            "roods": {"value": 2, "confidence": 0.91},
            "perches": {"value": 20, "confidence": 0.90},
            "district": {"value": "Kalutara", "confidence": 0.95},
            "gn_division": {"value": "Ihala Kudaligama", "confidence": 0.93},
            "owner_name": {"value": "S. Perera 851234567V", "confidence": 0.90},
            "permit_number": {"value": "2022/1/rp/04/s/kl/0142", "confidence": 0.94},
            "replanting_year": {"value": 2022, "confidence": 0.91},
            "owner_nic_masked": {"value": "199012345678", "confidence": 0.90},
            "phone_masked": {"value": "0771234567", "confidence": 0.90},
        },
    }

    async def _handler(_request: httpx.Request) -> httpx.Response:
        return _chat_json_response(secondary_payload)

    settings = _enabled_settings()
    repo = InMemoryFirestoreRepository()
    http_client = httpx.AsyncClient(transport=httpx.MockTransport(_handler))
    try:
        verifier = ExternalAIVerifier(settings, http_client=http_client)
        genai_client, _ = _make_fake_genai_client(
            raise_exc=RuntimeError("429 RESOURCE_EXHAUSTED rate limit"),
        )
        gateway = AIGateway(
            settings,
            repo,
            genai_client=genai_client,
            external_verifier=verifier,
        )
        app = create_app(
            settings=settings,
            repo=repo,
            gis_index=_make_fake_gis_index(),
            satellite_provider=_FakeSatelliteProvider(),
            ai_gateway=gateway,
            kb_store=KnowledgeBaseStore(KB_DB_PATH),
        )
        with TestClient(app) as client:
            resp = client.post(
                "/api/v1/plot/intake-document",
                files={"file": ("deed.webp", b"fake-webp-bytes", "image/webp")},
                data={"language": "si"},
            )
        assert resp.status_code == 200
        body = resp.json()
        assert body["degraded"] is False
        assert body["cross_check_status"] == "fallback_used"
        assert body["cross_check_note"] == CROSS_CHECK_FALLBACK_NOTE
        assert body["model_used"] is None
        assert body["deed_arp_formatted"] == "1A 2R 20P"
        assert body["deed_area_ha"] == pytest.approx(0.657614, rel=0, abs=1e-6)
        assert body["fields"]["permit_number"]["value"] == "2022/1/RP/04/S/KL/0142"
        assert body["gn_centroid"]["gn_division"] == "Ihala Kudaligama"
        assert body["gn_centroid"]["center_lat"] == 6.58
        raw_json = json.dumps(body)
        assert not contains_unmasked_pii(raw_json)
        assert "85*****67V" in raw_json
        assert "1990******78" in raw_json
        assert "07******67" in raw_json
        # Primary failure must not burn the primary daily budget
        assert repo.get_rate_limit_count(gateway._daily_bucket_key()) == 0
    finally:
        asyncio.run(http_client.aclose())


@pytest.mark.parametrize("status_or_error", ["timeout", 402, 500, "bad_json"])
def test_secondary_failures_are_silently_ignored_and_never_leak_secret(
    status_or_error: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING)
    primary_payload = {
        "detected_language": "en",
        "legality_tier": 1,
        "fields": {
            "acres": {"value": 1, "confidence": 0.95},
            "district": {"value": "Kalutara", "confidence": 0.95},
            "permit_number": {"value": "2022/1/RP/04/S/KL/0142", "confidence": 0.95},
        },
    }

    async def _handler(_request: httpx.Request) -> httpx.Response:
        if status_or_error == "timeout":
            raise httpx.ReadTimeout(f"timeout with {TEST_GATEWAY_KEY}")
        if status_or_error == "bad_json":
            return httpx.Response(
                status_code=200,
                json={"choices": [{"message": {"content": "not valid json"}}]},
            )
        return httpx.Response(status_code=int(status_or_error), text="error")

    async def _run() -> None:
        settings = _enabled_settings(external_ai_timeout_seconds=0.5)
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
            verifier = ExternalAIVerifier(settings, http_client=http_client)
            genai_client, _ = _make_fake_genai_client(response_text=json.dumps(primary_payload))
            gateway = AIGateway(
                settings,
                InMemoryFirestoreRepository(),
                genai_client=genai_client,
                external_verifier=verifier,
            )
            res = await gateway.extract_document_fields(b"fake-jpeg-bytes", "image/jpeg", language="en")

        assert res.degraded is False
        assert res.cross_check_status is None
        assert res.cross_check_mismatches == ()
        assert res.cross_check_note is None
        assert res.fields["acres"].value == 1
        assert res.fields["permit_number"].value == "2022/1/RP/04/S/KL/0142"
        assert TEST_GATEWAY_KEY not in caplog.text

    asyncio.run(_run())


def test_secondary_pii_masking_in_responses_and_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO)
    for handler in logging.getLogger().handlers:
        handler.addFilter(PIIRedactingLogFilter())

    secondary_payload = {
        "detected_language": "en",
        "legality_tier": 2,
        "fields": {
            "owner_name": {"value": "N. Jayasinghe 851234567V / 199012345678", "confidence": 0.90},
            "owner_nic_masked": {"value": "851234567V", "confidence": 0.95},
            "phone_masked": {"value": "+94771234567", "confidence": 0.95},
            "rdd_reference_id": {"value": "Call 0771234567", "confidence": 0.85},
            "permit_number": {"value": "2022/1/RP/04/S/KL/0142", "confidence": 0.95},
        },
    }

    async def _handler(_request: httpx.Request) -> httpx.Response:
        return _chat_json_response(secondary_payload)

    async def _run() -> None:
        settings = _enabled_settings()
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
            verifier = ExternalAIVerifier(settings, http_client=http_client)
            extracted = await verifier.extract_document_fields_from_image(b"fake-img", "image/jpeg")

        assert extracted is not None
        serialized = json.dumps(extracted)
        assert not contains_unmasked_pii(serialized)
        assert "85*****67V" in serialized
        assert "1990******78" in serialized
        assert "+94*******67" in serialized
        assert "07******67" in serialized
        assert not contains_unmasked_pii(caplog.text)
        assert TEST_GATEWAY_KEY not in caplog.text

    asyncio.run(_run())


def test_multimodal_attachments_cross_check_and_fallback() -> None:
    primary_mm = {
        "detected_language": "en",
        "files": [
            {
                "filename": "deed.jpg",
                "kind": "deed",
                "fields": {
                    "acres": {"value": 2, "confidence": 0.98},
                    "district": {"value": "Kalutara", "confidence": 0.97},
                    "permit_number": {"value": "2022/1/RP/04/S/KL/0142", "confidence": 0.96},
                },
            }
        ],
    }
    secondary_mm = {
        "detected_language": "en",
        "files": [],
        "fields": {
            "acres": {"value": 4, "confidence": 0.90},
            "district": {"value": "Kalutara", "confidence": 0.92},
            "permit_number": {"value": "2022/1/RP/04/S/KL/0142", "confidence": 0.92},
        },
    }

    async def _handler(_request: httpx.Request) -> httpx.Response:
        return _chat_json_response(secondary_mm)

    async def _run() -> None:
        settings = _enabled_settings()
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
            verifier = ExternalAIVerifier(settings, http_client=http_client)
            # 1. Parallel discrepancy check
            genai_ok, _ = _make_fake_genai_client(response_text=json.dumps(primary_mm))
            gw_ok = AIGateway(
                settings,
                InMemoryFirestoreRepository(),
                genai_client=genai_ok,
                external_verifier=verifier,
            )
            mm_res = await gw_ok.read_multimodal_attachments(
                [{"index": 0, "filename": "deed.jpg", "content_type": "image/jpeg", "data_bytes": b"img"}],
                active_tab="watch",
                language="en",
            )
            assert mm_res.degraded is False
            assert mm_res.cross_check_status == "discrepancy"
            assert mm_res.cross_check_mismatches == ("acres",)
            assert mm_res.merged_fields["acres"].needs_review is True
            assert "acres" in mm_res.low_confidence_fields

            # 2. Primary failure fallback
            genai_fail, _ = _make_fake_genai_client(raise_exc=RuntimeError("503 service unavailable"))
            gw_fail = AIGateway(
                settings,
                InMemoryFirestoreRepository(),
                genai_client=genai_fail,
                external_verifier=verifier,
            )
            fb_res = await gw_fail.read_multimodal_attachments(
                [{"index": 0, "filename": "deed.jpg", "content_type": "image/jpeg", "data_bytes": b"img"}],
                active_tab="watch",
                language="en",
            )
            assert fb_res.degraded is False
            assert fb_res.cross_check_status == "fallback_used"
            assert fb_res.cross_check_note == CROSS_CHECK_FALLBACK_NOTE
            assert fb_res.model_used is None
            assert fb_res.merged_fields["acres"].value == 4

    asyncio.run(_run())


def test_multimodal_permit_only_fallback_infers_tier_2_not_tier_1() -> None:
    permit_only_secondary = {
        "detected_language": "en",
        "fields": {
            "permit_number": {"value": "2022/1/RP/04/S/KL/0142", "confidence": 0.94},
            "district": {"value": "Kalutara", "confidence": 0.92},
        },
    }

    async def _handler(_request: httpx.Request) -> httpx.Response:
        return _chat_json_response(permit_only_secondary)

    async def _run() -> None:
        settings = _enabled_settings()
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
            verifier = ExternalAIVerifier(settings, http_client=http_client)
            genai_fail, _ = _make_fake_genai_client(raise_exc=RuntimeError("503 service unavailable"))
            gw = AIGateway(
                settings,
                InMemoryFirestoreRepository(),
                genai_client=genai_fail,
                external_verifier=verifier,
            )
            fb_res = await gw.read_multimodal_attachments(
                [{"index": 0, "filename": "permit.jpg", "content_type": "image/jpeg", "data_bytes": b"img"}],
                active_tab="watch",
                language="en",
            )
            assert fb_res.degraded is False
            assert fb_res.cross_check_status == "fallback_used"
            assert fb_res.files[0].kind == "permit"
            assert fb_res.legality_tier == 2

    asyncio.run(_run())
