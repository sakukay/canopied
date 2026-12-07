"""FastAPI application entrypoint and factory."""

from __future__ import annotations

from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.health import router as health_router
from app.api.v1.workspace import router as workspace_router
from app.core.auth import validate_runtime_security
from app.core.config import Settings, get_settings
from app.db.firestore_repo import FirestoreRepository, build_firestore_repo
from app.domain.rule_pack import load_rule_pack


def create_app(
    settings: Settings | None = None,
    repo: FirestoreRepository | None = None,
) -> FastAPI:
    """Construct configured FastAPI application instance."""
    resolved_settings = settings or get_settings()
    resolved_repo = repo or build_firestore_repo(resolved_settings)

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        validate_runtime_security(resolved_settings)
        application.state.settings = resolved_settings
        application.state.repo = resolved_repo
        application.state.rule_pack = load_rule_pack(resolved_settings.rule_pack_path)
        application.state.gis_loaded = False
        yield

    application = FastAPI(
        title=resolved_settings.app_name,
        version="0.1.0",
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings
    application.state.repo = resolved_repo
    application.state.rule_pack = load_rule_pack(resolved_settings.rule_pack_path)
    application.state.gis_loaded = False

    application.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @application.middleware("http")
    async def add_security_headers(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response

    application.include_router(health_router, prefix="/api/v1")
    application.include_router(workspace_router, prefix="/api/v1")
    return application


app = create_app()
