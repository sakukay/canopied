"""Read-only SQLite FTS5 knowledge base search endpoint (F-15, F-22)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, status

from app.db.kb_fts import KnowledgeBaseStore

router = APIRouter(prefix="/kb", tags=["knowledge-base"])


@router.get("/search")
async def search_knowledge_base(
    request: Request,
    q: str = Query(..., min_length=1, max_length=200),
    limit: int = Query(default=5, ge=1, le=10),
) -> dict[str, Any]:
    """Query the read-only EUDR SQLite FTS5 index for verbatim page and Article citations."""
    kb_store: KnowledgeBaseStore = request.app.state.kb_store
    try:
        citations = kb_store.search(q, limit=limit)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Knowledge base index is not available.",
        ) from exc

    return {
        "query": q,
        "count": len(citations),
        "citations": [item.model_dump(mode="json") for item in citations],
    }
