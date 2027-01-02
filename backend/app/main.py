"""FastAPI application entrypoint and factory."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.atlas import router as atlas_router
from app.api.v1.health import router as health_router
from app.api.v1.kb import router as kb_router
from app.api.v1.plot import router as plot_router
from app.api.v1.system import router as system_router
from app.api.v1.workspace import router as workspace_router
from app.api.v1.workspace import workspaces_alias_router
from app.core.auth import validate_runtime_security
from app.core.config import Settings, get_settings
from app.core.rate_limit import DistributedRateLimiter
from app.db.firestore_repo import FirestoreRepository, build_firestore_repo
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.gis_index import GISIndex
from app.domain.pii import PIIRedactingLogFilter
from app.domain.rule_pack import load_rule_pack
from app.services.adk_pipeline import PlotAuditPipeline
from app.services.ai_gateway import AIGateway
from app.services.atlas_agent import AtlasAgentService
from app.services.batch_audit_service import BatchAuditService
from app.services.gis_bootstrap import load_startup_gis_index
from app.services.satellite_gateway import SatelliteProvider, build_satellite_provider

logger = logging.getLogger(__name__)


def _install_pii_log_filter() -> None:
    """Attach PIIRedactingLogFilter once to the app logger and root handlers."""
    for target in (logging.getLogger(), logging.getLogger("uvicorn.error")):
        if not any(isinstance(flt, PIIRedactingLogFilter) for flt in target.filters):
            target.addFilter(PIIRedactingLogFilter())


def create_app(
    settings: Settings | None = None,
    repo: FirestoreRepository | None = None,
    gis_index: GISIndex | None = None,
    satellite_provider: SatelliteProvider | None = None,
    ai_gateway: AIGateway | None = None,
    kb_store: KnowledgeBaseStore | None = None,
) -> FastAPI:
    """Construct configured FastAPI application instance."""
    _install_pii_log_filter()
    resolved_settings = settings or get_settings()
    resolved_repo = repo or build_firestore_repo(resolved_settings)
    resolved_satellite_provider = satellite_provider or build_satellite_provider(
        resolved_settings,
        resolved_repo,
    )
    resolved_ai_gateway = ai_gateway or AIGateway(resolved_settings, resolved_repo)
    resolved_kb_store = kb_store or KnowledgeBaseStore(resolved_settings.resolved_kb_fts_db_path)
    resolved_rate_limiter = DistributedRateLimiter(resolved_repo, resolved_settings)

    def _build_pipeline(application: FastAPI) -> PlotAuditPipeline:
        return PlotAuditPipeline(
            settings=application.state.settings,
            rule_pack=application.state.rule_pack,
            gis_index=application.state.gis_index,
            satellite_provider=application.state.satellite_provider,
            ai_gateway=application.state.ai_gateway,
            kb_store=application.state.kb_store,
        )

    def _build_atlas_agent(application: FastAPI) -> AtlasAgentService:
        return AtlasAgentService(
            settings=application.state.settings,
            repo=application.state.repo,
            gis_index=application.state.gis_index,
            ai_gateway=application.state.ai_gateway,
            kb_store=application.state.kb_store,
            plot_pipeline=application.state.adk_pipeline,
            batch_audit_service=application.state.batch_audit_service,
            rule_pack=application.state.rule_pack,
        )

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        validate_runtime_security(resolved_settings)
        application.state.settings = resolved_settings
        application.state.repo = resolved_repo
        application.state.satellite_provider = resolved_satellite_provider
        application.state.ai_gateway = resolved_ai_gateway
        application.state.kb_store = resolved_kb_store
        application.state.rate_limiter = resolved_rate_limiter
        application.state.rule_pack = load_rule_pack(resolved_settings.rule_pack_path)
        if gis_index is not None:
            application.state.gis_index = gis_index
            application.state.gis_loaded = gis_index.is_loaded
        else:
            loaded_index = load_startup_gis_index(resolved_settings)
            application.state.gis_index = loaded_index
            application.state.gis_loaded = bool(loaded_index and loaded_index.is_loaded)
        application.state.adk_pipeline = _build_pipeline(application)
        application.state.batch_audit_service = BatchAuditService(
            settings=resolved_settings,
            repo=resolved_repo,
            rule_pack=application.state.rule_pack,
        )
        application.state.atlas_agent = _build_atlas_agent(application)
        try:
            yield
        finally:
            await application.state.batch_audit_service.shutdown()

    application = FastAPI(
        title=resolved_settings.app_name,
        version="0.1.0",
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings
    application.state.repo = resolved_repo
    application.state.satellite_provider = resolved_satellite_provider
    application.state.ai_gateway = resolved_ai_gateway
    application.state.kb_store = resolved_kb_store
    application.state.rate_limiter = resolved_rate_limiter
    application.state.rule_pack = load_rule_pack(resolved_settings.rule_pack_path)
    application.state.gis_index = gis_index
    application.state.gis_loaded = gis_index.is_loaded if gis_index is not None else False
    application.state.adk_pipeline = _build_pipeline(application)
    application.state.batch_audit_service = BatchAuditService(
        settings=resolved_settings,
        repo=resolved_repo,
        rule_pack=application.state.rule_pack,
    )
    application.state.atlas_agent = _build_atlas_agent(application)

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
    application.include_router(plot_router, prefix="/api/v1")
    application.include_router(kb_router, prefix="/api/v1")
    application.include_router(workspace_router, prefix="/api/v1")
    application.include_router(workspaces_alias_router, prefix="/api/v1")
    application.include_router(atlas_router, prefix="/api/v1")
    application.include_router(system_router, prefix="/api/v1")
    return application


app = create_app()
