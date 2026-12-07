"""Application settings loaded from the single repo-root .env file."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]
ROOT_ENV_FILE = REPO_ROOT / ".env"


class Settings(BaseSettings):
    """Typed runtime configuration sourced from repo-root .env and process env."""

    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Configurable branding (zero hardcoded names outside config.py / brand.ts)
    app_name: str = "Canopied"
    assistant_name: str = "Atlas"

    # Runtime & auth
    environment: Literal["development", "staging", "production", "test"] = "development"
    auth_mode: Literal["firebase", "test"] = "firebase"
    active_rule_pack: str = "EUDR_SL_RUBBER_2026"
    cors_origins: str = "http://localhost:3000"
    daily_gemini_cap: int = 200

    # AI model config (strictly read from .env; never hardcoded)
    gemini_api_key: SecretStr | None = None
    gemini_billed_tier: bool = True
    gemini_vision_model: str = ""
    gemini_explainer_model: str = ""
    gemini_atlas_model: str = ""
    gemini_timeout_seconds: float = 20.0
    max_upload_bytes: int = 5 * 1024 * 1024

    # Satellite provider
    satellite_provider: str = "gee"
    gee_project_id: str | None = None
    gee_service_account_email: str | None = None
    gee_service_account_key_path: str | None = None
    gee_timeout_seconds: float = 15.0
    gee_max_concurrency: int = 5
    gee_cloud_fallback_threshold_pct: float = 80.0
    gee_jrc_forest_fraction_threshold: float = 0.05
    satellite_cache_ttl_seconds: int = 21600

    # Firebase Admin & Cloud Firestore
    firebase_project_id: str | None = None
    google_application_credentials: str | None = None

    # Local git-ignored GIS directory (relative paths resolve against backend/)
    gis_data_dir: str = "./data"
    load_gis_on_startup: bool = True
    kb_fts_db_path: str = "./app/data/kb_fts.db"

    @property
    def cors_origin_list(self) -> list[str]:
        """Return non-empty trimmed CORS origins."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def rule_pack_path(self) -> Path:
        """Return absolute path to the active compliance rule-pack JSON."""
        return REPO_ROOT / "backend" / "rule_packs" / f"{self.active_rule_pack}.json"

    @property
    def resolved_gis_data_dir(self) -> Path:
        """Resolve GIS data directory relative to backend/ when not absolute."""
        raw = Path(self.gis_data_dir)
        if raw.is_absolute():
            return raw
        return (REPO_ROOT / "backend" / raw).resolve()

    @property
    def resolved_kb_fts_db_path(self) -> Path:
        """Resolve read-only SQLite FTS5 knowledge base path relative to backend/."""
        raw = Path(self.kb_fts_db_path)
        if raw.is_absolute():
            return raw
        return (REPO_ROOT / "backend" / raw).resolve()


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
