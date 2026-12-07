"""Health check endpoint."""

from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from app.core.config import Settings
from app.db.firestore_repo import FirestoreRepository

router = APIRouter(tags=["system"])


class HealthResponse(BaseModel):
    """System readiness and configuration summary."""

    status: str
    app_name: str
    assistant_name: str
    active_rule_pack: str
    satellite_provider: str
    gemini_model: str
    firestore_ok: bool
    gis_loaded: bool


@router.get("/health", response_model=HealthResponse)
async def get_health(request: Request) -> HealthResponse:
    """Return service health, active rule pack, and dependency readiness."""
    settings: Settings = request.app.state.settings
    repo: FirestoreRepository = request.app.state.repo
    gis_loaded: bool = bool(getattr(request.app.state, "gis_loaded", False))
    gemini_model = settings.gemini_vision_model or settings.gemini_explainer_model or ""

    return HealthResponse(
        status="ok",
        app_name=settings.app_name,
        assistant_name=settings.assistant_name,
        active_rule_pack=settings.active_rule_pack,
        satellite_provider=settings.satellite_provider,
        gemini_model=gemini_model,
        firestore_ok=repo.ping(),
        gis_loaded=gis_loaded,
    )
