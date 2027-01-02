"""Application settings loaded from the single repo-root .env file."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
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
    cors_origins: str = Field(
        default="http://localhost:3000",
        validation_alias=AliasChoices("cors_origins", "cors_allow_origins"),
    )
    daily_gemini_cap: int = 200
    rate_limit_vision_per_hour: int = 10
    rate_limit_audit_per_hour: int = 20
    rate_limit_atlas_per_hour: int = 15
    rate_limit_public_read_per_hour: int = 120
    rate_limit_imagery_refresh_per_hour: int = 60
    trusted_proxy_hops: int = 1

    # AI model config (strictly read from .env; never hardcoded)
    atlas_mode: Literal["agent", "legacy"] = "agent"
    atlas_max_tool_calls: int = 5
    atlas_max_attachments: int = 6
    gemini_api_key: SecretStr | None = None
    gemini_billed_tier: bool = True
    gemini_vision_model: str = ""
    gemini_explainer_model: str = ""
    gemini_atlas_model: str = ""
    gemini_atlas_vision_model: str = ""
    gemini_timeout_seconds: float = 20.0
    max_upload_bytes: int = 5 * 1024 * 1024

    # Optional detached external document cross-verifier / fallback (strictly from .env)
    external_ai_gateway_url: str = ""
    external_ai_gateway_key: SecretStr | None = None
    secondary_verifier_model: str = ""
    external_ai_timeout_seconds: float = 8.0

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
    gis_data_gcs_bucket: str | None = None
    gis_data_gcs_prefix: str = ""
    load_gis_on_startup: bool = True
    kb_fts_db_path: str = "./app/data/kb_fts.db"

    @property
    def resolved_atlas_vision_model(self) -> str:
        """Resolve multimodal attachment model strictly from external env config."""
        return (
            self.gemini_atlas_vision_model.strip()
            or self.gemini_vision_model.strip()
            or self.gemini_atlas_model.strip()
        )

    @property
    def cors_origin_list(self) -> list[str]:
        """Return non-empty trimmed CORS origins."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def normalized_gis_gcs_bucket(self) -> str | None:
        """Return normalized GCS bucket name without gs:// prefix or trailing slash."""
        raw = (self.gis_data_gcs_bucket or "").strip()
        if raw.lower().startswith("gs://"):
            raw = raw[5:]
        raw = raw.strip("/")
        return raw or None

    @property
    def normalized_gis_gcs_prefix(self) -> str:
        """Return normalized GCS object prefix without leading or trailing slashes."""
        return (self.gis_data_gcs_prefix or "").strip().strip("/")

    @property
    def rule_pack_path(self) -> Path:
        """Return absolute path to the active compliance rule-pack JSON."""
        return BACKEND_DIR / "rule_packs" / f"{self.active_rule_pack}.json"

    @property
    def resolved_gis_data_dir(self) -> Path:
        """Resolve GIS data directory relative to backend/ when not absolute."""
        raw = Path(self.gis_data_dir)
        if raw.is_absolute():
            return raw
        return (BACKEND_DIR / raw).resolve()

    @property
    def resolved_kb_fts_db_path(self) -> Path:
        """Resolve read-only SQLite FTS5 knowledge base path relative to backend/."""
        raw = Path(self.kb_fts_db_path)
        if raw.is_absolute():
            return raw
        return (BACKEND_DIR / raw).resolve()


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
