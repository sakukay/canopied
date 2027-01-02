"""Pluggable satellite provider abstraction, GEE cloud-masked adapter, and Firestore cache (F-10)."""

from __future__ import annotations

import asyncio
import base64
import io
import logging
import math
import threading
import time
from abc import ABC, abstractmethod
from collections import OrderedDict
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import wait as futures_wait
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel, ConfigDict

from app.core.config import Settings
from app.db.firestore_repo import FirestoreRepository
from app.domain.geometry import compute_geometry_hash
from app.domain.pii import redact_pii

logger = logging.getLogger(__name__)

JRC_GFC_DATASET = "JRC/GFC2020/V4"
HANSEN_DATASET = "UMD/hansen/global_forest_change_2025_v1_13"
RADD_DATASET = "projects/radar-wur/raddalert/v1"
S2_DATASET = "COPERNICUS/S2_SR_HARMONIZED"
CLOUD_SCORE_PLUS_DATASET = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED"
BASELINE_2020_START = "2020-07-01"
BASELINE_2020_END = "2020-12-31"
DEFAULT_DATASETS: tuple[str, ...] = (
    JRC_GFC_DATASET,
    HANSEN_DATASET,
    RADD_DATASET,
    S2_DATASET,
)
_L1_CACHE_MAX_ENTRIES = 256
_COORD_PRECISION = 6
_THUMB_DIMENSIONS = 256
_THUMB_FORMAT = "jpg"
_THUMB_MAX_BYTES = 150_000
_THUMB_FETCH_TIMEOUT_SECONDS = 5.0
_THUMB_PARALLEL_BUDGET_SECONDS = 8.0
_ALLOWED_THUMB_HOSTS: tuple[str, ...] = (".googleapis.com", ".googleusercontent.com")


class SatelliteCheckResult(BaseModel):
    """Structured satellite forest baseline, post-2020 loss, and cloud-masked composite payload."""

    model_config = ConfigDict(frozen=True)

    provider: str = "GEE"
    geometry_hash: str
    status: Literal["ok", "degraded_timeout", "degraded_cloud", "degraded_error"] = "ok"
    cache_hit: bool = False
    latency_ms: float = 0.0
    jrc_2020_forest: bool | None = None
    jrc_2020_forest_fraction: float | None = None
    post_2020_loss_ha: float | None = None
    loss_year: int | None = None
    hansen_loss_ha: float | None = None
    radd_alert_count: int = 0
    radd_alert_ha: float = 0.0
    radd_latest_year: int | None = None
    radd_coverage_available: bool = False
    thumb_2020_url: str | None = None
    thumb_2026_url: str | None = None
    window_2020: str = f"{BASELINE_2020_START}..{BASELINE_2020_END}"
    window_2026: str = ""
    cloud_pct_2020: float | None = None
    cloud_pct_2026: float | None = None
    cloud_fallback: bool = False
    cloud_fallback_note: str | None = None
    degraded: bool = False
    degraded_reason: str | None = None
    datasets: tuple[str, ...] = DEFAULT_DATASETS
    cached_at: str | None = None


class SatelliteProvider(ABC):
    """Pluggable satellite check interface (GEE Phase 1, commercial provider Phase 2)."""

    @property
    @abstractmethod
    def provider_name(self) -> str:
        """Canonical provider identifier stored in satellite_cache."""

    @abstractmethod
    async def check_plot(
        self,
        geometry: dict[str, Any],
        *,
        geometry_hash: str | None = None,
        declared_area_ha: float | None = None,
        bypass_cache: bool = False,
    ) -> SatelliteCheckResult:
        """Run or fetch cached forest baseline, post-2020 loss, and composite checks for one plot."""

    async def check_plots_batch(
        self,
        items: Sequence[tuple[str, dict[str, Any]]],
        *,
        max_concurrency: int | None = None,
        bypass_cache: bool = False,
    ) -> dict[str, SatelliteCheckResult]:
        """Run bounded-concurrency satellite checks across a batch of (plot_id, geometry) items."""
        limit = max(1, int(max_concurrency if max_concurrency is not None else 5))
        semaphore = asyncio.Semaphore(limit)

        async def _run_one(plot_id: str, geom: dict[str, Any]) -> tuple[str, SatelliteCheckResult]:
            async with semaphore:
                result = await self.check_plot(geom, bypass_cache=bypass_cache)
                return plot_id, result

        pairs = await asyncio.gather(*(_run_one(plot_id, geom) for plot_id, geom in items))
        return dict(pairs)

    async def fetch_plot_thumbnails(
        self,
        geometry: dict[str, Any],
        *,
        declared_area_ha: float | None = None,
        need_2020: bool = True,
        need_2026: bool = True,
        thumb_timeout_seconds: float = 12.0,
        thumb_budget_seconds: float = 14.0,
    ) -> tuple[str | None, str | None]:
        """Fetch only requested Sentinel-2 thumbnails for a single plot without mutating state."""
        if not need_2020 and not need_2026:
            return None, None
        try:
            result = await self.check_plot(
                geometry,
                declared_area_ha=declared_area_ha,
                bypass_cache=True,
            )
        except Exception as exc:
            logger.warning("Single-plot thumbnail fallback failed: %s", type(exc).__name__)
            return None, None
        return (
            result.thumb_2020_url if need_2020 else None,
            result.thumb_2026_url if need_2026 else None,
        )

    async def update_cached_thumbnails(
        self,
        geometry: dict[str, Any],
        *,
        geometry_hash: str | None = None,
        declared_area_ha: float | None = None,
        thumb_2020_url: str | None = None,
        thumb_2026_url: str | None = None,
    ) -> None:
        """Merge non-null thumbnail URLs into provider cache entries if supported."""
        return None


def _elapsed_ms(start_perf: float) -> float:
    return round((time.perf_counter() - start_perf) * 1000.0, 3)


def _is_finite_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _round_coords_6(coords: Any) -> Any:
    if isinstance(coords, (list, tuple)) and len(coords) >= 2 and _is_finite_number(coords[0]):
        if not _is_finite_number(coords[1]):
            raise ValueError("Coordinates must contain finite [longitude, latitude] numbers.")
        return [round(float(coords[0]), _COORD_PRECISION), round(float(coords[1]), _COORD_PRECISION)]
    if isinstance(coords, (list, tuple)):
        if coords and isinstance(coords[0], (int, float, bool)):
            raise ValueError("Coordinates must contain finite [longitude, latitude] numbers.")
        return [_round_coords_6(item) for item in coords]
    raise ValueError("Invalid GeoJSON coordinate array.")


def normalize_geojson_geometry(geometry_or_feature: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """Unwrap Feature if needed, round coordinates to 6 decimals, and compute SHA-256 hash."""
    if not isinstance(geometry_or_feature, dict):
        raise ValueError("Geometry payload must be a GeoJSON dict.")
    raw_geom = (
        geometry_or_feature.get("geometry")
        if geometry_or_feature.get("type") == "Feature"
        else geometry_or_feature
    )
    if not isinstance(raw_geom, dict):
        raise ValueError("GeoJSON geometry object is missing.")
    gtype = raw_geom.get("type")
    if gtype not in {"Point", "Polygon", "MultiPolygon"}:
        raise ValueError(f"Unsupported geometry type for satellite check: {gtype!r}")
    coords = raw_geom.get("coordinates")
    if not isinstance(coords, (list, tuple)) or not coords:
        raise ValueError("GeoJSON geometry contains no coordinates.")
    normalized = {"type": gtype, "coordinates": _round_coords_6(coords)}
    return normalized, compute_geometry_hash(normalized)


def _point_buffer_meters(declared_area_ha: float | None) -> float:
    if declared_area_ha is None or declared_area_ha <= 0:
        return 100.0
    radius_m = math.sqrt((float(declared_area_ha) * 10_000.0) / math.pi)
    return max(30.0, min(250.0, radius_m))


def compute_satellite_cache_key(
    normalized_geom: dict[str, Any],
    geometry_hash: str,
    declared_area_ha: float | None = None,
) -> str:
    """Derive satellite_cache key incorporating Point buffer radius to prevent collisions."""
    if normalized_geom.get("type") == "Point" and declared_area_ha is not None:
        return f"{geometry_hash}_r{int(round(_point_buffer_meters(declared_area_ha)))}m"
    return geometry_hash


def _parse_iso_timestamp(raw: str | None) -> datetime | None:
    if not raw or not isinstance(raw, str):
        return None
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed


def _is_cache_fresh(cached_at_raw: str | None, ttl_seconds: int) -> bool:
    if ttl_seconds <= 0:
        return False
    parsed = _parse_iso_timestamp(cached_at_raw)
    if parsed is None:
        return False
    age_seconds = (datetime.now(timezone.utc) - parsed).total_seconds()
    return 0.0 <= age_seconds <= float(ttl_seconds)


def _sanitize_error_message(exc: Exception, secrets_to_mask: Sequence[str]) -> str:
    msg = f"{type(exc).__name__}: {exc}"
    for secret in secrets_to_mask:
        if secret:
            msg = msg.replace(secret, "[REDACTED]")
    return str(redact_pii(msg))


def _clamp_fraction(value: Any) -> float | None:
    if value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num):
        return None
    return max(0.0, min(1.0, num))


def _compute_cloud_pct(
    usable_scene_count: int,
    valid_pixel_fraction: float | None,
    mean_scene_cloud_pct: float | None,
) -> float:
    if usable_scene_count <= 0 or valid_pixel_fraction is None or valid_pixel_fraction <= 0.0:
        fallback = float(mean_scene_cloud_pct) if mean_scene_cloud_pct is not None else 100.0
        return round(max(80.1, min(100.0, fallback)), 2)
    return round((1.0 - valid_pixel_fraction) * 100.0, 2)


def _detect_image_mime(raw_bytes: bytes) -> str | None:
    if raw_bytes.startswith(b"\xff\xd8"):
        return "image/jpeg"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return "image/webp"
    return None


def _fetch_thumbnail_as_data_uri(
    url: str,
    *,
    timeout_seconds: float = _THUMB_FETCH_TIMEOUT_SECONDS,
    max_bytes: int = _THUMB_MAX_BYTES,
    fetcher: Callable[[str, float], tuple[bytes, str]] | None = None,
) -> str | None:
    """Download a compact Sentinel-2 thumbnail strictly in RAM and encode as a non-expiring data URI."""
    if not url or not isinstance(url, str):
        return None
    if url.startswith("data:image/"):
        return url if len(url) <= max_bytes * 2 else None
    if not url.startswith("https://"):
        return None

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if fetcher is None and not host.endswith(_ALLOWED_THUMB_HOSTS):
        return None

    buf: io.BytesIO | None = None
    try:
        if fetcher is not None:
            raw_bytes, _ = fetcher(url, timeout_seconds)
            if not raw_bytes or len(raw_bytes) > max_bytes:
                return None
        else:
            buf = io.BytesIO()
            with httpx.Client(timeout=timeout_seconds, follow_redirects=False) as client:
                with client.stream("GET", url) as resp:
                    if resp.status_code != 200:
                        return None
                    total = 0
                    for chunk in resp.iter_bytes():
                        if not chunk:
                            continue
                        total += len(chunk)
                        if total > max_bytes:
                            return None
                        buf.write(chunk)
            raw_bytes = buf.getvalue()
            if not raw_bytes:
                return None

        mime = _detect_image_mime(raw_bytes)
        if mime is None:
            return None
        encoded = base64.b64encode(raw_bytes).decode("ascii")
        return f"data:{mime};base64,{encoded}"
    except Exception as exc:
        logger.warning("Sentinel-2 thumbnail download skipped: %s", type(exc).__name__)
        return None
    finally:
        if buf is not None:
            buf.close()


class GEESatelliteProvider(SatelliteProvider):
    """Google Earth Engine provider with 6-month cloud-masked Sentinel-2 composites and cache."""

    def __init__(
        self,
        settings: Settings,
        repo: FirestoreRepository | None = None,
        *,
        ee_module: Any = None,
        timeout_seconds: float | None = None,
        max_concurrency: int | None = None,
        cache_ttl_seconds: int | None = None,
        reference_date_fn: Callable[[], date] | None = None,
        thumb_fetcher: Callable[[str, float], tuple[bytes, str]] | None = None,
        thumb_max_bytes: int = _THUMB_MAX_BYTES,
        thumb_timeout_seconds: float = _THUMB_FETCH_TIMEOUT_SECONDS,
        thumb_budget_seconds: float = _THUMB_PARALLEL_BUDGET_SECONDS,
    ) -> None:
        self._settings = settings
        self._repo = repo
        self._ee = ee_module
        self._timeout_seconds = float(
            timeout_seconds if timeout_seconds is not None else settings.gee_timeout_seconds
        )
        self._max_concurrency = int(
            max_concurrency if max_concurrency is not None else settings.gee_max_concurrency
        )
        self._cache_ttl_seconds = int(
            cache_ttl_seconds if cache_ttl_seconds is not None else settings.satellite_cache_ttl_seconds
        )
        self._cloud_threshold_pct = float(settings.gee_cloud_fallback_threshold_pct)
        self._jrc_threshold = float(settings.gee_jrc_forest_fraction_threshold)
        self._reference_date_fn = reference_date_fn or (lambda: datetime.now(timezone.utc).date())
        self._thumb_fetcher = thumb_fetcher
        self._thumb_max_bytes = int(thumb_max_bytes)
        self._thumb_timeout_seconds = float(thumb_timeout_seconds)
        self._thumb_budget_seconds = max(0.05, float(thumb_budget_seconds))
        self._init_lock = threading.Lock()
        self._ee_initialized = False
        self._jrc_asset_type: str | None = None
        self._cache_lock = threading.Lock()
        self._l1_cache: OrderedDict[str, tuple[float, SatelliteCheckResult]] = OrderedDict()

    @property
    def provider_name(self) -> str:
        return "GEE"

    async def check_plots_batch(
        self,
        items: Sequence[tuple[str, dict[str, Any]]],
        *,
        max_concurrency: int | None = None,
        bypass_cache: bool = False,
    ) -> dict[str, SatelliteCheckResult]:
        """Run bounded-concurrency checks capped at the configured GEE worker limit."""
        requested = self._max_concurrency if max_concurrency is None else int(max_concurrency)
        effective_limit = max(1, min(self._max_concurrency, requested))
        return await super().check_plots_batch(
            items,
            max_concurrency=effective_limit,
            bypass_cache=bypass_cache,
        )

    def _ensure_ee_initialized(self) -> Any:
        if self._ee_initialized and self._ee is not None:
            return self._ee

        with self._init_lock:
            if self._ee_initialized and self._ee is not None:
                return self._ee

            if self._ee is None:
                import ee as live_ee

                self._ee = live_ee

            ee_mod = self._ee
            project_id = (self._settings.gee_project_id or "").strip() or None
            sa_email = (self._settings.gee_service_account_email or "").strip()
            sa_key_path = (self._settings.gee_service_account_key_path or "").strip()

            if sa_email and sa_key_path:
                key_file = Path(sa_key_path)
                if not key_file.is_file():
                    raise FileNotFoundError("Configured GEE service account key file was not found.")
                creds = ee_mod.ServiceAccountCredentials(sa_email, str(key_file))
                ee_mod.Initialize(credentials=creds, project=project_id)
            elif project_id:
                ee_mod.Initialize(project=project_id)
            else:
                ee_mod.Initialize()

            data_mod = getattr(ee_mod, "data", None)
            if data_mod is not None and hasattr(data_mod, "setDeadline"):
                data_mod.setDeadline(int(self._timeout_seconds * 1000))

            if self._jrc_asset_type is None:
                asset_meta = (
                    data_mod.getAsset(JRC_GFC_DATASET)
                    if data_mod is not None and hasattr(data_mod, "getAsset")
                    else None
                )
                self._jrc_asset_type = str((asset_meta or {}).get("type", "IMAGE")).upper()

            self._ee_initialized = True
            return ee_mod

    def _get_l1(self, geometry_hash: str) -> SatelliteCheckResult | None:
        now_mono = time.monotonic()
        with self._cache_lock:
            entry = self._l1_cache.get(geometry_hash)
            if entry is None:
                return None
            stored_at_mono, cached_result = entry
            if (now_mono - stored_at_mono) > float(self._cache_ttl_seconds):
                self._l1_cache.pop(geometry_hash, None)
                return None
            self._l1_cache.move_to_end(geometry_hash)
            return cached_result

    def _put_l1(self, geometry_hash: str, result: SatelliteCheckResult) -> None:
        with self._cache_lock:
            self._l1_cache[geometry_hash] = (time.monotonic(), result)
            self._l1_cache.move_to_end(geometry_hash)
            while len(self._l1_cache) > _L1_CACHE_MAX_ENTRIES:
                self._l1_cache.popitem(last=False)

    async def _read_cached(self, cache_key: str, geometry_hash: str) -> SatelliteCheckResult | None:
        l1_hit = self._get_l1(cache_key)
        if l1_hit is not None:
            return l1_hit

        if self._repo is None:
            return None

        try:
            doc = await asyncio.to_thread(self._repo.get_satellite_cache, cache_key)
        except Exception as exc:
            logger.warning("Satellite Firestore cache read failed: %s", type(exc).__name__)
            return None

        if not isinstance(doc, dict):
            return None
        if doc.get("provider") != self.provider_name:
            return None
        cached_at = doc.get("cached_at")
        if not _is_cache_fresh(cached_at, self._cache_ttl_seconds):
            return None

        payload = doc.get("payload")
        if not isinstance(payload, dict):
            return None

        merged = {
            **payload,
            "provider": self.provider_name,
            "geometry_hash": geometry_hash,
            "thumb_2020_url": doc.get("thumb_2020_url", payload.get("thumb_2020_url")),
            "thumb_2026_url": doc.get("thumb_2026_url", payload.get("thumb_2026_url")),
            "cloud_pct_2020": doc.get("cloud_pct_2020", payload.get("cloud_pct_2020")),
            "cloud_pct_2026": doc.get("cloud_pct_2026", payload.get("cloud_pct_2026")),
            "cached_at": cached_at,
        }
        try:
            result = SatelliteCheckResult.model_validate(merged)
        except Exception:
            return None

        self._put_l1(cache_key, result)
        return result

    async def _write_cached(self, cache_key: str, result: SatelliteCheckResult) -> None:
        if result.status not in {"ok", "degraded_cloud"}:
            return

        preserved_2020 = result.thumb_2020_url
        preserved_2026 = result.thumb_2026_url

        if preserved_2020 is None or preserved_2026 is None:
            l1_existing = self._get_l1(cache_key)
            if l1_existing is not None:
                if preserved_2020 is None and l1_existing.thumb_2020_url:
                    preserved_2020 = l1_existing.thumb_2020_url
                if preserved_2026 is None and l1_existing.thumb_2026_url:
                    preserved_2026 = l1_existing.thumb_2026_url

        if (preserved_2020 is None or preserved_2026 is None) and self._repo is not None:
            try:
                existing_doc = await asyncio.to_thread(self._repo.get_satellite_cache, cache_key)
            except Exception as exc:
                logger.warning("Satellite Firestore cache pre-read failed: %s", type(exc).__name__)
                existing_doc = None
            if isinstance(existing_doc, dict) and existing_doc.get("provider") == self.provider_name:
                payload = existing_doc.get("payload")
                payload_dict = payload if isinstance(payload, dict) else {}
                existing_2020 = existing_doc.get("thumb_2020_url") or payload_dict.get("thumb_2020_url")
                existing_2026 = existing_doc.get("thumb_2026_url") or payload_dict.get("thumb_2026_url")
                if preserved_2020 is None and existing_2020:
                    preserved_2020 = existing_2020
                if preserved_2026 is None and existing_2026:
                    preserved_2026 = existing_2026

        cached_result = result
        if preserved_2020 != result.thumb_2020_url or preserved_2026 != result.thumb_2026_url:
            cached_result = result.model_copy(
                update={
                    "thumb_2020_url": preserved_2020,
                    "thumb_2026_url": preserved_2026,
                }
            )

        self._put_l1(cache_key, cached_result)
        if self._repo is None:
            return

        cache_doc = {
            "provider": self.provider_name,
            "payload": cached_result.model_dump(mode="json", exclude={"cache_hit", "latency_ms"}),
            "thumb_2020_url": cached_result.thumb_2020_url,
            "thumb_2026_url": cached_result.thumb_2026_url,
            "cloud_pct_2020": cached_result.cloud_pct_2020,
            "cloud_pct_2026": cached_result.cloud_pct_2026,
        }
        try:
            await asyncio.to_thread(self._repo.set_satellite_cache, cache_key, cache_doc)
        except Exception as exc:
            logger.warning("Satellite Firestore cache write failed: %s", type(exc).__name__)

    def _build_roi(
        self,
        ee_mod: Any,
        normalized_geom: dict[str, Any],
        declared_area_ha: float | None,
    ) -> Any:
        gtype = normalized_geom["type"]
        coords = normalized_geom["coordinates"]
        if gtype == "Point":
            return ee_mod.Geometry.Point(coords).buffer(_point_buffer_meters(declared_area_ha))
        if gtype == "Polygon":
            return ee_mod.Geometry.Polygon(coords)
        return ee_mod.Geometry.MultiPolygon(coords)

    def _build_s2_composite(
        self,
        ee_mod: Any,
        roi: Any,
        start_iso: str,
        end_iso: str,
    ) -> tuple[Any, Any, Any, Any]:
        s2_all = (
            ee_mod.ImageCollection(S2_DATASET)
            .filterBounds(roi)
            .filterDate(start_iso, end_iso)
        )
        s2_usable = s2_all.filter(ee_mod.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 80))
        cs_plus = ee_mod.ImageCollection(CLOUD_SCORE_PLUS_DATASET)

        def _mask_clouds(image: Any) -> Any:
            cs_mask = image.select("cs_cdf").gte(0.60)
            scl = image.select("SCL")
            scl_mask = scl.neq(3).And(scl.neq(8)).And(scl.neq(9)).And(scl.neq(10))
            qa60 = image.select("QA60")
            qa_mask = qa60.bitwiseAnd(1 << 10).eq(0).And(qa60.bitwiseAnd(1 << 11).eq(0))
            return image.updateMask(cs_mask.And(scl_mask).And(qa_mask))

        usable_count = s2_usable.size()
        mean_cloud = ee_mod.Algorithms.If(
            s2_all.size().gt(0),
            s2_all.aggregate_mean("CLOUDY_PIXEL_PERCENTAGE"),
            100.0,
        )
        composite = (
            s2_usable.linkCollection(cs_plus, ["cs_cdf"])
            .map(_mask_clouds)
            .median()
            .select(["B4", "B3", "B2"])
        )
        valid_fraction = ee_mod.Algorithms.If(
            usable_count.gt(0),
            composite.select("B4")
            .mask()
            .unmask(0)
            .reduceRegion(
                reducer=ee_mod.Reducer.mean(),
                geometry=roi,
                scale=20,
                maxPixels=int(1e7),
            )
            .get("B4"),
            0.0,
        )
        return composite, usable_count, mean_cloud, valid_fraction

    def _run_gee_stats_sync(
        self,
        normalized_geom: dict[str, Any],
        geometry_hash: str,
        declared_area_ha: float | None,
    ) -> tuple[SatelliteCheckResult, dict[str, Any]]:
        ee_mod = self._ensure_ee_initialized()
        roi = self._build_roi(ee_mod, normalized_geom, declared_area_ha)
        # Widen ONLY visual thumb_region for ~1.2km context; EUDR math strictly uses roi.
        thumb_region = roi.buffer(550).bounds()

        end_2026 = self._reference_date_fn()
        start_2026 = end_2026 - timedelta(days=183)
        start_2026_iso = start_2026.isoformat()
        end_2026_iso = end_2026.isoformat()
        window_2026 = f"{start_2026_iso}..{end_2026_iso}"

        if self._jrc_asset_type == "IMAGE_COLLECTION":
            jrc_img = ee_mod.ImageCollection(JRC_GFC_DATASET).mosaic()
        else:
            jrc_img = ee_mod.Image(JRC_GFC_DATASET)

        jrc_fraction_expr = (
            jrc_img.select("Map")
            .unmask(0)
            .reduceRegion(
                reducer=ee_mod.Reducer.mean(),
                geometry=roi,
                scale=10,
                maxPixels=int(1e7),
            )
            .get("Map")
        )

        hansen_lossyear = ee_mod.Image(HANSEN_DATASET).select("lossyear").unmask(0)
        hansen_post2020 = hansen_lossyear.gte(21)
        hansen_loss_m2_expr = (
            hansen_post2020.multiply(ee_mod.Image.pixelArea())
            .reduceRegion(
                reducer=ee_mod.Reducer.sum(),
                geometry=roi,
                scale=30,
                maxPixels=int(1e7),
            )
            .get("lossyear")
        )
        hansen_max_ly_expr = (
            hansen_lossyear.updateMask(hansen_post2020)
            .reduceRegion(
                reducer=ee_mod.Reducer.max(),
                geometry=roi,
                scale=30,
                maxPixels=int(1e7),
            )
            .get("lossyear")
        )

        radd_alerts = (
            ee_mod.ImageCollection(RADD_DATASET)
            .filterBounds(roi)
            .filterMetadata("layer", "equals", "radd_alert")
        )
        radd_size_expr = radd_alerts.size()
        radd_mosaic = radd_alerts.mosaic()
        radd_alert_band = radd_mosaic.select("Alert").unmask(0)
        radd_date_band = radd_mosaic.select("Date").unmask(0)
        radd_post2020 = radd_alert_band.gte(2).And(radd_date_band.gte(21001))

        radd_count_expr = ee_mod.Algorithms.If(
            radd_size_expr.gt(0),
            radd_post2020.reduceRegion(
                reducer=ee_mod.Reducer.sum(),
                geometry=roi,
                scale=10,
                maxPixels=int(1e7),
            ).get("Alert"),
            0,
        )
        radd_m2_expr = ee_mod.Algorithms.If(
            radd_size_expr.gt(0),
            radd_post2020.multiply(ee_mod.Image.pixelArea())
            .reduceRegion(
                reducer=ee_mod.Reducer.sum(),
                geometry=roi,
                scale=10,
                maxPixels=int(1e7),
            )
            .get("Alert"),
            0.0,
        )
        radd_max_date_expr = ee_mod.Algorithms.If(
            radd_size_expr.gt(0),
            radd_date_band.updateMask(radd_post2020)
            .reduceRegion(
                reducer=ee_mod.Reducer.max(),
                geometry=roi,
                scale=10,
                maxPixels=int(1e7),
            )
            .get("Date"),
            None,
        )

        comp_2020, usable_2020, cloud_mean_2020, valid_2020 = self._build_s2_composite(
            ee_mod, roi, BASELINE_2020_START, BASELINE_2020_END
        )
        comp_2026, usable_2026, cloud_mean_2026, valid_2026 = self._build_s2_composite(
            ee_mod, roi, start_2026_iso, end_2026_iso
        )

        stats = ee_mod.Dictionary(
            {
                "jrc_fraction": jrc_fraction_expr,
                "hansen_loss_m2": hansen_loss_m2_expr,
                "hansen_max_ly": hansen_max_ly_expr,
                "radd_tile_count": radd_size_expr,
                "radd_alert_count": radd_count_expr,
                "radd_alert_m2": radd_m2_expr,
                "radd_max_date": radd_max_date_expr,
                "s2_2020_usable": usable_2020,
                "s2_2020_cloud_mean": cloud_mean_2020,
                "s2_2020_valid_frac": valid_2020,
                "s2_2026_usable": usable_2026,
                "s2_2026_cloud_mean": cloud_mean_2026,
                "s2_2026_valid_frac": valid_2026,
            }
        ).getInfo()

        if not isinstance(stats, dict):
            raise RuntimeError("Earth Engine returned an unexpected statistics payload.")

        jrc_fraction = round(float(stats.get("jrc_fraction") or 0.0), 4)
        jrc_2020_forest = jrc_fraction >= self._jrc_threshold

        hansen_loss_ha = round(float(stats.get("hansen_loss_m2") or 0.0) / 10_000.0, 6)
        raw_hansen_ly = stats.get("hansen_max_ly")
        hansen_year = (2000 + int(raw_hansen_ly)) if raw_hansen_ly is not None else None

        radd_tile_count = int(stats.get("radd_tile_count") or 0)
        radd_coverage_available = radd_tile_count > 0
        radd_alert_count = int(round(float(stats.get("radd_alert_count") or 0)))
        radd_alert_ha = round(float(stats.get("radd_alert_m2") or 0.0) / 10_000.0, 6)
        raw_radd_date = stats.get("radd_max_date")
        radd_latest_year = (2000 + (int(raw_radd_date) // 1000)) if raw_radd_date is not None else None

        post_2020_loss_ha = round(max(hansen_loss_ha, radd_alert_ha), 6)
        years = [yr for yr in (hansen_year, radd_latest_year) if yr is not None]
        loss_year = max(years) if years else None

        usable_2020_n = int(stats.get("s2_2020_usable") or 0)
        usable_2026_n = int(stats.get("s2_2026_usable") or 0)
        valid_frac_2020 = _clamp_fraction(stats.get("s2_2020_valid_frac"))
        valid_frac_2026 = _clamp_fraction(stats.get("s2_2026_valid_frac"))

        cloud_pct_2020 = _compute_cloud_pct(
            usable_2020_n,
            valid_frac_2020,
            stats.get("s2_2020_cloud_mean"),
        )
        cloud_pct_2026 = _compute_cloud_pct(
            usable_2026_n,
            valid_frac_2026,
            stats.get("s2_2026_cloud_mean"),
        )

        thumb_params = {
            "region": thumb_region,
            "dimensions": _THUMB_DIMENSIONS,
            "min": 0,
            "max": 3000,
            "format": _THUMB_FORMAT,
        }
        fetch_2020 = usable_2020_n > 0 and (valid_frac_2020 or 0.0) > 0.0
        fetch_2026 = usable_2026_n > 0 and (valid_frac_2026 or 0.0) > 0.0

        cloud_fallback = (
            cloud_pct_2020 > self._cloud_threshold_pct
            or cloud_pct_2026 > self._cloud_threshold_pct
        )
        status: Literal["ok", "degraded_cloud"] = "degraded_cloud" if cloud_fallback else "ok"
        cloud_fallback_note: str | None = None
        if cloud_fallback:
            cloud_fallback_note = (
                f"Persistent cloud cover exceeded {self._cloud_threshold_pct:.0f}% "
                f"(2020: {cloud_pct_2020:.1f}%, 2026: {cloud_pct_2026:.1f}%) over the 6-month window. "
                "Deterministic forest baseline and loss stats remain valid; visual imagery may be partial."
            )

        base_result = SatelliteCheckResult(
            provider=self.provider_name,
            geometry_hash=geometry_hash,
            status=status,
            cache_hit=False,
            jrc_2020_forest=jrc_2020_forest,
            jrc_2020_forest_fraction=jrc_fraction,
            post_2020_loss_ha=post_2020_loss_ha,
            loss_year=loss_year,
            hansen_loss_ha=hansen_loss_ha,
            radd_alert_count=radd_alert_count,
            radd_alert_ha=radd_alert_ha,
            radd_latest_year=radd_latest_year,
            radd_coverage_available=radd_coverage_available,
            thumb_2020_url=None,
            thumb_2026_url=None,
            window_2020=f"{BASELINE_2020_START}..{BASELINE_2020_END}",
            window_2026=window_2026,
            cloud_pct_2020=cloud_pct_2020,
            cloud_pct_2026=cloud_pct_2026,
            cloud_fallback=cloud_fallback,
            cloud_fallback_note=cloud_fallback_note,
            degraded=False,
            degraded_reason=None,
        )
        thumb_jobs = {
            "comp_2020": comp_2020 if fetch_2020 else None,
            "comp_2026": comp_2026 if fetch_2026 else None,
            "thumb_params": thumb_params,
            "fetch_2020": fetch_2020,
            "fetch_2026": fetch_2026,
        }
        return base_result, thumb_jobs

    def _fetch_one_thumb(self, comp: Any, thumb_params: dict[str, Any], thumb_timeout: float) -> str | None:
        try:
            candidate = str(comp.getThumbURL(thumb_params))
            return _fetch_thumbnail_as_data_uri(
                candidate,
                timeout_seconds=thumb_timeout,
                max_bytes=self._thumb_max_bytes,
                fetcher=self._thumb_fetcher,
            )
        except Exception as exc:
            logger.warning("Best-effort Sentinel-2 thumbnail generation skipped: %s", type(exc).__name__)
            return None

    def _fetch_thumbs_parallel_sync(
        self,
        thumb_jobs: dict[str, Any],
        *,
        thumb_timeout_seconds: float | None = None,
        thumb_budget_seconds: float | None = None,
    ) -> tuple[str | None, str | None]:
        jobs: list[tuple[str, Any]] = []
        if thumb_jobs.get("fetch_2020") and thumb_jobs.get("comp_2020") is not None:
            jobs.append(("2020", thumb_jobs["comp_2020"]))
        if thumb_jobs.get("fetch_2026") and thumb_jobs.get("comp_2026") is not None:
            jobs.append(("2026", thumb_jobs["comp_2026"]))
        if not jobs:
            return None, None

        effective_budget = (
            max(0.05, float(thumb_budget_seconds))
            if thumb_budget_seconds is not None
            else self._thumb_budget_seconds
        )
        effective_per_thumb = (
            max(0.05, float(thumb_timeout_seconds))
            if thumb_timeout_seconds is not None
            else self._thumb_timeout_seconds
        )
        thumb_params = thumb_jobs["thumb_params"]
        thumb_timeout = min(effective_per_thumb, effective_budget)
        results: dict[str, str | None] = {"2020": None, "2026": None}

        executor = ThreadPoolExecutor(max_workers=2)
        try:
            future_map = {
                executor.submit(self._fetch_one_thumb, comp, thumb_params, thumb_timeout): tag
                for tag, comp in jobs
            }
            done, not_done = futures_wait(future_map.keys(), timeout=effective_budget)
            for fut in done:
                tag = future_map[fut]
                try:
                    results[tag] = fut.result()
                except Exception as exc:
                    logger.warning("Best-effort Sentinel-2 thumbnail worker failed (%s): %s", tag, type(exc).__name__)
                    results[tag] = None
            for fut in not_done:
                tag = future_map[fut]
                fut.cancel()
                logger.warning(
                    "Best-effort Sentinel-2 thumbnail (%s) exceeded %.1fs budget; skipped.",
                    tag,
                    effective_budget,
                )
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

        return results["2020"], results["2026"]

    def _build_plot_thumb_jobs_sync(
        self,
        normalized_geom: dict[str, Any],
        declared_area_ha: float | None,
        *,
        need_2020: bool,
        need_2026: bool,
    ) -> dict[str, Any]:
        ee_mod = self._ensure_ee_initialized()
        roi = self._build_roi(ee_mod, normalized_geom, declared_area_ha)
        thumb_region = roi.buffer(550).bounds()

        usable_checks: dict[str, Any] = {}
        comp_2020: Any = None
        comp_2026: Any = None

        if need_2020:
            comp_2020, usable_2020, _, _ = self._build_s2_composite(
                ee_mod, roi, BASELINE_2020_START, BASELINE_2020_END
            )
            usable_checks["s2_2020_usable"] = usable_2020

        if need_2026:
            end_2026 = self._reference_date_fn()
            start_2026 = end_2026 - timedelta(days=183)
            comp_2026, usable_2026, _, _ = self._build_s2_composite(
                ee_mod, roi, start_2026.isoformat(), end_2026.isoformat()
            )
            usable_checks["s2_2026_usable"] = usable_2026

        info = ee_mod.Dictionary(usable_checks).getInfo() if usable_checks else {}
        if not isinstance(info, dict):
            info = {}

        fetch_2020 = need_2020 and int(info.get("s2_2020_usable") or 0) > 0
        fetch_2026 = need_2026 and int(info.get("s2_2026_usable") or 0) > 0
        thumb_params = {
            "region": thumb_region,
            "dimensions": _THUMB_DIMENSIONS,
            "min": 0,
            "max": 3000,
            "format": _THUMB_FORMAT,
        }
        return {
            "comp_2020": comp_2020 if fetch_2020 else None,
            "comp_2026": comp_2026 if fetch_2026 else None,
            "thumb_params": thumb_params,
            "fetch_2020": fetch_2020,
            "fetch_2026": fetch_2026,
        }

    async def fetch_plot_thumbnails(
        self,
        geometry: dict[str, Any],
        *,
        declared_area_ha: float | None = None,
        need_2020: bool = True,
        need_2026: bool = True,
        thumb_timeout_seconds: float = 12.0,
        thumb_budget_seconds: float = 14.0,
    ) -> tuple[str | None, str | None]:
        """Fetch only the missing Sentinel-2 thumbnail(s) for a single plot without writing state."""
        if not need_2020 and not need_2026:
            return None, None

        effective_budget = max(0.05, float(thumb_budget_seconds))
        effective_per_thumb = max(0.05, float(thumb_timeout_seconds))
        resolved_hash = ""
        try:
            normalized_geom, resolved_hash = normalize_geojson_geometry(geometry)
            thumb_jobs = await asyncio.wait_for(
                asyncio.to_thread(
                    self._build_plot_thumb_jobs_sync,
                    normalized_geom,
                    declared_area_ha,
                    need_2020=need_2020,
                    need_2026=need_2026,
                ),
                timeout=min(self._timeout_seconds, effective_budget),
            )
            if not (thumb_jobs.get("fetch_2020") or thumb_jobs.get("fetch_2026")):
                return None, None
            return await asyncio.wait_for(
                asyncio.to_thread(
                    self._fetch_thumbs_parallel_sync,
                    thumb_jobs,
                    thumb_timeout_seconds=effective_per_thumb,
                    thumb_budget_seconds=effective_budget,
                ),
                timeout=effective_budget + 0.5,
            )
        except (asyncio.TimeoutError, TimeoutError):
            logger.warning(
                "Single-plot Sentinel-2 thumbnail fetch timed out (budget %.1fs) for %s",
                effective_budget,
                resolved_hash[:12] or "unknown",
            )
            return None, None
        except Exception as exc:
            secrets = [
                self._settings.gee_service_account_key_path or "",
                self._settings.google_application_credentials or "",
                self._settings.gemini_api_key.get_secret_value()
                if self._settings.gemini_api_key
                else "",
            ]
            safe_msg = _sanitize_error_message(exc, secrets)
            logger.warning(
                "Single-plot Sentinel-2 thumbnail fetch skipped (%s): %s",
                resolved_hash[:12] or "unknown",
                safe_msg,
            )
            return None, None

    async def update_cached_thumbnails(
        self,
        geometry: dict[str, Any],
        *,
        geometry_hash: str | None = None,
        declared_area_ha: float | None = None,
        thumb_2020_url: str | None = None,
        thumb_2026_url: str | None = None,
    ) -> None:
        """Merge non-null thumbnail URLs into matching L1 and Firestore satellite_cache entries."""
        if not thumb_2020_url and not thumb_2026_url:
            return
        try:
            normalized_geom, computed_hash = normalize_geojson_geometry(geometry)
        except ValueError:
            return
        resolved_hash = geometry_hash or computed_hash
        cache_key = compute_satellite_cache_key(normalized_geom, resolved_hash, declared_area_ha)
        candidate_keys = [cache_key]
        if resolved_hash != cache_key:
            candidate_keys.append(resolved_hash)

        with self._cache_lock:
            for key in candidate_keys:
                entry = self._l1_cache.get(key)
                if entry is None:
                    continue
                stored_at_mono, cached_result = entry
                updates: dict[str, str] = {}
                if thumb_2020_url:
                    updates["thumb_2020_url"] = thumb_2020_url
                if thumb_2026_url:
                    updates["thumb_2026_url"] = thumb_2026_url
                if updates:
                    self._l1_cache[key] = (stored_at_mono, cached_result.model_copy(update=updates))

        if self._repo is None:
            return
        try:
            updated = await asyncio.to_thread(
                self._repo.merge_satellite_cache_thumbnails,
                cache_key,
                thumb_2020_url=thumb_2020_url,
                thumb_2026_url=thumb_2026_url,
            )
            if not updated and resolved_hash != cache_key:
                await asyncio.to_thread(
                    self._repo.merge_satellite_cache_thumbnails,
                    resolved_hash,
                    thumb_2020_url=thumb_2020_url,
                    thumb_2026_url=thumb_2026_url,
                )
        except Exception as exc:
            logger.warning("Satellite Firestore cache thumbnail merge failed: %s", type(exc).__name__)

    async def check_plot(
        self,
        geometry: dict[str, Any],
        *,
        geometry_hash: str | None = None,
        declared_area_ha: float | None = None,
        bypass_cache: bool = False,
    ) -> SatelliteCheckResult:
        """Query live GEE with Firestore cache, cloud fallback, and 15 s timeout protection."""
        started = time.perf_counter()
        normalized_geom, computed_hash = normalize_geojson_geometry(geometry)
        resolved_hash = geometry_hash or computed_hash
        cache_key = compute_satellite_cache_key(normalized_geom, resolved_hash, declared_area_ha)

        if not bypass_cache:
            cached = await self._read_cached(cache_key, resolved_hash)
            if cached is not None:
                return cached.model_copy(
                    update={"cache_hit": True, "latency_ms": _elapsed_ms(started)}
                )

        try:
            base_result, thumb_jobs = await asyncio.wait_for(
                asyncio.to_thread(
                    self._run_gee_stats_sync,
                    normalized_geom,
                    resolved_hash,
                    declared_area_ha,
                ),
                timeout=self._timeout_seconds,
            )
            thumb_2020_url: str | None = None
            thumb_2026_url: str | None = None
            if thumb_jobs.get("fetch_2020") or thumb_jobs.get("fetch_2026"):
                try:
                    thumb_2020_url, thumb_2026_url = await asyncio.wait_for(
                        asyncio.to_thread(self._fetch_thumbs_parallel_sync, thumb_jobs),
                        timeout=self._thumb_budget_seconds + 0.5,
                    )
                except Exception as exc:
                    logger.warning(
                        "Best-effort Sentinel-2 thumbnail fetch skipped: %s",
                        type(exc).__name__,
                    )
            final_result = base_result.model_copy(
                update={
                    "thumb_2020_url": thumb_2020_url,
                    "thumb_2026_url": thumb_2026_url,
                    "latency_ms": _elapsed_ms(started),
                }
            )
            await self._write_cached(cache_key, final_result)
            return final_result
        except (asyncio.TimeoutError, TimeoutError):
            logger.warning(
                "GEE satellite check timed out after %.1fs for geometry %s",
                self._timeout_seconds,
                resolved_hash[:12],
            )
            return SatelliteCheckResult(
                provider=self.provider_name,
                geometry_hash=resolved_hash,
                status="degraded_timeout",
                cache_hit=False,
                latency_ms=_elapsed_ms(started),
                degraded=True,
                degraded_reason=(
                    f"Satellite check timed out after {self._timeout_seconds:.0f}s. "
                    "Deterministic boundary, permit, and protected-reserve checks remain available; "
                    "retry satellite verification shortly."
                ),
            )
        except Exception as exc:
            secrets = [
                self._settings.gee_service_account_key_path or "",
                self._settings.google_application_credentials or "",
                self._settings.gemini_api_key.get_secret_value()
                if self._settings.gemini_api_key
                else "",
            ]
            safe_msg = _sanitize_error_message(exc, secrets)
            logger.warning("GEE satellite check degraded (%s): %s", resolved_hash[:12], safe_msg)
            return SatelliteCheckResult(
                provider=self.provider_name,
                geometry_hash=resolved_hash,
                status="degraded_error",
                cache_hit=False,
                latency_ms=_elapsed_ms(started),
                degraded=True,
                degraded_reason=(
                    "Satellite imagery service is temporarily unavailable. "
                    "Deterministic boundary, permit, and protected-reserve checks remain valid."
                ),
            )


def build_satellite_provider(
    settings: Settings,
    repo: FirestoreRepository,
) -> SatelliteProvider:
    """Instantiate the configured SatelliteProvider adapter."""
    provider_id = (settings.satellite_provider or "gee").strip().lower()
    if provider_id == "gee":
        return GEESatelliteProvider(settings=settings, repo=repo)
    raise ValueError(f"Unsupported satellite provider: {settings.satellite_provider!r}")
