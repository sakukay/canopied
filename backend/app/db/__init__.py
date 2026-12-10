"""Persistence repositories for Firestore and read-only SQLite FTS5."""

from app.db.firestore_repo import (
    CloudFirestoreRepository,
    DuplicateIdempotencyKeyError,
    FirestoreRepository,
    ImmutableBatchError,
    InMemoryFirestoreRepository,
    build_firestore_repo,
)
from app.db.kb_fts import KBCitation, KnowledgeBaseStore, search_eudr_knowledge_base

__all__ = [
    "CloudFirestoreRepository",
    "DuplicateIdempotencyKeyError",
    "FirestoreRepository",
    "ImmutableBatchError",
    "InMemoryFirestoreRepository",
    "KBCitation",
    "KnowledgeBaseStore",
    "build_firestore_repo",
    "search_eudr_knowledge_base",
]
