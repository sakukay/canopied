"""Tenant-isolated workspace authentication, batch sign-off, export, and ledger endpoints (F-17, F-21)."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.core.auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import DistributedRateLimiter
from app.db.firestore_repo import FirestoreRepository, ImmutableBatchError
from app.domain.pii import redact_pii, redact_pii_in_text
from app.domain.rrisl import check_nar_requirement

router = APIRouter(prefix="/workspace", tags=["workspace"])


def _get_repo(request: Request) -> FirestoreRepository:
    return request.app.state.repo


def _get_rate_limiter(request: Request) -> DistributedRateLimiter | None:
    return getattr(request.app.state, "rate_limiter", None)


class WorkspaceBootstrapRequest(BaseModel):
    """Safe workspace initialization payload (rejects privilege escalation fields)."""

    model_config = ConfigDict(extra="forbid")

    org_name: str = Field(default="Workspace", max_length=120)
    org_type: Literal["exporter", "auditor", "ngo", "government"] = "exporter"


class PlotResolutionItem(BaseModel):
    """Explicit human compliance officer resolution for a single batch plot."""

    model_config = ConfigDict(extra="forbid")

    plot_id: str = Field(..., min_length=1, max_length=120)
    resolution: Literal["CONFIRMED_REPLANTING", "REMOVED"]
    note: str | None = Field(default=None, max_length=500)


class BatchSignOffRequest(BaseModel):
    """Mandatory human compliance officer sign-off payload."""

    model_config = ConfigDict(extra="forbid")

    officer_name: str = Field(..., min_length=2, max_length=120)
    attest_physical_id: bool
    attest_original_permit: bool = True
    attest_eudr_compliance: bool = True
    plot_resolutions: list[PlotResolutionItem] = Field(default_factory=list)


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
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    return redact_pii(batch)


@router.get("/batch/{batch_id}/status")
async def get_workspace_batch_status(
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Fetch progressive batch status and plots scoped strictly to the authenticated tenant."""
    repo = _get_repo(request)
    batch = repo.get_batch(current_user.uid, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Batch not found.",
        )
    plots = repo.list_plots(current_user.uid, batch_id)
    return {
        "batch_id": batch["batch_id"],
        "tenant_uid": current_user.uid,
        "status": batch.get("status", "DRAFT"),
        "label": batch.get("label"),
        "is_sample": bool(batch.get("is_sample", False)),
        "completed_plots": int(batch.get("completed_plots", len(plots))),
        "total_plots": int(batch.get("total_plots", len(plots))),
        "signed_by_name": batch.get("signed_by_name"),
        "signed_at": batch.get("signed_at"),
        "dossier_sha256": batch.get("dossier_sha256"),
        "plots": redact_pii(plots),
    }


@router.post("/batch/{batch_id}/sign-off")
async def sign_off_workspace_batch(
    batch_id: str,
    payload: BatchSignOffRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Enforce human compliance officer sign-off, lock APPROVED batch, and update annual ledger."""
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
                copy_plot["officer_override"] = "CONFIRMED_REPLANTING"
                if res.note:
                    copy_plot["officer_note"] = redact_pii_in_text(res.note)
        updated_plots.append(copy_plot)

    active_plots = [p for p in updated_plots if not p.get("removed_from_shipment")]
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

    for plot in updated_plots:
        pid = str(plot.get("plot_id") or "")
        if pid in resolutions:
            repo.upsert_plot(current_user.uid, batch_id, pid, plot)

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

    year = _current_utc_year()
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

        raw_key = str(
            plot.get("permit_code")
            or plot.get("geometry_hash")
            or plot.get("plot_ref")
            or plot.get("plot_id")
            or "plot"
        )
        safe_plot_key = raw_key.replace("/", "_")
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

    plots = repo.list_plots(current_user.uid, batch_id)
    features: list[dict[str, Any]] = []
    for plot in plots:
        if plot.get("removed_from_shipment"):
            continue
        geom = _extract_plot_geometry(plot)
        if geom is None:
            continue
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "plot_id": plot.get("plot_id"),
                    "plot_ref": plot.get("plot_ref"),
                    "CountryOfProduction": "LK",
                    "area_ha": plot.get("area_ha"),
                    "hs_code": batch.get("hs_code"),
                    "batch_id": batch_id,
                },
                "geometry": geom,
            }
        )

    return redact_pii(
        {
            "type": "FeatureCollection",
            "name": batch.get("label") or batch_id,
            "dossier_sha256": batch.get("dossier_sha256"),
            "features": features,
        }
    )


@router.get("/batch/{batch_id}/export/dossier")
async def export_batch_dossier(
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Export shipment-bound tamper-proof audit dossier strictly for an APPROVED tenant batch."""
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

    plots = [p for p in repo.list_plots(current_user.uid, batch_id) if not p.get("removed_from_shipment")]
    return redact_pii(
        {
            "batch_id": batch_id,
            "tenant_uid": current_user.uid,
            "status": "APPROVED",
            "rule_pack_id": batch.get("rule_pack_id", "EUDR_SL_RUBBER_2026"),
            "label": batch.get("label"),
            "signed_by_name": batch.get("signed_by_name"),
            "signed_at": batch.get("signed_at"),
            "dossier_sha256": batch.get("dossier_sha256"),
            "hs_code": batch.get("hs_code"),
            "net_mass_kg": batch.get("net_mass_kg"),
            "commodity_content_ratio": batch.get("commodity_content_ratio"),
            "supplementary_unit_code": batch.get("supplementary_unit_code"),
            "supplementary_unit_value": batch.get("supplementary_unit_value"),
            "plot_count": len(plots),
            "plots": plots,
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
    entries = repo.get_annual_ledger(current_user.uid, year)
    return {
        "tenant_uid": current_user.uid,
        "year": year,
        "entries": redact_pii(entries),
    }


@router.post("/reset")
async def reset_workspace_drafts(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, int]:
    """Clear unsigned draft and sample batches while preserving signed APPROVED batches."""
    repo = _get_repo(request)
    return repo.reset_workspace_drafts(current_user.uid)
