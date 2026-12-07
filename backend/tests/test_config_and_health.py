"""Tests for root .env settings resolution, security guards, and /api/v1/health."""

from __future__ import annotations

from pathlib import Path

import pytest
from app.core.auth import validate_runtime_security
from app.core.config import REPO_ROOT, ROOT_ENV_FILE, Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.main import create_app
from fastapi.testclient import TestClient


def test_root_env_path_points_to_repo_root() -> None:
    assert ROOT_ENV_FILE == REPO_ROOT / ".env"
    assert (REPO_ROOT / ".env.example").is_file()


def test_settings_ignores_frontend_extra_keys_and_has_no_hardcoded_models(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text(
        "\n".join(
            [
                "APP_NAME=CustomTree",
                "ASSISTANT_NAME=Guide",
                "NEXT_PUBLIC_APP_NAME=CustomTree",
                "NEXT_PUBLIC_FIREBASE_API_KEY=public-web-key",
                "GEMINI_VISION_MODEL=model-vision-test",
                "CORS_ORIGINS=http://localhost:3000, https://example.com",
            ]
        ),
        encoding="utf-8",
    )
    monkeypatch.delenv("APP_NAME", raising=False)
    monkeypatch.delenv("ASSISTANT_NAME", raising=False)
    monkeypatch.delenv("GEMINI_VISION_MODEL", raising=False)

    settings = Settings(_env_file=env_file)
    assert settings.app_name == "CustomTree"
    assert settings.assistant_name == "Guide"
    assert settings.gemini_vision_model == "model-vision-test"
    assert settings.cors_origin_list == ["http://localhost:3000", "https://example.com"]

    # Default model fields must stay blank when unset (never hardcoded)
    empty_env = tmp_path / ".empty.env"
    empty_env.write_text("", encoding="utf-8")
    defaults = Settings(_env_file=empty_env)
    assert defaults.gemini_vision_model == ""
    assert defaults.gemini_explainer_model == ""
    assert defaults.gemini_atlas_model == ""


def test_cors_allow_origins_alias_and_gcs_bucket_normalization(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("CORS_ORIGINS", raising=False)
    monkeypatch.setenv(
        "CORS_ALLOW_ORIGINS",
        "https://preview.hosted.app, http://localhost:3000 ",
    )
    monkeypatch.setenv("GIS_DATA_GCS_BUCKET", "gs://private-gis-bucket/")
    monkeypatch.setenv("GIS_DATA_GCS_PREFIX", "/canopied/gis/")

    settings = Settings(_env_file=None)
    assert settings.cors_origin_list == [
        "https://preview.hosted.app",
        "http://localhost:3000",
    ]
    assert settings.normalized_gis_gcs_bucket == "private-gis-bucket"
    assert settings.normalized_gis_gcs_prefix == "canopied/gis"


def test_production_forbids_test_auth_mode() -> None:
    unsafe = Settings(_env_file=None, environment="production", auth_mode="test")
    with pytest.raises(RuntimeError, match="AUTH_MODE=test"):
        validate_runtime_security(unsafe)


def test_health_endpoint_returns_expected_contract_and_security_headers() -> None:
    settings = Settings(
        _env_file=None,
        environment="test",
        auth_mode="test",
        app_name="Canopied",
        assistant_name="Atlas",
        gemini_vision_model="test-vision-model",
    )
    app = create_app(settings=settings, repo=InMemoryFirestoreRepository())

    with TestClient(app) as client:
        response = client.get("/api/v1/health")

    assert response.status_code == 200
    payload = response.json()
    assert payload == {
        "status": "ok",
        "app_name": "Canopied",
        "assistant_name": "Atlas",
        "active_rule_pack": "EUDR_SL_RUBBER_2026",
        "satellite_provider": "gee",
        "gemini_model": "test-vision-model",
        "firestore_ok": True,
        "gis_loaded": False,
    }
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "strict-origin-when-cross-origin"
