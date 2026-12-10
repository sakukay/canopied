"""3-level Google ADK orchestration pipeline for plot verification (F-15)."""

from __future__ import annotations

import logging
import time
from collections.abc import AsyncGenerator, AsyncIterator
from dataclasses import dataclass, field
from typing import Any, Literal
from uuid import uuid4

from google.adk.agents import BaseAgent
from google.adk.events import Event, EventActions
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.adk.workflow import START, Workflow
from pydantic import BaseModel, ConfigDict

from app.core.config import Settings
from app.db.kb_fts import KBCitation, KnowledgeBaseStore
from app.domain.arp import AreaComparisonResult, compare_deed_vs_gps_area, convert_arp_to_ha, parse_arp_string
from app.domain.geometry import GeometryValidationResult, validate_traces_geometry
from app.domain.gis_index import GISIndex, HDXLookupResult, WDPACheckResult
from app.domain.permit import DecodedPermit, FourWayConsistencyResult, check_four_way_consistency, decode_rdd_permit
from app.domain.pii import redact_pii_in_text
from app.domain.remediation import FixCard, LanguageCode, RC123Checklist, build_fix_card, build_rc123_checklist
from app.domain.verdict import (
    ExplainedVerdict,
    VerdictInput,
    VerdictResult,
    attach_explanation,
    evaluate_deterministic_verdict,
)
from app.services.ai_gateway import AIGateway, DocumentIntakeResult
from app.services.satellite_gateway import SatelliteCheckResult, SatelliteProvider

logger = logging.getLogger(__name__)


class TraceStep(BaseModel):
    """Single transparent reasoning/execution step emitted by the 3-level ADK pipeline."""

    model_config = ConfigDict(frozen=True)

    step_id: str
    level: Literal[1, 2, 3]
    agent: str
    tool: str
    status: Literal["ok", "warning", "blocked", "degraded", "skipped"]
    title: str
    summary: str
    latency_ms: float
    details: dict[str, Any] = {}


class RRISLCapacitySummary(BaseModel):
    """Deterministic RRISL annual dry natural rubber capacity bounds for a plot."""

    model_config = ConfigDict(frozen=True)

    area_ha: float
    normal_annual_capacity_kg: float
    ceiling_annual_capacity_kg: float
    national_avg_min_kg_ha: float
    national_avg_max_kg_ha: float


class PlotPipelineRequest(BaseModel):
    """Structured plot audit request passed into the 3-level ADK pipeline."""

    geometry: dict[str, Any]
    declared_area_ha: float | None = None
    auto_repair_geometry: bool = False
    deed_arp: str | None = None
    acres: float | None = None
    roods: float | None = None
    perches: float | None = None
    deed_district: str | None = None
    deed_gn: str | None = None
    owner_name: str | None = None
    permit_code: str | None = None
    permit_owner_name: str | None = None
    rdd_reference_id: str | None = None
    legality_tier: Literal[1, 2, 3] = 1
    language: LanguageCode = "en"
    include_ai_explanation: bool = True
    bypass_satellite_cache: bool = False


class PlotPipelineResult(BaseModel):
    """Complete deterministic + cited explanation result returned by the 3-level ADK pipeline."""

    model_config = ConfigDict(frozen=True)

    verdict: ExplainedVerdict
    geometry: GeometryValidationResult
    arp: AreaComparisonResult | None = None
    deed_area_ha: float | None = None
    permit: DecodedPermit | None = None
    consistency: FourWayConsistencyResult | None = None
    hdx: HDXLookupResult | None = None
    wdpa: WDPACheckResult | None = None
    satellite: SatelliteCheckResult | None = None
    rrisl_capacity: RRISLCapacitySummary | None = None
    intake: DocumentIntakeResult | None = None
    fix_card: FixCard
    rc123_checklist: RC123Checklist | None = None
    citations: tuple[KBCitation, ...] = ()
    trace_steps: tuple[TraceStep, ...] = ()
    watermarked_notice: str


@dataclass
class _PipelineRunContext:
    """Ephemeral per-request context holding typed domain artifacts and RAM-only bytes."""

    request: PlotPipelineRequest
    settings: Settings
    rule_pack: dict[str, Any]
    gis_index: GISIndex | None
    satellite_provider: SatelliteProvider
    ai_gateway: AIGateway
    kb_store: KnowledgeBaseStore
    document_bytes: bytes | None = None
    document_mime: str | None = None
    normalized_request: PlotPipelineRequest | None = None
    intake_result: DocumentIntakeResult | None = None
    geometry_result: GeometryValidationResult | None = None
    deed_area_ha: float | None = None
    arp_result: AreaComparisonResult | None = None
    permit_result: DecodedPermit | None = None
    hdx_result: HDXLookupResult | None = None
    consistency_result: FourWayConsistencyResult | None = None
    wdpa_result: WDPACheckResult | None = None
    satellite_result: SatelliteCheckResult | None = None
    rrisl_capacity: RRISLCapacitySummary | None = None
    locked_verdict: VerdictResult | None = None
    explained_verdict: ExplainedVerdict | None = None
    fix_card: FixCard | None = None
    rc123_checklist: RC123Checklist | None = None
    citations: tuple[KBCitation, ...] = ()
    trace_steps: list[TraceStep] = field(default_factory=list)


def _elapsed_ms(started: float) -> float:
    return round((time.perf_counter() - started) * 1000.0, 3)


def _trace_event(
    *,
    invocation_id: str,
    author: str,
    step: TraceStep,
    state_delta: dict[str, Any] | None = None,
) -> Event:
    return Event(
        invocation_id=invocation_id,
        author=author,
        actions=EventActions(state_delta=state_delta or {}),
        custom_metadata={"trace_step": step.model_dump(mode="json")},
    )


def _kb_query_for_verdict(
    *,
    verdict: VerdictResult,
    geometry: GeometryValidationResult,
    legality_tier: Literal[1, 2, 3],
) -> str:
    if geometry.is_blank_point_trap or geometry.requires_polygon:
        return "blank point 4 ha TRACES polygon EPSG:4326 p. 30"
    if not geometry.valid:
        return "TRACES EPSG:4326 6 decimal places closed ring self-intersection"
    rule_queries = {
        "CASE_1_WDPA_OVERLAP": "WDPA protected rainforest Sinharaja legality RED",
        "CASE_2_2020_FOREST_CLEARED": "31 December 2020 deforestation cutoff date Art. 2(13)",
        "CASE_3_UNVERIFIED_POST_2020_LOSS": "rubber replanting RP permit post-2020 clearing Art. 2(4)",
        "CASE_4_RP_REPLANTING_REVIEW": "rubber replanting agricultural land FAO Art. 2(4)",
        "CASE_5_POST_2020_NP_ON_FOREST": "31 December 2020 deforestation cutoff date Art. 3(a)",
        "CASE_6_POST_2020_NP_NON_FOREST": "Sri Lanka Low Risk Simplified Due Diligence Art. 13",
        "CASE_7_PRE_CUTOFF_CLEAN": "Sri Lanka Low Risk Simplified Due Diligence Art. 13 RRISL",
        "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW": (
            "Form RC123 Grama Niladhari undivided family land"
            if legality_tier == 3
            else "A-R-P survey boundary GPS tolerance 15% 30%"
        ),
    }
    return rule_queries.get(verdict.rule_id, "EUDR TRACES geolocation Sri Lanka rubber")


class _PerceptionIntakeAgent(BaseAgent):
    """ADK Level 1: RAM-only Vision/document intake and PII-masked input normalization."""

    model_config = ConfigDict(arbitrary_types_allowed=True)
    run_ctx: _PipelineRunContext

    async def _run_async_impl(self, ctx: Any) -> AsyncGenerator[Event, None]:
        started = time.perf_counter()
        req = self.run_ctx.request
        intake_res: DocumentIntakeResult | None = None

        if self.run_ctx.document_bytes is not None and self.run_ctx.document_mime:
            raw_bytes = self.run_ctx.document_bytes
            raw_mime = self.run_ctx.document_mime
            try:
                intake_res = await self.run_ctx.ai_gateway.extract_document_fields(
                    raw_bytes,
                    raw_mime,
                    language=req.language,
                    legality_tier_hint=req.legality_tier,
                )
            finally:
                self.run_ctx.document_bytes = None
                self.run_ctx.document_mime = None
                del raw_bytes

            if intake_res.fields["gn_division"].value and self.run_ctx.gis_index is not None:
                centroid = self.run_ctx.gis_index.find_gn_centroid(
                    str(intake_res.fields["gn_division"].value),
                    str(intake_res.fields["district"].value or "") or None,
                )
                if centroid is not None:
                    intake_res = intake_res.model_copy(update={"gn_centroid": centroid})

        # Merge extracted fields (explicit user fields win over extracted values) and mask PII.
        owner_name = redact_pii_in_text(req.owner_name or "") or (
            str(intake_res.fields["owner_name"].value)
            if intake_res and intake_res.fields["owner_name"].value
            else None
        )
        permit_code = redact_pii_in_text(req.permit_code or "") or (
            str(intake_res.fields["permit_number"].value)
            if intake_res and intake_res.fields["permit_number"].value
            else None
        )
        deed_district = redact_pii_in_text(req.deed_district or "") or (
            str(intake_res.fields["district"].value)
            if intake_res and intake_res.fields["district"].value
            else None
        )
        deed_gn = redact_pii_in_text(req.deed_gn or "") or (
            str(intake_res.fields["gn_division"].value)
            if intake_res and intake_res.fields["gn_division"].value
            else None
        )
        deed_arp = redact_pii_in_text(req.deed_arp or "") or (
            intake_res.deed_arp_formatted if intake_res else None
        )
        rdd_reference_id = redact_pii_in_text(req.rdd_reference_id or "") or (
            str(intake_res.fields["rdd_reference_id"].value)
            if intake_res and intake_res.fields["rdd_reference_id"].value
            else None
        )
        tier = req.legality_tier
        if intake_res is not None and "legality_tier" not in req.model_fields_set:
            tier = intake_res.legality_tier

        self.run_ctx.intake_result = intake_res
        self.run_ctx.normalized_request = req.model_copy(
            update={
                "owner_name": owner_name,
                "permit_code": permit_code,
                "permit_owner_name": redact_pii_in_text(req.permit_owner_name or "") or None,
                "rdd_reference_id": rdd_reference_id,
                "deed_district": deed_district,
                "deed_gn": deed_gn,
                "deed_arp": deed_arp,
                "legality_tier": tier,
            }
        )

        if intake_res is not None:
            status: Literal["ok", "warning", "degraded"] = "degraded" if intake_res.degraded else (
                "warning" if intake_res.low_confidence_fields else "ok"
            )
            summary = (
                intake_res.degraded_reason
                or (
                    f"Extracted document fields in RAM (tier {tier}; "
                    f"{len(intake_res.low_confidence_fields)} low-confidence)."
                )
            )
            tool_name = "extract_document_fields"
        else:
            status = "ok"
            summary = f"Normalized structured plot inputs and masked PII (Tier {tier}, language={req.language})."
            tool_name = "normalize_structured_intake"

        step = TraceStep(
            step_id="L1_PERCEPTION_INTAKE",
            level=1,
            agent="perception_intake_agent",
            tool=tool_name,
            status=status,
            title="Perception & Document Intake",
            summary=summary,
            latency_ms=_elapsed_ms(started),
            details={"legality_tier": tier, "language": req.language},
        )
        self.run_ctx.trace_steps.append(step)
        yield _trace_event(
            invocation_id=ctx.invocation_id,
            author=self.name,
            step=step,
            state_delta={"l1_legality_tier": tier},
        )


class _DeterministicVerificationAgent(BaseAgent):
    """ADK Level 2: 100% deterministic Python geometry, GIS, GEE, and 8-case Verdict Table."""

    model_config = ConfigDict(arbitrary_types_allowed=True)
    run_ctx: _PipelineRunContext

    async def _run_async_impl(self, ctx: Any) -> AsyncGenerator[Event, None]:
        req = self.run_ctx.normalized_request or self.run_ctx.request
        rule_pack = self.run_ctx.rule_pack

        # 1. EU TRACES NT v3.0 geometry validation
        t0 = time.perf_counter()
        geom_res = validate_traces_geometry(
            req.geometry,
            declared_area_ha=req.declared_area_ha,
            auto_repair=req.auto_repair_geometry,
            rule_pack=rule_pack,
        )
        self.run_ctx.geometry_result = geom_res
        geom_step = TraceStep(
            step_id="L2_TRACES_GEOMETRY",
            level=2,
            agent="deterministic_verification_agent",
            tool="validate_traces_geometry",
            status="ok" if geom_res.valid else "blocked",
            title="EU TRACES Boundary Check",
            summary=(
                f"Valid {geom_res.geometry_type} ({geom_res.effective_area_ha} ha, EPSG:4326)."
                if geom_res.valid
                else "; ".join(err.message for err in geom_res.errors)
            ),
            latency_ms=_elapsed_ms(t0),
            details={
                "valid": geom_res.valid,
                "area_ha": geom_res.effective_area_ha,
                "blank_point_trap": geom_res.is_blank_point_trap,
            },
        )
        self.run_ctx.trace_steps.append(geom_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=geom_step)

        # 2. Deterministic A-R-P extent math & deed-vs-GPS comparison
        t0 = time.perf_counter()
        deed_ha: float | None = None
        arp_err: str | None = None
        try:
            if req.acres is not None or req.roods is not None or req.perches is not None:
                deed_ha = convert_arp_to_ha(
                    acres=req.acres or 0,
                    roods=req.roods or 0,
                    perches=req.perches or 0,
                    rule_pack=rule_pack,
                )
            elif req.deed_arp:
                a, r, p = parse_arp_string(req.deed_arp)
                deed_ha = convert_arp_to_ha(acres=a, roods=r, perches=p, rule_pack=rule_pack)
            elif self.run_ctx.intake_result and self.run_ctx.intake_result.deed_area_ha:
                deed_ha = self.run_ctx.intake_result.deed_area_ha
        except ValueError as exc:
            arp_err = redact_pii_in_text(str(exc))

        arp_res: AreaComparisonResult | None = None
        if deed_ha is not None and deed_ha > 0 and geom_res.effective_area_ha and geom_res.effective_area_ha > 0:
            arp_res = compare_deed_vs_gps_area(
                deed_ha=deed_ha,
                gps_ha=geom_res.effective_area_ha,
                rule_pack=rule_pack,
            )
        self.run_ctx.deed_area_ha = deed_ha
        self.run_ctx.arp_result = arp_res
        arp_status: Literal["ok", "warning", "blocked", "skipped"] = "skipped"
        if arp_err:
            arp_status = "warning"
        elif arp_res is not None:
            arp_status = "ok" if arp_res.status == "GREEN" else ("warning" if arp_res.status == "AMBER" else "blocked")
        arp_step = TraceStep(
            step_id="L2_ARP_MATH",
            level=2,
            agent="deterministic_verification_agent",
            tool="convert_arp_to_ha",
            status=arp_status,
            title="Deed Extent vs GPS Check",
            summary=(
                arp_res.message
                if arp_res is not None
                else (arp_err or "No deed A-R-P extent provided; skipped deed area cross-check.")
            ),
            latency_ms=_elapsed_ms(t0),
            details={"deed_ha": deed_ha, "diff_pct": arp_res.diff_pct if arp_res else None},
        )
        self.run_ctx.trace_steps.append(arp_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=arp_step)

        # 3. Deterministic RDD permit decode
        t0 = time.perf_counter()
        permit_res: DecodedPermit | None = None
        if req.permit_code:
            permit_res = decode_rdd_permit(
                req.permit_code,
                rdd_reference_id=req.rdd_reference_id,
                rule_pack=rule_pack,
            )
        self.run_ctx.permit_result = permit_res
        permit_step = TraceStep(
            step_id="L2_RDD_PERMIT",
            level=2,
            agent="deterministic_verification_agent",
            tool="decode_rdd_permit",
            status=(
                "skipped"
                if permit_res is None
                else ("ok" if permit_res.valid else "warning")
            ),
            title="RDD Permit Schema Decode",
            summary=(
                f"Decoded {permit_res.permit_type} permit "
                f"({permit_res.year}, {permit_res.district_name or permit_res.district_code})."
                if permit_res and permit_res.valid
                else (permit_res.error if permit_res else "No RDD permit code provided.")
            ),
            latency_ms=_elapsed_ms(t0),
            details={
                "valid": permit_res.valid if permit_res else None,
                "type": permit_res.permit_type if permit_res else None,
            },
        )
        self.run_ctx.trace_steps.append(permit_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=permit_step)

        # 4. HDX ADM4 Grama Niladhari STRtree lookup (<5 ms)
        t0 = time.perf_counter()
        hdx_res: HDXLookupResult | None = None
        if self.run_ctx.gis_index is not None and geom_res.normalized_geometry is not None:
            hdx_res = self.run_ctx.gis_index.lookup_hdx_adm4(geom_res.normalized_geometry)
        self.run_ctx.hdx_result = hdx_res
        hdx_status: Literal["ok", "blocked", "degraded"] = (
            "degraded"
            if hdx_res is None
            else ("ok" if hdx_res.in_sri_lanka else "blocked")
        )
        hdx_step = TraceStep(
            step_id="L2_HDX_ADM4",
            level=2,
            agent="deterministic_verification_agent",
            tool="lookup_hdx_adm4",
            status=hdx_status,
            title="Sri Lanka GN Division Lookup",
            summary=(
                hdx_res.message
                if hdx_res is not None
                else "Local HDX ADM4 spatial index unavailable; GN verification degraded."
            ),
            latency_ms=hdx_res.latency_ms if hdx_res is not None else _elapsed_ms(t0),
            details={
                "in_sri_lanka": hdx_res.in_sri_lanka if hdx_res else None,
                "district": hdx_res.district if hdx_res else None,
            },
        )
        self.run_ctx.trace_steps.append(hdx_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=hdx_step)

        # 5. 4-way consistency check across deed, permit, and HDX
        t0 = time.perf_counter()
        consistency_res = check_four_way_consistency(
            deed_owner_name=req.owner_name,
            permit_owner_name=req.permit_owner_name,
            deed_ha=deed_ha,
            gps_ha=geom_res.effective_area_ha,
            deed_district=req.deed_district,
            deed_gn=req.deed_gn,
            hdx_district=hdx_res.district if hdx_res else None,
            hdx_gn=hdx_res.gn_division if hdx_res else None,
            decoded_permit=permit_res,
            rule_pack=rule_pack,
        )
        self.run_ctx.consistency_result = consistency_res
        consistency_step = TraceStep(
            step_id="L2_FOUR_WAY_CONSISTENCY",
            level=2,
            agent="deterministic_verification_agent",
            tool="check_four_way_consistency",
            status=(
                "ok"
                if consistency_res.overall_status == "GREEN"
                else ("warning" if consistency_res.overall_status == "AMBER" else "blocked")
            ),
            title="4-Way Document & Location Check",
            summary=(
                "; ".join(consistency_res.notes)
                if consistency_res.notes
                else "Document and location details align."
            ),
            latency_ms=_elapsed_ms(t0),
            details={"overall_status": consistency_res.overall_status},
        )
        self.run_ctx.trace_steps.append(consistency_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=consistency_step)

        # 6. WDPA protected rainforest STRtree check (<5 ms)
        t0 = time.perf_counter()
        wdpa_res: WDPACheckResult | None = None
        if self.run_ctx.gis_index is not None and geom_res.normalized_geometry is not None:
            wdpa_res = self.run_ctx.gis_index.check_wdpa_protected_forest(geom_res.normalized_geometry)
        self.run_ctx.wdpa_result = wdpa_res
        wdpa_status: Literal["ok", "warning", "blocked", "degraded"] = "degraded"
        if wdpa_res is not None:
            if wdpa_res.wdpa_overlap:
                wdpa_status = "blocked"
            elif wdpa_res.within_buffer_3km:
                wdpa_status = "warning"
            else:
                wdpa_status = "ok"
        wdpa_step = TraceStep(
            step_id="L2_WDPA_RESERVES",
            level=2,
            agent="deterministic_verification_agent",
            tool="check_wdpa_protected_forest",
            status=wdpa_status,
            title="Protected Rainforest Shield",
            summary=(
                wdpa_res.message
                if wdpa_res is not None
                else "Local WDPA reserve index unavailable; forest buffer verification degraded."
            ),
            latency_ms=wdpa_res.latency_ms if wdpa_res is not None else _elapsed_ms(t0),
            details={
                "wdpa_overlap": wdpa_res.wdpa_overlap if wdpa_res else None,
                "nearest_reserve_km": wdpa_res.nearest_reserve_km if wdpa_res else None,
            },
        )
        self.run_ctx.trace_steps.append(wdpa_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=wdpa_step)

        # 7. Satellite forest baseline & post-2020 loss check (GEE + Firestore cache)
        t0 = time.perf_counter()
        sat_res: SatelliteCheckResult | None = None
        should_query_sat = (
            geom_res.normalized_geometry is not None
            and not geom_res.is_swapped_coords
            and (hdx_res is None or hdx_res.in_sri_lanka)
        )
        if should_query_sat and geom_res.normalized_geometry is not None:
            sat_res = await self.run_ctx.satellite_provider.check_plot(
                geom_res.normalized_geometry,
                geometry_hash=geom_res.geometry_hash,
                declared_area_ha=geom_res.effective_area_ha,
                bypass_cache=req.bypass_satellite_cache,
            )
        self.run_ctx.satellite_result = sat_res
        if sat_res is None:
            sat_status: Literal["ok", "warning", "blocked", "degraded", "skipped"] = "skipped"
            sat_summary = "Skipped satellite query because coordinates failed bounds or Sri Lanka check."
        elif sat_res.degraded:
            sat_status = "degraded"
            sat_summary = sat_res.degraded_reason or "Satellite check degraded."
        elif sat_res.cloud_fallback:
            sat_status = "warning"
            sat_summary = sat_res.cloud_fallback_note or "High cloud cover; deterministic stats computed."
        elif (sat_res.post_2020_loss_ha or 0.0) > 0.0:
            sat_status = "warning"
            sat_summary = (
                f"JRC 2020 forest={sat_res.jrc_2020_forest}; post-2020 loss="
                f"{sat_res.post_2020_loss_ha} ha (year={sat_res.loss_year})."
            )
        else:
            sat_status = "ok"
            sat_summary = (
                f"JRC 2020 forest={sat_res.jrc_2020_forest}; zero post-2020 loss "
                f"(cache_hit={sat_res.cache_hit})."
            )
        sat_step = TraceStep(
            step_id="L2_SATELLITE_DEFORESTATION",
            level=2,
            agent="deterministic_verification_agent",
            tool="query_satellite_deforestation",
            status=sat_status,
            title="Satellite 2020 Baseline & Loss Check",
            summary=sat_summary,
            latency_ms=sat_res.latency_ms if sat_res is not None else _elapsed_ms(t0),
            details={
                "status": sat_res.status if sat_res else "skipped",
                "cache_hit": sat_res.cache_hit if sat_res else False,
                "jrc_2020_forest": sat_res.jrc_2020_forest if sat_res else None,
                "post_2020_loss_ha": sat_res.post_2020_loss_ha if sat_res else None,
            },
        )
        self.run_ctx.trace_steps.append(sat_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=sat_step)

        # 8. RRISL annual dry rubber capacity bounds
        t0 = time.perf_counter()
        rrisl_cfg = rule_pack.get("rrisl_yield_kg_per_ha_yr") or {}
        green_max = float(rrisl_cfg.get("green_max", 1500))
        amber_max = float(rrisl_cfg.get("amber_max", 2500))
        avg_min = float(rrisl_cfg.get("national_avg_min", 640))
        avg_max = float(rrisl_cfg.get("national_avg_max", 840))
        area_for_cap = geom_res.effective_area_ha
        if area_for_cap is not None and area_for_cap > 0 and not geom_res.is_blank_point_trap:
            rrisl_cap = RRISLCapacitySummary(
                area_ha=area_for_cap,
                normal_annual_capacity_kg=round(green_max * area_for_cap, 2),
                ceiling_annual_capacity_kg=round(amber_max * area_for_cap, 2),
                national_avg_min_kg_ha=avg_min,
                national_avg_max_kg_ha=avg_max,
            )
            self.run_ctx.rrisl_capacity = rrisl_cap
            rrisl_summary = (
                f"Normal annual cap {rrisl_cap.normal_annual_capacity_kg:.0f} kg; "
                f"ceiling {rrisl_cap.ceiling_annual_capacity_kg:.0f} kg dry NR."
            )
            rrisl_status: Literal["ok", "skipped"] = "ok"
        else:
            rrisl_summary = "Skipped RRISL capacity estimate until valid plot area is provided."
            rrisl_status = "skipped"
        rrisl_step = TraceStep(
            step_id="L2_RRISL_CAPACITY",
            level=2,
            agent="deterministic_verification_agent",
            tool="compute_rrisl_capacity",
            status=rrisl_status,
            title="RRISL Annual Yield Capacity",
            summary=rrisl_summary,
            latency_ms=_elapsed_ms(t0),
        )
        self.run_ctx.trace_steps.append(rrisl_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=rrisl_step)

        # 9. Locked 8-case Verdict Decision Table
        t0 = time.perf_counter()
        in_sl = hdx_res.in_sri_lanka if hdx_res is not None else (not geom_res.is_swapped_coords)
        verdict_input = VerdictInput(
            wdpa_overlap=bool(wdpa_res.wdpa_overlap) if wdpa_res is not None else False,
            jrc_2020_forest=bool(sat_res.jrc_2020_forest) if sat_res and sat_res.jrc_2020_forest is not None else False,
            post_2020_loss_ha=float(sat_res.post_2020_loss_ha or 0.0) if sat_res else 0.0,
            permit_type=permit_res.permit_type if permit_res and permit_res.valid else None,
            permit_year=permit_res.year if permit_res and permit_res.valid else None,
            permit_valid=bool(permit_res and permit_res.valid),
            permit_matches_loss_window=bool(
                permit_res and permit_res.valid and permit_res.permit_type == "RP"
            ),
            loss_year=sat_res.loss_year if sat_res else None,
            legality_tier=req.legality_tier,
            area_diff_pct=arp_res.diff_pct if arp_res else None,
            geometry_valid=geom_res.valid,
            in_sri_lanka=in_sl,
        )
        locked = evaluate_deterministic_verdict(verdict_input, rule_pack)

        # Fail-closed guard: never certify GREEN when satellite or local GIS verification degraded.
        if locked.verdict == "GREEN" and (
            (sat_res is not None and sat_res.degraded) or self.run_ctx.gis_index is None
        ):
            locked = VerdictResult(
                verdict="AMBER",
                rule_id="SATELLITE_UNVERIFIED_REVIEW",
                ui_label="Needs a quick review: verification incomplete",
                reasons=(
                    *locked.reasons,
                    (
                        "Satellite or spatial verification was temporarily unavailable; "
                        "plot cannot be certified GREEN until verified."
                    ),
                ),
                rule_pack_id=locked.rule_pack_id,
            )

        self.run_ctx.locked_verdict = locked
        verdict_step = TraceStep(
            step_id="L2_DETERMINISTIC_VERDICT",
            level=2,
            agent="deterministic_verification_agent",
            tool="evaluate_deterministic_verdict",
            status=(
                "ok"
                if locked.verdict == "GREEN"
                else ("warning" if locked.verdict == "AMBER" else "blocked")
            ),
            title="Deterministic 8-Case Verdict",
            summary=f"{locked.verdict} ({locked.rule_id}): {locked.ui_label}",
            latency_ms=_elapsed_ms(t0),
            details={"verdict": locked.verdict, "rule_id": locked.rule_id},
        )
        self.run_ctx.trace_steps.append(verdict_step)
        yield _trace_event(
            invocation_id=ctx.invocation_id,
            author=self.name,
            step=verdict_step,
            state_delta={"l2_verdict": locked.verdict, "l2_rule_id": locked.rule_id},
        )


class _ExplanationRemediationAgent(BaseAgent):
    """ADK Level 3: Cited FTS5 KB lookup, trilingual Fix Cards/RC123, and locked explanation."""

    model_config = ConfigDict(arbitrary_types_allowed=True)
    run_ctx: _PipelineRunContext

    async def _run_async_impl(self, ctx: Any) -> AsyncGenerator[Event, None]:
        req = self.run_ctx.normalized_request or self.run_ctx.request
        locked = self.run_ctx.locked_verdict
        geom = self.run_ctx.geometry_result
        if locked is None or geom is None:
            raise RuntimeError("Level 2 deterministic verification did not produce a locked verdict.")

        # 1. Read-only SQLite FTS5 citation lookup
        t0 = time.perf_counter()
        kb_query = _kb_query_for_verdict(
            verdict=locked,
            geometry=geom,
            legality_tier=req.legality_tier,
        )
        citations: list[KBCitation] = []
        try:
            citations = self.run_ctx.kb_store.search(kb_query, limit=3)
        except FileNotFoundError as exc:
            logger.warning("SQLite FTS5 KB unavailable: %s", exc)
        self.run_ctx.citations = tuple(citations)
        kb_step = TraceStep(
            step_id="L3_KB_CITATIONS",
            level=3,
            agent="explanation_remediation_agent",
            tool="search_eudr_knowledge_base",
            status="ok" if citations else "degraded",
            title="EUDR Regulatory Citations",
            summary=(
                f"Retrieved {len(citations)} cited reference(s): "
                + ", ".join(c.section_ref for c in citations)
                if citations
                else "No regulatory citations retrieved."
            ),
            latency_ms=_elapsed_ms(t0),
            details={"query": kb_query, "citation_count": len(citations)},
        )
        self.run_ctx.trace_steps.append(kb_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=kb_step)

        # 2. Deterministic trilingual Fix Card & Tier 3 Form RC123
        t0 = time.perf_counter()
        fix_card = build_fix_card(
            verdict_result=locked,
            language=req.language,
            legality_tier=req.legality_tier,
            nearest_reserve_name=self.run_ctx.wdpa_result.nearest_reserve_name if self.run_ctx.wdpa_result else None,
            area_diff_pct=self.run_ctx.arp_result.diff_pct if self.run_ctx.arp_result else None,
            app_name=self.run_ctx.settings.app_name,
        )
        self.run_ctx.fix_card = fix_card

        rc123: RC123Checklist | None = None
        if req.legality_tier == 3:
            rc123 = build_rc123_checklist(
                language=req.language,
                owner_name=req.owner_name,
                district=(self.run_ctx.hdx_result.district if self.run_ctx.hdx_result else None) or req.deed_district,
                ds_division=self.run_ctx.hdx_result.ds_division if self.run_ctx.hdx_result else None,
                gn_division=(self.run_ctx.hdx_result.gn_division if self.run_ctx.hdx_result else None) or req.deed_gn,
                area_ha=geom.effective_area_ha,
                area_arp=req.deed_arp,
                permit_code=req.permit_code,
                app_name=self.run_ctx.settings.app_name,
            )
        self.run_ctx.rc123_checklist = rc123
        rem_step = TraceStep(
            step_id="L3_TRILINGUAL_REMEDIATION",
            level=3,
            agent="explanation_remediation_agent",
            tool="build_rc123_checklist" if rc123 is not None else "build_fix_card",
            status="ok",
            title="Trilingual Fix Card & RC123",
            summary=(
                f"Generated {req.language.upper()} Fix Card and Form RC123 GN checklist."
                if rc123 is not None
                else f"Generated {req.language.upper()} Fix Card for {locked.rule_id}."
            ),
            latency_ms=_elapsed_ms(t0),
            details={"language": req.language, "has_rc123": rc123 is not None},
        )
        self.run_ctx.trace_steps.append(rem_step)
        yield _trace_event(invocation_id=ctx.invocation_id, author=self.name, step=rem_step)

        # 3. Explanation layer bound strictly to locked_verdict via attach_explanation()
        t0 = time.perf_counter()
        if req.include_ai_explanation:
            exp_res = await self.run_ctx.ai_gateway.explain_verdict(
                locked_verdict=locked,
                language=req.language,
                fix_card=fix_card,
                citations=[c.model_dump(mode="json") for c in citations],
                context_summary={
                    "district": self.run_ctx.hdx_result.district if self.run_ctx.hdx_result else req.deed_district,
                    "gn_division": self.run_ctx.hdx_result.gn_division if self.run_ctx.hdx_result else req.deed_gn,
                    "area_ha": geom.effective_area_ha,
                    "nearest_reserve_km": (
                        self.run_ctx.wdpa_result.nearest_reserve_km
                        if self.run_ctx.wdpa_result
                        else None
                    ),
                    "post_2020_loss_ha": (
                        self.run_ctx.satellite_result.post_2020_loss_ha
                        if self.run_ctx.satellite_result
                        else None
                    ),
                },
            )
            explanation_text = exp_res.explanation_text
            used_fallback = exp_res.used_fallback
        else:
            explanation_text = f"{fix_card.headline}. {fix_card.summary}"
            used_fallback = True

        self.run_ctx.explained_verdict = attach_explanation(
            locked,
            {"explanation_text": explanation_text},
        )
        daily_cap_reached = self.run_ctx.ai_gateway.is_daily_cap_reached()
        exp_step = TraceStep(
            step_id="L3_VERDICT_EXPLANATION",
            level=3,
            agent="explanation_remediation_agent",
            tool="explain_verdict",
            status="ok",
            title="Plain-Language Explanation",
            summary=(
                f"Rendered {req.language.upper()} explanation "
                f"({'deterministic fallback' if used_fallback else 'AI explainer'}) locked to {locked.verdict}."
            ),
            latency_ms=_elapsed_ms(t0),
            details={
                "used_fallback": used_fallback,
                "locked_verdict": locked.verdict,
                "daily_cap_reached": daily_cap_reached,
            },
        )
        self.run_ctx.trace_steps.append(exp_step)
        yield _trace_event(
            invocation_id=ctx.invocation_id,
            author=self.name,
            step=exp_step,
            state_delta={"l3_completed": True},
        )


class PlotAuditPipeline:
    """Google ADK 3-level Workflow runner producing streamed trace steps and PlotPipelineResult."""

    def __init__(
        self,
        *,
        settings: Settings,
        rule_pack: dict[str, Any],
        gis_index: GISIndex | None,
        satellite_provider: SatelliteProvider,
        ai_gateway: AIGateway,
        kb_store: KnowledgeBaseStore,
    ) -> None:
        self._settings = settings
        self._rule_pack = rule_pack
        self._gis_index = gis_index
        self._satellite_provider = satellite_provider
        self._ai_gateway = ai_gateway
        self._kb_store = kb_store

    async def stream_audit(
        self,
        request: PlotPipelineRequest,
        *,
        document_bytes: bytes | None = None,
        document_mime: str | None = None,
    ) -> AsyncIterator[TraceStep | PlotPipelineResult]:
        """Execute the 3-level ADK Workflow, yielding each TraceStep live and ending with PlotPipelineResult."""
        run_ctx = _PipelineRunContext(
            request=request,
            settings=self._settings,
            rule_pack=self._rule_pack,
            gis_index=self._gis_index,
            satellite_provider=self._satellite_provider,
            ai_gateway=self._ai_gateway,
            kb_store=self._kb_store,
            document_bytes=document_bytes,
            document_mime=document_mime,
        )

        level1 = _PerceptionIntakeAgent(
            name="perception_intake_agent",
            description="Level 1 RAM-only deed/permit extraction and input normalization.",
            run_ctx=run_ctx,
        )
        level2 = _DeterministicVerificationAgent(
            name="deterministic_verification_agent",
            description="Level 2 deterministic Python, GIS STRtree, GEE, and 8-case Verdict Table.",
            run_ctx=run_ctx,
        )
        level3 = _ExplanationRemediationAgent(
            name="explanation_remediation_agent",
            description="Level 3 FTS5 regulatory citations, trilingual Fix Cards/RC123, and explanation.",
            run_ctx=run_ctx,
        )
        workflow = Workflow(
            name="plot_compliance_workflow",
            edges=[(START, level1), (level1, level2), (level2, level3)],
        )

        session_service = InMemorySessionService()
        runner = Runner(
            app_name=self._settings.app_name,
            node=workflow,
            session_service=session_service,
            auto_create_session=True,
        )
        session_id = f"audit_{uuid4().hex[:12]}"

        try:
            async for event in runner.run_async(user_id="tab1_user", session_id=session_id):
                meta = getattr(event, "custom_metadata", None) or {}
                raw_step = meta.get("trace_step")
                if isinstance(raw_step, dict):
                    yield TraceStep.model_validate(raw_step)
        finally:
            run_ctx.document_bytes = None
            run_ctx.document_mime = None

        if (
            run_ctx.explained_verdict is None
            or run_ctx.geometry_result is None
            or run_ctx.fix_card is None
        ):
            raise RuntimeError("ADK plot audit workflow completed without producing a verdict result.")

        yield PlotPipelineResult(
            verdict=run_ctx.explained_verdict,
            geometry=run_ctx.geometry_result,
            arp=run_ctx.arp_result,
            deed_area_ha=run_ctx.deed_area_ha,
            permit=run_ctx.permit_result,
            consistency=run_ctx.consistency_result,
            hdx=run_ctx.hdx_result,
            wdpa=run_ctx.wdpa_result,
            satellite=run_ctx.satellite_result,
            rrisl_capacity=run_ctx.rrisl_capacity,
            intake=run_ctx.intake_result,
            fix_card=run_ctx.fix_card,
            rc123_checklist=run_ctx.rc123_checklist,
            citations=run_ctx.citations,
            trace_steps=tuple(run_ctx.trace_steps),
            watermarked_notice=run_ctx.fix_card.watermark_notice,
        )

    async def run_audit(
        self,
        request: PlotPipelineRequest,
        *,
        document_bytes: bytes | None = None,
        document_mime: str | None = None,
    ) -> PlotPipelineResult:
        """Execute the 3-level ADK Workflow and return the final PlotPipelineResult."""
        final_result: PlotPipelineResult | None = None
        async for item in self.stream_audit(
            request,
            document_bytes=document_bytes,
            document_mime=document_mime,
        ):
            if isinstance(item, PlotPipelineResult):
                final_result = item
        if final_result is None:
            raise RuntimeError("ADK plot audit workflow returned no final result.")
        return final_result
