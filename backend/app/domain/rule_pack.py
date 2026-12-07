"""Loader and schema validator for pluggable compliance rule packs."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def load_rule_pack(path: Path) -> dict[str, Any]:
    """Load and validate a compliance rule-pack JSON file."""
    if not path.is_file():
        raise FileNotFoundError(f"Rule pack not found: {path}")

    data = json.loads(path.read_text(encoding="utf-8"))
    required_keys = ("rule_pack_id", "version", "cutoff_date", "verdict_decision_table")
    for key in required_keys:
        if key not in data:
            raise ValueError(f"Rule pack {path.name} missing required key: {key}")

    table = data["verdict_decision_table"]
    if not isinstance(table, list) or len(table) != 8:
        raise ValueError(
            f"Rule pack {path.name} must define exactly 8 verdict decision cases, got {len(table)}"
        )

    return data
