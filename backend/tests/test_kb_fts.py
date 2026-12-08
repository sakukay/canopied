"""Tests for read-only SQLite FTS5 knowledge base and cited tool-RAG (F-15, F-22)."""

from __future__ import annotations

import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest
from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.db.kb_fts import KnowledgeBaseStore, search_eudr_knowledge_base
from app.main import create_app
from fastapi.testclient import TestClient

COMMITTED_DB_PATH = REPO_ROOT / "backend" / "app" / "data" / "kb_fts.db"
BUILD_SCRIPT_PATH = REPO_ROOT / "scripts" / "build_kb_fts.py"


def test_build_script_and_strict_readonly_enforcement(tmp_path: Path) -> None:
    built_path = tmp_path / "kb_test.db"
    proc = subprocess.run(
        [sys.executable, str(BUILD_SCRIPT_PATH), "--output", str(built_path)],
        capture_output=True,
        text=True,
        check=True,
        timeout=15,
    )
    assert "Built FTS5 knowledge base" in proc.stdout
    assert built_path.is_file()

    store = KnowledgeBaseStore(built_path)
    conn = store.open_readonly_connection()
    try:
        with pytest.raises(sqlite3.OperationalError):
            conn.execute(
                "INSERT INTO eudr_kb_fts (doc_source, section_ref, content) VALUES (?, ?, ?)",
                ("tamper", "tamper", "tamper"),
            )
        with pytest.raises(sqlite3.OperationalError):
            conn.execute("DELETE FROM eudr_kb_fts")
    finally:
        conn.close()


def test_committed_kb_citations_and_hostile_queries() -> None:
    assert COMMITTED_DB_PATH.is_file(), "Committed backend/app/data/kb_fts.db must exist."

    trap_hits = search_eudr_knowledge_base(
        "blank point 4 ha TRACES",
        limit=3,
        db_path=COMMITTED_DB_PATH,
    )
    assert trap_hits
    assert any("p. 30" in hit["section_ref"] for hit in trap_hits)
    assert all("[" not in hit["snippet"] and "]" not in hit["snippet"] for hit in trap_hits)

    nar_hits = search_eudr_knowledge_base(
        "HS 4011 4013 NAR supplementary unit",
        limit=3,
        db_path=COMMITTED_DB_PATH,
    )
    assert nar_hits
    assert any("Annex 2, p. 75" in hit["section_ref"] for hit in nar_hits)

    epsg_hits = search_eudr_knowledge_base(
        "EPSG:4326 6 decimal places closed rings",
        limit=3,
        db_path=COMMITTED_DB_PATH,
    )
    assert epsg_hits
    assert any("pp. 28, 35" in hit["section_ref"] for hit in epsg_hits)

    cutoff_hits = search_eudr_knowledge_base(
        "31 December 2020 deforestation cutoff",
        limit=3,
        db_path=COMMITTED_DB_PATH,
    )
    assert cutoff_hits
    assert any("Art. 2(13)" in hit["section_ref"] for hit in cutoff_hits)

    replant_hits = search_eudr_knowledge_base(
        "rubber replanting agricultural land",
        limit=3,
        db_path=COMMITTED_DB_PATH,
    )
    assert replant_hits
    assert any("Art. 2(4)-(5)" in hit["section_ref"] for hit in replant_hits)

    low_risk_hits = search_eudr_knowledge_base(
        "Sri Lanka Low Risk Simplified Due Diligence",
        limit=3,
        db_path=COMMITTED_DB_PATH,
    )
    assert low_risk_hits
    assert any("Art. 13" in hit["section_ref"] for hit in low_risk_hits)
    assert all("[" not in hit["snippet"] and "]" not in hit["snippet"] for hit in low_risk_hits)

    # Hostile / malformed FTS5 syntax must never crash
    store = KnowledgeBaseStore(COMMITTED_DB_PATH)
    assert store.search("   ", limit=5) == []
    assert store.search('*** "" () AND OR NOT ---', limit=5) == []
    punctuation_hits = store.search('4-ha? ("p. 30") OR NOT * TRACES!', limit=3)
    assert punctuation_hits


def test_kb_search_endpoint_via_fastapi() -> None:
    settings = Settings(
        _env_file=None,
        environment="test",
        auth_mode="test",
        kb_fts_db_path=str(COMMITTED_DB_PATH),
    )
    app = create_app(settings=settings, repo=InMemoryFirestoreRepository())
    client = TestClient(app)

    with client:
        resp = client.get("/api/v1/kb/search", params={"q": "blank point 4 ha", "limit": 2})
        assert resp.status_code == 200
        data = resp.json()
        assert data["count"] >= 1
        assert any("p. 30" in c["section_ref"] for c in data["citations"])
