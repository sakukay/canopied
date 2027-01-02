"""Tenant-isolated workspace auth, async batch audit, Watchdog, volume ledger, sign-off & TRACES export."""

from __future__ import annotations

import hashlib
import io
import json
import re
from datetime import datetime, timezone
from typing import Any, Literal, cast

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.datastructures import FormData, UploadFile
from starlette.formparsers import MultiPartException
from starlette.requests import ClientDisconnect

from app.api.ram_multipart import (
    CHUNK_SIZE,
    MULTIPART_FIELD_OVERHEAD_BYTES,
    RamOnlyMultiPartParser,
    normalize_mime,
)
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings
from app.core.rate_limit import (
    DistributedRateLimiter,
    RateLimitExceededError,
    extract_client_ip,
    raise_rate_limit_http_error,
)
from app.db.firestore_repo import (
    DuplicateIdempotencyKeyError,
    FirestoreRepository,
    ImmutableBatchError,
)
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.batch import (
    build_watchdog_sweep,
    compute_batch_kpis,
    derive_plot_ledger_key,
    detect_batch_integrity_issues,
    evaluate_batch_volume_and_ledger,
    parse_feature_collection_plots,
)
from app.domain.geometry import validate_traces_feature_collection, validate_traces_geometry
from app.domain.gis_index import GISIndex
from app.domain.pii import redact_pii, redact_pii_in_text
from app.domain.remediation import LanguageCode
from app.domain.rrisl import DEFAULT_AMBER_MAX, DEFAULT_GREEN_MAX, check_nar_requirement
from app.services.adk_pipeline import PlotAuditPipeline
from app.services.ai_gateway import (
    ALLOWED_PHOTO_MIMES,
    AIGateway,
    DailyQuotaExceededError,
    UnsupportedMediaTypeError,
    UploadTooLargeError,
)
from app.services.batch_audit_service import BatchAuditService
from app.services.satellite_gateway import GEESatelliteProvider, SatelliteProvider

router = APIRouter(prefix="/workspace", tags=["workspace"])
workspaces_alias_router = APIRouter(prefix="/workspaces", tags=["workspace"])

_RESOURCE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_MAX_PLOTS_PER_BATCH = 50


def _validate_resource_id(value: str, label: str) -> str:
    if not _RESOURCE_ID_RE.match(value or ""):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid {label} identifier.",
        )
    return value


def _get_repo(request: Request) -> FirestoreRepository:
    return request.app.state.repo


def _get_rate_limiter(request: Request) -> DistributedRateLimiter | None:
    return getattr(request.app.state, "rate_limiter", None)


class WorkspaceBootstrapRequest(BaseModel):
    """Safe workspace initialization payload (rejects privilege escalation fields)."""

    model_config = ConfigDict(extra="forbid")

    org_name: str = Field(default="Workspace", max_length=120)
    org_type: Literal["exporter", "auditor", "ngo", "government"] = "exporter"


class WorkspaceProfileUpdateRequest(BaseModel):
    """Mutable organisation profile update payload (strictly scoped to authenticated tenant)."""

    model_config = ConfigDict(extra="forbid")

    org_name: str | None = Field(default=None, min_length=1, max_length=120)
    org_type: Literal["exporter", "auditor", "ngo", "government"] | None = None

    @field_validator("org_name")
    @classmethod
    def _validate_org_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = redact_pii_in_text(" ".join(value.split())).strip()
        if not cleaned:
            raise ValueError("Organisation name cannot be blank.")
        return cleaned


class CreateBatchRequest(BaseModel):
    """Create an empty draft group in the authenticated tenant workspace."""

    model_config = ConfigDict(extra="forbid")

    label: str = Field(..., min_length=1, max_length=140)
    hs_code: str = Field(default="4001", min_length=4, max_length=12)
    net_mass_kg: float = Field(default=1000.0, gt=0.0, le=10_000_000.0)
    commodity_content_ratio: float = Field(default=1.0, gt=0.0, le=1.0)
    harvest_days: int = Field(default=365, ge=1, le=366)
    supplementary_unit_value: int | None = Field(default=None, ge=0)

    @field_validator("hs_code")
    @classmethod
    def _validate_hs_code(cls, value: str) -> str:
        digits = re.sub(r"\D", "", value)
        if len(digits) < 4:
            raise ValueError("hs_code must contain at least 4 digits (e.g. 4001 or 4011).")
        return value.strip()


class RenameBatchRequest(BaseModel):
    """Rename an unapproved group in the authenticated tenant workspace."""

    model_config = ConfigDict(extra="forbid")

    label: str = Field(..., min_length=1, max_length=140)


class DuplicateBatchRequest(BaseModel):
    """Duplicate an existing group (including APPROVED) into a new editable draft."""

    model_config = ConfigDict(extra="forbid")

    label: str | None = Field(default=None, max_length=120)


class AppendBatchPlotsRequest(BaseModel):
    """Append 1 or more plots into an existing unapproved group."""

    model_config = ConfigDict(extra="forbid")

    plots_geojson: dict[str, Any]


class BatchAuditRequest(BaseModel):
    """Async multi-plot batch audit submission (up to 50 plots per Phase 1 batch)."""

    model_config = ConfigDict(extra="forbid")

    idempotency_key: str = Field(..., min_length=4, max_length=128)
    label: str = Field(default="Supplier Batch", min_length=1, max_length=140)
    is_sample: bool = False
    plots_geojson: dict[str, Any]
    hs_code: str = Field(default="4001", min_length=4, max_length=12)
    net_mass_kg: float = Field(default=1000.0, gt=0.0, le=10_000_000.0)
    commodity_content_ratio: float = Field(default=1.0, gt=0.0, le=1.0)
    harvest_days: int = Field(default=365, ge=1, le=366)
    supplementary_unit_value: int | None = Field(default=None, ge=0)

    @field_validator("hs_code")
    @classmethod
    def _validate_hs_code(cls, value: str) -> str:
        digits = re.sub(r"\D", "", value)
        if len(digits) < 4:
            raise ValueError("hs_code must contain at least 4 digits (e.g. 4001 or 4011).")
        return value.strip()


class BatchCustomsUpdateRequest(BaseModel):
    """Editable EU customs and BOM parameters on an unsigned batch."""

    model_config = ConfigDict(extra="forbid")

    hs_code: str | None = Field(default=None, min_length=4, max_length=12)
    net_mass_kg: float | None = Field(default=None, gt=0.0, le=10_000_000.0)
    commodity_content_ratio: float | None = Field(default=None, gt=0.0, le=1.0)
    harvest_days: int | None = Field(default=None, ge=1, le=366)
    supplementary_unit_value: int | None = Field(default=None, ge=0)

    @field_validator("hs_code")
    @classmethod
    def _validate_hs_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        digits = re.sub(r"\D", "", value)
        if len(digits) < 4:
            raise ValueError("hs_code must contain at least 4 digits (e.g. 4001 or 4011).")
        return value.strip()


class PlotResolutionUpdateRequest(BaseModel):
    """Human compliance officer decision on a single plot in an unsigned batch."""

    model_config = ConfigDict(extra="forbid")

    resolution: Literal["CONFIRMED_REPLANTING", "REMOVED", "RESET_REVIEW"]
    note: str | None = Field(default=None, max_length=500)


class RefreshPlotImageryRequest(BaseModel):
    """Optional request payload for single-plot Sentinel-2 thumbnail backfill/retry."""

    model_config = ConfigDict(extra="forbid")

    force: bool = False


class WatchdogSweepRequest(BaseModel):
    """Optional batch filter for Rainforest Watchdog Sweep."""

    model_config = ConfigDict(extra="forbid")

    batch_id: str | None = Field(default=None, min_length=1, max_length=128)


class PlotResolutionItem(BaseModel):
    """Explicit human compliance officer resolution for a single batch plot."""

    model_config = ConfigDict(extra="forbid")

    plot_id: str = Field(..., min_length=1, max_length=120)
    resolution: Literal["CONFIRMED_REPLANTING", "REMOVED"]
    note: str | None = Field(default=None, max_length=500)


class BatchSignOffRequest(BaseModel):
    """Mandatory human compliance officer sign-off payload (all 3 attestations required)."""

    model_config = ConfigDict(extra="forbid")

    officer_name: str = Field(..., min_length=2, max_length=120)
    attest_physical_id: bool
    attest_original_permit: bool
    attest_eudr_compliance: bool
    hs_code: str | None = Field(default=None, min_length=4, max_length=12)
    net_mass_kg: float | None = Field(default=None, gt=0.0, le=10_000_000.0)
    commodity_content_ratio: float | None = Field(default=None, gt=0.0, le=1.0)
    harvest_days: int | None = Field(default=None, ge=1, le=366)
    supplementary_unit_value: int | None = Field(default=None, ge=0)
    plot_resolutions: list[PlotResolutionItem] = Field(default_factory=list)

    @field_validator("hs_code")
    @classmethod
    def _validate_hs_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        digits = re.sub(r"\D", "", value)
        if len(digits) < 4:
            raise ValueError("hs_code must contain at least 4 digits (e.g. 4001 or 4011).")
        return value.strip()


def _current_utc_year() -> int:
    return datetime.now(timezone.utc).year


def _extract_plot_geometry(plot: dict[str, Any]) -> dict[str, Any] | None:
    raw_geom = plot.get("geometry")
    if isinstance(raw_geom, dict) and raw_geom.get("type") and raw_geom.get("coordinates"):
        return raw_geom
    geojson_text = plot.get("geojson_text")
    if isinstance(geojson_text, str) and geojson_text.strip():
        try:
            parsed = json.loads(geojson_text)
        except json.JSONDecodeError:
            return None
        if isinstance(parsed, dict):
            if parsed.get("type") == "Feature" and isinstance(parsed.get("geometry"), dict):
                return parsed["geometry"]
            if parsed.get("type") in {"Point", "Polygon", "MultiPolygon"}:
                return parsed
    return None


def _hydrate_plot_for_response(plot: dict[str, Any]) -> dict[str, Any]:
    copy_plot = dict(plot)
    if not copy_plot.get("geometry"):
        geom = _extract_plot_geometry(copy_plot)
        if geom is not None:
            copy_plot["geometry"] = geom
    return copy_plot


def _build_batch_status_payload(
    *,
    tenant_uid: str,
    batch: dict[str, Any],
    plots: list[dict[str, Any]],
    annual_ledger: list[dict[str, Any]],
    rule_pack: dict[str, Any] | None,
) -> dict[str, Any]:
    hydrated_plots = [_hydrate_plot_for_response(p) for p in plots]
    hydrated_plots.sort(key=lambda item: int(item.get("plot_index", 0)))
    active_plots = [p for p in hydrated_plots if not p.get("removed_from_shipment")]

    total_plots = int(batch.get("total_plots", len(hydrated_plots)))
    completed_plots = int(batch.get("completed_plots", len(hydrated_plots)))
    progress_pct = (
        round(min(100.0, (completed_plots / total_plots) * 100.0), 1)
        if total_plots > 0
        else 100.0
    )

    kpis = compute_batch_kpis(hydrated_plots)
    integrity_issues = detect_batch_integrity_issues(hydrated_plots)
    volume_check = evaluate_batch_volume_and_ledger(
        batch,
        active_plots,
        annual_ledger,
        rule_pack=rule_pack,
    )

    return redact_pii(
        {
            "batch_id": batch["batch_id"],
            "tenant_uid": tenant_uid,
            "status": batch.get("status", "DRAFT"),
            "label": batch.get("label"),
            "is_sample": bool(batch.get("is_sample", False)),
            "hs_code": batch.get("hs_code") or "4001",
            "net_mass_kg": float(batch.get("net_mass_kg") or 0.0),
            "commodity_content_ratio": float(batch.get("commodity_content_ratio") or 1.0),
            "harvest_days": int(batch.get("harvest_days") or 365),
            "supplementary_unit_code": batch.get("supplementary_unit_code"),
            "supplementary_unit_value": batch.get("supplementary_unit_value"),
            "completed_plots": completed_plots,
            "total_plots": total_plots,
            "progress_pct": progress_pct,
            "signed_by_name": batch.get("signed_by_name"),
            "signed_at": batch.get("signed_at"),
            "dossier_sha256": batch.get("dossier_sha256"),
            "created_at": batch.get("created_at"),
            "completed_at": batch.get("completed_at"),
            "error_message": batch.get("error_message"),
            "kpis": kpis,
            "integrity_issues": integrity_issues,
            "volume_check": volume_check,
            "plots": hydrated_plots,
        }
    )


def _build_workspace_profile_payload(
    request: Request,
    repo: FirestoreRepository,
    current_user: AuthenticatedUser,
    workspace: dict[str, Any],
) -> dict[str, Any]:
    batches = repo.list_batches(current_user.uid, limit=100, offset=0)
    year = _current_utc_year()
    ledger = repo.get_annual_ledger(current_user.uid, year)
    rate_limiter = _get_rate_limiter(request)
    quota = rate_limiter.get_daily_gemini_usage() if rate_limiter is not None else None
    approved_groups = sum(1 for b in batches if b.get("status") == "APPROVED")
    active_groups = len(batches) - approved_groups
    ledger_dry_kg = round(
        sum(float(entry.get("total_approved_dry_kg") or 0.0) for entry in ledger),
        2,
    )
    return redact_pii(
        {
            "workspace": workspace,
            "email": current_user.email,
            "summary": {
                "total_groups": len(batches),
                "active_groups": active_groups,
                "approved_groups": approved_groups,
                "ledger_year": year,
                "ledger_plot_count": len(ledger),
                "ledger_total_approved_dry_kg": ledger_dry_kg,
            },
            "quota": quota,
        }
    )


@router.get("/me")
async def get_workspace_me(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Return authenticated tenant workspace profile, initializing on first login."""
    repo = _get_repo(request)
    workspace = repo.ensure_workspace(current_user.uid)
    batches = repo.list_batches(current_user.uid, limit=100, offset=0)
    rate_limiter = _get_rate_limiter(request)
    quota = rate_limiter.get_daily_gemini_usage() if rate_limiter is not None else None
    return {
        "workspace": workspace,
        "email": current_user.email,
        "batch_count": len(batches),
        "quota": quota,
    }


@router.get("/profile")
async def get_workspace_profile(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Return authenticated tenant profile, email, workspace summary counts, and quota."""
    repo = _get_repo(request)
    workspace = repo.ensure_workspace(current_user.uid)
    return _build_workspace_profile_payload(request, repo, current_user, workspace)


@router.patch("/profile")
async def update_workspace_profile(
    payload: WorkspaceProfileUpdateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Update authenticated tenant organisation name and/or type."""
    if payload.org_name is None and payload.org_type is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Provide org_name or org_type to update.",
        )
    repo = _get_repo(request)
    updated = repo.update_workspace_profile(
        current_user.uid,
        org_name=payload.org_name,
        org_type=payload.org_type,
    )
    return _build_workspace_profile_payload(request, repo, current_user, updated)


@router.post("/bootstrap")
async def bootstrap_workspace(
    request: Request,
    payload: WorkspaceBootstrapRequest | None = None,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Create or retrieve isolated /workspaces/{tenant_uid} on first login."""
    repo = _get_repo(request)
    body = payload or WorkspaceBootstrapRequest()
    workspace = repo.ensure_workspace(
        current_user.uid,
        org_name=body.org_name,
        org_type=body.org_type,
    )
    batches = repo.list_batches(current_user.uid, limit=100, offset=0)
    rate_limiter = _get_rate_limiter(request)
    quota = rate_limiter.get_daily_gemini_usage() if rate_limiter is not None else None
    return {
        "workspace": workspace,
        "email": current_user.email,
        "batch_count": len(batches),
        "quota": quota,
    }


@router.get("/batches")
async def list_workspace_batches(
    request: Request,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """List paginated batches owned strictly by the authenticated tenant."""
    repo = _get_repo(request)
    batches = repo.list_batches(current_user.uid, limit=limit, offset=offset)
    return {
        "tenant_uid": current_user.uid,
        "limit": limit,
        "offset": offset,
        "batches": redact_pii(batches),
    }


@router.get("/batches/{batch_id}")
async def get_workspace_batch(
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Fetch a single batch scoped strictly to the authenticated tenant."""
    _validate_resource_id(batch_id, "batch_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    return redact_pii(batch)


@router.post("/batches", status_code=status.HTTP_201_CREATED)
async def create_workspace_batch(
    payload: CreateBatchRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Create an empty draft group scoped strictly to the authenticated tenant."""
    settings: Settings = request.app.state.settings
    repo = _get_repo(request)
    rule_pack = getattr(request.app.state, "rule_pack", None)

    safe_label = redact_pii_in_text(" ".join(payload.label.split())).strip()
    if not safe_label:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Group name cannot be blank.",
        )

    hs_heading = re.sub(r"\D", "", payload.hs_code)[:4]
    nar_required_list = tuple(
        str(x) for x in ((rule_pack or {}).get("hs_nar_required") or ("4011", "4013"))
    )
    sup_code = "NAR" if hs_heading in nar_required_list else None

    batch = repo.create_batch(
        current_user.uid,
        {
            "rule_pack_id": settings.active_rule_pack,
            "label": safe_label,
            "is_sample": False,
            "hs_code": payload.hs_code.strip(),
            "net_mass_kg": float(payload.net_mass_kg),
            "commodity_content_ratio": float(payload.commodity_content_ratio),
            "harvest_days": int(payload.harvest_days),
            "supplementary_unit_code": sup_code,
            "supplementary_unit_value": payload.supplementary_unit_value,
            "status": "READY",
            "completed_plots": 0,
            "total_plots": 0,
            "integrity_issues": [],
            "kpis": compute_batch_kpis([]),
        },
    )
    annual_ledger = repo.get_annual_ledger(current_user.uid, _current_utc_year())
    return _build_batch_status_payload(
        tenant_uid=current_user.uid,
        batch=batch,
        plots=[],
        annual_ledger=annual_ledger,
        rule_pack=rule_pack,
    )


@router.patch("/batch/{batch_id}")
async def rename_workspace_batch(
    batch_id: str,
    payload: RenameBatchRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Rename an unapproved group scoped strictly to the authenticated tenant."""
    _validate_resource_id(batch_id, "batch_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    if batch.get("status") == "APPROVED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is already APPROVED and immutable.",
        )
    if batch.get("status") == "PROCESSING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is currently processing an audit. Wait until it finishes before renaming.",
        )

    safe_label = redact_pii_in_text(" ".join(payload.label.split())).strip()
    if not safe_label:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Group name cannot be blank.",
        )

    try:
        updated = repo.update_batch(current_user.uid, batch_id, {"label": safe_label})
    except ImmutableBatchError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    plots = repo.list_plots(current_user.uid, batch_id)
    annual_ledger = repo.get_annual_ledger(current_user.uid, _current_utc_year())
    rule_pack = getattr(request.app.state, "rule_pack", None)
    return _build_batch_status_payload(
        tenant_uid=current_user.uid,
        batch=updated or batch,
        plots=plots,
        annual_ledger=annual_ledger,
        rule_pack=rule_pack,
    )


@router.delete("/batch/{batch_id}")
async def delete_workspace_batch(
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Delete an unapproved group and its plots scoped strictly to the authenticated tenant."""
    _validate_resource_id(batch_id, "batch_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    if batch.get("status") == "APPROVED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is already APPROVED and immutable.",
        )
    if batch.get("status") == "PROCESSING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is currently processing an audit. Wait until it finishes before deleting.",
        )

    try:
        deleted = repo.delete_batch(current_user.uid, batch_id)
    except ImmutableBatchError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    return {"deleted": True, "batch_id": batch_id}


@router.post("/batch/{batch_id}/duplicate", status_code=status.HTTP_201_CREATED)
async def duplicate_workspace_batch(
    batch_id: str,
    request: Request,
    payload: DuplicateBatchRequest | None = None,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Duplicate an existing tenant group (including APPROVED) into a new editable READY draft."""
    _validate_resource_id(batch_id, "batch_id")
    settings: Settings = request.app.state.settings
    repo = _get_repo(request)
    rule_pack = getattr(request.app.state, "rule_pack", None)

    source_batch = repo.get_batch(current_user.uid, batch_id)
    if source_batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    if source_batch.get("status") == "PROCESSING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is currently processing an audit. Wait until it finishes before duplicating.",
        )

    raw_source_label = str(source_batch.get("label") or "Supplier Group").strip()
    requested_label = payload.label if payload is not None else None
    if requested_label and requested_label.strip():
        candidate_label = requested_label.strip()
    else:
        base_label = re.sub(r"\s*\(Draft copy\)$", "", raw_source_label, flags=re.IGNORECASE).strip()
        candidate_label = f"{base_label or 'Supplier Group'} (Draft copy)"
    safe_label = redact_pii_in_text(" ".join(candidate_label.split())).strip()[:120]
    if not safe_label:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Group name cannot be blank.",
        )

    source_plots = repo.list_plots(current_user.uid, batch_id)
    source_plots.sort(key=lambda item: int(item.get("plot_index", 0)))
    copied_plots: list[dict[str, Any]] = []
    for idx, plot in enumerate(source_plots):
        if plot.get("removed_from_shipment"):
            continue
        plot_copy = dict(plot)
        plot_copy.pop("batch_id", None)
        plot_copy.pop("tenant_uid", None)
        plot_copy["plot_index"] = idx
        plot_copy["removed_from_shipment"] = False
        plot_copy["officer_override"] = None
        plot_copy["officer_note"] = None
        copied_plots.append(plot_copy)

    kpis = compute_batch_kpis(copied_plots)
    integrity_issues = detect_batch_integrity_issues(copied_plots)

    hs_code = str(source_batch.get("hs_code") or "4001").strip()
    hs_heading = re.sub(r"\D", "", hs_code)[:4]
    nar_required_list = tuple(
        str(x) for x in ((rule_pack or {}).get("hs_nar_required") or ("4011", "4013"))
    )
    sup_code = "NAR" if hs_heading in nar_required_list else None

    new_batch = repo.create_batch(
        current_user.uid,
        {
            "rule_pack_id": str(source_batch.get("rule_pack_id") or settings.active_rule_pack),
            "label": safe_label,
            "is_sample": False,
            "hs_code": hs_code,
            "net_mass_kg": float(source_batch.get("net_mass_kg") or 1000.0),
            "commodity_content_ratio": float(source_batch.get("commodity_content_ratio") or 1.0),
            "harvest_days": int(source_batch.get("harvest_days") or 365),
            "supplementary_unit_code": sup_code,
            "supplementary_unit_value": source_batch.get("supplementary_unit_value"),
            "status": "READY",
            "signed_by_name": None,
            "signed_at": None,
            "dossier_sha256": None,
            "completed_plots": len(copied_plots),
            "total_plots": len(copied_plots),
            "integrity_issues": integrity_issues,
            "kpis": kpis,
        },
    )
    new_batch_id = str(new_batch["batch_id"])
    persisted_plots: list[dict[str, Any]] = []
    for plot_copy in copied_plots:
        pid = str(plot_copy.get("plot_id") or f"plot-{len(persisted_plots) + 1:03d}")
        saved = repo.upsert_plot(current_user.uid, new_batch_id, pid, plot_copy)
        persisted_plots.append(saved)

    annual_ledger = repo.get_annual_ledger(current_user.uid, _current_utc_year())
    return _build_batch_status_payload(
        tenant_uid=current_user.uid,
        batch=new_batch,
        plots=persisted_plots,
        annual_ledger=annual_ledger,
        rule_pack=rule_pack,
    )


@router.post("/batch/{batch_id}/plots", status_code=status.HTTP_202_ACCEPTED)
async def append_workspace_batch_plots(
    batch_id: str,
    payload: AppendBatchPlotsRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Append 1 or more plots into an existing unapproved group and audit them deterministically."""
    _validate_resource_id(batch_id, "batch_id")
    settings: Settings = request.app.state.settings
    repo = _get_repo(request)
    rule_pack = getattr(request.app.state, "rule_pack", None)

    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    if batch.get("status") == "APPROVED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is already APPROVED and immutable.",
        )
    if batch.get("status") == "PROCESSING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is currently processing an audit. Wait until it finishes before adding plots.",
        )

    existing_plots = repo.list_plots(current_user.uid, batch_id)
    existing_ids = {str(p.get("plot_id") or "") for p in existing_plots if p.get("plot_id")}
    max_index = max((int(p.get("plot_index", -1)) for p in existing_plots), default=-1)
    index_offset = max(len(existing_plots), max_index + 1)

    try:
        new_specs = parse_feature_collection_plots(
            payload.plots_geojson,
            max_plots=_MAX_PLOTS_PER_BATCH,
            existing_plot_ids=existing_ids,
            index_offset=index_offset,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    new_total = len(existing_plots) + len(new_specs)
    if new_total > _MAX_PLOTS_PER_BATCH:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Group would have {new_total} plots, exceeding the Phase 1 maximum of "
                f"{_MAX_PLOTS_PER_BATCH} plots per group."
            ),
        )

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

    try:
        repo.update_batch(
            current_user.uid,
            batch_id,
            {
                "status": "PROCESSING",
                "completed_plots": len(existing_plots),
                "total_plots": new_total,
                "error_message": None,
            },
        )
    except ImmutableBatchError as exc:
        if rate_limiter is not None and audit_bucket_key is not None:
            rate_limiter.refund_hourly_quota(audit_bucket_key)
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except Exception:
        if rate_limiter is not None and audit_bucket_key is not None:
            rate_limiter.refund_hourly_quota(audit_bucket_key)
        raise

    batch_service: BatchAuditService = request.app.state.batch_audit_service
    pipeline: PlotAuditPipeline = request.app.state.adk_pipeline
    batch_service.start_append_plots_audit(
        tenant_uid=current_user.uid,
        batch_id=batch_id,
        plot_specs=new_specs,
        initial_completed=len(existing_plots),
        pipeline=pipeline,
        rule_pack=rule_pack,
    )

    return {
        "batch_id": batch_id,
        "status": "PROCESSING",
        "added_plot_ids": [spec["plot_id"] for spec in new_specs],
        "completed_plots": len(existing_plots),
        "total_plots": new_total,
    }


@router.post("/batch/audit", status_code=status.HTTP_202_ACCEPTED)
async def start_workspace_batch_audit(
    payload: BatchAuditRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Start an async bounded-concurrency batch audit job (<=50 plots) with idempotency dedup."""
    settings: Settings = request.app.state.settings
    repo = _get_repo(request)
    rule_pack = getattr(request.app.state, "rule_pack", None)

    try:
        plot_specs = parse_feature_collection_plots(
            payload.plots_geojson,
            max_plots=_MAX_PLOTS_PER_BATCH,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    existing = repo.get_batch_by_idempotency_key(current_user.uid, payload.idempotency_key)
    if existing is not None:
        return {
            "batch_id": existing["batch_id"],
            "status": existing.get("status", "PROCESSING"),
            "completed_plots": int(existing.get("completed_plots", 0)),
            "total_plots": int(existing.get("total_plots", len(plot_specs))),
            "deduplicated": True,
        }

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

    safe_label = redact_pii_in_text(" ".join(payload.label.split())).strip() or "Supplier Batch"
    hs_heading = re.sub(r"\D", "", payload.hs_code)[:4]
    nar_required_list = tuple(
        str(x) for x in ((rule_pack or {}).get("hs_nar_required") or ("4011", "4013"))
    )
    sup_code = "NAR" if hs_heading in nar_required_list else None

    try:
        batch = repo.create_batch(
            current_user.uid,
            {
                "idempotency_key": payload.idempotency_key,
                "rule_pack_id": settings.active_rule_pack,
                "label": safe_label,
                "is_sample": bool(payload.is_sample),
                "hs_code": payload.hs_code.strip(),
                "net_mass_kg": float(payload.net_mass_kg),
                "commodity_content_ratio": float(payload.commodity_content_ratio),
                "harvest_days": int(payload.harvest_days),
                "supplementary_unit_code": sup_code,
                "supplementary_unit_value": payload.supplementary_unit_value,
                "status": "PROCESSING",
                "completed_plots": 0,
                "total_plots": len(plot_specs),
                "integrity_issues": [],
                "kpis": None,
            },
        )
    except DuplicateIdempotencyKeyError:
        if rate_limiter is not None and audit_bucket_key is not None:
            rate_limiter.refund_hourly_quota(audit_bucket_key)
        existing_race = repo.get_batch_by_idempotency_key(current_user.uid, payload.idempotency_key)
        if existing_race is not None:
            return {
                "batch_id": existing_race["batch_id"],
                "status": existing_race.get("status", "PROCESSING"),
                "completed_plots": int(existing_race.get("completed_plots", 0)),
                "total_plots": int(existing_race.get("total_plots", len(plot_specs))),
                "deduplicated": True,
            }
        raise

    batch_service: BatchAuditService = request.app.state.batch_audit_service
    pipeline: PlotAuditPipeline = request.app.state.adk_pipeline
    batch_service.start_batch_audit(
        tenant_uid=current_user.uid,
        batch_id=batch["batch_id"],
        plot_specs=plot_specs,
        pipeline=pipeline,
        rule_pack=rule_pack,
    )

    return {
        "batch_id": batch["batch_id"],
        "status": "PROCESSING",
        "completed_plots": 0,
        "total_plots": len(plot_specs),
        "deduplicated": False,
    }


@router.get("/batch/{batch_id}/status")
async def get_workspace_batch_status(
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Fetch progressive batch status, KPIs, volume check, and plots scoped to tenant."""
    _validate_resource_id(batch_id, "batch_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    plots = repo.list_plots(current_user.uid, batch_id)
    annual_ledger = repo.get_annual_ledger(current_user.uid, _current_utc_year())
    rule_pack = getattr(request.app.state, "rule_pack", None)
    return _build_batch_status_payload(
        tenant_uid=current_user.uid,
        batch=batch,
        plots=plots,
        annual_ledger=annual_ledger,
        rule_pack=rule_pack,
    )


@router.patch("/batch/{batch_id}/customs")
async def update_workspace_batch_customs(
    batch_id: str,
    payload: BatchCustomsUpdateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Update editable HS code, BOM %, mass, harvest days, or NAR on an unsigned batch."""
    _validate_resource_id(batch_id, "batch_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    if batch.get("status") == "APPROVED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is already APPROVED and immutable.",
        )
    if batch.get("status") == "PROCESSING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is currently processing an audit. Wait until it finishes before updating customs details.",
        )

    rule_pack = getattr(request.app.state, "rule_pack", None)
    updates: dict[str, Any] = {}
    if payload.hs_code is not None:
        updates["hs_code"] = payload.hs_code.strip()
        hs_heading = re.sub(r"\D", "", payload.hs_code)[:4]
        nar_required = tuple(
            str(x) for x in ((rule_pack or {}).get("hs_nar_required") or ("4011", "4013"))
        )
        updates["supplementary_unit_code"] = "NAR" if hs_heading in nar_required else None
    if payload.net_mass_kg is not None:
        updates["net_mass_kg"] = float(payload.net_mass_kg)
    if payload.commodity_content_ratio is not None:
        updates["commodity_content_ratio"] = float(payload.commodity_content_ratio)
    if payload.harvest_days is not None:
        updates["harvest_days"] = int(payload.harvest_days)
    if "supplementary_unit_value" in payload.model_fields_set:
        updates["supplementary_unit_value"] = payload.supplementary_unit_value

    try:
        updated = repo.update_batch(current_user.uid, batch_id, updates) if updates else batch
    except ImmutableBatchError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    plots = repo.list_plots(current_user.uid, batch_id)
    annual_ledger = repo.get_annual_ledger(current_user.uid, _current_utc_year())
    return _build_batch_status_payload(
        tenant_uid=current_user.uid,
        batch=updated or batch,
        plots=plots,
        annual_ledger=annual_ledger,
        rule_pack=rule_pack,
    )


@router.patch("/batch/{batch_id}/plots/{plot_id}/resolution")
async def resolve_workspace_batch_plot(
    batch_id: str,
    plot_id: str,
    payload: PlotResolutionUpdateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Persist human compliance officer plot resolution (never overrides deterministic RED)."""
    _validate_resource_id(batch_id, "batch_id")
    _validate_resource_id(plot_id, "plot_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Batch not found.")
    if batch.get("status") == "APPROVED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is already APPROVED and immutable.",
        )
    if batch.get("status") == "PROCESSING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is currently processing an audit. Wait until it finishes before updating plot resolution.",
        )

    plot = repo.get_plot(current_user.uid, batch_id, plot_id)
    if plot is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plot not found.")

    copy_plot = dict(plot)
    if payload.resolution == "CONFIRMED_REPLANTING":
        if copy_plot.get("verdict") == "RED":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Plot {plot_id} has a deterministic RED block and cannot be overridden.",
            )
        copy_plot["removed_from_shipment"] = False
        copy_plot["officer_override"] = "CONFIRMED_REPLANTING"
    elif payload.resolution == "REMOVED":
        copy_plot["removed_from_shipment"] = True
        copy_plot["officer_override"] = "REMOVED"
    elif payload.resolution == "RESET_REVIEW":
        copy_plot["removed_from_shipment"] = False
        copy_plot["officer_override"] = None

    if payload.note is not None:
        copy_plot["officer_note"] = redact_pii_in_text(payload.note)

    try:
        saved_plot = repo.upsert_plot(current_user.uid, batch_id, plot_id, copy_plot)
    except ImmutableBatchError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    all_plots = repo.list_plots(current_user.uid, batch_id)
    kpis = compute_batch_kpis(all_plots)
    integrity_issues = detect_batch_integrity_issues(all_plots)
    repo.update_batch(
        current_user.uid,
        batch_id,
        {"kpis": kpis, "integrity_issues": integrity_issues},
    )

    active_plots = [p for p in all_plots if not p.get("removed_from_shipment")]
    annual_ledger = repo.get_annual_ledger(current_user.uid, _current_utc_year())
    rule_pack = getattr(request.app.state, "rule_pack", None)
    volume_check = evaluate_batch_volume_and_ledger(
        batch,
        active_plots,
        annual_ledger,
        rule_pack=rule_pack,
    )

    return redact_pii(
        {
            "plot": _hydrate_plot_for_response(saved_plot),
            "kpis": kpis,
            "integrity_issues": integrity_issues,
            "volume_check": volume_check,
        }
    )


@router.post("/batch/{batch_id}/plots/{plot_id}/refresh-imagery")
async def refresh_workspace_plot_imagery(
    batch_id: str,
    plot_id: str,
    request: Request,
    payload: RefreshPlotImageryRequest | None = Body(default=None),
    force: bool = Query(default=False),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Lazily backfill or retry Sentinel-2 thumbnails for one plot without altering verdicts."""
    _validate_resource_id(batch_id, "batch_id")
    _validate_resource_id(plot_id, "plot_id")
    settings: Settings = request.app.state.settings
    repo = _get_repo(request)

    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Batch not found.")
    if batch.get("status") == "PROCESSING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is currently processing an audit. Wait until it finishes before refreshing imagery.",
        )

    plot = repo.get_plot(current_user.uid, batch_id, plot_id)
    if plot is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plot not found.")

    effective_force = bool(force or (payload.force if payload is not None else False))
    existing_2020 = plot.get("thumb_2020_url") or None
    existing_2026 = plot.get("thumb_2026_url") or None

    if existing_2020 and existing_2026 and not effective_force:
        return {
            "plot_id": plot_id,
            "thumb_2020_url": existing_2020,
            "thumb_2026_url": existing_2026,
            "refreshed": False,
            "persisted": False,
        }

    geom = _extract_plot_geometry(plot)
    if geom is None:
        return {
            "plot_id": plot_id,
            "thumb_2020_url": existing_2020,
            "thumb_2026_url": existing_2026,
            "refreshed": False,
            "persisted": False,
        }

    need_2020 = effective_force or not existing_2020
    need_2026 = effective_force or not existing_2026

    rate_limiter = _get_rate_limiter(request)
    imagery_bucket_key: str | None = None
    if rate_limiter is not None:
        try:
            imagery_bucket_key, _ = rate_limiter.reserve_hourly_quota(
                "imagery_refresh",
                extract_client_ip(request, settings.trusted_proxy_hops),
                settings.rate_limit_imagery_refresh_per_hour,
            )
        except RateLimitExceededError as exc:
            raise_rate_limit_http_error(exc)

    raw_area = plot.get("area_ha")
    declared_area_ha = (
        float(raw_area)
        if isinstance(raw_area, (int, float)) and not isinstance(raw_area, bool) and float(raw_area) > 0
        else None
    )
    satellite_provider: SatelliteProvider = request.app.state.satellite_provider
    try:
        fetched_2020, fetched_2026 = await satellite_provider.fetch_plot_thumbnails(
            geom,
            declared_area_ha=declared_area_ha,
            need_2020=need_2020,
            need_2026=need_2026,
            thumb_timeout_seconds=12.0,
            thumb_budget_seconds=14.0,
        )
    except Exception:
        if rate_limiter is not None and imagery_bucket_key is not None:
            rate_limiter.refund_hourly_quota(imagery_bucket_key)
        fetched_2020, fetched_2026 = None, None
    else:
        if not fetched_2020 and not fetched_2026 and rate_limiter is not None and imagery_bucket_key is not None:
            rate_limiter.refund_hourly_quota(imagery_bucket_key)

    merged_2020 = fetched_2020 or existing_2020
    merged_2026 = fetched_2026 or existing_2026
    got_new = bool(fetched_2020 or fetched_2026)

    persisted = False
    if batch.get("status") != "APPROVED" and got_new:
        try:
            updated_plot = repo.update_plot_thumbnails(
                current_user.uid,
                batch_id,
                plot_id,
                thumb_2020_url=fetched_2020,
                thumb_2026_url=fetched_2026,
            )
            if updated_plot is not None:
                persisted = True
                geom_hash = plot.get("geometry_hash")
                await satellite_provider.update_cached_thumbnails(
                    geom,
                    geometry_hash=str(geom_hash) if geom_hash else None,
                    declared_area_ha=declared_area_ha,
                    thumb_2020_url=merged_2020,
                    thumb_2026_url=merged_2026,
                )
                if geom_hash and not isinstance(satellite_provider, GEESatelliteProvider):
                    repo.merge_satellite_cache_thumbnails(
                        str(geom_hash),
                        thumb_2020_url=merged_2020,
                        thumb_2026_url=merged_2026,
                    )
        except ImmutableBatchError:
            persisted = False

    return {
        "plot_id": plot_id,
        "thumb_2020_url": merged_2020,
        "thumb_2026_url": merged_2026,
        "refreshed": got_new,
        "persisted": persisted,
    }


@workspaces_alias_router.post(
    "/batch/{batch_id}/plots/{plot_id}/refresh-imagery",
    include_in_schema=False,
)
async def refresh_workspaces_plot_imagery_alias(
    batch_id: str,
    plot_id: str,
    request: Request,
    payload: RefreshPlotImageryRequest | None = Body(default=None),
    force: bool = Query(default=False),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Alias route matching /api/v1/workspaces/batch/{batch_id}/plots/{plot_id}/refresh-imagery."""
    return await refresh_workspace_plot_imagery(
        batch_id=batch_id,
        plot_id=plot_id,
        request=request,
        payload=payload,
        force=force,
        current_user=current_user,
    )


@router.get("/batch/{batch_id}/reserves")
async def get_workspace_batch_reserves(
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Return deduplicated WDPA reserve polygons near plots in a tenant batch."""
    _validate_resource_id(batch_id, "batch_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Batch not found.")

    gis_index: GISIndex | None = getattr(request.app.state, "gis_index", None)
    if gis_index is None:
        return {
            "type": "FeatureCollection",
            "attribution": "UNEP-WCMC and IUCN, WDPA",
            "features": [],
        }

    plots = repo.list_plots(current_user.uid, batch_id)
    seen_keys: set[str] = set()
    combined_features: list[dict[str, Any]] = []
    for plot in plots:
        if plot.get("removed_from_shipment"):
            continue
        geom = _extract_plot_geometry(plot)
        if geom is None:
            continue
        coords = geom.get("coordinates")
        lon_lat: tuple[float, float] | None = None
        if geom.get("type") == "Point" and isinstance(coords, list) and len(coords) >= 2:
            lon_lat = (float(coords[0]), float(coords[1]))
        elif geom.get("type") == "Polygon" and isinstance(coords, list) and coords and coords[0]:
            ring = coords[0]
            lon_lat = (
                sum(float(pt[0]) for pt in ring) / len(ring),
                sum(float(pt[1]) for pt in ring) / len(ring),
            )
        elif (
            geom.get("type") == "MultiPolygon"
            and isinstance(coords, list)
            and coords
            and coords[0]
            and coords[0][0]
        ):
            ring = coords[0][0]
            lon_lat = (
                sum(float(pt[0]) for pt in ring) / len(ring),
                sum(float(pt[1]) for pt in ring) / len(ring),
            )
        if lon_lat is None:
            continue

        fc = gis_index.get_nearby_wdpa_geojson(lon_lat[0], lon_lat[1], radius_km=15.0, max_features=12)
        for feat in fc.get("features", []):
            props = feat.get("properties") or {}
            key = f"{props.get('site_id')}:{props.get('name')}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            combined_features.append(feat)
            if len(combined_features) >= 30:
                break
        if len(combined_features) >= 30:
            break

    return {
        "type": "FeatureCollection",
        "attribution": "UNEP-WCMC and IUCN, WDPA",
        "features": combined_features,
    }


@router.post("/watchdog/sweep")
async def run_workspace_watchdog_sweep(
    request: Request,
    payload: WatchdogSweepRequest | None = None,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Sweep tenant plots for WDPA overlaps and post-2020 clearing; emit PII-free alert cards."""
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

    repo = _get_repo(request)
    body = payload or WatchdogSweepRequest()
    pairs: list[tuple[dict[str, Any], list[dict[str, Any]]]] = []

    if body.batch_id:
        _validate_resource_id(body.batch_id, "batch_id")
        batch = repo.get_batch(current_user.uid, body.batch_id)
        if batch is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Batch not found.")
        pairs.append((batch, repo.list_plots(current_user.uid, body.batch_id)))
    else:
        batches = repo.list_batches(current_user.uid, limit=25, offset=0)
        for batch in batches:
            bid = str(batch.get("batch_id") or "")
            if bid:
                pairs.append((batch, repo.list_plots(current_user.uid, bid)))

    return build_watchdog_sweep(pairs)


@router.post("/plot/{plot_id}/inspect-photo")
async def inspect_workspace_plot_photo(
    plot_id: str,
    request: Request,
    batch_id: str | None = Query(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Inspect a field/drone canopy photo strictly in RAM (never alters verdict or auto-approves)."""
    _validate_resource_id(plot_id, "plot_id")
    settings: Settings = request.app.state.settings
    ai_gateway: AIGateway = request.app.state.ai_gateway
    repo = _get_repo(request)
    max_bytes = int(settings.max_upload_bytes)

    content_type = normalize_mime(request.headers.get("content-type"))
    if content_type != "multipart/form-data":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Request must use multipart/form-data.",
        )

    async def _bounded_stream():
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
        resolved_batch_id = str(form.get("batch_id") or batch_id or "").strip()
        if not resolved_batch_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Missing batch_id for plot photo inspection.",
            )
        _validate_resource_id(resolved_batch_id, "batch_id")

        batch = repo.get_batch(current_user.uid, resolved_batch_id)
        if batch is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Batch not found.")
        if batch.get("status") == "APPROVED":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Batch is already APPROVED and immutable.",
            )
        plot = repo.get_plot(current_user.uid, resolved_batch_id, plot_id)
        if plot is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plot not found.")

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

        clean_mime = normalize_mime(uploaded.content_type)
        if clean_mime not in ALLOWED_PHOTO_MIMES:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail=(
                    f"Unsupported photo media type {clean_mime or uploaded.content_type!r}. "
                    "Allowed: JPEG, PNG, WebP."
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
                    f"Uploaded photo exceeds maximum allowed size of {max_bytes} bytes."
                )
            buf.write(chunk)

        raw_bytes = buf.getvalue()
        if not raw_bytes:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded photo is empty.",
            )

        if rate_limiter is not None:
            rate_limiter.check_daily_gemini_cap()
            client_ip = extract_client_ip(request, settings.trusted_proxy_hops)
            vision_bucket_key, _ = rate_limiter.reserve_hourly_quota(
                "vision",
                client_ip,
                settings.rate_limit_vision_per_hour,
            )

        obs = await ai_gateway.inspect_field_photo(
            raw_bytes,
            clean_mime,
            language=language,
        )
        if obs.degraded and rate_limiter is not None and vision_bucket_key is not None:
            rate_limiter.refund_hourly_quota(vision_bucket_key)

        safe_note = redact_pii_in_text(obs.observation_note)
        updated_plot = dict(plot)
        updated_plot["photo_observation_note"] = safe_note
        updated_plot["photo_canopy_assessment"] = obs.canopy_assessment
        repo.upsert_plot(current_user.uid, resolved_batch_id, plot_id, updated_plot)

        return redact_pii(
            {
                "plot_id": plot_id,
                "batch_id": resolved_batch_id,
                "verdict": plot.get("verdict"),
                "officer_override": plot.get("officer_override"),
                "canopy_assessment": obs.canopy_assessment,
                "observation_note": safe_note,
                "degraded": obs.degraded,
                "model_used": obs.model_used,
                "latency_ms": obs.latency_ms,
                "auto_approved": False,
            }
        )
    except MultiPartException as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except UploadTooLargeError as exc:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=str(exc)) from exc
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


@router.post("/batch/{batch_id}/sign-off")
async def sign_off_workspace_batch(
    batch_id: str,
    payload: BatchSignOffRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Enforce human compliance officer sign-off, lock APPROVED batch, and update annual ledger."""
    _validate_resource_id(batch_id, "batch_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    if batch.get("status") == "APPROVED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is already APPROVED and immutable.",
        )
    if batch.get("status") == "PROCESSING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Batch is currently processing an audit. Wait until it finishes before signing off.",
        )
    if batch.get("status") == "FAILED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Batch cannot be signed off while status is {batch.get('status')}.",
        )

    if not (
        payload.attest_physical_id
        and payload.attest_original_permit
        and payload.attest_eudr_compliance
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="All human compliance officer attestations must be confirmed.",
        )

    officer_name = redact_pii_in_text(" ".join(payload.officer_name.split())).strip()
    if len(officer_name) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Compliance officer name must be at least 2 characters.",
        )

    rule_pack = getattr(request.app.state, "rule_pack", None)

    customs_updates: dict[str, Any] = {}
    if payload.hs_code is not None:
        customs_updates["hs_code"] = payload.hs_code.strip()
        hs_heading = re.sub(r"\D", "", payload.hs_code)[:4]
        nar_req = tuple(str(x) for x in ((rule_pack or {}).get("hs_nar_required") or ("4011", "4013")))
        customs_updates["supplementary_unit_code"] = "NAR" if hs_heading in nar_req else None
    if payload.net_mass_kg is not None:
        customs_updates["net_mass_kg"] = float(payload.net_mass_kg)
    if payload.commodity_content_ratio is not None:
        customs_updates["commodity_content_ratio"] = float(payload.commodity_content_ratio)
    if payload.harvest_days is not None:
        customs_updates["harvest_days"] = int(payload.harvest_days)
    if "supplementary_unit_value" in payload.model_fields_set:
        customs_updates["supplementary_unit_value"] = payload.supplementary_unit_value
    if customs_updates:
        try:
            batch = repo.update_batch(current_user.uid, batch_id, customs_updates) or batch
        except ImmutableBatchError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
            ) from exc

    hs_code = str(batch.get("hs_code") or "").strip()
    if hs_code:
        nar_check = check_nar_requirement(
            hs_code,
            batch.get("supplementary_unit_value"),
            rule_pack=rule_pack,
        )
        if not nar_check.valid:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=nar_check.message,
            )

    plots = repo.list_plots(current_user.uid, batch_id)
    resolutions = {item.plot_id: item for item in payload.plot_resolutions}
    updated_plots: list[dict[str, Any]] = []
    for plot in plots:
        pid = str(plot.get("plot_id") or "")
        copy_plot = dict(plot)
        res = resolutions.get(pid)
        if res is not None:
            if res.resolution == "REMOVED":
                copy_plot["removed_from_shipment"] = True
                copy_plot["officer_override"] = "REMOVED"
                if res.note:
                    copy_plot["officer_note"] = redact_pii_in_text(res.note)
            elif res.resolution == "CONFIRMED_REPLANTING":
                if copy_plot.get("verdict") == "RED":
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail=f"Plot {pid} has a deterministic RED block and cannot be overridden.",
                    )
                copy_plot["removed_from_shipment"] = False
                copy_plot["officer_override"] = "CONFIRMED_REPLANTING"
                if res.note:
                    copy_plot["officer_note"] = redact_pii_in_text(res.note)
        updated_plots.append(copy_plot)

    active_plots = [p for p in updated_plots if not p.get("removed_from_shipment")]
    if not active_plots:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot sign off: at least one active plot must remain in the shipment.",
        )

    unresolved = [
        p
        for p in active_plots
        if p.get("verdict") == "RED"
        or (p.get("verdict") == "AMBER" and p.get("officer_override") != "CONFIRMED_REPLANTING")
    ]
    if unresolved:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Cannot sign off: {len(unresolved)} RED or AMBER plot(s) remain unresolved.",
        )

    year = _current_utc_year()
    annual_ledger = repo.get_annual_ledger(current_user.uid, year)
    if active_plots:
        volume_check = evaluate_batch_volume_and_ledger(
            batch,
            active_plots,
            annual_ledger,
            rule_pack=rule_pack,
        )
        if volume_check.get("export_blocked"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=str(volume_check.get("message") or "Volume or cumulative annual ledger check blocked export."),
            )

    try:
        for plot in updated_plots:
            pid = str(plot.get("plot_id") or "")
            if pid in resolutions:
                repo.upsert_plot(current_user.uid, batch_id, pid, plot)

        kpis = compute_batch_kpis(updated_plots)
        repo.update_batch(
            current_user.uid,
            batch_id,
            {
                "kpis": kpis,
                "integrity_issues": detect_batch_integrity_issues(updated_plots),
            },
        )
    except ImmutableBatchError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    canonical_digest_payload = json.dumps(
        {
            "tenant_uid": current_user.uid,
            "batch_id": batch_id,
            "signed_by_name": officer_name,
            "hs_code": hs_code,
            "net_mass_kg": batch.get("net_mass_kg", 0.0),
            "commodity_content_ratio": batch.get("commodity_content_ratio", 1.0),
            "plot_ids": sorted(str(p.get("plot_id") or "") for p in active_plots),
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    dossier_sha256 = hashlib.sha256(canonical_digest_payload).hexdigest()

    try:
        approved = repo.approve_batch(current_user.uid, batch_id, officer_name, dossier_sha256)
    except ImmutableBatchError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    total_area_ha = sum(max(0.0, float(p.get("area_ha") or 0.0)) for p in active_plots)
    net_mass_kg = max(0.0, float(batch.get("net_mass_kg") or 0.0))
    ratio = float(batch.get("commodity_content_ratio") or 1.0)
    total_dry_kg = net_mass_kg * ratio

    for plot in active_plots:
        area_ha = max(0.0, float(plot.get("area_ha") or 0.0))
        explicit_alloc = plot.get("allocated_commodity_mass_kg")
        if explicit_alloc is not None and float(explicit_alloc) > 0:
            added_dry_kg = float(explicit_alloc) * ratio
        elif total_area_ha > 0 and total_dry_kg > 0:
            added_dry_kg = total_dry_kg * (area_ha / total_area_ha)
        else:
            added_dry_kg = 0.0

        safe_plot_key = derive_plot_ledger_key(plot)
        repo.record_annual_ledger(
            current_user.uid,
            year,
            safe_plot_key,
            round(added_dry_kg, 4),
            area_ha,
            batch_id,
        )

    return redact_pii(approved or {})


@router.get("/batch/{batch_id}/export/traces")
async def export_batch_traces(
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Export validated EU TRACES NT v3.0 GeoJSON strictly for an APPROVED tenant batch."""
    _validate_resource_id(batch_id, "batch_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    if batch.get("status") != "APPROVED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="TRACES export requires human compliance officer sign-off (APPROVED status).",
        )

    rule_pack = getattr(request.app.state, "rule_pack", None)
    plots = repo.list_plots(current_user.uid, batch_id)
    features: list[dict[str, Any]] = []
    for plot in plots:
        if plot.get("removed_from_shipment"):
            continue
        geom = _extract_plot_geometry(plot)
        if geom is None:
            continue
        area_ha = round(max(0.0, float(plot.get("area_ha") or 0.0)), 4)
        geom_check = validate_traces_geometry(
            geom,
            declared_area_ha=area_ha if area_ha > 0 else None,
            auto_repair=True,
            rule_pack=rule_pack,
        )
        export_geom = geom_check.normalized_geometry or geom
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "plot_id": plot.get("plot_id"),
                    "plot_ref": plot.get("plot_ref"),
                    "CountryOfProduction": "LK",
                    "Area": area_ha,
                    "area_ha": area_ha,
                    "hs_code": batch.get("hs_code"),
                    "batch_id": batch_id,
                },
                "geometry": export_geom,
            }
        )

    feature_collection: dict[str, Any] = {
        "type": "FeatureCollection",
        "name": batch.get("label") or batch_id,
        "dossier_sha256": batch.get("dossier_sha256"),
        "features": features,
    }
    fc_validation = validate_traces_feature_collection(feature_collection, rule_pack=rule_pack)
    if not fc_validation.valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="; ".join(err.message for err in fc_validation.errors),
        )
    feature_collection["validation"] = fc_validation.model_dump(mode="json")
    return redact_pii(feature_collection)


@router.get("/batch/{batch_id}/export/dossier")
async def export_batch_dossier(
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Export shipment-bound tamper-proof audit dossier strictly for an APPROVED tenant batch."""
    _validate_resource_id(batch_id, "batch_id")
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    if batch.get("status") != "APPROVED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Audit dossier export requires human compliance officer sign-off (APPROVED status).",
        )

    rule_pack = getattr(request.app.state, "rule_pack", None)
    all_plots = [_hydrate_plot_for_response(p) for p in repo.list_plots(current_user.uid, batch_id)]
    active_plots = [p for p in all_plots if not p.get("removed_from_shipment")]
    kpis = compute_batch_kpis(all_plots)
    integrity_issues = detect_batch_integrity_issues(all_plots)
    annual_ledger = repo.get_annual_ledger(current_user.uid, _current_utc_year())
    volume_check = evaluate_batch_volume_and_ledger(
        batch,
        active_plots,
        annual_ledger,
        rule_pack=rule_pack,
    )

    citations: list[dict[str, Any]] = []
    kb_store: KnowledgeBaseStore | None = getattr(request.app.state, "kb_store", None)
    if kb_store is not None:
        try:
            citations = [
                c.model_dump(mode="json")
                for c in kb_store.search("TRACES Art. 12 5-year retention EUDR rubber", limit=3)
            ]
        except FileNotFoundError:
            citations = []

    return redact_pii(
        {
            "batch_id": batch_id,
            "tenant_uid": current_user.uid,
            "status": "APPROVED",
            "rule_pack_id": batch.get("rule_pack_id", "EUDR_SL_RUBBER_2026"),
            "label": batch.get("label"),
            "is_sample": bool(batch.get("is_sample", False)),
            "signed_by_name": batch.get("signed_by_name"),
            "signed_at": batch.get("signed_at"),
            "dossier_sha256": batch.get("dossier_sha256"),
            "hs_code": batch.get("hs_code"),
            "net_mass_kg": batch.get("net_mass_kg"),
            "commodity_content_ratio": batch.get("commodity_content_ratio"),
            "harvest_days": batch.get("harvest_days", 365),
            "supplementary_unit_code": batch.get("supplementary_unit_code"),
            "supplementary_unit_value": batch.get("supplementary_unit_value"),
            "attestations": {
                "physical_id_sighted": True,
                "original_permit_sighted": True,
                "eudr_compliance_responsibility_accepted": True,
            },
            "kpis": kpis,
            "integrity_issues": integrity_issues,
            "volume_check": volume_check,
            "citations": citations,
            "plot_count": len(active_plots),
            "plots": active_plots,
        }
    )


@router.get("/ledger")
async def get_workspace_ledger(
    request: Request,
    year: int = Query(default_factory=_current_utc_year, ge=2020, le=2100),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Return cumulative annual dry rubber ledger scoped strictly to the authenticated tenant."""
    repo = _get_repo(request)
    rule_pack = getattr(request.app.state, "rule_pack", None)
    yield_cfg = (rule_pack or {}).get("rrisl_yield_kg_per_ha_yr") or {}
    green_max = float(yield_cfg.get("green_max", DEFAULT_GREEN_MAX))
    amber_max = float(yield_cfg.get("amber_max", DEFAULT_AMBER_MAX))

    entries = repo.get_annual_ledger(current_user.uid, year)
    enriched: list[dict[str, Any]] = []
    for entry in entries:
        copy_entry = dict(entry)
        area_ha = max(0.0, float(copy_entry.get("area_ha") or 0.0))
        dry_kg = max(0.0, float(copy_entry.get("total_approved_dry_kg") or 0.0))
        y_rate = round(dry_kg / area_ha, 2) if area_ha > 0 else 0.0
        if y_rate > amber_max:
            zone = "RED"
            status_label = f"Exceeds {amber_max:,.0f} kg/ha/yr ceiling"
        elif y_rate > green_max:
            zone = "AMBER"
            status_label = f"Amber review zone ({y_rate:,.0f} kg/ha/yr)"
        else:
            zone = "GREEN"
            status_label = f"Within normal cap ({green_max:,.0f} kg/ha/yr)"
        copy_entry["cumulative_yield_kg_ha_yr"] = y_rate
        copy_entry["zone"] = zone
        copy_entry["status_label"] = status_label
        enriched.append(copy_entry)

    return {
        "tenant_uid": current_user.uid,
        "year": year,
        "entries": redact_pii(enriched),
    }


@router.post("/reset")
async def reset_workspace_drafts(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, int]:
    """Clear unsigned draft and sample batches while preserving signed APPROVED batches."""
    repo = _get_repo(request)
    return repo.reset_workspace_drafts(current_user.uid)
