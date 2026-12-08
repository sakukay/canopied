"""Plot intake, deterministic/ADK audit, and live SSE trace endpoints (F-03, F-06, F-15)."""

from __future__ import annotations

import io
from collections.abc import AsyncGenerator, AsyncIterator
from typing import Any, Literal, cast

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from starlette.datastructures import FormData, Headers, UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser
from starlette.requests import ClientDisconnect

from app.core.config import Settings
from app.core.rate_limit import (
    DistributedRateLimiter,
    RateLimitExceededError,
    extract_client_ip,
    raise_rate_limit_http_error,
)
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
_CHUNK_SIZE = 64 * 1024
_MULTIPART_FIELD_OVERHEAD_BYTES = 64 * 1024


def _normalize_mime(raw: str | None) -> str:
    return (raw or "").split(";")[0].strip().lower()


def _get_rate_limiter(request: Request) -> DistributedRateLimiter | None:
    return getattr(request.app.state, "rate_limiter", None)


class _RamBytesIO(io.BytesIO):
    """In-memory buffer flagged so Starlette UploadFile never rolls or uses disk."""

    _rolled = False


class _RamOnlyMultiPartParser(MultiPartParser):
    """Multipart parser that keeps every uploaded file part strictly in RAM (io.BytesIO)."""

    def __init__(
        self,
        headers: Headers,
        stream: AsyncGenerator[bytes, None],
        *,
        max_file_bytes: int,
    ) -> None:
        self.spool_max_size = max_file_bytes + 1
        self._max_file_bytes = max_file_bytes
        self._file_bytes = 0
        self.ram_buffers: list[_RamBytesIO] = []
        super().__init__(
            headers,
            stream,
            max_files=1,
            max_fields=16,
            max_part_size=_MULTIPART_FIELD_OVERHEAD_BYTES,
        )

    def on_headers_finished(self) -> None:
        from starlette.formparsers import _user_safe_decode, parse_options_header

        disposition, options = parse_options_header(self._current_part.content_disposition)
        _ = disposition
        try:
            self._current_part.field_name = _user_safe_decode(options[b"name"], self._charset)
        except KeyError as exc:
            raise MultiPartException('The Content-Disposition header field "name" must be provided.') from exc
        if b"filename" in options:
            self._current_files += 1
            if self._current_files > self.max_files:
                raise MultiPartException(f"Too many files. Maximum number of files is {self.max_files}.")
            filename = _user_safe_decode(options[b"filename"], self._charset)
            ram_buf = _RamBytesIO()
            ram_buf._max_size = self._max_file_bytes + 1  # type: ignore[attr-defined]
            self.ram_buffers.append(ram_buf)
            self._files_to_close_on_error.append(ram_buf)  # type: ignore[arg-type]
            self._current_part.file = UploadFile(
                file=ram_buf,
                size=0,
                filename=filename,
                headers=Headers(raw=self._current_part.item_headers),
            )
        else:
            self._current_fields += 1
            if self._current_fields > self.max_fields:
                raise MultiPartException(f"Too many fields. Maximum number of fields is {self.max_fields}.")
            self._current_part.file = None

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        if self._current_part.file is not None:
            self._file_bytes += end - start
            if self._file_bytes > self._max_file_bytes:
                raise UploadTooLargeError(
                    f"Uploaded file exceeds maximum allowed size of {self._max_file_bytes} bytes."
                )
        super().on_part_data(data, start, end)

    def wipe_buffers(self) -> None:
        """Explicitly truncate and close all allocated RAM upload buffers."""
        for ram_buf in self.ram_buffers:
            try:
                if not ram_buf.closed:
                    ram_buf.seek(0)
                    ram_buf.truncate(0)
                    ram_buf.close()
            except Exception:
                pass
        self.ram_buffers.clear()


@router.post("/intake-document", response_model=DocumentIntakeResult)
async def intake_document(request: Request) -> DocumentIntakeResult:
    """Read a deed, permit, or voice note strictly in RAM (BytesIO), mask PII, and return fields."""
    settings: Settings = request.app.state.settings
    ai_gateway: AIGateway = request.app.state.ai_gateway
    gis_index: GISIndex | None = getattr(request.app.state, "gis_index", None)
    max_bytes = int(settings.max_upload_bytes)

    content_type = _normalize_mime(request.headers.get("content-type"))
    if content_type != "multipart/form-data":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Request must use multipart/form-data.",
        )

    async def _bounded_stream() -> AsyncGenerator[bytes, None]:
        total_stream_bytes = 0
        max_total_stream = max_bytes + _MULTIPART_FIELD_OVERHEAD_BYTES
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

    parser = _RamOnlyMultiPartParser(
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

        clean_mime = _normalize_mime(uploaded.content_type)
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
            chunk = await uploaded.read(_CHUNK_SIZE)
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
