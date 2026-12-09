"""Embedded action assistant endpoint supporting Tab 1 open access and Tab 2 tenant-scoped queries (F-22)."""

from __future__ import annotations

import io
import json
import re
from typing import Any, Literal, cast

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.datastructures import FormData, UploadFile
from starlette.formparsers import MultiPartException
from starlette.requests import ClientDisconnect

from app.api.ram_multipart import (
    CHUNK_SIZE,
    MULTIPART_FIELD_OVERHEAD_BYTES,
    RamOnlyMultiPartParser,
    normalize_mime,
)
from app.core.auth import get_current_user
from app.core.config import Settings
from app.core.rate_limit import (
    DistributedRateLimiter,
    RateLimitExceededError,
    extract_client_ip,
    raise_rate_limit_http_error,
)
from app.domain.pii import redact_pii_in_text
from app.domain.remediation import LanguageCode
from app.services.ai_gateway import (
    ALLOWED_AUDIO_MIMES,
    ALLOWED_DOCUMENT_MIMES,
    DailyQuotaExceededError,
    UploadTooLargeError,
)
from app.services.atlas_agent import (
    AtlasAgentService,
    AtlasAssistResponse,
    AtlasAttachment,
    BatchNotFoundError,
)

router = APIRouter(prefix="/atlas", tags=["atlas"])

_bearer_scheme = HTTPBearer(auto_error=False)
_ALLOWED_ATLAS_MIMES = ALLOWED_DOCUMENT_MIMES | ALLOWED_AUDIO_MIMES
_STRUCTURED_EXT_RE = re.compile(r"\.(csv|geojson|json|kml)$", re.IGNORECASE)
_ALLOWED_STRUCTURED_MIMES = frozenset(
    {
        "text/csv",
        "application/csv",
        "application/vnd.ms-excel",
        "application/geo+json",
        "application/json",
        "application/vnd.google-earth.kml+xml",
        "application/xml",
        "text/xml",
        "text/plain",
        "application/octet-stream",
    }
)
_BATCH_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


class AtlasHistoryTurn(BaseModel):
    """Single bounded conversation history turn passed to the assistant."""

    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=2000)


class AtlasClientActionResult(BaseModel):
    """Result returned by the frontend client action executor for an automatic round-trip."""

    model_config = ConfigDict(extra="forbid")

    action_id: str = Field(..., min_length=1, max_length=64)
    type: str = Field(..., min_length=1, max_length=40)
    ok: bool = True
    data: dict[str, Any] = Field(default_factory=dict)
    error: str | None = Field(default=None, max_length=500)


class AtlasConfirmationAction(BaseModel):
    """Explicit Yes/No confirmation payload clicked by the user."""

    model_config = ConfigDict(extra="forbid")

    confirmation_id: str = Field(..., min_length=1, max_length=64)
    decision: Literal["yes", "no"]
    card: dict[str, Any] | None = None


class AtlasAssistJsonRequest(BaseModel):
    """JSON payload accepted by POST /api/v1/atlas/assist."""

    model_config = ConfigDict(extra="forbid")

    message: str | None = Field(default=None, max_length=2000)
    active_tab: Literal["check", "watch"] = "check"
    language: LanguageCode = "en"
    screen_context_json: dict[str, Any] = Field(default_factory=dict)
    history: list[AtlasHistoryTurn] = Field(default_factory=list, max_length=20)
    action_results: list[AtlasClientActionResult] = Field(default_factory=list, max_length=10)
    confirmation_action: AtlasConfirmationAction | None = None


def _parse_history_json(raw: Any) -> list[dict[str, str]]:
    if raw is None or raw == "":
        return []
    if isinstance(raw, list):
        parsed = raw
    elif isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="history_json must be valid JSON.",
            ) from exc
    else:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid history_json format.",
        )

    if not isinstance(parsed, list):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="history_json must decode to a JSON array.",
        )
    if len(parsed) > 20:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="history_json exceeds maximum of 20 turns.",
        )
    validated: list[dict[str, str]] = []
    for item in parsed:
        try:
            turn = AtlasHistoryTurn.model_validate(item)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Invalid turn inside history_json.",
            ) from exc
        validated.append({"role": turn.role, "content": turn.content})
    return validated[-10:]


def _parse_action_results_json(raw: Any) -> list[dict[str, Any]]:
    if raw is None or raw == "":
        return []
    if isinstance(raw, list):
        parsed = raw
    elif isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="action_results_json must be valid JSON.",
            ) from exc
    else:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid action_results_json format.",
        )

    if not isinstance(parsed, list) or len(parsed) > 10:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="action_results_json must be an array of at most 10 items.",
        )
    validated: list[dict[str, Any]] = []
    for item in parsed:
        try:
            res_obj = AtlasClientActionResult.model_validate(item)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Invalid item inside action_results_json.",
            ) from exc
        validated.append(res_obj.model_dump(mode="json"))
    return validated


def _get_rate_limiter(request: Request) -> DistributedRateLimiter | None:
    return getattr(request.app.state, "rate_limiter", None)


def _parse_screen_context(raw: Any) -> dict[str, Any]:
    if raw is None or raw == "":
        return {}
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="screen_context_json must be valid JSON.",
            ) from exc
        if not isinstance(parsed, dict):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="screen_context_json must decode to a JSON object.",
            )
        return parsed
    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail="Invalid screen_context_json format.",
    )


def _parse_confirmation_action_json(raw: Any) -> dict[str, Any] | None:
    if raw is None or raw == "":
        return None
    if isinstance(raw, dict):
        parsed = raw
    elif isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="confirmation_action_json must be valid JSON.",
            ) from exc
    else:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid confirmation_action_json format.",
        )
    try:
        obj = AtlasConfirmationAction.model_validate(parsed)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid confirmation_action_json payload.",
        ) from exc
    return obj.model_dump(mode="json")


def _classify_uploaded_attachment(
    *,
    field_name: str,
    filename: str,
    clean_mime: str,
) -> Literal["document", "audio", "structured"] | None:
    if field_name == "audio" or clean_mime in ALLOWED_AUDIO_MIMES:
        if clean_mime in ALLOWED_AUDIO_MIMES:
            return "audio"
        return None
    if _STRUCTURED_EXT_RE.search(filename or "") and (
        not clean_mime or clean_mime in _ALLOWED_STRUCTURED_MIMES
    ):
        return "structured"
    if clean_mime == "application/geo+json" or clean_mime == "application/vnd.google-earth.kml+xml":
        return "structured"
    if clean_mime in ALLOWED_DOCUMENT_MIMES:
        return "document"
    return None


@router.post("/assist", response_model=AtlasAssistResponse)
async def atlas_assist(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> AtlasAssistResponse:
    """Run embedded assistant with ADK tools, 3 hard blocks, up to 6 RAM-only attachments, and confirmations."""
    settings: Settings = request.app.state.settings
    atlas_agent: AtlasAgentService = request.app.state.atlas_agent
    rate_limiter = _get_rate_limiter(request)
    max_bytes = int(settings.max_upload_bytes)
    max_files = max(1, int(getattr(settings, "atlas_max_attachments", 6) or 6))

    content_type = normalize_mime(request.headers.get("content-type"))
    message: str | None = None
    active_tab: Literal["check", "watch"] = "check"
    language: LanguageCode = "en"
    screen_context: dict[str, Any] = {}
    history: list[dict[str, str]] = []
    action_results: list[dict[str, Any]] = []
    confirmation_action: dict[str, Any] | None = None
    attachments: list[AtlasAttachment] = []

    atlas_bucket_key: str | None = None
    form: FormData | None = None
    uploaded_files: list[UploadFile] = []
    ram_buffers: list[io.BytesIO] = []
    parser: RamOnlyMultiPartParser | None = None

    try:
        if content_type == "multipart/form-data":
            async def _bounded_stream():
                total_stream_bytes = 0
                max_total_stream = (max_bytes * max_files) + MULTIPART_FIELD_OVERHEAD_BYTES
                try:
                    async for chunk in request.stream():
                        if not chunk:
                            continue
                        total_stream_bytes += len(chunk)
                        if total_stream_bytes > max_total_stream:
                            raise UploadTooLargeError(
                                f"Uploaded payload exceeds maximum allowed size of {max_bytes * max_files} bytes."
                            )
                        yield chunk
                except ClientDisconnect as exc:
                    raise HTTPException(status_code=400, detail="Client disconnected during upload.") from exc

            parser = RamOnlyMultiPartParser(
                request.headers,
                _bounded_stream(),
                max_file_bytes=max_bytes,
                max_files=max_files,
                max_total_bytes=max_bytes * max_files,
            )
            form = await parser.parse()

            raw_tab = str(form.get("active_tab") or "check").strip().lower()
            if raw_tab not in ("check", "watch"):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="active_tab must be 'check' or 'watch'.",
                )
            active_tab = cast(Literal["check", "watch"], raw_tab)

            raw_lang = str(form.get("language") or "en").strip().lower()
            if raw_lang not in ("en", "si", "ta"):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Invalid language; expected 'en', 'si', or 'ta'.",
                )
            language = cast(LanguageCode, raw_lang)

            raw_msg = form.get("message")
            message = str(raw_msg).strip() if isinstance(raw_msg, str) and raw_msg.strip() else None
            if message and len(message) > 2000:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="message exceeds maximum length of 2000 characters.",
                )

            screen_context = _parse_screen_context(form.get("screen_context_json"))
            history = _parse_history_json(form.get("history_json"))
            action_results = _parse_action_results_json(form.get("action_results_json"))
            confirmation_action = _parse_confirmation_action_json(form.get("confirmation_action_json"))

            raw_uploads: list[tuple[str, UploadFile]] = []
            for field_name, value in form.multi_items():
                if field_name in ("audio", "file", "files") and isinstance(value, UploadFile):
                    raw_uploads.append((field_name, value))

            if len(raw_uploads) > max_files:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"Maximum of {max_files} attachments allowed per message.",
                )

            for idx, (field_name, up_file) in enumerate(raw_uploads):
                uploaded_files.append(up_file)
                clean_mime = normalize_mime(up_file.content_type)
                fname = redact_pii_in_text(str(up_file.filename or f"attachment-{idx + 1}"))
                att_kind = _classify_uploaded_attachment(
                    field_name=field_name,
                    filename=fname,
                    clean_mime=clean_mime,
                )
                if att_kind is None:
                    raise HTTPException(
                        status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                        detail=(
                            f"Unsupported media type {clean_mime or up_file.content_type!r} for '{fname}'. "
                            "Allowed: JPEG, PNG, WebP, PDF, WebM, MP4, WAV, CSV, GeoJSON, KML."
                        ),
                    )
                if att_kind == "structured" and active_tab != "watch":
                    raise HTTPException(
                        status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                        detail=(
                            f"Structured batch file '{fname}' is supported in Forest Watch. "
                            "On Plot Check, attach JPEG, PNG, WebP, PDF, or audio."
                        ),
                    )
                file_buf = io.BytesIO()
                ram_buffers.append(file_buf)
                total_read = 0
                while True:
                    chunk = await up_file.read(CHUNK_SIZE)
                    if not chunk:
                        break
                    total_read += len(chunk)
                    if total_read > max_bytes:
                        raise UploadTooLargeError(
                            f"Uploaded file '{fname}' exceeds maximum allowed size of {max_bytes} bytes."
                        )
                    file_buf.write(chunk)
                raw_bytes = file_buf.getvalue()
                if not raw_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Uploaded attachment '{fname}' is empty.",
                    )
                attachments.append(
                    AtlasAttachment(
                        index=idx,
                        filename=redact_pii_in_text(fname),
                        content_type=clean_mime or "application/octet-stream",
                        kind=att_kind,
                        data_bytes=raw_bytes,
                    )
                )
        else:
            try:
                body_raw = await request.json()
            except Exception as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Invalid JSON payload.",
                ) from exc
            try:
                parsed_body = AtlasAssistJsonRequest.model_validate(body_raw)
            except ValidationError as exc:
                safe_errors = [
                    {
                        "loc": list(err.get("loc", ())),
                        "msg": redact_pii_in_text(str(err.get("msg", "Invalid value"))),
                        "type": str(err.get("type", "value_error")),
                    }
                    for err in exc.errors(include_url=False)
                ]
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=safe_errors,
                ) from exc
            message = parsed_body.message.strip() if parsed_body.message else None
            active_tab = parsed_body.active_tab
            language = parsed_body.language
            screen_context = parsed_body.screen_context_json
            history = [
                {"role": turn.role, "content": turn.content}
                for turn in parsed_body.history[-10:]
            ]
            action_results = [item.model_dump(mode="json") for item in parsed_body.action_results]
            confirmation_action = (
                parsed_body.confirmation_action.model_dump(mode="json")
                if parsed_body.confirmation_action is not None
                else None
            )

        if not message and not attachments and not action_results and not confirmation_action:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Provide a text message, confirmation action, or attached file.",
            )

        tenant_uid: str | None = None
        if active_tab == "watch":
            current_user = await get_current_user(request, creds)
            tenant_uid = current_user.uid
            raw_bid = screen_context.get("batch_id")
            if raw_bid is not None and raw_bid != "":
                if not isinstance(raw_bid, str) or not _BATCH_ID_RE.match(raw_bid):
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail="Invalid batch_id in screen_context_json.",
                    )

        has_media_attachment = any(att.kind in ("document", "audio") for att in attachments)
        if rate_limiter is not None:
            if has_media_attachment:
                rate_limiter.check_daily_gemini_cap()
            atlas_bucket_key, _ = rate_limiter.reserve_hourly_quota(
                "atlas",
                extract_client_ip(request, settings.trusted_proxy_hops),
                settings.rate_limit_atlas_per_hour,
            )

        response = await atlas_agent.assist(
            message=message,
            active_tab=active_tab,
            language=language,
            screen_context=screen_context,
            tenant_uid=tenant_uid,
            history=history,
            action_results=action_results,
            attachments=attachments,
            confirmation_action=confirmation_action,
        )
        if response.degraded and has_media_attachment and rate_limiter is not None and atlas_bucket_key:
            rate_limiter.refund_hourly_quota(atlas_bucket_key)
        return response
    except MultiPartException as exc:
        msg = str(exc)
        if "Too many files" in msg:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Maximum of {max_files} attachments allowed per message.",
            ) from exc
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg) from exc
    except UploadTooLargeError as exc:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=str(exc)) from exc
    except (RateLimitExceededError, DailyQuotaExceededError) as exc:
        if rate_limiter is not None and atlas_bucket_key is not None:
            rate_limiter.refund_hourly_quota(atlas_bucket_key)
        raise_rate_limit_http_error(exc)
    except BatchNotFoundError as exc:
        if rate_limiter is not None and atlas_bucket_key is not None:
            rate_limiter.refund_hourly_quota(atlas_bucket_key)
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        if rate_limiter is not None and atlas_bucket_key is not None:
            rate_limiter.refund_hourly_quota(atlas_bucket_key)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
    except HTTPException:
        if rate_limiter is not None and atlas_bucket_key is not None:
            rate_limiter.refund_hourly_quota(atlas_bucket_key)
        raise
    except Exception:
        if rate_limiter is not None and atlas_bucket_key is not None:
            rate_limiter.refund_hourly_quota(atlas_bucket_key)
        raise
    finally:
        for att in attachments:
            att.wipe()
        attachments.clear()
        for rbuf in ram_buffers:
            try:
                if not rbuf.closed:
                    rbuf.seek(0)
                    rbuf.truncate(0)
                    rbuf.close()
            except Exception:
                pass
        ram_buffers.clear()
        for up_file in uploaded_files:
            try:
                await up_file.close()
            except Exception:
                pass
        if parser is not None:
            parser.wipe_buffers()
        if form is not None:
            await form.close()
