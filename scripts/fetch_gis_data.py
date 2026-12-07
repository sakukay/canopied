#!/usr/bin/env python3
"""Unpack and prepare local Sri Lanka HDX ADM4 and WDPA datasets into git-ignored backend/data/.

Usage:
    python scripts/fetch_gis_data.py --source "D:/path/to/GIS Data"
"""

from __future__ import annotations

import argparse
import sys
import zipfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
TARGET_DIR = REPO_ROOT / "backend" / "data"


def extract_zip(zip_path: Path, dest_dir: Path) -> int:
    dest_dir.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "r") as zf:
        members = zf.namelist()
        zf.extractall(dest_dir)
    return len(members)


def main() -> int:
    parser = argparse.ArgumentParser(description="Prepare local GIS datasets inside git-ignored backend/data/.")
    parser.add_argument(
        "--source",
        required=True,
        help="Directory containing downloaded HDX ADM4 and WDPA Sri Lanka zip archives.",
    )
    args = parser.parse_args()

    source_dir = Path(args.source)
    if not source_dir.is_dir():
        print(f"ERROR: Source directory not found: {source_dir}", file=sys.stderr)
        return 1

    zips = sorted(source_dir.glob("*.zip"))
    if not zips:
        print(f"ERROR: No .zip archives found in {source_dir}", file=sys.stderr)
        return 1

    TARGET_DIR.mkdir(parents=True, exist_ok=True)

    for z in zips:
        name_lower = z.name.lower()
        if "admin" in name_lower or "cod-ab" in name_lower or "lka" in name_lower and "wdpa" not in name_lower:
            dest = TARGET_DIR / "hdx_adm"
            count = extract_zip(z, dest)
            print(f"Extracted HDX archive {z.name} ({count} files) -> {dest}")
        elif "wdpa" in name_lower:
            dest = TARGET_DIR / "wdpa_lka"
            count = extract_zip(z, dest)
            print(f"Extracted WDPA archive {z.name} ({count} files) -> {dest}")
        else:
            print(f"Skipped unrecognized archive: {z.name}")

    print("Done. Remember: backend/data/ is git-ignored and must never be committed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
