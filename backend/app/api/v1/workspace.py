"""Tenant-isolated workspace skeleton endpoints."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.core.auth import AuthenticatedUser, get_current_user
from app.db.firestore_repo import FirestoreRepository

router = APIRouter(prefix="/workspace", tags=["workspace"])


def _get_repo(request: Request) -> FirestoreRepository:
    return request.app.state.repo


@router.get("/batches")
async def list_workspace_batches(
    request: Request,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """List paginated batches owned strictly by the authenticated tenant."""
    repo = _get_repo(request)
    batches = repo.list_batches(current_user.uid, limit=limit, offset=offset)
    return {
        "tenant_uid": current_user.uid,
        "limit": limit,
        "offset": offset,
        "batches": batches,
    }


@router.get("/batches/{batch_id}")
async def get_workspace_batch(
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Fetch a single batch scoped strictly to the authenticated tenant."""
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    return batch


@router.post("/reset")
async def reset_workspace_drafts(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, int]:
    """Clear unsigned draft and sample batches while preserving signed APPROVED batches."""
    repo = _get_repo(request)
    return repo.reset_workspace_drafts(current_user.uid)
