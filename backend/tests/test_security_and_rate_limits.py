"""Comprehensive tests for Firebase Auth tenant isolation, Firestore rules, and distributed rate limits (F-17, F-21)."""

from __future__ import annotations

import json
import re
import time
import types
from dataclasses import dataclass, field
from typing import Any

import pytest
from app.core.auth import validate_runtime_security
from app.core.config import REPO_ROOT, Settings
from app.core.rate_limit import (
    DistributedRateLimiter,
    RateLimitExceededError,
    extract_client_ip,
)
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.gis_index import GISIndex
from app.domain.pii import contains_unmasked_pii
from app.main import create_app
from app.services.ai_gateway import AIGateway
from app.services.satellite_gateway import SatelliteCheckResult, SatelliteProvider
from fastapi.testclient import TestClient
from shapely.geometry import Polygon
from starlette.requests import Request

KB_DB_PATH = REPO_ROOT / "backend" / "app" / "data" / "kb_fts.db"
KALUTARA_POINT = {"type": "Point", "coordinates": [80.12, 6.58]}


class _FakeSatelliteProvider(SatelliteProvider):
    def __init__(self, *, degraded_timeout: bool = False) -> None:
        self._degraded_timeout = degraded_timeout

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
        if self._degraded_timeout:
            return SatelliteCheckResult(
                provider="GEE",
                geometry_hash=geometry_hash or "h_deg",
                status="degraded_timeout",
                degraded=True,
                degraded_reason="Simulated timeout",
            )
        return SatelliteCheckResult(
            provider="GEE",
            geometry_hash=geometry_hash or "h_ok",
            status="ok",
            cache_hit=True,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
        )


def _make_gis_index() -> GISIndex:
    kalutara_poly = Polygon([(80.05, 6.50), (80.20, 6.50), (80.20, 6.65), (80.05, 6.65), (80.05, 6.50)])
    sinharaja_wdpa = Polygon([(80.42, 6.38), (80.50, 6.38), (80.50, 6.45), (80.42, 6.45), (80.42, 6.38)])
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
) -> Any:
    def _generate_content(*, model: str, contents: Any, config: Any) -> Any:
        if sleep_seconds > 0:
            time.sleep(sleep_seconds)
        if raise_exc is not None:
            raise raise_exc
        return types.SimpleNamespace(text=response_text or "{}")

    return types.SimpleNamespace(models=types.SimpleNamespace(generate_content=_generate_content))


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
        "kb_fts_db_path": str(KB_DB_PATH),
    }
    base.update(overrides)
    return Settings(**base)


def test_production_forbids_test_auth_mode() -> None:
    unsafe = Settings(_env_file=None, environment="production", auth_mode="test")
    with pytest.raises(RuntimeError, match="AUTH_MODE=test"):
        validate_runtime_security(unsafe)


def test_cross_tenant_isolation_and_signoff_enforcement() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(settings=settings, repo=repo, kb_store=KnowledgeBaseStore(KB_DB_PATH))
    client = TestClient(app)

    batch_a = repo.create_batch(
        "tenant_a",
        {
            "label": "Kalutara Exporter Batch A",
            "idempotency_key": "idem-a-1",
            "hs_code": "4001",
            "net_mass_kg": 1200.0,
            "commodity_content_ratio": 1.0,
        },
    )
    bid = batch_a["batch_id"]
    repo.upsert_plot(
        "tenant_a",
        bid,
        "plot-1",
        {
            "plot_ref": "P-01",
            "area_ha": 1.5,
            "permit_code": "2019/1/RP/04/S/KL/0011",
            "verdict": "GREEN",
            "owner_name": "K. Perera 851234567V",
            "geometry": KALUTARA_POINT,
        },
    )
    repo.upsert_plot(
        "tenant_a",
        bid,
        "plot-2",
        {
            "plot_ref": "P-02",
            "area_ha": 1.0,
            "permit_code": "2022/1/RP/04/S/KL/0142",
            "verdict": "AMBER",
            "geometry": {"type": "Point", "coordinates": [80.13, 6.59]},
        },
    )

    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}
    headers_b = {"Authorization": "Bearer test-uid:tenant_b"}

    with client:
        # 1. Unauthenticated caller receives 401 on every workspace route
        for method, path in [
            ("GET", "/api/v1/workspace/me"),
            ("GET", "/api/v1/workspace/profile"),
            ("PATCH", "/api/v1/workspace/profile"),
            ("POST", "/api/v1/workspace/bootstrap"),
            ("GET", "/api/v1/workspace/batches"),
            ("GET", f"/api/v1/workspace/batches/{bid}"),
            ("POST", "/api/v1/workspace/batch/audit"),
            ("GET", f"/api/v1/workspace/batch/{bid}/status"),
            ("PATCH", f"/api/v1/workspace/batch/{bid}/customs"),
            ("PATCH", f"/api/v1/workspace/batch/{bid}/plots/plot-1/resolution"),
            ("GET", f"/api/v1/workspace/batch/{bid}/reserves"),
            ("POST", "/api/v1/workspace/watchdog/sweep"),
            ("POST", "/api/v1/workspace/plot/plot-1/inspect-photo"),
            ("POST", f"/api/v1/workspace/batch/{bid}/sign-off"),
            ("GET", f"/api/v1/workspace/batch/{bid}/export/traces"),
            ("GET", f"/api/v1/workspace/batch/{bid}/export/dossier"),
            ("GET", "/api/v1/workspace/ledger"),
            ("POST", "/api/v1/workspace/reset"),
        ]:
            resp = client.request(method, path)
            assert resp.status_code == 401, f"Expected 401 for unauth {method} {path}"

        # 2. Traversal / invalid UID claims rejected with 401
        for bad_token in ["test-uid:../tenant_a", "test-uid:tenant_a/batches", "test-uid:"]:
            bad_resp = client.get(
                "/api/v1/workspace/me",
                headers={"Authorization": f"Bearer {bad_token}"},
            )
            assert bad_resp.status_code == 401

        # 3. Bootstrap isolates tenant workspace and rejects privilege escalation
        escalation = client.post(
            "/api/v1/workspace/bootstrap",
            headers=headers_b,
            json={"org_name": "Tenant B Co", "role": "super_admin"},
        )
        assert escalation.status_code == 422

        boot_b = client.post(
            "/api/v1/workspace/bootstrap",
            headers=headers_b,
            json={"org_name": "Tenant B Co 0771234567", "org_type": "exporter"},
        )
        assert boot_b.status_code == 200
        ws_b = boot_b.json()["workspace"]
        assert ws_b["tenant_uid"] == "tenant_b"
        assert ws_b["role"] == "member"
        assert not contains_unmasked_pii(ws_b["org_name"])

        # 4. Tenant B is strictly blocked (404) from Tenant A's batch status, sign-off, and exports
        assert client.get(f"/api/v1/workspace/batches/{bid}", headers=headers_b).status_code == 404
        assert client.get(f"/api/v1/workspace/batch/{bid}/status", headers=headers_b).status_code == 404
        assert (
            client.patch(
                f"/api/v1/workspace/batch/{bid}/customs",
                headers=headers_b,
                json={"net_mass_kg": 900.0},
            ).status_code
            == 404
        )
        assert (
            client.patch(
                f"/api/v1/workspace/batch/{bid}/plots/plot-1/resolution",
                headers=headers_b,
                json={"resolution": "REMOVED"},
            ).status_code
            == 404
        )
        assert client.get(f"/api/v1/workspace/batch/{bid}/reserves", headers=headers_b).status_code == 404
        assert (
            client.post(
                "/api/v1/workspace/watchdog/sweep",
                headers=headers_b,
                json={"batch_id": bid},
            ).status_code
            == 404
        )
        assert (
            client.post(
                "/api/v1/workspace/plot/plot-1/inspect-photo",
                headers=headers_b,
                data={"batch_id": bid},
                files={"file": ("canopy.jpg", b"jpeg-bytes", "image/jpeg")},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/workspace/batch/{bid}/sign-off",
                headers=headers_b,
                json={
                    "officer_name": "Mallory",
                    "attest_physical_id": True,
                    "attest_original_permit": True,
                    "attest_eudr_compliance": True,
                },
            ).status_code
            == 404
        )
        assert client.get(f"/api/v1/workspace/batch/{bid}/export/traces", headers=headers_b).status_code == 404
        assert client.get(f"/api/v1/workspace/batch/{bid}/export/dossier", headers=headers_b).status_code == 404

        # Invalid resource IDs rejected with 422
        assert client.get("/api/v1/workspace/batch/bad.id!/status", headers=headers_a).status_code == 422

        # 5. Unsigned batch export is blocked for Tenant A (403)
        assert client.get(f"/api/v1/workspace/batch/{bid}/export/traces", headers=headers_a).status_code == 403
        assert client.get(f"/api/v1/workspace/batch/{bid}/export/dossier", headers=headers_a).status_code == 403

        # Missing or False attestations are rejected (422 / 400)
        assert (
            client.post(
                f"/api/v1/workspace/batch/{bid}/sign-off",
                headers=headers_a,
                json={"officer_name": "R. Fernando", "attest_physical_id": True},
            ).status_code
            == 422
        )
        assert (
            client.post(
                f"/api/v1/workspace/batch/{bid}/sign-off",
                headers=headers_a,
                json={
                    "officer_name": "R. Fernando",
                    "attest_physical_id": True,
                    "attest_original_permit": False,
                    "attest_eudr_compliance": True,
                },
            ).status_code
            == 400
        )

        # 6. Unresolved AMBER plot blocks sign-off (403)
        blocked_signoff = client.post(
            f"/api/v1/workspace/batch/{bid}/sign-off",
            headers=headers_a,
            json={
                "officer_name": "R. Fernando",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
            },
        )
        assert blocked_signoff.status_code == 403

        # 7. Resolving AMBER plot allows sign-off, updates ledger, unlocks export, and masks PII
        ok_signoff = client.post(
            f"/api/v1/workspace/batch/{bid}/sign-off",
            headers=headers_a,
            json={
                "officer_name": "R. Fernando 851234567V",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
                "plot_resolutions": [
                    {"plot_id": "plot-2", "resolution": "CONFIRMED_REPLANTING", "note": "Verified"}
                ],
            },
        )
        assert ok_signoff.status_code == 200
        signed_data = ok_signoff.json()
        assert signed_data["status"] == "APPROVED"
        assert signed_data["dossier_sha256"]
        assert not contains_unmasked_pii(json.dumps(signed_data))

        # Re-signing an APPROVED batch returns 409
        resign = client.post(
            f"/api/v1/workspace/batch/{bid}/sign-off",
            headers=headers_a,
            json={
                "officer_name": "R. Fernando",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
            },
        )
        assert resign.status_code == 409

        # Tenant A exports TRACES + dossier cleanly with zero unmasked PII
        traces_res = client.get(f"/api/v1/workspace/batch/{bid}/export/traces", headers=headers_a)
        assert traces_res.status_code == 200
        assert len(traces_res.json()["features"]) == 2

        dossier_res = client.get(f"/api/v1/workspace/batch/{bid}/export/dossier", headers=headers_a)
        assert dossier_res.status_code == 200
        assert not contains_unmasked_pii(dossier_res.text)

        # Tenant B still gets 404 on approved Tenant A exports and empty ledger
        assert client.get(f"/api/v1/workspace/batch/{bid}/export/traces", headers=headers_b).status_code == 404
        assert client.get(f"/api/v1/workspace/batch/{bid}/export/dossier", headers=headers_b).status_code == 404
        assert client.get("/api/v1/workspace/ledger", headers=headers_b).json()["entries"] == []
        assert len(client.get("/api/v1/workspace/ledger", headers=headers_a).json()["entries"]) == 2

        # Tenant B reset cannot delete Tenant A batches; Tenant A reset preserves APPROVED batch
        client.post("/api/v1/workspace/reset", headers=headers_b)
        assert repo.get_batch("tenant_a", bid) is not None
        reset_a = client.post("/api/v1/workspace/reset", headers=headers_a)
        assert reset_a.status_code == 200
        assert reset_a.json()["preserved_approved_batches"] == 1


def test_red_plot_cannot_be_overridden_and_nar_required_on_signoff() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(settings=settings, repo=repo, kb_store=KnowledgeBaseStore(KB_DB_PATH))
    client = TestClient(app)
    headers = {"Authorization": "Bearer test-uid:tenant_a"}

    tire_batch = repo.create_batch(
        "tenant_a",
        {
            "label": "HS 4011 Missing NAR",
            "idempotency_key": "idem-nar-1",
            "hs_code": "4011",
            "net_mass_kg": 500.0,
            "commodity_content_ratio": 0.2,
        },
    )
    red_batch = repo.create_batch(
        "tenant_a",
        {
            "label": "RED Plot Batch",
            "idempotency_key": "idem-red-1",
            "hs_code": "4001",
            "net_mass_kg": 500.0,
            "commodity_content_ratio": 1.0,
        },
    )
    repo.upsert_plot(
        "tenant_a",
        red_batch["batch_id"],
        "red-1",
        {"plot_ref": "R-01", "area_ha": 1.0, "verdict": "RED", "geometry": KALUTARA_POINT},
    )

    with client:
        nar_fail = client.post(
            f"/api/v1/workspace/batch/{tire_batch['batch_id']}/sign-off",
            headers=headers,
            json={
                "officer_name": "A. Silva",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
            },
        )
        assert nar_fail.status_code == 400

        red_override = client.post(
            f"/api/v1/workspace/batch/{red_batch['batch_id']}/sign-off",
            headers=headers,
            json={
                "officer_name": "A. Silva",
                "attest_physical_id": True,
                "attest_original_permit": True,
                "attest_eudr_compliance": True,
                "plot_resolutions": [{"plot_id": "red-1", "resolution": "CONFIRMED_REPLANTING"}],
            },
        )
        assert red_override.status_code == 403


# ---------------------------------------------------------------------------
# Firestore Security Rules Parser & Evaluator Unit Test
# ---------------------------------------------------------------------------


@dataclass
class _RuleBlock:
    segment_patterns: list[str]
    allows: list[tuple[set[str], str]] = field(default_factory=list)
    children: list[_RuleBlock] = field(default_factory=list)


def _strip_comments(text: str) -> str:
    return "\n".join(line for line in text.splitlines() if not line.strip().startswith("//"))


def _parse_firestore_rules(rules_text: str) -> list[_RuleBlock]:
    cleaned = _strip_comments(rules_text)
    header = "match /databases/{database}/documents"
    doc_idx = cleaned.find(header)
    assert doc_idx != -1, "Missing /databases/{database}/documents block"
    brace_start = cleaned.find("{", doc_idx + len(header))
    assert brace_start != -1

    def _find_matching_brace(src: str, open_idx: int) -> int:
        depth = 0
        for idx in range(open_idx, len(src)):
            if src[idx] == "{":
                depth += 1
            elif src[idx] == "}":
                depth -= 1
                if depth == 0:
                    return idx
        raise ValueError("Unbalanced braces in firestore.rules")

    def _parse_body(body: str) -> list[_RuleBlock]:
        blocks: list[_RuleBlock] = []
        pos = 0
        while pos < len(body):
            m = re.search(r"match\s+(\S+)\s*\{", body[pos:])
            if not m:
                break
            path_expr = m.group(1).strip("/")
            open_idx = pos + m.end() - 1
            close_idx = _find_matching_brace(body, open_idx)
            inner = body[open_idx + 1 : close_idx]
            block = _RuleBlock(segment_patterns=path_expr.split("/") if path_expr else [])
            # Parse direct allow statements inside this block (excluding nested match blocks)
            direct_only = re.sub(r"match\s+\S+\s*\{.*", "", inner, flags=re.DOTALL)
            for allow_m in re.finditer(r"allow\s+([^:]+):\s*if\s+([^;]+);", direct_only):
                ops = {op.strip() for op in allow_m.group(1).split(",")}
                cond = allow_m.group(2).strip()
                block.allows.append((ops, cond))
            block.children = _parse_body(inner)
            blocks.append(block)
            pos = close_idx + 1
        return blocks

    doc_end = _find_matching_brace(cleaned, brace_start)
    return _parse_body(cleaned[brace_start + 1 : doc_end])


def _match_segments(
    patterns: list[str],
    path_segs: list[str],
    captures: dict[str, str],
) -> tuple[bool, list[str], dict[str, str]]:
    idx = 0
    new_caps = dict(captures)
    for pat in patterns:
        if pat.startswith("{") and pat.endswith("=**}"):
            return True, [], new_caps
        if idx >= len(path_segs):
            return False, path_segs, captures
        if pat.startswith("{") and pat.endswith("}"):
            new_caps[pat[1:-1]] = path_segs[idx]
        elif pat != path_segs[idx]:
            return False, path_segs, captures
        idx += 1
    return True, path_segs[idx:], new_caps


def _eval_condition(cond: str, auth_uid: str | None, captures: dict[str, str]) -> bool:
    if cond == "false":
        return False
    if cond == "true":
        return True
    if cond == "request.auth != null && request.auth.uid == tenantUid":
        return auth_uid is not None and auth_uid == captures.get("tenantUid")
    raise AssertionError(f"Unexpected condition in firestore.rules: {cond}")


def _evaluate_rules(blocks: list[_RuleBlock], path: str, op: str, auth_uid: str | None) -> bool:
    segs = [s for s in path.strip("/").split("/") if s]

    def _walk(node_list: list[_RuleBlock], rem: list[str], caps: dict[str, str]) -> bool:
        allowed = False
        for blk in node_list:
            matched, next_rem, next_caps = _match_segments(blk.segment_patterns, rem, caps)
            if not matched:
                continue
            if not next_rem:
                for ops, cond in blk.allows:
                    if op in ops and _eval_condition(cond, auth_uid, next_caps):
                        allowed = True
            if blk.children and next_rem:
                if _walk(blk.children, next_rem, next_caps):
                    allowed = True
        return allowed

    return _walk(blocks, segs, {})


def test_firestore_security_rules_deny_cross_tenant_and_client_writes() -> None:
    rules_text = (REPO_ROOT / "firestore.rules").read_text(encoding="utf-8")
    blocks = _parse_firestore_rules(rules_text)

    tenant_paths = [
        "/workspaces/tenant_a",
        "/workspaces/tenant_a/batches/b1",
        "/workspaces/tenant_a/batches/b1/plots/p1",
        "/workspaces/tenant_a/annual_ledger/2026_P1",
    ]
    for path in tenant_paths:
        # Unauthenticated denied
        assert _evaluate_rules(blocks, path, "read", None) is False
        assert _evaluate_rules(blocks, path, "write", None) is False
        # Cross-tenant denied
        assert _evaluate_rules(blocks, path, "read", "tenant_b") is False
        assert _evaluate_rules(blocks, path, "write", "tenant_b") is False
        # Same-tenant may read, NEVER write directly from client SDK
        assert _evaluate_rules(blocks, path, "read", "tenant_a") is True
        assert _evaluate_rules(blocks, path, "write", "tenant_a") is False

    server_only_paths = [
        "/satellite_cache/hash123",
        "/system_telemetry/rate_limits/buckets/rl_1",
        "/api_usage_logs/log1",
        "/unknown_collection/doc1",
    ]
    for path in server_only_paths:
        assert _evaluate_rules(blocks, path, "read", None) is False
        assert _evaluate_rules(blocks, path, "read", "tenant_a") is False
        assert _evaluate_rules(blocks, path, "write", "tenant_a") is False


# ---------------------------------------------------------------------------
# Distributed Rate Limits & DAILY_GEMINI_CAP Tests
# ---------------------------------------------------------------------------


def test_vision_hourly_limit_and_failed_upstream_refund() -> None:
    repo = InMemoryFirestoreRepository()
    # 1. Timeout and 5xx upstream failures do NOT increment hourly Vision counter or daily cap
    timeout_gw = AIGateway(
        _make_settings(gemini_timeout_seconds=0.05, rate_limit_vision_per_hour=2),
        repo,
        genai_client=_make_fake_genai_client(sleep_seconds=0.25),
    )
    app_timeout = create_app(
        settings=_make_settings(gemini_timeout_seconds=0.05, rate_limit_vision_per_hour=2),
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=timeout_gw,
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    with TestClient(app_timeout) as client:
        for _ in range(3):
            resp = client.post(
                "/api/v1/plot/intake-document",
                files={"file": ("deed.jpg", b"jpeg-bytes", "image/jpeg")},
                headers={"X-Forwarded-For": "203.0.113.10"},
            )
            assert resp.status_code == 200
            assert resp.json()["degraded"] is True

    # 2. Upstream 5xx error also refunds hourly quota
    err_gw = AIGateway(
        _make_settings(rate_limit_vision_per_hour=2),
        repo,
        genai_client=_make_fake_genai_client(raise_exc=RuntimeError("503 upstream down")),
    )
    app_err = create_app(
        settings=_make_settings(rate_limit_vision_per_hour=2),
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=err_gw,
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    with TestClient(app_err) as client:
        for _ in range(3):
            resp = client.post(
                "/api/v1/plot/intake-document",
                files={"file": ("deed.jpg", b"jpeg-bytes", "image/jpeg")},
                headers={"X-Forwarded-For": "203.0.113.10"},
            )
            assert resp.status_code == 200
            assert resp.json()["degraded"] is True

    # 3. Successful calls enforce 10/hr across two separate app instances sharing one repo
    ok_payload = json.dumps({"detected_language": "en", "legality_tier": 1, "fields": {}})
    settings_10 = _make_settings(rate_limit_vision_per_hour=10, daily_gemini_cap=50)
    app1 = create_app(
        settings=settings_10,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings_10, repo, genai_client=_make_fake_genai_client(response_text=ok_payload)),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    app2 = create_app(
        settings=settings_10,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings_10, repo, genai_client=_make_fake_genai_client(response_text=ok_payload)),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    with TestClient(app1) as c1, TestClient(app2) as c2:
        for i in range(10):
            target = c1 if i % 2 == 0 else c2
            ok = target.post(
                "/api/v1/plot/intake-document",
                files={"file": ("deed.jpg", b"jpeg-bytes", "image/jpeg")},
                headers={"X-Forwarded-For": "203.0.113.10"},
            )
            assert ok.status_code == 200

        blocked = c2.post(
            "/api/v1/plot/intake-document",
            files={"file": ("deed.jpg", b"jpeg-bytes", "image/jpeg")},
            headers={"X-Forwarded-For": "203.0.113.10"},
        )
        assert blocked.status_code == 429
        assert int(blocked.headers["retry-after"]) >= 1


def test_audit_and_qa_hourly_limits_and_satellite_failure_refund() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings(rate_limit_audit_per_hour=20, rate_limit_atlas_per_hour=15)

    # Degraded satellite timeout refunds audit quota
    timeout_app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(degraded_timeout=True),
        ai_gateway=AIGateway(settings, repo),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    req_body = {"geometry": KALUTARA_POINT, "declared_area_ha": 1.1, "legality_tier": 1, "language": "en"}
    with TestClient(timeout_app) as client:
        for _ in range(3):
            res = client.post("/api/v1/plot/audit", json=req_body, headers={"X-Forwarded-For": "198.51.100.2"})
            assert res.status_code == 200
            assert res.json()["satellite"]["status"] == "degraded_timeout"

    # Successful audits hit 20/hr limit on 21st request
    ok_app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    with TestClient(ok_app) as client:
        for _ in range(20):
            res = client.post("/api/v1/plot/audit", json=req_body, headers={"X-Forwarded-For": "198.51.100.2"})
            assert res.status_code == 200
        blocked = client.post("/api/v1/plot/audit", json=req_body, headers={"X-Forwarded-For": "198.51.100.2"})
        assert blocked.status_code == 429
        assert "Retry-After" in blocked.headers

    # Q&A 15/hr distributed limiter check + refund
    limiter = DistributedRateLimiter(repo, settings)
    for _ in range(15):
        limiter.reserve_hourly_quota("atlas_qa", "198.51.100.9", settings.rate_limit_atlas_per_hour)
    with pytest.raises(RateLimitExceededError):
        limiter.reserve_hourly_quota("atlas_qa", "198.51.100.9", settings.rate_limit_atlas_per_hour)
    # Refunding after a failed call allows one retry
    from app.core.rate_limit import hourly_bucket_key

    limiter.refund_hourly_quota(hourly_bucket_key("atlas_qa", "198.51.100.9"))
    _, count_after_refund = limiter.reserve_hourly_quota("atlas_qa", "198.51.100.9", settings.rate_limit_atlas_per_hour)
    assert count_after_refund == 15


def test_daily_gemini_cap_keeps_deterministic_and_kb_endpoints_functional() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings(daily_gemini_cap=1, rate_limit_public_read_per_hour=120)
    ok_payload = json.dumps({"detected_language": "en", "legality_tier": 1, "fields": {}})
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        ai_gateway=AIGateway(settings, repo, genai_client=_make_fake_genai_client(response_text=ok_payload)),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )

    with TestClient(app) as client:
        # Exhaust DAILY_GEMINI_CAP=1 via Vision
        first = client.post(
            "/api/v1/plot/intake-document",
            files={"file": ("deed1.jpg", b"jpeg-bytes", "image/jpeg")},
        )
        assert first.status_code == 200

        capped = client.post(
            "/api/v1/plot/intake-document",
            files={"file": ("deed2.jpg", b"jpeg-bytes", "image/jpeg")},
        )
        assert capped.status_code == 429
        assert "budget reached" in capped.json()["detail"].lower()

        # Deterministic geometry, HDX, WDPA, cached satellite, FTS5 KB, and GN search stay 100% functional
        audit_res = client.post(
            "/api/v1/plot/audit",
            json={
                "geometry": KALUTARA_POINT,
                "declared_area_ha": 1.1,
                "legality_tier": 1,
                "language": "en",
                "include_ai_explanation": True,
            },
        )
        assert audit_res.status_code == 200
        body = audit_res.json()
        assert body["verdict"]["verdict"] == "GREEN"
        l3_step = next(s for s in body["trace_steps"] if s["step_id"] == "L3_VERDICT_EXPLANATION")
        assert l3_step["details"]["used_fallback"] is True
        assert l3_step["details"]["daily_cap_reached"] is True

        assert client.get("/api/v1/plot/nearby-reserves?lat=6.58&lon=80.12").status_code == 200
        assert client.get("/api/v1/plot/gn-search?q=Ihala").status_code == 200
        assert client.get("/api/v1/kb/search?q=polygon").status_code == 200


def test_xff_rightmost_hop_prevents_ip_spoofing() -> None:
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": [(b"x-forwarded-for", b"1.2.3.4, 203.0.113.77")],
        "client": ("10.0.0.1", 12345),
    }
    req = Request(scope)
    assert extract_client_ip(req, trusted_proxy_hops=1) == "203.0.113.77"


def test_cross_tenant_and_unauth_isolation_on_group_crud_and_append() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=_make_gis_index(),
        satellite_provider=_FakeSatelliteProvider(),
        kb_store=KnowledgeBaseStore(KB_DB_PATH),
    )
    tenant_a = {"Authorization": "Bearer test-uid:iso_group_a"}
    tenant_b = {"Authorization": "Bearer test-uid:iso_group_b"}
    append_body = {
        "plots_geojson": {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {"plot_ref": "ISO-1", "declared_area_ha": 1.0, "owner_name": "K. Perera"},
                    "geometry": KALUTARA_POINT,
                }
            ],
        }
    }

    with TestClient(app) as client:
        # Unauthenticated requests blocked with 401
        assert client.post("/api/v1/workspace/batches", json={"label": "Unauth"}).status_code == 401
        assert client.patch("/api/v1/workspace/batch/missing", json={"label": "Unauth"}).status_code == 401
        assert client.delete("/api/v1/workspace/batch/missing").status_code == 401
        assert client.post("/api/v1/workspace/batch/missing/plots", json=append_body).status_code == 401

        # Tenant A creates a group
        created = client.post("/api/v1/workspace/batches", headers=tenant_a, json={"label": "Tenant A Group"})
        assert created.status_code == 201
        bid = created.json()["batch_id"]

        # Tenant B is strictly blocked (404) from renaming, appending to, or deleting Tenant A's group
        assert (
            client.patch(
                f"/api/v1/workspace/batch/{bid}",
                headers=tenant_b,
                json={"label": "Hijack"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/workspace/batch/{bid}/plots",
                headers=tenant_b,
                json=append_body,
            ).status_code
            == 404
        )
        assert client.delete(f"/api/v1/workspace/batch/{bid}", headers=tenant_b).status_code == 404

        # Tenant A group remains intact
        fetched = client.get(f"/api/v1/workspace/batches/{bid}", headers=tenant_a)
        assert fetched.status_code == 200
        assert fetched.json()["label"] == "Tenant A Group"


def test_workspace_profile_get_patch_validation_pii_and_tenant_isolation() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = create_app(settings=settings, repo=repo, kb_store=KnowledgeBaseStore(KB_DB_PATH))

    tenant_a = {"Authorization": "Bearer test-uid:prof_tenant_a"}
    tenant_b = {"Authorization": "Bearer test-uid:prof_tenant_b"}

    b_approved = repo.create_batch(
        "prof_tenant_a",
        {"label": "Approved Batch", "idempotency_key": "prof-a-1"},
    )
    repo.approve_batch("prof_tenant_a", b_approved["batch_id"], "Officer", "sha256-test")
    repo.create_batch(
        "prof_tenant_a",
        {"label": "Active Draft", "idempotency_key": "prof-a-2"},
    )
    repo.record_annual_ledger("prof_tenant_a", 2026, "KL-1", 1200.0, 1.0, b_approved["batch_id"])

    with TestClient(app) as client:
        # Initial GET initializes workspace and returns summary counts
        get_a = client.get("/api/v1/workspace/profile", headers=tenant_a)
        assert get_a.status_code == 200
        data_a = get_a.json()
        assert data_a["workspace"]["tenant_uid"] == "prof_tenant_a"
        assert data_a["workspace"]["org_name"] == "Workspace"
        assert data_a["workspace"]["org_type"] == "exporter"
        assert data_a["summary"]["total_groups"] == 2
        assert data_a["summary"]["active_groups"] == 1
        assert data_a["summary"]["approved_groups"] == 1

        # Reject invalid payloads: empty update, blank name, bad org_type, privilege escalation
        assert client.patch("/api/v1/workspace/profile", headers=tenant_a, json={}).status_code == 422
        assert client.patch("/api/v1/workspace/profile", headers=tenant_a, json={"org_name": "   "}).status_code == 422
        assert (
            client.patch(
                "/api/v1/workspace/profile",
                headers=tenant_a,
                json={"org_type": "invalid"},
            ).status_code
            == 422
        )
        assert client.patch(
            "/api/v1/workspace/profile",
            headers=tenant_a,
            json={"org_name": "X", "role": "super_admin"},
        ).status_code == 422
        assert client.patch(
            "/api/v1/workspace/profile",
            headers=tenant_a,
            json={"org_name": "X", "tenant_uid": "prof_tenant_b"},
        ).status_code == 422

        # Valid PATCH persists and masks NIC/phone PII
        patch_a = client.patch(
            "/api/v1/workspace/profile",
            headers=tenant_a,
            json={"org_name": "Ceylon Rubber Co 0771234567", "org_type": "auditor"},
        )
        assert patch_a.status_code == 200
        patched_ws = patch_a.json()["workspace"]
        assert patched_ws["org_type"] == "auditor"
        assert "0771234567" not in patched_ws["org_name"]
        assert not contains_unmasked_pii(patched_ws["org_name"])

        # Subsequent GET reflects persisted update
        get_a2 = client.get("/api/v1/workspace/profile", headers=tenant_a)
        assert get_a2.status_code == 200
        assert get_a2.json()["workspace"]["org_type"] == "auditor"
        assert get_a2.json()["workspace"]["org_name"] == patched_ws["org_name"]

        # Tenant B update never affects Tenant A
        patch_b = client.patch(
            "/api/v1/workspace/profile",
            headers=tenant_b,
            json={"org_name": "Forest Watch NGO", "org_type": "ngo"},
        )
        assert patch_b.status_code == 200
        assert patch_b.json()["workspace"]["tenant_uid"] == "prof_tenant_b"
        assert patch_b.json()["summary"]["total_groups"] == 0

        get_a_after_b = client.get("/api/v1/workspace/profile", headers=tenant_a)
        assert get_a_after_b.json()["workspace"]["org_name"] == patched_ws["org_name"]
        assert get_a_after_b.json()["workspace"]["org_type"] == "auditor"

        # Cross-tenant duplicate must return 404 and never leak Tenant A's batch
        cross_dup = client.post(
            f"/api/v1/workspace/batch/{b_approved['batch_id']}/duplicate",
            headers=tenant_b,
            json={},
        )
        assert cross_dup.status_code == 404
