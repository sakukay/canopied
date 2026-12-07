"""Optional private GCS GIS dataset bootstrap with safe local fallback."""

from __future__ import annotations

import gzip
import logging
import shutil
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from app.core.config import Settings
from app.domain.gis_index import GISIndex

logger = logging.getLogger(__name__)

_HDX_FILENAME = "lka_admin4.geojson"
_HDX_GZ_FILENAME = "lka_admin4.geojson.gz"
_WDPA_POLY_EXTS = (".shp", ".shx", ".dbf")


def _safe_relative_posix(blob_name: str, prefix: str) -> PurePosixPath | None:
    raw = (blob_name or "").strip()
    if not raw or raw.endswith("/") or raw.startswith("/") or "\\" in raw:
        return None
    if prefix:
        prefix_slash = f"{prefix}/"
        if raw.startswith(prefix_slash):
            raw = raw[len(prefix_slash) :]
        elif raw == prefix:
            return None
    if not raw or raw.startswith("/") or "\\" in raw:
        return None
    rel = PurePosixPath(raw)
    if any(part in {"", ".", ".."} for part in rel.parts):
        return None
    return rel


def _safe_dest_path(target_root: Path, *parts: str) -> Path:
    resolved_root = target_root.resolve()
    candidate = (resolved_root / Path(*parts)).resolve()
    candidate.relative_to(resolved_root)
    return candidate


def _safe_zip_member_basename(member_name: str) -> str | None:
    raw = (member_name or "").strip()
    if not raw or raw.endswith("/") or raw.startswith("/") or "\\" in raw:
        return None
    rel = PurePosixPath(raw)
    if any(part in {"", ".", ".."} for part in rel.parts):
        return None
    return rel.name or None


def _build_storage_client(credentials_path: str | None = None) -> Any:
    from google.cloud import storage

    if credentials_path:
        cred_file = Path(credentials_path)
        if not cred_file.is_file():
            raise FileNotFoundError("Configured GCS credentials file was not found.")
        return storage.Client.from_service_account_json(str(cred_file))
    return storage.Client()


def _extract_hdx_from_zip(zip_path: Path, dest_geojson: Path) -> bool:
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            basename = _safe_zip_member_basename(member.filename)
            if basename and basename.lower() == _HDX_FILENAME:
                dest_geojson.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(member, "r") as src, dest_geojson.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
                return True
    return False


def _unpack_outer_wdpa_zip_if_needed(zip_path: Path, wdpa_dir: Path) -> int:
    """Handle either direct WDPA shapefiles inside zip or an outer bundle of nested zips."""
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = [info.filename for info in zf.infolist() if not info.is_dir()]
        has_direct_poly_shp = any(
            (_safe_zip_member_basename(n) or "").lower().endswith("-polygons.shp") for n in names
        )
        if has_direct_poly_shp:
            return 1

        nested_zips = [
            n
            for n in names
            if (_safe_zip_member_basename(n) or "").lower().endswith(".zip")
        ]
        if not nested_zips:
            return 1

        extracted = 0
        for member_name in nested_zips:
            basename = _safe_zip_member_basename(member_name)
            if not basename:
                continue
            dest = _safe_dest_path(wdpa_dir, basename)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(member_name, "r") as src, dest.open("wb") as dst:
                shutil.copyfileobj(src, dst)
            extracted += 1

    if extracted > 0:
        zip_path.unlink(missing_ok=True)
        return extracted
    return 1


def _classify_blob(rel: PurePosixPath) -> str | None:
    parts_lower = [part.lower() for part in rel.parts]
    filename_lower = rel.name.lower()
    folder_lower = parts_lower[0] if len(parts_lower) > 1 else ""

    if folder_lower in {"", "hdx_adm"}:
        if filename_lower == _HDX_FILENAME and len(parts_lower) <= 2:
            return "hdx_geojson"
        if filename_lower == _HDX_GZ_FILENAME and len(parts_lower) <= 2:
            return "hdx_gz"
        if filename_lower.endswith(".zip") and len(parts_lower) <= 2:
            if folder_lower == "hdx_adm" or (
                ("admin" in filename_lower or "cod-ab" in filename_lower or "lka" in filename_lower)
                and "wdpa" not in filename_lower
            ):
                return "hdx_zip"

    if folder_lower in {"", "wdpa_lka"}:
        if filename_lower.endswith(".zip") and len(parts_lower) <= 2:
            if folder_lower == "wdpa_lka" or "wdpa" in filename_lower:
                return "wdpa_zip"
        if any(filename_lower.endswith(f"-polygons{ext}") for ext in _WDPA_POLY_EXTS):
            if len(parts_lower) <= 2:
                return "wdpa_shp_part"

    return None


def download_gis_from_gcs(
    bucket_name: str,
    target_dir: Path,
    *,
    prefix: str = "",
    storage_client: Any = None,
    credentials_path: str | None = None,
) -> dict[str, int]:
    """Download required Sri Lanka HDX ADM4 and WDPA polygon files from private GCS."""
    clean_bucket = bucket_name.strip().removeprefix("gs://").strip("/")
    if not clean_bucket:
        raise ValueError("GCS bucket name must not be empty.")
    clean_prefix = prefix.strip().strip("/")

    client = storage_client or _build_storage_client(credentials_path)
    bucket = client.bucket(clean_bucket)
    list_prefix = f"{clean_prefix}/" if clean_prefix else None
    blobs = list(bucket.list_blobs(prefix=list_prefix))

    hdx_dir = _safe_dest_path(target_dir, "hdx_adm")
    wdpa_dir = _safe_dest_path(target_dir, "wdpa_lka")
    hdx_dest = _safe_dest_path(hdx_dir, _HDX_FILENAME)

    hdx_count = 0
    wdpa_count = 0

    for blob in blobs:
        rel = _safe_relative_posix(str(getattr(blob, "name", "") or ""), clean_prefix)
        if rel is None:
            continue

        kind = _classify_blob(rel)
        if kind is None:
            continue

        if kind == "hdx_geojson":
            hdx_dest.parent.mkdir(parents=True, exist_ok=True)
            blob.download_to_filename(str(hdx_dest))
            hdx_count += 1
        elif kind == "hdx_gz":
            gz_tmp = _safe_dest_path(hdx_dir, f".{rel.name}.tmp")
            gz_tmp.parent.mkdir(parents=True, exist_ok=True)
            try:
                blob.download_to_filename(str(gz_tmp))
                with gzip.open(gz_tmp, "rb") as src, hdx_dest.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
                hdx_count += 1
            finally:
                gz_tmp.unlink(missing_ok=True)
        elif kind == "hdx_zip":
            zip_tmp = _safe_dest_path(hdx_dir, f".{rel.name}.tmp")
            zip_tmp.parent.mkdir(parents=True, exist_ok=True)
            try:
                blob.download_to_filename(str(zip_tmp))
                if _extract_hdx_from_zip(zip_tmp, hdx_dest):
                    hdx_count += 1
            finally:
                zip_tmp.unlink(missing_ok=True)
        elif kind == "wdpa_zip":
            dest = _safe_dest_path(wdpa_dir, rel.name)
            dest.parent.mkdir(parents=True, exist_ok=True)
            blob.download_to_filename(str(dest))
            wdpa_count += _unpack_outer_wdpa_zip_if_needed(dest, wdpa_dir)
        elif kind == "wdpa_shp_part":
            dest = _safe_dest_path(wdpa_dir, rel.name)
            dest.parent.mkdir(parents=True, exist_ok=True)
            blob.download_to_filename(str(dest))
            wdpa_count += 1

    has_hdx = hdx_dest.is_file()
    has_wdpa = wdpa_dir.is_dir() and (
        any(wdpa_dir.glob("*.zip")) or any(wdpa_dir.rglob("*-polygons.shp"))
    )
    if not has_hdx or not has_wdpa:
        raise FileNotFoundError(
            "Private GCS bucket did not contain both HDX ADM4 (lka_admin4.geojson) "
            "and WDPA polygon archives."
        )

    return {"hdx_files": hdx_count, "wdpa_files": wdpa_count}


def load_gis_index_from_gcs(
    settings: Settings,
    *,
    storage_client: Any = None,
) -> GISIndex:
    """Stream GIS datasets from GCS into a temporary directory, index, and clean up disk."""
    bucket_name = settings.normalized_gis_gcs_bucket
    if not bucket_name:
        raise ValueError("GIS_DATA_GCS_BUCKET is not configured.")

    creds_path = (settings.google_application_credentials or "").strip() or None
    if creds_path and not Path(creds_path).is_file():
        creds_path = None

    with tempfile.TemporaryDirectory(prefix="gis_bootstrap_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        counts = download_gis_from_gcs(
            bucket_name,
            tmp_path,
            prefix=settings.normalized_gis_gcs_prefix,
            storage_client=storage_client,
            credentials_path=creds_path,
        )
        index = GISIndex.from_data_dir(tmp_path)
        logger.info(
            "Loaded GIS STRtree from private GCS bucket (hdx_files=%d, wdpa_files=%d).",
            counts["hdx_files"],
            counts["wdpa_files"],
        )
        return index


def load_startup_gis_index(
    settings: Settings,
    *,
    storage_client: Any = None,
) -> GISIndex | None:
    """Resolve startup GIS index from private GCS (when configured) or local backend/data/."""
    if not settings.load_gis_on_startup or settings.environment == "test":
        return None

    if settings.normalized_gis_gcs_bucket:
        try:
            return load_gis_index_from_gcs(settings, storage_client=storage_client)
        except Exception as exc:
            logger.warning(
                "Private GCS GIS bootstrap failed (%s); falling back to local GIS directory.",
                type(exc).__name__,
            )

    try:
        return GISIndex.from_data_dir(settings.resolved_gis_data_dir)
    except (FileNotFoundError, RuntimeError) as exc:
        logger.warning("Local GIS datasets unavailable on startup: %s", exc)
        return None
