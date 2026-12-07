#!/usr/bin/env python3
"""Build the read-only SQLite FTS5 EUDR knowledge base (backend/app/data/kb_fts.db)."""

from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.db.kb_corpus import KB_ENTRIES  # noqa: E402

DEFAULT_OUTPUT_PATH = BACKEND_DIR / "app" / "data" / "kb_fts.db"


def build_kb_fts_db(output_path: Path = DEFAULT_OUTPUT_PATH) -> Path:
    """Create or deterministically rebuild the SQLite FTS5 eudr_kb_fts database."""
    resolved = output_path.resolve()
    resolved.parent.mkdir(parents=True, exist_ok=True)
    if resolved.exists():
        resolved.unlink()

    conn = sqlite3.connect(str(resolved))
    try:
        conn.execute(
            "CREATE VIRTUAL TABLE eudr_kb_fts USING fts5("
            "doc_source, section_ref, content, tokenize='porter unicode61'"
            ")"
        )
        conn.executemany(
            "INSERT INTO eudr_kb_fts (doc_source, section_ref, content) VALUES (?, ?, ?)",
            [
                (entry["doc_source"], entry["section_ref"], entry["content"])
                for entry in KB_ENTRIES
            ],
        )
        conn.commit()
        conn.execute("INSERT INTO eudr_kb_fts(eudr_kb_fts) VALUES ('optimize')")
        conn.commit()
    finally:
        conn.close()

    return resolved


def main() -> int:
    parser = argparse.ArgumentParser(description="Build read-only SQLite FTS5 EUDR knowledge base.")
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT_PATH,
        help="Target SQLite database file path (default: backend/app/data/kb_fts.db).",
    )
    args = parser.parse_args()
    out_path = build_kb_fts_db(args.output)
    print(f"Built FTS5 knowledge base at {out_path} ({len(KB_ENTRIES)} entries).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
