"""Plot intake, deterministic/ADK audit, and live SSE trace endpoints (F-03, F-06, F-15)."""

from __future__ import annotations

import io
from collections.abc import AsyncGenerator, AsyncIterator
from typing import Any, Literal, cast

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.datastructures import FormData, UploadFile
from starlette.formparsers import MultiPartException
from starlette.requests import ClientDisconnect

from app.api.ram_multipart import (
    CHUNK_SIZE,
    MULTIPART_FIELD_OVERHEAD_BYTES,
    RamOnlyMultiPartParser,
    normalize_mime,
)
from app.core.config import Settings
from app.core.rate_limit import (
    DistributedRateLimiter,
    RateLimitExceededError,
    extract_client_ip,
    raise_rate_limit_http_error,
)
from app.domain.geometry import GeometryValidationResult, validate_traces_geometry
from app.domain.gis_index import GISIndex
from app.domain.remediation import LanguageCode
from app.services.adk_pipeline import (
    PlotAuditPipeline,
    PlotPipelineRequest,
    PlotPipelineResult,
    TraceStep,
)
from app.services.ai_gateway import (
    ALLOWED_AUDIO_MIMES,
    ALLOWED_DOCUMENT_MIMES,
    AIGateway,
    DailyQuotaExceededError,
    DocumentIntakeResult,
    UnsupportedMediaTypeError,
    UploadTooLargeError,
)

router = APIRouter(prefix="/plot", tags=["plot"])

_ALLOWED_INTAKE_MIMES = ALLOWED_DOCUMENT_MIMES | ALLOWED_AUDIO_MIMES


def _get_rate_limiter(request: Request) -> DistributedRateLimiter | None:
    return getattr(request.app.state, "rate_limiter", None)


class GeometryValidateRequest(BaseModel):
    """Request payload for deterministic Shapely/PyProj geometry validation and geodesic area."""

    model_config = ConfigDict(extra="forbid")

    geometry: dict[str, Any]
    declared_area_ha: float | None = Field(default=None, gt=0.0, le=100000.0)


@router.post("/validate-geometry", response_model=GeometryValidationResult)
async def validate_plot_geometry_endpoint(
    request: Request,
    payload: GeometryValidateRequest,
) -> GeometryValidationResult:
    """Validate and close a plot geometry deterministically using Shapely/PyProj WGS84 math."""
    settings: Settings = request.app.state.settings
    rate_limiter = _get_rate_limiter(request)
    if rate_limiter is not None:
        try:
            rate_limiter.reserve_hourly_quota(
                "public_read",
                extract_client_ip(request, settings.trusted_proxy_hops),
                settings.rate_limit_public_read_per_hour,
            )
        except RateLimitExceededError as exc:
            raise_rate_limit_http_error(exc)

    rule_pack = getattr(request.app.state, "rule_pack", None)
    return validate_traces_geometry(
        payload.geometry,
        declared_area_ha=payload.declared_area_ha,
        auto_repair=True,
        rule_pack=rule_pack,
    )


@router.post("/intake-document", response_model=DocumentIntakeResult)
async def intake_document(request: Request) -> DocumentIntakeResult:
    """Read a deed, permit, or voice note strictly in RAM (BytesIO), mask PII, and return fields."""
    settings: Settings = request.app.state.settings
    ai_gateway: AIGateway = request.app.state.ai_gateway
    gis_index: GISIndex | None = getattr(request.app.state, "gis_index", None)
    max_bytes = int(settings.max_upload_bytes)

    content_type = normalize_mime(request.headers.get("content-type"))
    if content_type != "multipart/form-data":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Request must use multipart/form-data.",
        )

    async def _bounded_stream() -> AsyncGenerator[bytes, None]:
        total_stream_bytes = 0
        max_total_stream = max_bytes + MULTIPART_FIELD_OVERHEAD_BYTES
        try:
            async for chunk in request.stream():
                if not chunk:
                    continue
                total_stream_bytes += len(chunk)
                if total_stream_bytes > max_total_stream:
                    raise UploadTooLargeError(
                        f"Uploaded payload exceeds maximum allowed size of {max_bytes} bytes."
                    )
                yield chunk
        except ClientDisconnect as exc:
            raise HTTPException(status_code=400, detail="Client disconnected during upload.") from exc

    parser = RamOnlyMultiPartParser(
        request.headers,
        _bounded_stream(),
        max_file_bytes=max_bytes,
    )
    rate_limiter = _get_rate_limiter(request)
    vision_bucket_key: str | None = None
    form: FormData | None = None
    uploaded: UploadFile | None = None
    buf = io.BytesIO()
    raw_bytes = b""

    try:
        form = await parser.parse()
        raw_file = form.get("file")
        if not isinstance(raw_file, UploadFile):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Missing multipart 'file' field.",
            )
        uploaded = raw_file

        raw_lang = str(form.get("language") or "en").strip().lower()
        if raw_lang not in ("en", "si", "ta"):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Invalid language; expected 'en', 'si', or 'ta'.",
            )
        language = cast(LanguageCode, raw_lang)

        raw_tier = form.get("legality_tier_hint")
        legality_tier_hint: Literal[1, 2, 3] | None = None
        if raw_tier not in (None, ""):
            try:
                tier_int = int(str(raw_tier).strip())
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="legality_tier_hint must be 1, 2, or 3.",
                ) from exc
            if tier_int not in (1, 2, 3):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="legality_tier_hint must be 1, 2, or 3.",
                )
            legality_tier_hint = cast(Literal[1, 2, 3], tier_int)

        clean_mime = normalize_mime(uploaded.content_type)
        if clean_mime not in _ALLOWED_INTAKE_MIMES:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail=(
                    f"Unsupported media type {clean_mime or uploaded.content_type!r}. "
                    "Allowed: JPEG, PNG, WebP, PDF, WebM, MP4, WAV."
                ),
            )

        total_read = 0
        while True:
            chunk = await uploaded.read(CHUNK_SIZE)
            if not chunk:
                break
            total_read += len(chunk)
            if total_read > max_bytes:
                raise UploadTooLargeError(
                    f"Uploaded file exceeds maximum allowed size of {max_bytes} bytes."
                )
            buf.write(chunk)

        raw_bytes = buf.getvalue()
        if not raw_bytes:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file is empty.",
            )

        if rate_limiter is not None:
            rate_limiter.check_daily_gemini_cap()
            client_ip = extract_client_ip(request, settings.trusted_proxy_hops)
            vision_bucket_key, _ = rate_limiter.reserve_hourly_quota(
                "vision",
                client_ip,
                settings.rate_limit_vision_per_hour,
            )

        result = await ai_gateway.extract_document_fields(
            raw_bytes,
            clean_mime,
            language=language,
            legality_tier_hint=legality_tier_hint,
        )
        if result.degraded and rate_limiter is not None and vision_bucket_key is not None:
            rate_limiter.refund_hourly_quota(vision_bucket_key)
    except MultiPartException as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except UploadTooLargeError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=str(exc),
        ) from exc
    except UnsupportedMediaTypeError as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=str(exc),
        ) from exc
    except (RateLimitExceededError, DailyQuotaExceededError) as exc:
        if rate_limiter is not None and vision_bucket_key is not None:
            rate_limiter.refund_hourly_quota(vision_bucket_key)
        raise_rate_limit_http_error(exc)
    except HTTPException:
        if rate_limiter is not None and vision_bucket_key is not None:
            rate_limiter.refund_hourly_quota(vision_bucket_key)
        raise
    except Exception:
        if rate_limiter is not None and vision_bucket_key is not None:
            rate_limiter.refund_hourly_quota(vision_bucket_key)
        raise
    finally:
        raw_bytes = b""
        buf.seek(0)
        buf.truncate(0)
        buf.close()
        if uploaded is not None:
            await uploaded.close()
        parser.wipe_buffers()
        if form is not None:
            await form.close()

    gn_val = result.fields["gn_division"].value if "gn_division" in result.fields else None
    dist_val = result.fields["district"].value if "district" in result.fields else None
    if gn_val and gis_index is not None:
        centroid = gis_index.find_gn_centroid(str(gn_val), str(dist_val or "") or None)
        if centroid is not None:
            result = result.model_copy(update={"gn_centroid": centroid})

    return result


@router.get("/nearby-reserves")
async def get_nearby_reserves(
    request: Request,
    lat: float = Query(..., ge=-90.0, le=90.0),
    lon: float = Query(..., ge=-180.0, le=180.0),
    radius_km: float = Query(default=15.0, ge=1.0, le=25.0),
) -> dict[str, Any]:
    """Return bounded, simplified WDPA reserve polygons near a coordinate for map overlay."""
    settings: Settings = request.app.state.settings
    rate_limiter = _get_rate_limiter(request)
    if rate_limiter is not None:
        try:
            rate_limiter.reserve_hourly_quota(
                "public_read",
                extract_client_ip(request, settings.trusted_proxy_hops),
                settings.rate_limit_public_read_per_hour,
            )
        except RateLimitExceededError as exc:
            raise_rate_limit_http_error(exc)

    gis_index: GISIndex | None = getattr(request.app.state, "gis_index", None)
    if gis_index is None:
        return {
            "type": "FeatureCollection",
            "attribution": "UNEP-WCMC and IUCN, WDPA",
            "features": [],
        }
    return gis_index.get_nearby_wdpa_geojson(
        lon,
        lat,
        radius_km=radius_km,
        max_features=20,
    )


@router.get("/gn-search")
async def search_gn_divisions(
    request: Request,
    q: str = Query(..., min_length=2, max_length=80),
    district: str | None = Query(default=None, max_length=60),
    limit: int = Query(default=8, ge=1, le=10),
) -> dict[str, list[dict[str, Any]]]:
    """Read-only village / GN division centroid search for GPS-denied map centering."""
    settings: Settings = request.app.state.settings
    rate_limiter = _get_rate_limiter(request)
    if rate_limiter is not None:
        try:
            rate_limiter.reserve_hourly_quota(
                "public_read",
                extract_client_ip(request, settings.trusted_proxy_hops),
                settings.rate_limit_public_read_per_hour,
            )
        except RateLimitExceededError as exc:
            raise_rate_limit_http_error(exc)

    gis_index: GISIndex | None = getattr(request.app.state, "gis_index", None)
    if gis_index is None:
        return {"results": []}
    return {
        "results": gis_index.search_gn_divisions(
            q,
            district=district,
            limit=limit,
        )
    }


@router.post("/audit", response_model=PlotPipelineResult)
async def audit_plot(
    request: Request,
    payload: PlotPipelineRequest,
) -> PlotPipelineResult:
    """Run the 3-level ADK plot compliance pipeline and return locked deterministic result."""
    settings: Settings = request.app.state.settings
    rate_limiter = _get_rate_limiter(request)
    audit_bucket_key: str | None = None
    if rate_limiter is not None:
        try:
            audit_bucket_key, _ = rate_limiter.reserve_hourly_quota(
                "audit",
                extract_client_ip(request, settings.trusted_proxy_hops),
                settings.rate_limit_audit_per_hour,
            )
        except RateLimitExceededError as exc:
            raise_rate_limit_http_error(exc)

    pipeline: PlotAuditPipeline = request.app.state.adk_pipeline
    try:
        result = await pipeline.run_audit(payload)
    except Exception:
        if rate_limiter is not None and audit_bucket_key is not None:
            rate_limiter.refund_hourly_quota(audit_bucket_key)
        raise

    if (
        rate_limiter is not None
        and audit_bucket_key is not None
        and result.satellite is not None
        and result.satellite.status in {"degraded_timeout", "degraded_error"}
    ):
        rate_limiter.refund_hourly_quota(audit_bucket_key)
    return result


@router.post("/audit/stream")
async def stream_audit_plot(
    request: Request,
    payload: PlotPipelineRequest,
) -> StreamingResponse:
    """Stream live Level 1 -> Level 2 -> Level 3 ADK trace steps as Server-Sent Events."""
    settings: Settings = request.app.state.settings
    rate_limiter = _get_rate_limiter(request)
    audit_bucket_key: str | None = None
    if rate_limiter is not None:
        try:
            audit_bucket_key, _ = rate_limiter.reserve_hourly_quota(
                "audit",
                extract_client_ip(request, settings.trusted_proxy_hops),
                settings.rate_limit_audit_per_hour,
            )
        except RateLimitExceededError as exc:
            raise_rate_limit_http_error(exc)

    pipeline: PlotAuditPipeline = request.app.state.adk_pipeline

    async def _event_stream() -> AsyncIterator[str]:
        try:
            async for item in pipeline.stream_audit(payload):
                if isinstance(item, TraceStep):
                    yield f"event: trace\ndata: {item.model_dump_json()}\n\n"
                elif isinstance(item, PlotPipelineResult):
                    if (
                        rate_limiter is not None
                        and audit_bucket_key is not None
                        and item.satellite is not None
                        and item.satellite.status in {"degraded_timeout", "degraded_error"}
                    ):
                        rate_limiter.refund_hourly_quota(audit_bucket_key)
                    yield f"event: result\ndata: {item.model_dump_json()}\n\n"
        except Exception:
            if rate_limiter is not None and audit_bucket_key is not None:
                rate_limiter.refund_hourly_quota(audit_bucket_key)
            raise

    return StreamingResponse(
        _event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
