"""Async multi-plot batch audit orchestrator with bounded GEE concurrency (F-13)."""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import Any

from app.core.config import Settings
from app.db.firestore_repo import FirestoreRepository
from app.domain.arp import convert_ha_to_arp
from app.domain.batch import compute_batch_kpis, detect_batch_integrity_issues
from app.domain.geometry import compute_geometry_hash
from app.domain.pii import redact_pii, redact_pii_in_text
from app.services.adk_pipeline import PlotAuditPipeline, PlotPipelineRequest, PlotPipelineResult

logger = logging.getLogger(__name__)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _format_arp_display(
    area_ha: float,
    deed_arp: str | None,
    rule_pack: dict[str, Any] | None,
) -> str:
    if area_ha <= 0:
        return "0.00 ha"
    if deed_arp:
        return f"{deed_arp} ({area_ha:.2f} ha)"
    try:
        arp_dict = convert_ha_to_arp(area_ha, rule_pack=rule_pack)
        return f"{arp_dict['formatted']} ({area_ha:.2f} ha)"
    except Exception:
        return f"{area_ha:.2f} ha"


def _format_owner_name(raw_owner: Any) -> str:
    cleaned = redact_pii_in_text(" ".join(str(raw_owner or "").split())).strip()
    return cleaned or "Unnamed grower"


def _build_plot_record(
    plot_spec: dict[str, Any],
    result: PlotPipelineResult,
    rule_pack: dict[str, Any] | None,
) -> dict[str, Any]:
    norm_geom = result.geometry.normalized_geometry or plot_spec["geometry"]
    geom_json = json.dumps(norm_geom, separators=(",", ":"))
    area_ha = float(result.geometry.effective_area_ha or plot_spec.get("declared_area_ha") or 0.0)
    geom_hash = result.geometry.geometry_hash or compute_geometry_hash(norm_geom)

    hdx = result.hdx
    wdpa = result.wdpa
    sat = result.satellite
    permit = result.permit

    district = (hdx.district if hdx and hdx.district else None) or plot_spec.get("deed_district") or "Unknown"
    ds_division = (hdx.ds_division if hdx and hdx.ds_division else None) or ""
    admin_unit = (hdx.gn_division if hdx and hdx.gn_division else None) or plot_spec.get("deed_gn") or "Unknown"
    in_sri_lanka = bool(hdx.in_sri_lanka) if hdx is not None else (not result.geometry.is_swapped_coords)

    trace_steps = [
        {
            "level": int(step.level),
            "title": step.title,
            "summary": redact_pii_in_text(step.summary),
            "latency_ms": float(step.latency_ms),
            "status": step.status,
        }
        for step in result.trace_steps
    ]

    record = {
        "plot_id": plot_spec["plot_id"],
        "plot_index": int(plot_spec.get("plot_index", 0)),
        "plot_ref": plot_spec["plot_ref"],
        "geometry_hash": geom_hash,
        "geojson_text": geom_json,
        "area_ha": round(area_ha, 4),
        "arp_display": _format_arp_display(area_ha, plot_spec.get("deed_arp"), rule_pack),
        "district": district,
        "ds_division": ds_division,
        "admin_unit": admin_unit,
        "in_sri_lanka": in_sri_lanka,
        "country_iso": plot_spec.get("country_iso") or "LK",
        "permit_code": plot_spec.get("permit_code"),
        "permit_type": permit.permit_type if permit and permit.valid else None,
        "replanting_year": (
            plot_spec.get("replanting_year")
            if plot_spec.get("replanting_year") is not None
            else (permit.year if permit and permit.valid else None)
        ),
        "legality_tier": int(plot_spec.get("legality_tier") or 2),
        "owner_name": _format_owner_name(plot_spec.get("owner_name")),
        "wdpa_overlap": bool(wdpa.wdpa_overlap) if wdpa is not None else False,
        "nearest_reserve_km": (
            round(float(wdpa.nearest_reserve_km), 2)
            if wdpa is not None and wdpa.nearest_reserve_km is not None
            else None
        ),
        "nearest_reserve_name": wdpa.nearest_reserve_name if wdpa is not None else None,
        "baseline_2020_forest": (
            bool(sat.jrc_2020_forest) if sat is not None and sat.jrc_2020_forest is not None else False
        ),
        "post_2020_loss_ha": round(float(sat.post_2020_loss_ha or 0.0), 4) if sat is not None else 0.0,
        "loss_year": sat.loss_year if sat is not None else None,
        "thumb_2020_url": sat.thumb_2020_url if sat is not None else None,
        "thumb_2026_url": sat.thumb_2026_url if sat is not None else None,
        "cloud_pct_2020": sat.cloud_pct_2020 if sat is not None else None,
        "cloud_pct_2026": sat.cloud_pct_2026 if sat is not None else None,
        "cloud_fallback": bool(sat.cloud_fallback) if sat is not None else False,
        "cloud_fallback_note": sat.cloud_fallback_note if sat is not None else None,
        "satellite_status": sat.status if sat is not None else "skipped",
        "verdict": result.verdict.verdict,
        "verdict_rule_id": result.verdict.rule_id,
        "ui_label": result.verdict.ui_label,
        "explanation": redact_pii_in_text(result.verdict.explanation_text),
        "officer_override": None,
        "officer_note": None,
        "photo_observation_note": None,
        "photo_canopy_assessment": None,
        "removed_from_shipment": False,
        "allocated_commodity_mass_kg": plot_spec.get("allocated_commodity_mass_kg"),
        "trace_steps": trace_steps,
    }
    return redact_pii(record)


def _build_error_plot_record(plot_spec: dict[str, Any], error_detail: str) -> dict[str, Any]:
    raw_geom = plot_spec.get("geometry") or {}
    geom_json = json.dumps(raw_geom, separators=(",", ":"))
    area_ha = float(plot_spec.get("declared_area_ha") or 0.0)
    return redact_pii(
        {
            "plot_id": plot_spec["plot_id"],
            "plot_index": int(plot_spec.get("plot_index", 0)),
            "plot_ref": plot_spec["plot_ref"],
            "geometry_hash": compute_geometry_hash(raw_geom) if raw_geom else None,
            "geojson_text": geom_json,
            "area_ha": round(area_ha, 4),
            "arp_display": f"{area_ha:.2f} ha" if area_ha > 0 else "0.00 ha",
            "district": plot_spec.get("deed_district") or "Unknown",
            "ds_division": "",
            "admin_unit": plot_spec.get("deed_gn") or "Unknown",
            "in_sri_lanka": True,
            "country_iso": plot_spec.get("country_iso") or "LK",
            "permit_code": plot_spec.get("permit_code"),
            "permit_type": None,
            "replanting_year": plot_spec.get("replanting_year"),
            "legality_tier": int(plot_spec.get("legality_tier") or 2),
            "owner_name": _format_owner_name(plot_spec.get("owner_name")),
            "wdpa_overlap": False,
            "nearest_reserve_km": None,
            "nearest_reserve_name": None,
            "baseline_2020_forest": False,
            "post_2020_loss_ha": 0.0,
            "loss_year": None,
            "thumb_2020_url": None,
            "thumb_2026_url": None,
            "cloud_pct_2020": None,
            "cloud_pct_2026": None,
            "cloud_fallback": False,
            "cloud_fallback_note": None,
            "satellite_status": "degraded_error",
            "verdict": "RED",
            "verdict_rule_id": "PLOT_AUDIT_ERROR",
            "ui_label": "Not ready yet: plot audit failed",
            "explanation": redact_pii_in_text(error_detail),
            "officer_override": None,
            "officer_note": None,
            "photo_observation_note": None,
            "photo_canopy_assessment": None,
            "removed_from_shipment": False,
            "allocated_commodity_mass_kg": plot_spec.get("allocated_commodity_mass_kg"),
            "trace_steps": [],
        }
    )


class BatchAuditService:
    """Bounded-concurrency background orchestrator for Tab 2 multi-plot batch audits."""

    def __init__(
        self,
        *,
        settings: Settings,
        repo: FirestoreRepository,
        rule_pack: dict[str, Any] | None = None,
    ) -> None:
        self._settings = settings
        self._repo = repo
        self._rule_pack = rule_pack or {}
        max_workers = max(1, min(5, int(settings.gee_max_concurrency)))
        self._semaphore = asyncio.Semaphore(max_workers)
        self._tasks: set[asyncio.Task[Any]] = set()

    @property
    def max_concurrency(self) -> int:
        """Return bounded async concurrency cap (<= 5)."""
        return max(1, min(5, int(self._settings.gee_max_concurrency)))

    def start_batch_audit(
        self,
        *,
        tenant_uid: str,
        batch_id: str,
        plot_specs: list[dict[str, Any]],
        pipeline: PlotAuditPipeline,
        rule_pack: dict[str, Any] | None = None,
    ) -> asyncio.Task[None]:
        """Schedule a non-blocking async batch audit task and track it for clean shutdown."""
        task = asyncio.create_task(
            self._run_batch_job(
                tenant_uid=tenant_uid,
                batch_id=batch_id,
                plot_specs=plot_specs,
                pipeline=pipeline,
                rule_pack=rule_pack or self._rule_pack,
            ),
            name=f"batch-audit-{batch_id}",
        )
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    def start_append_plots_audit(
        self,
        *,
        tenant_uid: str,
        batch_id: str,
        plot_specs: list[dict[str, Any]],
        initial_completed: int,
        pipeline: PlotAuditPipeline,
        rule_pack: dict[str, Any] | None = None,
    ) -> asyncio.Task[None]:
        """Schedule a bounded-concurrency append audit for newly added plots in an existing group."""
        task = asyncio.create_task(
            self._run_append_job(
                tenant_uid=tenant_uid,
                batch_id=batch_id,
                plot_specs=plot_specs,
                initial_completed=initial_completed,
                pipeline=pipeline,
                rule_pack=rule_pack or self._rule_pack,
            ),
            name=f"batch-append-{batch_id}",
        )
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def shutdown(self) -> None:
        """Cancel and await any active background batch tasks on app shutdown."""
        if not self._tasks:
            return
        pending = list(self._tasks)
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)

    async def _audit_single_plot(
        self,
        *,
        tenant_uid: str,
        batch_id: str,
        plot_spec: dict[str, Any],
        pipeline: PlotAuditPipeline,
        rule_pack: dict[str, Any],
        progress_lock: asyncio.Lock,
        progress_state: dict[str, int],
    ) -> dict[str, Any]:
        async with self._semaphore:
            try:
                req = PlotPipelineRequest(
                    geometry=plot_spec["geometry"],
                    declared_area_ha=plot_spec.get("declared_area_ha"),
                    auto_repair_geometry=False,
                    deed_arp=plot_spec.get("deed_arp"),
                    acres=plot_spec.get("acres"),
                    roods=plot_spec.get("roods"),
                    perches=plot_spec.get("perches"),
                    deed_district=plot_spec.get("deed_district"),
                    deed_gn=plot_spec.get("deed_gn"),
                    owner_name=plot_spec.get("owner_name"),
                    permit_code=plot_spec.get("permit_code"),
                    permit_owner_name=plot_spec.get("permit_owner_name"),
                    rdd_reference_id=plot_spec.get("rdd_reference_id"),
                    legality_tier=int(plot_spec.get("legality_tier") or 2),  # type: ignore[arg-type]
                    language="en",
                    include_ai_explanation=False,
                )
                result = await pipeline.run_audit(req)
                record = _build_plot_record(plot_spec, result, rule_pack)
            except Exception as exc:
                logger.warning(
                    "Batch %s plot %s failed calmly: %s",
                    batch_id,
                    plot_spec.get("plot_id"),
                    type(exc).__name__,
                )
                record = _build_error_plot_record(
                    plot_spec,
                    f"Plot verification could not complete: {type(exc).__name__}",
                )

        try:
            await asyncio.to_thread(
                self._repo.upsert_plot,
                tenant_uid,
                batch_id,
                str(plot_spec["plot_id"]),
                record,
            )
            async with progress_lock:
                progress_state["completed"] += 1
                await asyncio.to_thread(
                    self._repo.update_batch,
                    tenant_uid,
                    batch_id,
                    {"completed_plots": progress_state["completed"]},
                )
        except KeyError:
            logger.info(
                "Batch %s was cleared while plot %s finished; skipping write.",
                batch_id,
                plot_spec.get("plot_id"),
            )
        return record

    async def _run_batch_job(
        self,
        *,
        tenant_uid: str,
        batch_id: str,
        plot_specs: list[dict[str, Any]],
        pipeline: PlotAuditPipeline,
        rule_pack: dict[str, Any],
    ) -> None:
        progress_lock = asyncio.Lock()
        progress_state = {"completed": 0}
        try:
            records = await asyncio.gather(
                *[
                    self._audit_single_plot(
                        tenant_uid=tenant_uid,
                        batch_id=batch_id,
                        plot_spec=spec,
                        pipeline=pipeline,
                        rule_pack=rule_pack,
                        progress_lock=progress_lock,
                        progress_state=progress_state,
                    )
                    for spec in plot_specs
                ]
            )
            integrity_issues = detect_batch_integrity_issues(list(records))
            kpis = compute_batch_kpis(list(records))
            try:
                await asyncio.to_thread(
                    self._repo.update_batch,
                    tenant_uid,
                    batch_id,
                    {
                        "status": "READY",
                        "completed_plots": len(plot_specs),
                        "total_plots": len(plot_specs),
                        "integrity_issues": integrity_issues,
                        "kpis": kpis,
                        "completed_at": _utc_now_iso(),
                    },
                )
            except KeyError:
                logger.info("Batch %s was cleared before completion update.", batch_id)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("Batch job %s failed unexpectedly: %s", batch_id, type(exc).__name__)
            try:
                await asyncio.to_thread(
                    self._repo.update_batch,
                    tenant_uid,
                    batch_id,
                    {
                        "status": "FAILED",
                        "error_message": redact_pii_in_text(f"Batch audit failed: {type(exc).__name__}"),
                    },
                )
            except Exception:
                pass

    async def _run_append_job(
        self,
        *,
        tenant_uid: str,
        batch_id: str,
        plot_specs: list[dict[str, Any]],
        initial_completed: int,
        pipeline: PlotAuditPipeline,
        rule_pack: dict[str, Any],
    ) -> None:
        progress_lock = asyncio.Lock()
        progress_state = {"completed": max(0, initial_completed)}
        try:
            await asyncio.gather(
                *[
                    self._audit_single_plot(
                        tenant_uid=tenant_uid,
                        batch_id=batch_id,
                        plot_spec=spec,
                        pipeline=pipeline,
                        rule_pack=rule_pack,
                        progress_lock=progress_lock,
                        progress_state=progress_state,
                    )
                    for spec in plot_specs
                ]
            )
            all_plots = await asyncio.to_thread(self._repo.list_plots, tenant_uid, batch_id)
            integrity_issues = detect_batch_integrity_issues(all_plots)
            kpis = compute_batch_kpis(all_plots)
            try:
                await asyncio.to_thread(
                    self._repo.update_batch,
                    tenant_uid,
                    batch_id,
                    {
                        "status": "READY",
                        "completed_plots": len(all_plots),
                        "total_plots": len(all_plots),
                        "integrity_issues": integrity_issues,
                        "kpis": kpis,
                        "completed_at": _utc_now_iso(),
                    },
                )
            except KeyError:
                logger.info("Batch %s was cleared before append completion update.", batch_id)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("Batch append %s failed unexpectedly: %s", batch_id, type(exc).__name__)
            try:
                await asyncio.to_thread(
                    self._repo.update_batch,
                    tenant_uid,
                    batch_id,
                    {
                        "status": "FAILED",
                        "error_message": redact_pii_in_text(f"Plot append failed: {type(exc).__name__}"),
                    },
                )
            except Exception:
                pass
