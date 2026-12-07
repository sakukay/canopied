"""Version 1 REST endpoints."""

from app.api.v1.health import router as health_router
from app.api.v1.kb import router as kb_router
from app.api.v1.plot import router as plot_router
from app.api.v1.workspace import router as workspace_router

__all__ = [
    "health_router",
    "kb_router",
    "plot_router",
    "workspace_router",
]
