"""Read-only SQLite FTS5 knowledge base store and cited tool-RAG helper (F-15, F-22)."""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict

from app.core.config import get_settings

_TOKEN_RE = re.compile(r"[A-Za-z0-9]+")
_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "can",
        "do",
        "for",
        "from",
        "how",
        "in",
        "is",
        "it",
        "my",
        "not",
        "of",
        "on",
        "or",
        "the",
        "this",
        "that",
        "to",
        "what",
        "when",
        "where",
        "which",
        "who",
        "why",
        "with",
    }
)


class KBCitation(BaseModel):
    """Immutable verbatim regulatory or agronomic citation from SQLite FTS5."""

    model_config = ConfigDict(frozen=True)

    doc_source: str
    section_ref: str
    snippet: str
    content: str
    rank: float


def _tokenize_fts_query(query: str) -> list[str]:
    raw_tokens = _TOKEN_RE.findall((query or "").strip())
    if not raw_tokens:
        return []
    significant = [tok for tok in raw_tokens if tok.lower() not in _STOPWORDS]
    deduped: list[str] = []
    seen: set[str] = set()
    for tok in significant:
        low = tok.lower()
        if low not in seen:
            seen.add(low)
            deduped.append(tok)
    return deduped[:12]


def _build_match_expr(tokens: list[str], operator: str) -> str:
    quoted = [f'"{tok}"' for tok in tokens]
    return f" {operator} ".join(quoted)


class KnowledgeBaseStore:
    """Read-only SQLite FTS5 wrapper over eudr_kb_fts."""

    def __init__(self, db_path: Path | None = None) -> None:
        resolved = db_path if db_path is not None else get_settings().resolved_kb_fts_db_path
        self.db_path = Path(resolved).resolve()

    def open_readonly_connection(self) -> sqlite3.Connection:
        """Open SQLite strictly in read-only URI mode with query_only pragma."""
        if not self.db_path.is_file():
            raise FileNotFoundError(f"SQLite FTS5 knowledge base not found: {self.db_path}")
        uri = f"{self.db_path.as_uri()}?mode=ro"
        conn = sqlite3.connect(uri, uri=True, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only = ON")
        return conn

    def search(self, query: str, limit: int = 5) -> list[KBCitation]:
        """Search eudr_kb_fts with sanitized FTS5 query and BM25 ranking."""
        tokens = _tokenize_fts_query(query)
        if not tokens:
            return []

        clamped_limit = max(1, min(10, int(limit)))
        sql = (
            "SELECT doc_source, section_ref, "
            "snippet(eudr_kb_fts, 2, '[', ']', '...', 24) AS snippet, "
            "content, bm25(eudr_kb_fts) AS rank "
            "FROM eudr_kb_fts "
            "WHERE eudr_kb_fts MATCH ? "
            "ORDER BY rank ASC "
            "LIMIT ?"
        )

        conn = self.open_readonly_connection()
        try:
            and_expr = _build_match_expr(tokens, "AND")
            rows = conn.execute(sql, (and_expr, clamped_limit)).fetchall()
            if not rows and len(tokens) > 1:
                or_expr = _build_match_expr(tokens, "OR")
                rows = conn.execute(sql, (or_expr, clamped_limit)).fetchall()

            return [
                KBCitation(
                    doc_source=str(row["doc_source"]),
                    section_ref=str(row["section_ref"]),
                    snippet=str(row["snippet"]),
                    content=str(row["content"]),
                    rank=round(float(row["rank"]), 6),
                )
                for row in rows
            ]
        finally:
            conn.close()


def search_eudr_knowledge_base(
    query: str,
    limit: int = 5,
    *,
    db_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Search the read-only EUDR SQLite FTS5 knowledge base and return cited excerpts."""
    store = KnowledgeBaseStore(db_path=db_path)
    citations = store.search(query=query, limit=limit)
    return [citation.model_dump(mode="json") for citation in citations]
