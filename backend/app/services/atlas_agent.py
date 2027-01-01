"""Embedded action assistant with 8 Google ADK FunctionTools and 3 hard-blocked boundaries (F-15, F-18, F-22)."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import time
from collections.abc import AsyncGenerator
from dataclasses import dataclass, field
from typing import Any, Literal
from uuid import uuid4

from google.adk.agents import BaseAgent, LlmAgent
from google.adk.agents.run_config import RunConfig, StreamingMode
from google.adk.events import Event, EventActions
from google.adk.models.google_llm import Gemini
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.adk.tools import FunctionTool
from google.genai import types as genai_types
from pydantic import BaseModel, ConfigDict, ValidationError

from app.core.config import Settings
from app.db.firestore_repo import FirestoreRepository
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.arp import convert_arp_to_ha
from app.domain.atlas_policy import (
    ALLOWED_ATLAS_TOOLS,
    check_hard_blocked_request,
    check_off_topic_request,
    detect_input_dialect,
    extract_deterministic_form_hints,
    extract_plot_ref,
    is_greeting_or_support_request,
    parse_confirmation_decision,
    resolve_reply_language,
    sanitize_reply_text,
    sanitize_ui_actions,
)
from app.domain.batch import (
    build_watchdog_sweep,
    compute_batch_kpis,
    detect_batch_integrity_issues,
    effective_plot_verdict,
    parse_feature_collection_plots,
)
from app.domain.exif_gps import extract_exif_gps
from app.domain.gis_index import GISIndex
from app.domain.permit import check_gps_vs_deed_location_guard, validate_and_normalize_permit_code
from app.domain.pii import redact_pii, redact_pii_in_text
from app.domain.remediation import (
    FixCard,
    LanguageCode,
    RC123Checklist,
    build_fix_card,
    build_rc123_checklist,
)
from app.domain.verdict import VerdictResult
from app.services.adk_pipeline import PlotAuditPipeline, PlotPipelineRequest, PlotPipelineResult, TraceStep
from app.services.ai_gateway import (
    AIGateway,
    DocumentIntakeResult,
    MultimodalIntakeResult,
)
from app.services.atlas_tools import (
    build_agent_system_instruction,
    build_compact_group_snapshot,
    build_proactive_group_opener,
    build_request_tools,
    format_live_step_label,
    fuzzy_find_plot,
    has_missing_paper_details,
    parse_suggestions_from_reply,
)
from app.services.batch_audit_service import BatchAuditService, _build_error_plot_record, _build_plot_record

logger = logging.getLogger(__name__)


_ADD_DEED_CHIP_BY_LANG: dict[LanguageCode, str] = {
    "en": "Add deed or permit details",
    "si": "ඔප්පු හෝ බලපත්‍ර විස්තර එක් කරන්න",
    "ta": "பத்திரம் அல்லது அனுமதி விவரங்களைச் சேர்",
}


def _is_location_only_plot_check(run_ctx: _AtlasRunContext) -> bool:
    return (
        run_ctx.active_tab == "check"
        and run_ctx.audit_result is not None
        and has_missing_paper_details(
            run_ctx.screen_context,
            has_intake=run_ctx.intake is not None,
        )
    )


class BatchNotFoundError(LookupError):
    """Raised when a requested workspace batch_id does not exist for the authenticated tenant."""


class AtlasUiAction(BaseModel):
    """Structured non-blocking UI action emitted for Tab 1 or Tab 2."""

    model_config = ConfigDict(frozen=True)

    action_id: str | None = None
    type: Literal[
        "FILL_FORM",
        "CENTER_MAP",
        "FILTER_VIEW",
        "RUN_AUDIT",
        "RUN_WATCHDOG",
        "SHOW_FIX_CARD",
        "OPEN_PLOT",
        "SWITCH_VIEW",
        "PREFILL_VOLUME",
        "OPEN_ADD_PLOT",
        "OPEN_UPLOAD",
        "OPEN_FOREST_SUMMARY",
        "SWITCH_GROUP",
        "LOAD_SAMPLE",
        "PRINT_AUDIT_REPORT",
        "GO_TO_STEP",
        "CAPTURE_GPS",
        "SAVE_FOR_LATER",
        "OPEN_SAVED_DRAFTS",
        "SYNC_DRAFTS",
        "CLEAR_DRAFTS",
        "LOAD_DRAFT",
        "CLEAR_MAP",
        "RESET_PAPERS",
        "CHECK_ANOTHER_PLOT",
        "PROPOSE_PIN",
        "START_GPS_WALK",
        "OPEN_DRAFT_PLOTS_REVIEW",
        "FILL_ADD_PLOT_FORM",
        "REFRESH_GROUP",
        "GROUP_DELETED",
        "WORKSPACE_RESET",
    ]
    payload: dict[str, Any] = {}


class AtlasPendingClientAction(BaseModel):
    """Client-side browser action awaiting execution and automatic round-trip action_results."""

    model_config = ConfigDict(frozen=True)

    action_id: str
    type: str
    payload: dict[str, Any] = {}


class AtlasConfirmationCard(BaseModel):
    """Inline Yes/No confirmation card required before any data mutation."""

    model_config = ConfigDict(frozen=True)

    confirmation_id: str
    action_type: Literal[
        "create_group",
        "rename_group",
        "add_plot",
        "remove_plot",
        "delete_group",
        "reset_workspace",
        "import_plots_from_files",
    ]
    title: str
    summary: str
    details: list[str] = []
    confirm_label: str = "Yes"
    cancel_label: str = "No"
    destructive: bool = False
    status: Literal["pending", "confirmed", "cancelled"] = "pending"
    batch_id: str | None = None
    payload: dict[str, Any] = {}


class AtlasImportPreview(BaseModel):
    """Deterministic preview card for attached CSV/GeoJSON/KML plot files."""

    model_config = ConfigDict(frozen=True)

    target: Literal["current", "new"] = "current"
    group_name: str
    valid_count: int
    rejected_count: int
    rejected_rows: list[dict[str, Any]] = []
    file_summaries: list[dict[str, Any]] = []
    sample_plots: list[dict[str, Any]] = []
    bounds: dict[str, float] | None = None
    truncated_to_max: bool = False


class AtlasImportSummary(BaseModel):
    """Summary card posted in chat after confirmed deterministic plot import."""

    model_config = ConfigDict(frozen=True)

    batch_id: str
    group_name: str
    imported_count: int
    rejected_count: int = 0
    green_count: int = 0
    amber_count: int = 0
    red_count: int = 0
    plots: list[dict[str, Any]] = []


class AtlasDraftPlotsReview(BaseModel):
    """Pre-filled supplier list draft awaiting explicit human review (never auto-saved)."""

    model_config = ConfigDict(frozen=True)

    saved: bool = False
    source_note: str = ""
    plot_count: int = 0
    plots: list[dict[str, Any]] = []


class AtlasProposedPin(BaseModel):
    """Coordinate pin extracted from photo EXIF or explicit document/map coords awaiting confirmation."""

    model_config = ConfigDict(frozen=True)

    lat: float
    lon: float
    source: str
    source_file: str | None = None
    label: str = "From your photo, please confirm"
    confirmed: bool = False


class AtlasGroupOpenerResponse(BaseModel):
    """Proactive one-line opener and tap-able chips for Forest Watch (Phase 2)."""

    model_config = ConfigDict(frozen=True)

    has_group: bool = False
    batch_id: str | None = None
    group_label: str | None = None
    opener_text: str
    suggestions: list[str] = []
    active_plot_count: int = 0
    ready_green_count: int = 0
    review_amber_count: int = 0
    not_ready_red_count: int = 0
    closest_reserve_plot_ref: str | None = None
    closest_reserve_name: str | None = None
    closest_reserve_km: float | None = None


class AtlasAssistResponse(BaseModel):
    """Complete grounded response returned by POST /api/v1/atlas/assist."""

    model_config = ConfigDict(frozen=True)

    reply_text: str
    transcript: str | None = None
    language: LanguageCode = "en"
    detected_language: str = "en"
    blocked: bool = False
    block_code: str | None = None
    refused_off_topic: bool = False
    suggestions: list[str] = []
    citations: list[dict[str, Any]] = []
    ui_actions: list[AtlasUiAction] = []
    pending_client_actions: list[AtlasPendingClientAction] = []
    tools_called: list[str] = []
    tool_trace: list[TraceStep] = []
    matched_plots: list[dict[str, Any]] = []
    intake: DocumentIntakeResult | None = None
    audit_result: PlotPipelineResult | None = None
    fix_card: FixCard | None = None
    rc123_checklist: RC123Checklist | None = None
    watchdog_result: dict[str, Any] | None = None
    confirmation_card: AtlasConfirmationCard | None = None
    import_preview: AtlasImportPreview | None = None
    import_summary: AtlasImportSummary | None = None
    draft_plots_review: AtlasDraftPlotsReview | None = None
    proposed_pin: AtlasProposedPin | None = None
    attachment_readings: MultimodalIntakeResult | None = None
    degraded: bool = False
    used_fallback: bool = False


@dataclass
class AtlasAttachment:
    """In-memory attachment payload kept strictly in RAM and wiped in finally:."""

    index: int
    filename: str
    content_type: str
    kind: Literal["document", "audio", "structured"]
    data_bytes: bytes | None = None
    exif_gps: dict[str, Any] | None = None

    def wipe(self) -> None:
        self.data_bytes = None


@dataclass
class _AtlasRunContext:
    """Ephemeral per-request context holding tenant scope, screen context, and RAM bytes."""

    message: str
    active_tab: Literal["check", "watch"]
    language: LanguageCode
    detected_dialect: str
    screen_context: dict[str, Any]
    tenant_uid: str | None
    history: list[dict[str, str]] = field(default_factory=list)
    action_results: list[dict[str, Any]] = field(default_factory=list)
    transcript: str | None = None
    attachment_bytes: bytes | None = None
    attachment_mime: str | None = None
    attachment_kind: Literal["document", "audio"] | None = None
    attachments: list[AtlasAttachment] = field(default_factory=list)
    tools_called: list[str] = field(default_factory=list)
    tool_trace: list[TraceStep] = field(default_factory=list)
    tool_results: dict[str, Any] = field(default_factory=dict)
    raw_actions: list[dict[str, Any]] = field(default_factory=list)
    pending_client_actions: list[dict[str, Any]] = field(default_factory=list)
    suggestions: list[str] = field(default_factory=list)
    citations: list[dict[str, Any]] = field(default_factory=list)
    matched_plots: list[dict[str, Any]] = field(default_factory=list)
    intake: DocumentIntakeResult | None = None
    attachment_readings: MultimodalIntakeResult | None = None
    audit_result: PlotPipelineResult | None = None
    fix_card: FixCard | None = None
    rc123_checklist: RC123Checklist | None = None
    watchdog_result: dict[str, Any] | None = None
    confirmation_card: AtlasConfirmationCard | None = None
    import_preview: AtlasImportPreview | None = None
    import_summary: AtlasImportSummary | None = None
    draft_plots_review: AtlasDraftPlotsReview | None = None
    proposed_pin: AtlasProposedPin | None = None
    degraded: bool = False
    reply_text: str = ""
    used_fallback: bool = False
    event_queue: asyncio.Queue[tuple[str, Any] | None] | None = None
    active_plot_count: int = 0
    zero_hit_reserve_search: bool = False


def _emit_stream_event(
    run_ctx: _AtlasRunContext,
    event_name: str,
    payload: dict[str, Any],
) -> None:
    if run_ctx.event_queue is not None:
        run_ctx.event_queue.put_nowait((event_name, payload))


def _safe_streaming_visible_text(accumulated: str) -> str:
    """Return PII-masked visible reply text safe to stream, holding back partial NIC/phone/SUGGESTIONS."""
    raw = accumulated or ""
    if not raw.strip():
        return ""

    # Hold back any complete or partial trailing SUGGESTIONS: directive line
    lines = raw.splitlines()
    while lines:
        last_stripped = lines[-1].strip()
        upper = last_stripped.upper()
        if not last_stripped:
            lines.pop()
            continue
        if upper.startswith("SUGGESTIONS:") or (
            len(upper) <= len("SUGGESTIONS:") and "SUGGESTIONS:".startswith(upper)
        ):
            lines.pop()
            continue
        break

    candidate = "\n".join(lines)
    if not candidate.strip():
        return ""

    # Mask complete NICs / phone numbers first; then hold back any trailing unfinished digit run
    sanitized = sanitize_reply_text(candidate)
    tail_match = re.search(r"(?:\+?\d[\d\s-]{0,16}[VvXx]?)$", sanitized)
    if tail_match and (len(sanitized) - tail_match.start()) <= 18:
        sanitized = sanitized[: tail_match.start()].rstrip()
    return sanitized


def _elapsed_ms(started: float) -> float:
    return round((time.perf_counter() - started) * 1000.0, 3)


def _record_step(
    run_ctx: _AtlasRunContext,
    *,
    step_id: str,
    tool: str,
    status: Literal["ok", "warning", "blocked", "degraded", "skipped"],
    title: str,
    summary: str,
    started: float,
    details: dict[str, Any] | None = None,
) -> TraceStep:
    if tool not in run_ctx.tools_called:
        run_ctx.tools_called.append(tool)
    step = TraceStep(
        step_id=step_id,
        level=3 if tool in {"generate_fix_card", "search_eudr_knowledge_base"} else 2,
        agent="atlas_action_agent",
        tool=tool,
        status=status,
        title=title,
        summary=redact_pii_in_text(summary),
        latency_ms=_elapsed_ms(started),
        details=redact_pii(details or {}),
    )
    run_ctx.tool_trace.append(step)
    _emit_stream_event(
        run_ctx,
        "step",
        {
            "step_id": step.step_id,
            "tool": step.tool,
            "state": "done",
            "status": step.status,
            "label": format_live_step_label(
                step.tool,
                step_summary=step.summary,
                active_plot_count=run_ctx.active_plot_count,
                state="done",
            ),
            "summary": step.summary,
            "step": step.model_dump(mode="json"),
        },
    )
    return step


def _extract_search_query_for_kb(
    *,
    message: str,
    active_tab: Literal["check", "watch"],
    hints: dict[str, Any],
    matched_plots: list[dict[str, Any]],
) -> str:
    """Map English, Sinhala, Tamil, Singlish, and Tanglish queries to strong FTS5 keywords."""
    lower = (message or "").lower()
    terms: list[str] = []

    if hints.get("legality_tier") == 3 or any(
        kw in lower
        for kw in (
            "family",
            "undivided",
            "no deed",
            "rc123",
            "rc 123",
            "pawule",
            "oppuwa",
            "oppu",
            "kudumba",
            "urudhi",
            "idama",
            "nilam",
            "පවුලේ",
            "ඔප්පුව",
            "குடும்ப",
            "உறுதி",
        )
    ):
        terms.append("Form RC123 Grama Niladhari undivided family land")

    reserve_kws = ("sinharaja", "wdpa", "reserve", "protected", "buffer", "3 km", "3km", "kaadu", "kela")
    if any(kw in lower for kw in reserve_kws):
        terms.append("WDPA protected rainforest Sinharaja buffer")

    if any(kw in lower for kw in ("replant", "rp", "clearing", "deforestation", "loss", "2020", "watchdog", "scan")):
        terms.append("rubber replanting RP permit 31 December 2020")

    if any(kw in lower for kw in ("4 ha", "4ha", "polygon", "point", "blank", "traces", "geojson", "gps", "map")):
        terms.append("TRACES polygon 4 ha blank point EPSG:4326 p. 30")

    if any(kw in lower for kw in ("yield", "rrisl", "bom", "4011", "4013", "4001", "nar", "volume", "ledger")):
        terms.append("RRISL yield 1500 2500 HS 4011 NAR")

    if any(kw in lower for kw in ("arp", "acre", "rood", "perch", "akkara", "extent")):
        terms.append("A-R-P survey boundary GPS tolerance 15%")

    if matched_plots:
        rule_id = str(matched_plots[0].get("verdict_rule_id") or "")
        if "WDPA" in rule_id:
            terms.append("WDPA protected rainforest Sinharaja RED")
        elif "RP_REPLANTING" in rule_id:
            terms.append("rubber replanting agricultural land FAO Art. 2(4)")
        elif "LOSS" in rule_id or "FOREST" in rule_id:
            terms.append("31 December 2020 deforestation cutoff date Art. 2(13)")
        elif "PAPERWORK" in rule_id:
            terms.append("Form RC123 Grama Niladhari A-R-P")

    if not terms:
        ascii_tokens = re.findall(r"[A-Za-z0-9]{3,}", message or "")
        dialect_skip = {
            "mage",
            "idama",
            "ekak",
            "thiyenawa",
            "nilam",
            "mata",
            "meka",
            "karanna",
            "udaw",
            "udawu",
            "idhu",
            "eppadi",
            "seiyanum",
            "sollunga",
        }
        if ascii_tokens and not any(tok.lower() in dialect_skip for tok in ascii_tokens):
            terms.append(" ".join(ascii_tokens[:8]))
        elif active_tab == "watch":
            terms.append("EUDR Sri Lanka rubber TRACES Art. 12 Art. 13")
        else:
            terms.append("Sri Lanka rubber EUDR Low Risk simplified due diligence")

    return " ".join(terms)


def _extract_village_candidate(message: str, gis_index: GISIndex | None) -> tuple[str | None, str | None]:
    """Identify a Sri Lankan village or GN division mentioned in user text."""
    text = (message or "").strip()
    if not text or gis_index is None:
        return None, None

    hints = extract_deterministic_form_hints(text)
    district_hint = hints.get("district")

    patterns = (
        re.compile(
            r"(?:center|centre|focus|locate|find|search|show)\s+(?:the\s+)?(?:map\s+)?"
            r"(?:on|near|at|village|gn)?\s*([A-Za-z][A-Za-z\s-]{2,40})",
            re.IGNORECASE,
        ),
        re.compile(r"(?:village|gn|gama|gramam)\s*[:=-]?\s*([A-Za-z][A-Za-z\s-]{2,40})", re.IGNORECASE),
    )
    candidates: list[str] = []
    for pat in patterns:
        m = pat.search(text)
        if m:
            raw = m.group(1).strip(" .,:;?!\"'")
            for stop in (" on map", " on the map", " district", " gn", " division", " please"):
                if raw.lower().endswith(stop):
                    raw = raw[: -len(stop)].strip()
            if len(raw) >= 3:
                candidates.append(raw)

    # Also check individual capitalized or multi-char tokens against GISIndex
    for cand in candidates:
        hits = gis_index.search_gn_divisions(cand, district=district_hint, limit=1)
        if hits:
            return cand, district_hint

    tokens = re.findall(r"[A-Za-z]{4,30}", text)
    skip = {
        "center",
        "centre",
        "village",
        "division",
        "plot",
        "plots",
        "check",
        "land",
        "deed",
        "permit",
        "family",
        "sinharaja",
        "rubber",
        "mage",
        "idama",
        "sinhala",
        "ekak",
        "thiyenawa",
        "please",
        "near",
        "district",
    }
    for tok in tokens:
        if tok.lower() in skip:
            continue
        if district_hint and tok.lower() == district_hint.lower():
            continue
        exact = gis_index.find_gn_centroid(tok, district=district_hint)
        if exact is not None:
            return tok, district_hint

    return (candidates[0], district_hint) if candidates else (None, district_hint)


def _summarize_plot_for_response(plot: dict[str, Any]) -> dict[str, Any]:
    """Return a clean PII-masked summary of a workspace plot for Inspector Rail cards."""
    return redact_pii(
        {
            "plot_id": plot.get("plot_id"),
            "plot_ref": plot.get("plot_ref"),
            "district": plot.get("district"),
            "ds_division": plot.get("ds_division"),
            "admin_unit": plot.get("admin_unit") or plot.get("gn_division"),
            "area_ha": round(float(plot.get("area_ha") or 0.0), 4),
            "arp_display": plot.get("arp_display"),
            "permit_code": plot.get("permit_code"),
            "permit_type": plot.get("permit_type"),
            "legality_tier": plot.get("legality_tier"),
            "owner_name": plot.get("owner_name") or "Masked Owner",
            "wdpa_overlap": bool(plot.get("wdpa_overlap")),
            "nearest_reserve_km": plot.get("nearest_reserve_km"),
            "nearest_reserve_name": plot.get("nearest_reserve_name"),
            "baseline_2020_forest": bool(plot.get("baseline_2020_forest")),
            "post_2020_loss_ha": float(plot.get("post_2020_loss_ha") or 0.0),
            "loss_year": plot.get("loss_year"),
            "verdict": effective_plot_verdict(plot),
            "raw_verdict": plot.get("verdict"),
            "verdict_rule_id": plot.get("verdict_rule_id"),
            "ui_label": plot.get("ui_label"),
            "explanation": plot.get("explanation"),
            "officer_override": plot.get("officer_override"),
            "removed_from_shipment": bool(plot.get("removed_from_shipment")),
            "trace_steps": plot.get("trace_steps") or [],
        }
    )


def _sanitize_history(raw_history: list[dict[str, Any]] | None) -> list[dict[str, str]]:
    """Bound conversation history to <= 10 PII-masked turns of <= 2000 chars each."""
    if not raw_history:
        return []
    cleaned: list[dict[str, str]] = []
    for item in raw_history[-10:]:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "").strip().lower()
        content = item.get("content")
        if role not in ("user", "assistant") or not isinstance(content, str):
            continue
        masked = sanitize_reply_text(content)[:2000].strip()
        if masked:
            cleaned.append({"role": role, "content": masked})
    return cleaned


_ATTACHMENT_PLACEHOLDER_RE = re.compile(r"^Attached\s+\d+\s+file\(s\):", re.IGNORECASE)


def _infer_language_from_history(
    history: list[dict[str, str]],
    fallback_lang: LanguageCode,
) -> tuple[str, LanguageCode]:
    """Infer target reply language from recent unambiguous conversation turns when current message is empty."""
    for item in reversed(history):
        content = (item.get("content") or "").strip()
        if not content or _ATTACHMENT_PLACEHOLDER_RE.match(content):
            continue
        probe_en = detect_input_dialect(content, "en")
        probe_si = detect_input_dialect(content, "si")
        if probe_en == probe_si:
            if probe_en in ("si", "singlish"):
                return probe_en, "si"
            if probe_en in ("ta", "tanglish"):
                return probe_en, "ta"
            if probe_en == "en":
                return "en", "en"
    return fallback_lang, fallback_lang


def _build_support_greeting_reply(
    *,
    active_tab: Literal["check", "watch"],
    language: LanguageCode,
    assistant_name: str,
) -> str:
    """Return a structured, grounded trilingual support reply for greetings or general help requests."""
    if language == "si":
        if active_tab == "watch":
            return (
                f"**{assistant_name} සැපයුම් සහ වනාන්තර නිරීක්ෂණ සහාය**\n"
                "- **සිතියම් පෙරහන:** `Sinharaja සිට 3 km ඇතුළත ඉඩම් පෙන්වන්න` වැනි විමසුමක් අසන්න.\n"
                "- **වනාන්තර පරීක්ෂාව:** `Scan for forest clearing` මගින් කණ්ඩායම පරීක්ෂා කරන්න.\n"
                "- **EUDR නීති:** EU අත්පොතේ වගන්ති සහ පිටු උපුටා දැක්වීම් සමඟ පැහැදිලි කිරීම් ලබාගන්න."
            )
        return (
            f"**{assistant_name} ඔබට උදව් කිරීමට සූදානම්**\n"
            "- **ඔප්පුව හෝ බලපත්‍රය කියවන්න:** ඡායාරූපයක් හෝ PDF එකක් අමුණා පෝරම ක්ෂේත්‍ර RAM තුළ පුරවන්න.\n"
            "- **ගම සොයන්න:** `Dodangoda` වැනි ග්‍රාම නිලධාරී වසමක් සඳහන් කර සිතියම මධ්‍යගත කරන්න.\n"
            "- **EUDR හා RC123 මගපෙන්වීම:** හෙක්ටයාර 4 මායිම් නීතිය හෝ පවුලේ ඉඩම් සඳහා RC123 ගැන අසන්න."
        )
    if language == "ta":
        if active_tab == "watch":
            return (
                f"**{assistant_name} விநியோகம் மற்றும் காடு கண்காணிப்பு உதவி**\n"
                "- **வரைபட வடிகட்டி:** `Sinharaja 3 km` எல்லைக்குள் உள்ள நிலங்களைக் காட்டக் கேளுங்கள்.\n"
                "- **காடு கண்காணிப்பு:** `Scan for forest clearing` மூலம் தொகுப்பைச் சரிபார்க்கவும்.\n"
                "- **EUDR விதிகள்:** EU கையேடு மேற்கோள்களுடன் தெளிவான விளக்கங்களைப் பெறுங்கள்."
            )
        return (
            f"**{assistant_name} உதவத் தயாராக உள்ளது**\n"
            "- **பத்திரம் அல்லது அனுமதியைப் படிக்க:** புகைப்படம் அல்லது PDF இணைத்து RAM-இல் புலங்களை நிரப்பவும்.\n"
            "- **கிராமத்தைக் கண்டறிய:** உங்கள் கிராமம் அல்லது மாவட்டத்தின் பெயரைச் சொல்லி வரைபடத்தை மையப்படுத்தவும்.\n"
            "- **EUDR மற்றும் RC123 உதவி:** 4 ஹெக்டேர் எல்லை விதி அல்லது குடும்ப நில RC123 குறித்து கேளுங்கள்."
        )
    if active_tab == "watch":
        return (
            f"**{assistant_name} is ready to help with Supply & Forest Watch:**\n"
            "- **Filter & inspect plots:** Ask `Show plots within 3 km of Sinharaja` or ask why a plot is flagged.\n"
            "- **Run clearing sweep:** Ask `Scan for forest clearing` to check active batches.\n"
            "- **Check EUDR rules:** Ask about 4 ha polygon rules, RRISL yields, or HS `NAR` requirements."
        )
    return (
        f"**{assistant_name} is ready to help you check your rubber plot:**\n"
        "- **Read a deed or permit:** Attach a photo or PDF in RAM to pre-fill form fields (NICs are masked).\n"
        "- **Center on your village:** Type or speak your GN division or district "
        "(for example, `Dodangoda, Kalutara`).\n"
        "- **EUDR & Form RC123 guidance:** Ask about the **4.00 ha** polygon rule or family land without a deed."
    )


def _localized_voice_degraded_reply(language: LanguageCode, reason: str | None) -> str:
    if language == "si":
        return "හඬ පණිවිඩය පිටපත් කිරීමට නොහැකි විය. කරුණාකර නැවත කතා කරන්න හෝ ඔබේ ප්‍රශ්නය ටයිප් කරන්න."
    if language == "ta":
        return "குரல் பதிவை எழுத்தாக மாற்ற முடியவில்லை. தயவுசெய்து மீண்டும் பேசவும் அல்லது தட்டச்சு செய்யவும்."
    return (
        reason
        or "Voice transcription could not process this audio clip. "
        "Please try speaking again or type your message."
    )


_WORKFLOW_HELP_PHRASES: tuple[str, ...] = (
    "assistance on this",
    "need assistance",
    "help with this",
    "how can i fill",
    "how do i fill",
    "fill this form",
    "how do i use",
    "how to use",
    "how does this work",
    "what do i do",
    "what next",
    "next step",
    "next steps",
    "explain this page",
    "explain this screen",
    "how do i upload",
    "upload plots",
    "check volumes",
    "volume check",
    "plot verified",
    "verify my",
    "send a photo",
    "send my deed",
    "send a pic",
    "upload my deed",
    "udaw karanna",
    "fill karanna",
    "kohomada karanne",
    "ewannada",
    "ewanna",
    "eppadi seiyanum",
    "epdi seiyanum",
    "anuppava",
    "anuppa",
    "පුරවන්නේ කොහොමද",
    "උදව් කරන්න",
    "පින්තූරයක්",
    "එවන්නද",
    "எப்படி நிரப்புவது",
    "உதவி செய்யுங்கள்",
    "அனுப்பவா",
)


_CAPTURE_LOCATION_PHRASES: tuple[str, ...] = (
    "capture current location",
    "capture my location",
    "capture location",
    "current location",
    "use my location",
    "use current location",
    "use device location",
    "get my location",
    "get current location",
    "capture gps",
    "use gps",
    "get gps",
    "my gps",
    "standing on my land",
    "standing on the plot",
    "මගේ ස්ථානය",
    "වත්මන් ස්ථානය",
    "gps ලබා",
    "எனது இருப்பிடம்",
    "தற்போதைய இருப்பிடம்",
    "gps எடு",
)


def _is_capture_location_request(text: str) -> bool:
    """Detect natural requests to capture live device GPS coordinates."""
    lower = (text or "").strip().lower()
    if not lower:
        return False
    return any(phrase in lower for phrase in _CAPTURE_LOCATION_PHRASES)


def _is_workflow_or_help_question(text: str) -> bool:
    """Detect natural app-usage, form-filling, upload, volume, or verification help questions."""
    cleaned = (text or "").strip().lower()
    if not cleaned:
        return False
    if any(phrase in cleaned for phrase in _WORKFLOW_HELP_PHRASES):
        return True
    tokens = set(re.findall(r"[a-z0-9]+", cleaned))
    has_action = bool(
        tokens
        & {
            "fill",
            "form",
            "upload",
            "group",
            "batch",
            "export",
            "volume",
            "volumes",
            "verify",
            "page",
            "screen",
        }
    )
    has_question_cue = bool(
        tokens & {"how", "what", "where", "guide", "explain", "help", "assist", "assistance"}
    )
    return has_action and has_question_cue


def _build_workflow_guidance_reply(
    *,
    active_tab: Literal["check", "watch"],
    language: LanguageCode,
    assistant_name: str,
    app_name: str,
) -> str:
    """Return concise localized step-by-step app workflow guidance without hardcoded brand strings."""
    if language == "si":
        if active_tab == "watch":
            return (
                f"**{app_name} සැපයුම් සහ වනාන්තර නිරීක්ෂණ මගපෙන්වීම ({assistant_name})**\n"
                "1. **කණ්ඩායමක් සාදන්න හෝ තෝරන්න:** නව කණ්ඩායමක් සාදන්න, "
                "නැතහොත් GeoJSON/KML/CSV ඉඩම් එක් කරන්න.\n"
                "2. **සිතියම සහ Watchdog පරීක්ෂා කරන්න:** RED/AMBER ඉඩම්, "
                "3 km රක්ෂිත සීමා, සහ වන විනාශ අනතුරු ඇඟවීම් බලන්න.\n"
                "3. **පරිමා සහ අපනයන පරීක්ෂාව:** RRISL අස්වැන්න, BOM %, HS `NAR` "
                "සහ වාර්ෂික ලෙජරය සමාලෝචනය කර, මානව නිලධාරී අත්සනින් පසු "
                "EU TRACES අපනයනය කරන්න."
            )
        return (
            f"**{app_name} ඉඩම් පරීක්ෂණ පියවර ({assistant_name})**\n"
            "1. **ඉඩම ස්ථානගත කරන්න:** GPS ලබාගන්න, ගම/ග්‍රාම නිලධාරී වසම සොයන්න, "
            "නැතහොත් සිතියමේ මායිම් අඳින්න "
            "(හෙක්ටයාර 4.00 ට වැඩි නම් සම්පූර්ණ බහුඅස්‍රයක් අවශ්‍ය වේ).\n"
            "2. **ලේඛන තත්ත්වය තෝරන්න:** Tier 1 (ඔප්පුව + බලපත්‍රය), "
            "Tier 2 (RDD බලපත්‍රය පමණි), හෝ Tier 3 (පවුලේ ඉඩම, RC123 පෝරමය).\n"
            "3. **පරීක්ෂාව ක්‍රියාත්මක කරන්න:** අවශ්‍ය නම් ඔප්පු ඡායාරූපයක් "
            "RAM තුළ අමුණා පෝරමය පුරවා **Check my land** ඔබන්න."
        )
    if language == "ta":
        if active_tab == "watch":
            return (
                f"**{app_name} விநியோகம் மற்றும் காடு கண்காணிப்பு வழிகாட்டி ({assistant_name})**\n"
                "1. **தொகுப்பை உருவாக்கவும் அல்லது தேர்ந்தெடுக்கவும்:** "
                "புதிய தொகுப்பை உருவாக்கி GeoJSON/KML/CSV நிலங்களைப் பதிவேற்றவும்.\n"
                "2. **வரைபடம் மற்றும் Watchdog:** RED/AMBER நிலங்கள், "
                "3 km காடு எல்லைகள் மற்றும் காடு அழிப்பு எச்சரிக்கைகளைச் சரிபார்க்கவும்.\n"
                "3. **அளவு மற்றும் ஏற்றுமதி:** RRISL மகசூல், BOM %, HS `NAR` மற்றும் "
                "வருடாந்திர பதிவேட்டைச் சரிபார்த்து, மனித அதிகாரி கையொப்பத்திற்குப் பின் "
                "EU TRACES ஏற்றுமதி செய்யவும்."
            )
        return (
            f"**{app_name} நில சோதனை படிகள் ({assistant_name})**\n"
            "1. **நிலத்தைக் குறிக்கவும்:** GPS எடுக்கவும், கிராமம்/GN தேடவும், "
            "அல்லது வரைபடத்தில் எல்லை வரையவும் "
            "(4.00 ஹெக்டேருக்கு மேல் மூடிய பல்கோணம் தேவை).\n"
            "2. **ஆவண நிலையைத் தேர்ந்தெடுக்கவும்:** Tier 1 (பத்திரம் + அனுமதி), "
            "Tier 2 (RDD அனுமதி மட்டும்), அல்லது Tier 3 (குடும்ப நிலம், படிவம் RC123).\n"
            "3. **சோதனையை இயக்கவும்:** விருப்பமானால் பத்திரப் புகைப்படத்தை RAM-இல் "
            "இணைத்து படிவத்தை நிரப்பி **Check my land** அழுத்தவும்."
        )
    if active_tab == "watch":
        return (
            f"**How to use Forest Watch in {app_name} ({assistant_name})**\n"
            "1. **Create or select a group:** Start a new group, load a sample group, "
            "or upload GeoJSON/KML/CSV plots.\n"
            "2. **Inspect map and Watchdog:** Review RED/AMBER plots, 3 km reserve buffers, "
            "and run a forest clearing sweep.\n"
            "3. **Check volumes and sign off:** Verify RRISL yield caps, BOM %, HS `NAR`, "
            "and the annual ledger, then resolve AMBER plots and complete human officer "
            "sign-off to unlock EU TRACES export."
        )
    return (
        f"**How to fill Plot Check and verify your land in {app_name} ({assistant_name})**\n"
        "1. **Locate your plot:** Tap GPS, search your village or GN division, draw corners "
        "on the map, or upload KML/GeoJSON (plots up to **4.00 ha** can use a pin with "
        "declared area; plots over **4.00 ha** require a closed polygon).\n"
        "2. **Choose Land Paper Status:** Select **Tier 1** (Deed + RDD Permit), "
        "**Tier 2** (RDD Permit only), or **Tier 3** (Family/undivided land with no deed, "
        "which prepares Form RC123).\n"
        "3. **Optional deed scan and audit:** Attach a deed or permit photo/PDF in RAM "
        "(NICs and phone numbers are masked) to pre-fill fields, review them, and tap "
        "**Check my land**."
    )


def _build_kb_summary_reply(
    *,
    citations: list[dict[str, Any]],
    language: LanguageCode,
) -> str:
    """Build a plain-language summary from retrieved KB citations so fallback replies are never bare refs."""
    snippets: list[str] = []
    for item in citations[:2]:
        if not isinstance(item, dict):
            continue
        raw_text = str(item.get("content") or item.get("snippet") or "").strip()
        if not raw_text:
            continue
        cleaned = sanitize_reply_text(re.sub(r"\s+", " ", raw_text))
        if len(cleaned) > 260:
            cleaned = cleaned[:257].rsplit(" ", 1)[0].rstrip(".,;:") + "..."
        sec = sanitize_reply_text(str(item.get("section_ref") or "").strip())
        if sec:
            snippets.append(f"- **{sec}:** {cleaned}")
        else:
            snippets.append(f"- {cleaned}")
    if not snippets:
        return ""
    if language == "si":
        header = "**EUDR සහ ශ්‍රී ලංකා රබර් නියාමන පැහැදිලි කිරීම:**"
    elif language == "ta":
        header = "**EUDR மற்றும் இலங்கை இறப்பர் ஒழுங்குமுறை விளக்கம்:**"
    else:
        header = "**Grounded EUDR guidance:**"
    return f"{header}\n" + "\n".join(snippets)


def _build_deterministic_reply(
    *,
    run_ctx: _AtlasRunContext,
    assistant_name: str,
    app_name: str,
) -> str:
    """Build a grounded trilingual (EN/SI/TA) reply strictly from deterministic tool outputs."""
    lang = run_ctx.language
    tools = run_ctx.tool_results
    parts: list[str] = []

    if run_ctx.intake is not None:
        intake = run_ctx.intake
        if intake.degraded:
            if lang == "si":
                parts.append(
                    "ලේඛනය කියවීම තාවකාලිකව ලබාගත නොහැකි විය. කරුණාකර පහත ක්ෂේත්‍ර අතින් පුරවන්න."
                )
            elif lang == "ta":
                parts.append(
                    "ஆவணத்தை இப்போது படிக்க முடியவில்லை. தயவுசெய்து கீழே உள்ள விவரங்களை கைமுறையாக உள்ளிடவும்."
                )
            else:
                parts.append(
                    intake.degraded_reason
                    or "Document reader could not process this attachment. Enter fields manually."
                )
        else:
            filled_names = [k for k, v in intake.fields.items() if v.value is not None]
            if lang == "si":
                parts.append(
                    f"{assistant_name} RAM තුළ ලේඛනය කියවා ක්ෂේත්‍ර {len(filled_names)} ක් පුරවා ඇත. කරුණාකර පහතින් පරීක්ෂා කරන්න."
                )
            elif lang == "ta":
                parts.append(
                    f"{assistant_name} RAM-இல் ஆவணத்தைப் படித்து {len(filled_names)} புலங்களை நிரப்பியுள்ளது. "
                    "தயவுசெய்து கீழே சரிபார்க்கவும்."
                )
            else:
                parts.append(
                    f"{assistant_name} extracted {len(filled_names)} field(s) in RAM and masked personal IDs. "
                    f"Fields are marked '{intake.badge_text}'."
                )

    fill_res = tools.get("fill_plot_form")
    if isinstance(fill_res, dict) and fill_res.get("filled_keys"):
        keys_txt = ", ".join(str(k) for k in fill_res["filled_keys"])
        if lang == "si":
            parts.append(f"පෝරම ක්ෂේත්‍ර යාවත්කාලීන කරන ලදී ({keys_txt}).")
        elif lang == "ta":
            parts.append(f"படிவ புலங்கள் புதுப்பிக்கப்பட்டன ({keys_txt}).")
        elif not run_ctx.intake:
            parts.append(f"Pre-filled form fields ({keys_txt}) for your review.")

    fill_add_res = tools.get("fill_add_plot_form")
    if isinstance(fill_add_res, dict) and fill_add_res.get("filled"):
        keys_txt = ", ".join(str(k) for k in (fill_add_res.get("filled_keys") or []))
        tier_num = fill_add_res.get("legality_tier")
        if lang == "si":
            parts.append(
                f"ඉඩම එක් කිරීමේ පෝරමය විවෘත කර ක්ෂේත්‍ර පුරවා ඇත ({keys_txt}, Tier {tier_num})."
            )
        elif lang == "ta":
            parts.append(
                f"நிலம் சேர்க்கும் படிவம் திறக்கப்பட்டு விவரங்கள் நிரப்பப்பட்டன ({keys_txt}, Tier {tier_num})."
            )
        else:
            parts.append(
                f"Opened the Add Plot drawer and filled {keys_txt} (Tier {tier_num}) for your review."
            )
        if fill_add_res.get("needs_permit_input") or fill_add_res.get("permit_rejected"):
            if lang == "si":
                parts.append(
                    "වලංගු කොටස් 7 ක RDD බලපත්‍ර අංකය නොමැති බැවින් කරුණාකර බලපත්‍ර ඡායාරූපය නැවත අමුණන්න හෝ අංකය ටයිප් කරන්න."
                )
            elif lang == "ta":
                parts.append(
                    "செல்லுபடியாகும் 7-பகுதி RDD அனுமதி எண் இல்லாததால் அனுமதிப் படத்தை மீண்டும் இணைக்கவும் அல்லது எண்ணை உள்ளிடவும்."
                )
            else:
                parts.append(
                    "Please re-attach the RDD permit photo or type the 7-part code "
                    "(YYYY/cycle/NP|RP/range/S|E/DISTRICT/serial)."
                )

    add_plot_res = tools.get("add_plot")
    if isinstance(add_plot_res, dict) and add_plot_res.get("blocked") and add_plot_res.get("message"):
        parts.append(str(add_plot_res["message"]))

    gps_req_res = tools.get("use_device_location")
    if isinstance(gps_req_res, dict) and gps_req_res.get("status") == "awaiting_client_gps":
        if lang == "si":
            parts.append("ඔබගේ උපාංගයේ ස්ථානය (GPS) ලබා ගනිමින් පවතී.")
        elif lang == "ta":
            parts.append("உங்கள் சாதனத்தின் GPS இருப்பிடத்தை எடுக்கிறது.")
        else:
            parts.append("Capturing your current device GPS location now.")

    gps_done_res = tools.get("capture_gps_result")
    if isinstance(gps_done_res, dict):
        if gps_done_res.get("message"):
            parts.append(str(gps_done_res["message"]))

    center_res = tools.get("center_map_on_gn")
    if isinstance(center_res, dict) and center_res.get("found"):
        gn = center_res.get("gn_division")
        dist = center_res.get("district")
        if lang == "si":
            parts.append(
                f"සිතියම {gn} ග්‍රාම නිලධාරී වසම ({dist}) මධ්‍යයට ගෙන ආවා. නිවැරදි GPS ස්ථානය තැබීමට සිතියම මත ස්පර්ශ කරන්න."
            )
        elif lang == "ta":
            parts.append(
                f"வரைபடம் {gn} கிராம சேவகர் பிரிவில் ({dist}) மையப்படுத்தப்பட்டது. சரியான GPS இடத்தைக் குறிக்க வரைபடத்தில் தட்டவும்."
            )
        else:
            parts.append(
                f"Centered map on {gn} GN division centroid ({dist}). "
                "Tap the map or capture GPS to mark exact plot boundaries."
            )

    audit_res = run_ctx.audit_result
    audit_tool_res = tools.get("run_plot_audit")
    if audit_res is not None:
        v = audit_res.verdict
        if lang == "si":
            parts.append(f"පරීක්ෂණ තීරණය: {v.verdict} ({v.rule_id}). {v.explanation_text}")
        elif lang == "ta":
            parts.append(f"சோதனை முடிவு: {v.verdict} ({v.rule_id}). {v.explanation_text}")
        else:
            parts.append(f"Deterministic audit verdict: {v.verdict} ({v.rule_id}). {v.ui_label}.")
    elif isinstance(audit_tool_res, dict) and audit_tool_res.get("missing_geometry"):
        if lang == "si":
            parts.append(
                "ඉඩම් පරීක්ෂාව ආරම්භ කිරීමට පෙර කරුණාකර GPS ස්ථානය ලබාගන්න, සිතියමේ මායිම් අඳින්න, හෝ ගම සොයන්න."
            )
        elif lang == "ta":
            parts.append(
                "நில சோதனையை இயக்குவதற்கு முன் GPS இடத்தைப் பதிவு செய்யவும், வரைபடத்தில் எல்லை வரையவும், அல்லது கிராமத்தைத் தேடவும்."
            )
        else:
            parts.append(
                "Capture your GPS location or draw your plot corners on the map first before running the plot audit."
            )

    wd_res = run_ctx.watchdog_result
    if isinstance(wd_res, dict):
        total = int(wd_res.get("total_alerts", 0))
        red_c = int(wd_res.get("red_alerts", 0))
        amber_c = int(wd_res.get("amber_alerts", 0))
        if lang == "si":
            parts.append(
                f"Watchdog පරීක්ෂාව අවසන්: අනතුරු ඇඟවීම් {total} ක් හමු විය ({red_c} RED, {amber_c} AMBER). "
                "WhatsApp සබැඳි සහ නිර්නාමික වාර්තාවල ගොවි නම්, NIC සහ මිල ගණන් ඉවත් කර ඇත."
            )
        elif lang == "ta":
            parts.append(
                f"Watchdog சோதனை முடிந்தது: {total} எச்சரிக்கை(கள்) கண்டறியப்பட்டன ({red_c} RED, {amber_c} AMBER). "
                "WhatsApp இணைப்புகள் மற்றும் பெயரற்ற அறிக்கைகளில் விவசாயி பெயர்கள், NIC மற்றும் விலை விவரங்கள் நீக்கப்பட்டுள்ளன."
            )
        else:
            parts.append(
                f"Watchdog sweep completed: {total} alert(s) found ({red_c} RED, {amber_c} AMBER). "
                "WhatsApp links and anonymized incident reports exclude farmer names, NICs, and pricing."
            )

    filter_res = tools.get("filter_workspace_view")
    if isinstance(filter_res, dict) and wd_res is None:
        summary = filter_res.get("summary")
        if summary:
            parts.append(str(summary))

    if run_ctx.rc123_checklist is not None:
        if lang == "si":
            parts.append(
                "ඔබේ පවුලේ හෝ ඔප්පු නොමැති ඉඩම සඳහා RC123 පෝරමය සහ ග්‍රාම නිලධාරී පිරික්සුම් ලැයිස්තුව සකසා ඇත. "
                "පළමුව 'පවුලේ ඉඩමකි, මගේ නමින් ඔප්පුව නැත' තෝරා ගමේ නම හෝ GPS එක් කර පරීක්ෂා කරන්න."
            )
        elif lang == "ta":
            parts.append(
                "உங்கள் குடும்ப அல்லது உறுதி இல்லாத நிலத்திற்கு படிவம் RC123 மற்றும் "
                "கிராம அலுவலர் சரிபார்ப்புப் பட்டியல் தயாரிக்கப்பட்டுள்ளது. "
                "பத்திர நிலையில் குடும்ப நிலத்தைத் தேர்ந்தெடுத்து GPS அல்லது கிராமத்தைச் சேர்த்து சரிபார்க்கவும்."
            )
        else:
            parts.append(
                "Prepared Form RC123 and Grama Niladhari confirmation checklist for family/undivided land. "
                "Select 'Family land, no deed in my name', capture your plot location, and run Check my land."
            )
    elif run_ctx.fix_card is not None and not audit_res:
        parts.append(f"{run_ctx.fix_card.headline}. {run_ctx.fix_card.summary}")

    go_step_res = tools.get("go_to_step")
    if isinstance(go_step_res, dict) and go_step_res.get("step") == 2 and not parts:
        if lang == "si":
            parts.append(
                "ඔබේ ඉඩම් ලේඛන පියවර වෙත ගෙන ගියා. ඔප්පු හෝ බලපත්‍ර ඡායාරූපයක් ඇමිණීමට පහත ක්ලිප් අයිකනය ඔබන්න, නැතහොත් පවුලේ ඉඩම තෝරන්න."
            )
        elif lang == "ta":
            parts.append(
                "நில ஆவண படிக்கு நகர்த்தப்பட்டது. பத்திரம் அல்லது அனுமதிப் படத்தை இணைக்க "
                "கீழே உள்ள க்ளிப்பைத் தட்டவும், அல்லது குடும்ப நிலத்தைத் தேர்ந்தெடுக்கவும்."
            )
        else:
            parts.append(
                "Moved to land papers. Adding a deed or RDD permit checks your size (A-R-P), village, "
                "and EU legality; tap the paperclip below to attach a photo or choose family land for Form RC123."
            )

    if not parts:
        if _is_workflow_or_help_question(run_ctx.message):
            parts.append(
                _build_workflow_guidance_reply(
                    active_tab=run_ctx.active_tab,
                    language=lang,
                    assistant_name=assistant_name,
                    app_name=app_name,
                )
            )
        elif is_greeting_or_support_request(run_ctx.message):
            parts.append(
                _build_support_greeting_reply(
                    active_tab=run_ctx.active_tab,
                    language=lang,
                    assistant_name=assistant_name,
                )
            )
        else:
            kb_summary = _build_kb_summary_reply(citations=run_ctx.citations, language=lang)
            if kb_summary:
                parts.append(kb_summary)
            else:
                parts.append(
                    _build_support_greeting_reply(
                        active_tab=run_ctx.active_tab,
                        language=lang,
                        assistant_name=assistant_name,
                    )
                )

    if run_ctx.citations:
        refs = ", ".join(str(c.get("section_ref")) for c in run_ctx.citations[:2] if c.get("section_ref"))
        if refs:
            if lang == "si":
                parts.append(f"නියාමන මූලාශ්‍ර: {refs}.")
            elif lang == "ta":
                parts.append(f"ஒழுங்குமுறை ஆதாரம்: {refs}.")
            else:
                parts.append(f"Cited references: {refs}.")

    return "\n\n".join(parts) if len(parts) > 1 and any("\n" in p for p in parts) else " ".join(parts)


class _AtlasActionAgent(BaseAgent):
    """Google ADK BaseAgent orchestrating the 8 FunctionTools inside a Runner session."""

    model_config = ConfigDict(arbitrary_types_allowed=True)
    service: Any
    run_ctx: _AtlasRunContext

    async def _run_async_impl(self, ctx: Any) -> AsyncGenerator[Event, None]:
        tools_used = await self.service._execute_tools_for_context(self.run_ctx)
        yield Event(
            invocation_id=ctx.invocation_id,
            author=self.name,
            actions=EventActions(state_delta={"atlas_tools_used": tools_used}),
            custom_metadata={"tools_called": list(tools_used)},
        )


class AtlasAgentService:
    """Embedded assistant orchestrating 8 Google ADK FunctionTools and 3 server-side hard blocks."""

    def __init__(
        self,
        *,
        settings: Settings,
        repo: FirestoreRepository,
        gis_index: GISIndex | None,
        ai_gateway: AIGateway,
        kb_store: KnowledgeBaseStore,
        plot_pipeline: PlotAuditPipeline,
        batch_audit_service: BatchAuditService | None = None,
        rule_pack: dict[str, Any] | None = None,
        adk_llm: Any = None,
    ) -> None:
        self._settings = settings
        self._repo = repo
        self._gis_index = gis_index
        self._ai_gateway = ai_gateway
        self._kb_store = kb_store
        self._plot_pipeline = plot_pipeline
        self._batch_audit_service = batch_audit_service
        self._rule_pack = rule_pack or {}
        self._adk_llm = adk_llm
        self._staged_confirmations: dict[tuple[str, str], dict[str, Any]] = {}
        self.allowed_tool_names: tuple[str, ...] = ALLOWED_ATLAS_TOOLS
        self.adk_tools: dict[str, FunctionTool] = self._build_adk_tools()

    def stage_confirmation(
        self,
        *,
        tenant_uid: str,
        card: AtlasConfirmationCard,
        staged_data: dict[str, Any] | None = None,
    ) -> AtlasConfirmationCard:
        """Store a bounded, tenant-scoped staged mutation awaiting explicit Yes/No confirmation."""
        now = time.time()
        expired = [
            k
            for k, v in self._staged_confirmations.items()
            if now - float(v.get("created_at") or 0.0) > 900.0
        ]
        for k in expired:
            self._staged_confirmations.pop(k, None)
        if len(self._staged_confirmations) >= 50:
            oldest = min(
                self._staged_confirmations.items(),
                key=lambda item: float(item[1].get("created_at") or 0.0),
            )[0]
            self._staged_confirmations.pop(oldest, None)

        self._staged_confirmations[(tenant_uid, card.confirmation_id)] = {
            "created_at": now,
            "card": card.model_dump(mode="json"),
            "staged_data": dict(staged_data or {}),
        }
        return card

    def _pop_staged_confirmation(
        self,
        tenant_uid: str,
        confirmation_id: str,
    ) -> dict[str, Any] | None:
        entry = self._staged_confirmations.pop((tenant_uid, confirmation_id), None)
        if entry is None:
            return None
        if time.time() - float(entry.get("created_at") or 0.0) > 900.0:
            return None
        return entry

    async def _execute_confirmed_mutation(
        self,
        *,
        tenant_uid: str,
        decision: Literal["yes", "no"],
        confirmation_id: str,
        fallback_card: dict[str, Any] | None,
        language: LanguageCode,
        pre_steps: list[TraceStep],
        detected_dialect: str,
        transcript: str | None,
    ) -> AtlasAssistResponse:
        """Execute or cancel a confirmed tenant-scoped Forest Watch mutation with APPROVED lock checks."""
        started = time.perf_counter()
        staged = self._pop_staged_confirmation(tenant_uid, confirmation_id)
        if decision == "yes" and staged is None:
            msg = {
                "en": "That confirmation request has expired. Please ask again.",
                "si": "එම තහවුරු කිරීම කල් ඉකුත් වී ඇත. කරුණාකර නැවත ඉල්ලන්න.",
                "ta": "அந்த உறுதிப்படுத்தல் காலாவதியாகிவிட்டது. தயவுசெய்து மீண்டும் கேளுங்கள்.",
            }[language]
            return AtlasAssistResponse(
                reply_text=sanitize_reply_text(msg),
                transcript=transcript,
                language=language,
                detected_language=detected_dialect,
                tool_trace=pre_steps,
            )

        card_data = staged.get("card") if staged else fallback_card
        staged_data = staged.get("staged_data") if staged else {}

        allowed_mutation_actions = {
            "create_group",
            "rename_group",
            "add_plot",
            "remove_plot",
            "delete_group",
            "reset_workspace",
            "import_plots_from_files",
        }
        action_type = str(card_data.get("action_type") or "") if isinstance(card_data, dict) else ""
        if not isinstance(card_data, dict) or action_type not in allowed_mutation_actions:
            msg = {
                "en": "That confirmation request is invalid or has expired. Please ask again.",
                "si": "එම තහවුරු කිරීම වලංගු නොවේ හෝ කල් ඉකුත් වී ඇත. කරුණාකර නැවත ඉල්ලන්න.",
                "ta": "அந்த உறுதிப்படுத்தல் செல்லுபடியாகாது அல்லது காலாவதியாகிவிட்டது. தயவுசெய்து மீண்டும் கேளுங்கள்.",
            }[language]
            return AtlasAssistResponse(
                reply_text=sanitize_reply_text(msg),
                transcript=transcript,
                language=language,
                detected_language=detected_dialect,
                tool_trace=pre_steps,
            )

        raw_payload = card_data.get("payload")
        payload = dict(raw_payload) if isinstance(raw_payload, dict) else {}
        raw_bid = card_data.get("batch_id") or payload.get("batch_id")
        batch_id = redact_pii_in_text(raw_bid.strip()) if isinstance(raw_bid, str) and raw_bid.strip() else None

        if decision == "no":
            raw_details = card_data.get("details")
            safe_details = (
                [redact_pii_in_text(str(d)) for d in raw_details[:10] if isinstance(d, (str, int, float))]
                if isinstance(raw_details, (list, tuple))
                else []
            )
            cancelled_card = AtlasConfirmationCard(
                confirmation_id=confirmation_id,
                action_type=action_type,  # type: ignore[arg-type]
                title=redact_pii_in_text(str(card_data.get("title") or "Action cancelled")),
                summary=redact_pii_in_text(str(card_data.get("summary") or "")),
                details=safe_details,
                destructive=bool(card_data.get("destructive")),
                status="cancelled",
                batch_id=batch_id,
                payload=redact_pii(payload),
            )
            msg = {
                "en": "Cancelled. No changes were saved.",
                "si": "අවලංගු කරන ලදී. කිසිදු වෙනසක් සුරැකුණේ නැත.",
                "ta": "ரத்து செய்யப்பட்டது. எந்த மாற்றமும் சேமிக்கப்படவில்லை.",
            }[language]
            return AtlasAssistResponse(
                reply_text=sanitize_reply_text(msg),
                transcript=transcript,
                language=language,
                detected_language=detected_dialect,
                confirmation_card=cancelled_card,
                tool_trace=pre_steps,
            )

        def _refuse(reason_en: str, reason_si: str, reason_ta: str) -> AtlasAssistResponse:
            msg = {"en": reason_en, "si": reason_si, "ta": reason_ta}[language]
            return AtlasAssistResponse(
                reply_text=sanitize_reply_text(msg),
                transcript=transcript,
                language=language,
                detected_language=detected_dialect,
                confirmation_card=AtlasConfirmationCard(
                    confirmation_id=confirmation_id,
                    action_type=action_type,  # type: ignore[arg-type]
                    title=str(card_data.get("title") or "Action refused"),
                    summary=msg,
                    details=list(card_data.get("details") or []),
                    destructive=bool(card_data.get("destructive")),
                    status="cancelled",
                    batch_id=batch_id,
                    payload=redact_pii(payload),
                ),
                tool_trace=pre_steps,
            )

        ui_actions: list[dict[str, Any]] = []
        matched_plots: list[dict[str, Any]] = []
        import_summary: AtlasImportSummary | None = None
        suggestions: list[str] = []
        reply_text = ""

        # Re-check tenant ownership and APPROVED immutability directly against repo
        if action_type in {"rename_group", "add_plot", "remove_plot", "delete_group"} or (
            action_type == "import_plots_from_files" and str(payload.get("target") or "current") == "current"
        ):
            if not isinstance(batch_id, str) or not batch_id.strip():
                return _refuse(
                    "No active group found for this action.",
                    "මෙම ක්‍රියාව සඳහා සක්‍රීය කණ්ඩායමක් හමු නොවීය.",
                    "இந்தச் செயலுக்கு செயலில் உள்ள குழு இல்லை.",
                )
            target_batch = self._repo.get_batch(tenant_uid, batch_id)
            if target_batch is None:
                raise BatchNotFoundError("Batch not found.")
            if target_batch.get("status") == "APPROVED":
                return _refuse(
                    "Refused: this group is APPROVED and locked, so it cannot be changed or deleted.",
                    "ප්‍රතික්ෂේප විය: මෙම කණ්ඩායම අනුමත කර අගුළු දමා ඇති බැවින් වෙනස් කළ නොහැක.",
                    "மறுக்கப்பட்டது: இந்தக் குழு அங்கீகரிக்கப்பட்டு பூட்டப்பட்டுள்ளது, மாற்ற முடியாது.",
                )
            if target_batch.get("status") == "PROCESSING":
                return _refuse(
                    "This group is still checking plots. Please wait a moment and try again.",
                    "මෙම කණ්ඩායම තවමත් පරීක්ෂා කරමින් පවතී. මොහොතක් රැඳී නැවත උත්සාහ කරන්න.",
                    "இந்தக் குழு இன்னும் சோதனையில் உள்ளது. சற்றுப் பொறுத்து மீண்டும் முயற்சிக்கவும்.",
                )

        if action_type == "create_group":
            label = redact_pii_in_text(" ".join(str(payload.get("name") or "").split())).strip()
            if not label:
                return _refuse(
                    "Group name cannot be blank.",
                    "කණ්ඩායම් නම හිස් විය නොහැක.",
                    "குழுவின் பெயர் காலியாக இருக்க முடியாது.",
                )
            created = self._repo.create_batch(
                tenant_uid,
                {
                    "rule_pack_id": self._settings.active_rule_pack,
                    "label": label[:140],
                    "is_sample": False,
                    "hs_code": "4001",
                    "net_mass_kg": 1000.0,
                    "commodity_content_ratio": 1.0,
                    "harvest_days": 365,
                    "supplementary_unit_code": None,
                    "supplementary_unit_value": None,
                    "status": "READY",
                    "completed_plots": 0,
                    "total_plots": 0,
                    "integrity_issues": [],
                    "kpis": compute_batch_kpis([]),
                },
            )
            ui_actions.append(
                {
                    "type": "SWITCH_GROUP",
                    "payload": {
                        "batch_id": created["batch_id"],
                        "label": created["label"],
                        "refresh_list": True,
                    },
                }
            )
            suggestions = ["Add a plot", "Upload CSV/GeoJSON", "Show all groups"]
            reply_text = {
                "en": f"Created group **{created['label']}** and switched to it.",
                "si": f"**{created['label']}** කණ්ඩායම සාදා එයට මාරු විය.",
                "ta": f"**{created['label']}** குழு உருவாக்கப்பட்டு அதற்கு மாற்றப்பட்டது.",
            }[language]

        elif action_type == "rename_group":
            new_name = redact_pii_in_text(" ".join(str(payload.get("name") or "").split())).strip()[:140]
            if not new_name:
                return _refuse(
                    "Group name cannot be blank.",
                    "කණ්ඩායම් නම හිස් විය නොහැක.",
                    "குழுவின் பெயர் காலியாக இருக்க முடியாது.",
                )
            self._repo.update_batch(tenant_uid, str(batch_id), {"label": new_name})
            ui_actions.append(
                {"type": "REFRESH_GROUP", "payload": {"batch_id": str(batch_id), "label": new_name}}
            )
            reply_text = {
                "en": f"Renamed this group to **{new_name}**.",
                "si": f"මෙම කණ්ඩායම **{new_name}** ලෙස නැවත නම් කරන ලදී.",
                "ta": f"இந்தக் குழுவின் பெயர் **{new_name}** என மாற்றப்பட்டது.",
            }[language]

        elif action_type == "add_plot":
            existing_plots = self._repo.list_plots(tenant_uid, str(batch_id))
            if len(existing_plots) >= 50:
                return _refuse(
                    "This group already has 50 plots, the Phase 1 maximum.",
                    "මෙම කණ්ඩායමේ දැනටමත් උපරිම ඉඩම් 50 ක් ඇත.",
                    "இந்தக் குழுவில் ஏற்கனவே அதிகபட்சம் 50 நிலங்கள் உள்ளன.",
                )
            feature = payload.get("feature")
            if not isinstance(feature, dict):
                return _refuse(
                    "Missing validated plot geometry.",
                    "වලංගු ඉඩම් මායිමක් හමු නොවීය.",
                    "செல்லுபடியாகும் நில எல்லை இல்லை.",
                )
            existing_ids = {str(p.get("plot_id") or "") for p in existing_plots if p.get("plot_id")}
            max_index = max((int(p.get("plot_index", -1)) for p in existing_plots), default=-1)
            specs = parse_feature_collection_plots(
                {"type": "FeatureCollection", "features": [feature]},
                max_plots=50,
                existing_plot_ids=existing_ids,
                index_offset=max(len(existing_plots), max_index + 1),
            )
            spec = specs[0]
            raw_spec_permit = str(spec.get("permit_code") or "").strip()
            decoded_spec_permit = None
            if raw_spec_permit:
                valid_spec_permit, decoded_spec_permit = validate_and_normalize_permit_code(
                    raw_spec_permit,
                    rule_pack=self._rule_pack,
                )
                if valid_spec_permit is None:
                    return _refuse(
                        "Cannot save plot: permit code does not match the 7-part RDD format "
                        "(YYYY/cycle/NP|RP/range/S|E/DISTRICT/serial).",
                        "ඉඩම සුරැකිය නොහැක: බලපත්‍ර අංකය වලංගු RDD ආකෘතියට නොගැලපේ.",
                        "நிலத்தைச் சேமிக்க முடியவில்லை: அனுமதி எண் 7-பகுதி RDD வடிவத்தில் இல்லை.",
                    )
                spec["permit_code"] = valid_spec_permit
            if self._gis_index is not None:
                hdx_confirm = self._gis_index.lookup_hdx_adm4(spec["geometry"])
                inferred_dist = None
                if not spec.get("deed_district") and spec.get("deed_gn"):
                    gn_hit = self._gis_index.find_gn_centroid(str(spec["deed_gn"]))
                    if gn_hit is not None:
                        inferred_dist = gn_hit.get("district")
                loc_confirm = check_gps_vs_deed_location_guard(
                    hdx_result=hdx_confirm,
                    deed_district=spec.get("deed_district"),
                    deed_gn=spec.get("deed_gn"),
                    decoded_permit=decoded_spec_permit,
                    inferred_deed_district=inferred_dist,
                )
                if loc_confirm.blocked:
                    return _refuse(
                        loc_confirm.message,
                        loc_confirm.message,
                        loc_confirm.message,
                    )
            req = PlotPipelineRequest(
                geometry=spec["geometry"],
                declared_area_ha=spec.get("declared_area_ha"),
                auto_repair_geometry=False,
                deed_arp=spec.get("deed_arp"),
                acres=spec.get("acres"),
                roods=spec.get("roods"),
                perches=spec.get("perches"),
                deed_district=spec.get("deed_district"),
                deed_gn=spec.get("deed_gn"),
                owner_name=spec.get("owner_name"),
                permit_code=spec.get("permit_code"),
                rdd_reference_id=spec.get("rdd_reference_id"),
                legality_tier=int(spec.get("legality_tier") or 2),  # type: ignore[arg-type]
                language="en",
                include_ai_explanation=False,
            )
            audit_res = await self._plot_pipeline.run_audit(req)
            record = _build_plot_record(spec, audit_res, self._rule_pack)
            self._repo.upsert_plot(tenant_uid, str(batch_id), str(spec["plot_id"]), record)
            all_plots = self._repo.list_plots(tenant_uid, str(batch_id))
            self._repo.update_batch(
                tenant_uid,
                str(batch_id),
                {
                    "status": "READY",
                    "completed_plots": len(all_plots),
                    "total_plots": len(all_plots),
                    "kpis": compute_batch_kpis(all_plots),
                    "integrity_issues": detect_batch_integrity_issues(all_plots),
                },
            )
            snap = _summarize_plot_for_response(record)
            matched_plots = [snap]
            ui_actions.extend(
                [
                    {"type": "REFRESH_GROUP", "payload": {"batch_id": str(batch_id)}},
                    {
                        "type": "OPEN_PLOT",
                        "payload": {"plot_id": record["plot_id"], "plot_ref": record["plot_ref"]},
                    },
                ]
            )
            suggestions = ["Add another plot", f"Open {record['plot_ref']}", "Show all plots"]
            reply_text = {
                "en": (
                    f"Added **{record['plot_ref']}** ({record['area_ha']:.2f} ha, {record['verdict']}): "
                    f"{record['ui_label']}. Would you like to add another plot?"
                ),
                "si": (
                    f"**{record['plot_ref']}** ({record['area_ha']:.2f} ha, {record['verdict']}) එක් කරන ලදී. "
                    "තවත් ඉඩමක් එක් කිරීමට අවශ්‍යද?"
                ),
                "ta": (
                    f"**{record['plot_ref']}** ({record['area_ha']:.2f} ha, {record['verdict']}) சேர்க்கப்பட்டது. "
                    "மற்றொரு நிலத்தைச் சேர்க்க வேண்டுமா?"
                ),
            }[language]

        elif action_type == "remove_plot":
            plot_id = str(payload.get("plot_id") or "")
            plot = self._repo.get_plot(tenant_uid, str(batch_id), plot_id)
            if plot is None:
                return _refuse(
                    "Plot not found in this group.",
                    "මෙම කණ්ඩායමේ එම ඉඩම හමු නොවීය.",
                    "இந்தக் குழுவில் அந்த நிலம் காணப்படவில்லை.",
                )
            updated_plot = dict(plot)
            updated_plot["removed_from_shipment"] = True
            updated_plot["officer_override"] = "REMOVED"
            reason = redact_pii_in_text(str(payload.get("reason") or "Removed via assistant"))
            updated_plot["officer_note"] = reason[:500]
            self._repo.upsert_plot(tenant_uid, str(batch_id), plot_id, updated_plot)
            all_plots = self._repo.list_plots(tenant_uid, str(batch_id))
            self._repo.update_batch(
                tenant_uid,
                str(batch_id),
                {
                    "kpis": compute_batch_kpis(all_plots),
                    "integrity_issues": detect_batch_integrity_issues(all_plots),
                },
            )
            ui_actions.append({"type": "REFRESH_GROUP", "payload": {"batch_id": str(batch_id)}})
            pref = str(updated_plot.get("plot_ref") or plot_id)
            suggestions = ["Show remaining plots", "Check yield headroom"]
            reply_text = {
                "en": f"Removed **{pref}** from this shipment.",
                "si": f"**{pref}** මෙම නැව්ගත කිරීමෙන් ඉවත් කරන ලදී.",
                "ta": f"**{pref}** இந்த ஏற்றுமதியிலிருந்து நீக்கப்பட்டது.",
            }[language]

        elif action_type == "delete_group":
            label = str(payload.get("group_label") or "draft group")
            self._repo.delete_batch(tenant_uid, str(batch_id))
            ui_actions.append({"type": "GROUP_DELETED", "payload": {"batch_id": str(batch_id)}})
            reply_text = {
                "en": f"Deleted draft group **{label}**.",
                "si": f"**{label}** කෙටුම්පත් කණ්ඩායම මකා දමන ලදී.",
                "ta": f"**{label}** வரைவு குழு நீக்கப்பட்டது.",
            }[language]

        elif action_type == "reset_workspace":
            res = self._repo.reset_workspace_drafts(tenant_uid)
            ui_actions.append({"type": "WORKSPACE_RESET", "payload": res})
            deleted_c = int(res.get("deleted_draft_batches", 0))
            preserved_c = int(res.get("preserved_approved_batches", 0))
            reply_text = {
                "en": f"Cleared {deleted_c} draft group(s). {preserved_c} approved group(s) stay locked.",
                "si": f"කෙටුම්පත් කණ්ඩායම් {deleted_c} ක් මකා දැමීය. අනුමත කණ්ඩායම් {preserved_c} ක් සුරැකී පවතී.",
                "ta": f"{deleted_c} வரைவு குழு(க்கள்) அழிக்கப்பட்டன. {preserved_c} அங்கீகரிக்கப்பட்ட குழு(க்கள்) பாதுகாப்பாக உள்ளன.",
            }[language]

        elif action_type == "import_plots_from_files":
            plots_geojson = staged_data.get("plots_geojson")
            if not isinstance(plots_geojson, dict) or not plots_geojson.get("features"):
                return _refuse(
                    "No valid plots were staged for import. Please attach the file again.",
                    "ආයාත කිරීමට වලංගු ඉඩම් හමු නොවීය. කරුණාකර ගොනුව නැවත අමුණන්න.",
                    "இறக்குமதி செய்ய செல்லுபடியாகும் நிலங்கள் இல்லை. கோப்பை மீண்டும் இணைக்கவும்.",
                )
            target_mode = str(payload.get("target") or "current")
            rejected_count = int(payload.get("rejected_count") or 0)
            target_bid = str(batch_id or "")

            if target_mode == "new":
                raw_grp = " ".join(str(payload.get("group_name") or "Imported Group").split())
                grp_name = redact_pii_in_text(raw_grp)[:140]
                created = self._repo.create_batch(
                    tenant_uid,
                    {
                        "rule_pack_id": self._settings.active_rule_pack,
                        "label": grp_name or "Imported Group",
                        "is_sample": False,
                        "hs_code": "4001",
                        "net_mass_kg": 1000.0,
                        "commodity_content_ratio": 1.0,
                        "harvest_days": 365,
                        "status": "READY",
                        "completed_plots": 0,
                        "total_plots": 0,
                        "integrity_issues": [],
                        "kpis": compute_batch_kpis([]),
                    },
                )
                target_bid = str(created["batch_id"])
                target_label = str(created["label"])
                existing_plots = []
            else:
                target_batch = self._repo.get_batch(tenant_uid, target_bid)
                if target_batch is None:
                    raise BatchNotFoundError("Batch not found.")
                target_label = str(target_batch.get("label") or "Current group")
                existing_plots = self._repo.list_plots(tenant_uid, target_bid)

            existing_ids = {str(p.get("plot_id") or "") for p in existing_plots if p.get("plot_id")}
            max_index = max((int(p.get("plot_index", -1)) for p in existing_plots), default=-1)
            specs = parse_feature_collection_plots(
                plots_geojson,
                max_plots=50,
                existing_plot_ids=existing_ids,
                index_offset=max(len(existing_plots), max_index + 1),
            )
            if len(existing_plots) + len(specs) > 50:
                return _refuse(
                    "Adding these plots would exceed the 50-plot limit per group. Import into a new group instead.",
                    "මෙම ඉඩම් එක් කිරීමෙන් කණ්ඩායමකට ඉඩම් 50 සීමාව ඉක්මවයි. නව කණ්ඩායමකට ආයාත කරන්න.",
                    "இந்த நிலங்களைச் சேர்த்தால் ஒரு குழுவிற்கு 50 நிலங்கள் என்ற வரம்பு மீறப்படும். புதிய குழுவில் சேர்க்கவும்.",
                )

            sem = asyncio.Semaphore(max(1, min(5, int(self._settings.gee_max_concurrency))))

            async def _audit_one(spec: dict[str, Any]) -> dict[str, Any]:
                async with sem:
                    try:
                        req = PlotPipelineRequest(
                            geometry=spec["geometry"],
                            declared_area_ha=spec.get("declared_area_ha"),
                            auto_repair_geometry=False,
                            deed_arp=spec.get("deed_arp"),
                            acres=spec.get("acres"),
                            roods=spec.get("roods"),
                            perches=spec.get("perches"),
                            deed_district=spec.get("deed_district"),
                            deed_gn=spec.get("deed_gn"),
                            owner_name=spec.get("owner_name"),
                            permit_code=spec.get("permit_code"),
                            rdd_reference_id=spec.get("rdd_reference_id"),
                            legality_tier=int(spec.get("legality_tier") or 2),  # type: ignore[arg-type]
                            language="en",
                            include_ai_explanation=False,
                        )
                        res = await self._plot_pipeline.run_audit(req)
                        rec = _build_plot_record(spec, res, self._rule_pack)
                    except Exception as exc:
                        rec = _build_error_plot_record(spec, f"Plot check error: {type(exc).__name__}")
                    self._repo.upsert_plot(tenant_uid, target_bid, str(spec["plot_id"]), rec)
                    return rec

            imported_records = list(await asyncio.gather(*[_audit_one(s) for s in specs]))
            all_plots = self._repo.list_plots(tenant_uid, target_bid)
            self._repo.update_batch(
                tenant_uid,
                target_bid,
                {
                    "status": "READY",
                    "completed_plots": len(all_plots),
                    "total_plots": len(all_plots),
                    "kpis": compute_batch_kpis(all_plots),
                    "integrity_issues": detect_batch_integrity_issues(all_plots),
                    "completed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                },
            )
            green_c = sum(1 for p in imported_records if effective_plot_verdict(p) == "GREEN")
            amber_c = sum(1 for p in imported_records if effective_plot_verdict(p) == "AMBER")
            red_c = sum(1 for p in imported_records if effective_plot_verdict(p) == "RED")
            matched_plots = [_summarize_plot_for_response(p) for p in imported_records[:10]]
            import_summary = AtlasImportSummary(
                batch_id=target_bid,
                group_name=target_label,
                imported_count=len(imported_records),
                rejected_count=rejected_count,
                green_count=green_c,
                amber_count=amber_c,
                red_count=red_c,
                plots=matched_plots,
            )
            ui_actions.extend(
                [
                    {
                        "type": "SWITCH_GROUP",
                        "payload": {"batch_id": target_bid, "label": target_label, "refresh_list": True},
                    },
                    {"type": "SWITCH_VIEW", "payload": {"view": "map"}},
                ]
            )
            suggestions = ["Filter flagged plots", "Check yield headroom", "Run forest sweep"]
            reply_text = {
                "en": (
                    f"Imported **{len(imported_records)}** plot(s) into **{target_label}** "
                    f"({green_c} Ready, {amber_c} Review, {red_c} Not ready"
                    + (f", {rejected_count} rejected" if rejected_count else "")
                    + ")."
                ),
                "si": (
                    f"**{target_label}** වෙත ඉඩම් **{len(imported_records)}** ක් ආයාත කරන ලදී "
                    f"({green_c} සූදානම්, {amber_c} සමාලෝචනය, {red_c} සූදානම් නැත)."
                ),
                "ta": (
                    f"**{target_label}** குழுவில் **{len(imported_records)}** நிலங்கள் இறக்குமதி செய்யப்பட்டன "
                    f"({green_c} தயார், {amber_c} மதிப்பாய்வு, {red_c} தயாரில்லை)."
                ),
            }[language]

        confirmed_card = AtlasConfirmationCard(
            confirmation_id=confirmation_id,
            action_type=action_type,  # type: ignore[arg-type]
            title=str(card_data.get("title") or "Confirmed"),
            summary=str(card_data.get("summary") or ""),
            details=list(card_data.get("details") or []),
            destructive=bool(card_data.get("destructive")),
            status="confirmed",
            batch_id=str(batch_id) if batch_id else None,
            payload=redact_pii(payload),
        )
        step = TraceStep(
            step_id=f"ATLAS_CONFIRMED_{action_type.upper()}",
            level=2,
            agent="atlas_action_agent",
            tool=action_type,
            status="ok",
            title="Execute Confirmed Action",
            summary=redact_pii_in_text(reply_text),
            latency_ms=_elapsed_ms(started),
            details={"confirmation_id": confirmation_id},
        )
        safe_actions = [AtlasUiAction(**item) for item in sanitize_ui_actions(ui_actions)]
        return AtlasAssistResponse(
            reply_text=sanitize_reply_text(reply_text),
            transcript=transcript,
            language=language,
            detected_language=detected_dialect,
            suggestions=[s for s in (sanitize_reply_text(x) for x in suggestions[:3]) if s],
            ui_actions=safe_actions,
            tools_called=[action_type],
            tool_trace=pre_steps + [step],
            matched_plots=redact_pii(matched_plots),
            confirmation_card=confirmed_card,
            import_summary=import_summary,
        )

    def _build_adk_tools(self) -> dict[str, FunctionTool]:
        """Register the exact 8 allowed tools as Google ADK FunctionTools."""

        def parse_attached_document(language: str = "en", legality_tier_hint: int | None = None) -> dict[str, Any]:
            """Parse an attached deed, permit, or voice note strictly in RAM with PII masking."""
            return {"tool": "parse_attached_document", "language": language, "legality_tier_hint": legality_tier_hint}

        def fill_plot_form(fields: dict[str, Any], badge_text: str = "") -> dict[str, Any]:
            """Populate safe non-GPS Tab 1 plot form fields and compute deterministic A-R-P extent."""
            return {"tool": "fill_plot_form", "fields": fields, "badge_text": badge_text}

        def center_map_on_gn(query: str, district: str | None = None) -> dict[str, Any]:
            """Center the interactive map on a Sri Lankan GN division centroid without inventing GPS."""
            return {"tool": "center_map_on_gn", "query": query, "district": district}

        def run_plot_audit(language: str = "en") -> dict[str, Any]:
            """Run the deterministic 3-level plot audit pipeline on existing user-supplied map geometry."""
            return {"tool": "run_plot_audit", "language": language}

        def run_watchdog_sweep(batch_id: str | None = None) -> dict[str, Any]:
            """Run the Rainforest Watchdog Sweep over the authenticated tenant's workspace batches."""
            return {"tool": "run_watchdog_sweep", "batch_id": batch_id}

        def filter_workspace_view(
            filter_mode: str = "ALL",
            max_distance_km: float | None = None,
            reserve_name: str | None = None,
            search_query: str | None = None,
        ) -> dict[str, Any]:
            """Filter and inspect plots in the authenticated tenant's Supply & Forest Watch view."""
            return {
                "tool": "filter_workspace_view",
                "filter_mode": filter_mode,
                "max_distance_km": max_distance_km,
                "reserve_name": reserve_name,
                "search_query": search_query,
            }

        def generate_fix_card(rule_id: str, language: str = "en", legality_tier: int = 1) -> dict[str, Any]:
            """Generate deterministic trilingual Fix Card and Form RC123 checklist."""
            return {
                "tool": "generate_fix_card",
                "rule_id": rule_id,
                "language": language,
                "legality_tier": legality_tier,
            }

        def search_eudr_knowledge_base(query: str, limit: int = 3) -> list[dict[str, Any]]:
            """Search the read-only EUDR SQLite FTS5 knowledge base for verbatim page and Article citations."""
            try:
                return [c.model_dump(mode="json") for c in self._kb_store.search(query=query, limit=limit)]
            except FileNotFoundError:
                return []

        funcs = (
            parse_attached_document,
            fill_plot_form,
            center_map_on_gn,
            run_plot_audit,
            run_watchdog_sweep,
            filter_workspace_view,
            generate_fix_card,
            search_eudr_knowledge_base,
        )
        return {fn.__name__: FunctionTool(func=fn) for fn in funcs}

    async def _tool_parse_attached_document(self, run_ctx: _AtlasRunContext) -> None:
        started = time.perf_counter()
        raw_bytes = run_ctx.attachment_bytes
        raw_mime = run_ctx.attachment_mime
        if not raw_bytes or not raw_mime:
            return
        tier_hint = run_ctx.screen_context.get("legality_tier")
        parsed_hint: Literal[1, 2, 3] | None = tier_hint if tier_hint in (1, 2, 3) else None
        try:
            intake = await self._ai_gateway.extract_document_fields(
                raw_bytes,
                raw_mime,
                language=run_ctx.language,
                legality_tier_hint=parsed_hint,
            )
        finally:
            run_ctx.attachment_bytes = None
            run_ctx.attachment_mime = None
            del raw_bytes

        gn_val = intake.fields["gn_division"].value if "gn_division" in intake.fields else None
        dist_val = intake.fields["district"].value if "district" in intake.fields else None
        if gn_val and self._gis_index is not None:
            centroid = self._gis_index.find_gn_centroid(str(gn_val), str(dist_val or "") or None)
            if centroid is not None:
                intake = intake.model_copy(update={"gn_centroid": centroid})

        run_ctx.intake = intake
        if intake.degraded:
            run_ctx.degraded = True
        run_ctx.tool_results["parse_attached_document"] = {
            "degraded": intake.degraded,
            "legality_tier": intake.legality_tier,
            "detected_language": intake.detected_language,
            "low_confidence_fields": list(intake.low_confidence_fields),
        }
        _record_step(
            run_ctx,
            step_id="ATLAS_PARSE_DOCUMENT",
            tool="parse_attached_document",
            status="degraded" if intake.degraded else ("warning" if intake.low_confidence_fields else "ok"),
            title="RAM-Only Document / Voice Intake",
            summary=(
                intake.degraded_reason
                or f"Extracted fields in RAM (tier {intake.legality_tier}, language={intake.detected_language})."
            ),
            started=started,
            details={"legality_tier": intake.legality_tier},
        )

    def _tool_fill_plot_form(self, run_ctx: _AtlasRunContext, hints: dict[str, Any]) -> None:
        started = time.perf_counter()
        badge_text = f"Filled by {self._settings.assistant_name}. Please check."
        fields: dict[str, Any] = {}
        low_conf: list[str] = []

        if run_ctx.intake is not None:
            for key, item in run_ctx.intake.fields.items():
                if item.value is not None:
                    fields[key] = item.value
                if item.needs_review and item.value is not None:
                    low_conf.append(key)
            fields["legality_tier"] = run_ctx.intake.legality_tier
            badge_text = run_ctx.intake.badge_text

        for k, v in hints.items():
            if v is not None and k not in fields:
                fields[k] = v

        # Deterministic A-R-P hectare conversion if extent provided
        deed_ha: float | None = None
        if any(k in fields for k in ("acres", "roods", "perches")):
            try:
                deed_ha = convert_arp_to_ha(
                    acres=float(fields.get("acres") or 0.0),
                    roods=float(fields.get("roods") or 0.0),
                    perches=float(fields.get("perches") or 0.0),
                    rule_pack=self._rule_pack,
                )
                fields["deed_area_ha"] = deed_ha
            except ValueError:
                pass

        if not fields:
            return

        run_ctx.raw_actions.append(
            {
                "type": "FILL_FORM",
                "payload": {
                    "fields": fields,
                    "low_confidence_fields": low_conf,
                    "badge_text": badge_text,
                },
            }
        )
        run_ctx.tool_results["fill_plot_form"] = {
            "filled_keys": sorted(fields.keys()),
            "deed_area_ha": deed_ha,
            "badge_text": badge_text,
        }
        _record_step(
            run_ctx,
            step_id="ATLAS_FILL_FORM",
            tool="fill_plot_form",
            status="ok",
            title="Pre-Fill Plot Form Fields",
            summary=f"Prepared {len(fields)} non-GPS form field(s) tagged '{badge_text}'.",
            started=started,
            details={"filled_keys": sorted(fields.keys())},
        )

    def _tool_center_map_on_gn(
        self,
        run_ctx: _AtlasRunContext,
        query: str,
        district: str | None = None,
    ) -> None:
        started = time.perf_counter()
        if self._gis_index is None:
            run_ctx.tool_results["center_map_on_gn"] = {"found": False, "reason": "GIS index unavailable"}
            _record_step(
                run_ctx,
                step_id="ATLAS_CENTER_MAP",
                tool="center_map_on_gn",
                status="degraded",
                title="Village / GN Map Centering",
                summary="Local HDX ADM4 index is unavailable.",
                started=started,
            )
            return

        centroid = self._gis_index.find_gn_centroid(query, district=district)
        if centroid is None:
            hits = self._gis_index.search_gn_divisions(query, district=district, limit=1)
            centroid = hits[0] if hits else None

        if centroid is None:
            run_ctx.tool_results["center_map_on_gn"] = {"found": False, "query": query}
            _record_step(
                run_ctx,
                step_id="ATLAS_CENTER_MAP",
                tool="center_map_on_gn",
                status="warning",
                title="Village / GN Map Centering",
                summary=f"No matching GN division found for '{query}'.",
                started=started,
            )
            return

        payload = {
            "gn_division": centroid["gn_division"],
            "ds_division": centroid["ds_division"],
            "district": centroid["district"],
            "center_lat": centroid["center_lat"],
            "center_lon": centroid["center_lon"],
            "zoom": 14,
            "is_exact_plot_gps": False,
        }
        run_ctx.raw_actions.append({"type": "CENTER_MAP", "payload": payload})
        run_ctx.tool_results["center_map_on_gn"] = {"found": True, **payload}
        _record_step(
            run_ctx,
            step_id="ATLAS_CENTER_MAP",
            tool="center_map_on_gn",
            status="ok",
            title="Center Map on GN Centroid",
            summary=(
                f"Centered near {centroid['gn_division']} GN ({centroid['district']}); "
                "plot GPS remains user-supplied."
            ),
            started=started,
            details={"gn_division": centroid["gn_division"], "district": centroid["district"]},
        )

    async def _tool_run_plot_audit(self, run_ctx: _AtlasRunContext) -> None:
        started = time.perf_counter()
        ctx = run_ctx.screen_context
        geom = ctx.get("geometry")
        if not isinstance(geom, dict) or not geom.get("type"):
            run_ctx.tool_results["run_plot_audit"] = {"missing_geometry": True}
            _record_step(
                run_ctx,
                step_id="ATLAS_RUN_AUDIT",
                tool="run_plot_audit",
                status="warning",
                title="Deterministic Plot Audit",
                summary="Cannot run audit without user-captured GPS pin or drawn polygon.",
                started=started,
            )
            return

        tier_val = ctx.get("legality_tier")
        legality_tier: Literal[1, 2, 3] = tier_val if tier_val in (1, 2, 3) else 1
        try:
            req = PlotPipelineRequest(
                geometry=geom,
                declared_area_ha=ctx.get("declared_area_ha"),
                deed_arp=ctx.get("deed_arp"),
                acres=ctx.get("acres"),
                roods=ctx.get("roods"),
                perches=ctx.get("perches"),
                deed_district=ctx.get("deed_district") or ctx.get("district"),
                deed_gn=ctx.get("deed_gn") or ctx.get("gn_division"),
                owner_name=ctx.get("owner_name"),
                permit_code=ctx.get("permit_code"),
                rdd_reference_id=ctx.get("rdd_reference_id"),
                legality_tier=legality_tier,
                language=run_ctx.language,
                include_ai_explanation=False,
            )
        except ValidationError:
            run_ctx.tool_results["run_plot_audit"] = {"validation_error": True}
            _record_step(
                run_ctx,
                step_id="ATLAS_RUN_AUDIT",
                tool="run_plot_audit",
                status="warning",
                title="Deterministic Plot Audit",
                summary="Invalid plot fields in screen context. Please check numeric inputs and geometry.",
                started=started,
            )
            return
        result = await self._plot_pipeline.run_audit(req)
        run_ctx.audit_result = result
        run_ctx.fix_card = result.fix_card
        run_ctx.rc123_checklist = result.rc123_checklist
        for cit in result.citations:
            c_dict = cit.model_dump(mode="json")
            if c_dict not in run_ctx.citations:
                run_ctx.citations.append(c_dict)

        run_ctx.raw_actions.append(
            {
                "type": "RUN_AUDIT",
                "payload": {
                    "verdict": result.verdict.verdict,
                    "rule_id": result.verdict.rule_id,
                    "ui_label": result.verdict.ui_label,
                },
            }
        )
        run_ctx.tool_results["run_plot_audit"] = {
            "verdict": result.verdict.verdict,
            "rule_id": result.verdict.rule_id,
            "ui_label": result.verdict.ui_label,
        }
        audit_status: Literal["ok", "warning", "blocked"] = (
            "ok"
            if result.verdict.verdict == "GREEN"
            else ("warning" if result.verdict.verdict == "AMBER" else "blocked")
        )
        _record_step(
            run_ctx,
            step_id="ATLAS_RUN_AUDIT",
            tool="run_plot_audit",
            status=audit_status,
            title="Deterministic Plot Audit",
            summary=f"Verdict locked at {result.verdict.verdict} ({result.verdict.rule_id}).",
            started=started,
            details={"verdict": result.verdict.verdict, "rule_id": result.verdict.rule_id},
        )

    def _tool_run_watchdog_sweep(self, run_ctx: _AtlasRunContext, batch_id: str | None = None) -> None:
        started = time.perf_counter()
        if not run_ctx.tenant_uid:
            raise PermissionError("Authenticated workspace required for watchdog sweep.")

        pairs: list[tuple[dict[str, Any], list[dict[str, Any]]]] = []
        if batch_id:
            batch = self._repo.get_batch(run_ctx.tenant_uid, batch_id)
            if batch is None:
                raise BatchNotFoundError("Batch not found.")
            pairs.append((batch, self._repo.list_plots(run_ctx.tenant_uid, batch_id)))
        else:
            batches = self._repo.list_batches(run_ctx.tenant_uid, limit=25, offset=0)
            for batch in batches:
                bid = str(batch.get("batch_id") or "")
                if bid:
                    pairs.append((batch, self._repo.list_plots(run_ctx.tenant_uid, bid)))

        sweep = build_watchdog_sweep(pairs)
        run_ctx.watchdog_result = sweep
        run_ctx.raw_actions.append(
            {
                "type": "RUN_WATCHDOG",
                "payload": {
                    "total_alerts": sweep.get("total_alerts", 0),
                    "red_alerts": sweep.get("red_alerts", 0),
                    "amber_alerts": sweep.get("amber_alerts", 0),
                },
            }
        )
        run_ctx.tool_results["run_watchdog_sweep"] = {
            "total_alerts": sweep.get("total_alerts", 0),
            "red_alerts": sweep.get("red_alerts", 0),
            "amber_alerts": sweep.get("amber_alerts", 0),
        }
        _record_step(
            run_ctx,
            step_id="ATLAS_WATCHDOG_SWEEP",
            tool="run_watchdog_sweep",
            status="warning" if sweep.get("total_alerts", 0) > 0 else "ok",
            title="Rainforest Watchdog Sweep",
            summary=(
                f"Swept {len(pairs)} batch(es): {sweep.get('total_alerts', 0)} alert(s) "
                f"({sweep.get('red_alerts', 0)} RED, {sweep.get('amber_alerts', 0)} AMBER)."
            ),
            started=started,
            details=run_ctx.tool_results["run_watchdog_sweep"],
        )

    def _tool_filter_workspace_view(
        self,
        run_ctx: _AtlasRunContext,
        *,
        batch_id: str | None = None,
        filter_mode: str = "ALL",
        max_distance_km: float | None = None,
        reserve_name: str | None = None,
        plot_id: str | None = None,
        plot_ref: str | None = None,
    ) -> None:
        started = time.perf_counter()
        if not run_ctx.tenant_uid:
            raise PermissionError("Authenticated workspace required to filter workspace plots.")

        target_batch: dict[str, Any] | None = None
        if batch_id:
            target_batch = self._repo.get_batch(run_ctx.tenant_uid, batch_id)
            if target_batch is None:
                raise BatchNotFoundError("Batch not found.")
        else:
            batches = self._repo.list_batches(run_ctx.tenant_uid, limit=1, offset=0)
            target_batch = batches[0] if batches else None

        if target_batch is None:
            run_ctx.tool_results["filter_workspace_view"] = {
                "matched_count": 0,
                "filter_mode": filter_mode,
                "summary": (
                    "No supplier batches are loaded in this workspace yet. "
                    "Upload GeoJSON/CSV plots or choose a sample batch."
                ),
            }
            _record_step(
                run_ctx,
                step_id="ATLAS_FILTER_WORKSPACE",
                tool="filter_workspace_view",
                status="ok",
                title="Filter Supply Watch View",
                summary="Workspace has no saved batches yet.",
                started=started,
            )
            return

        bid = str(target_batch.get("batch_id") or "")
        all_plots = self._repo.list_plots(run_ctx.tenant_uid, bid)
        active = [p for p in all_plots if not p.get("removed_from_shipment")]

        matched: list[dict[str, Any]] = []
        for plot in active:
            if plot_id and str(plot.get("plot_id")) != plot_id:
                continue
            if plot_ref and str(plot.get("plot_ref") or "").lower() != plot_ref.lower():
                continue

            eff = effective_plot_verdict(plot)
            if filter_mode in {"GREEN", "AMBER", "RED"} and eff != filter_mode:
                continue
            if filter_mode == "FLAGGED" and eff == "GREEN":
                continue
            if filter_mode == "BUFFER_3KM":
                dist = plot.get("nearest_reserve_km")
                if not plot.get("wdpa_overlap") and (dist is None or float(dist) > 3.0):
                    continue
            if max_distance_km is not None:
                dist = plot.get("nearest_reserve_km")
                if not plot.get("wdpa_overlap") and (dist is None or float(dist) > max_distance_km):
                    continue
            if reserve_name:
                res = str(plot.get("nearest_reserve_name") or "").lower()
                if reserve_name.lower() not in res:
                    continue
            matched.append(plot)

        summaries = [_summarize_plot_for_response(p) for p in matched]
        run_ctx.matched_plots = summaries

        ui_filter = filter_mode if filter_mode in {"ALL", "GREEN", "AMBER", "RED", "BUFFER_3KM"} else "ALL"
        run_ctx.raw_actions.append(
            {
                "type": "FILTER_VIEW",
                "payload": {
                    "plot_filter": ui_filter,
                    "batch_id": bid,
                    "matched_count": len(summaries),
                    "plot_ids": [s.get("plot_id") for s in summaries],
                },
            }
        )

        if plot_id or plot_ref:
            if summaries:
                p = summaries[0]
                summary_txt = (
                    f"{p['plot_ref']} ({p.get('admin_unit')}, {p.get('district')}) has verdict "
                    f"{p['verdict']} under rule {p.get('verdict_rule_id')}: {p.get('explanation') or p.get('ui_label')}"
                )
            else:
                summary_txt = f"Could not find plot {plot_ref or plot_id} in the active batch."
        elif filter_mode == "BUFFER_3KM" or max_distance_km is not None:
            km_label = f"{max_distance_km:.1f}" if max_distance_km is not None else "3.0"
            reserve_label = reserve_name or "protected reserves"
            summary_txt = (
                f"Filtered Forest map to {len(summaries)} plot(s) within {km_label} km of {reserve_label}."
                if summaries
                else f"Zero plots in this batch sit within {km_label} km of {reserve_label}."
            )
        elif filter_mode == "FLAGGED":
            batch_label = target_batch.get("label") or bid
            summary_txt = (
                f"Found {len(summaries)} flagged plot(s) requiring review or removal in batch {batch_label}."
                if summaries
                else "All active plots in this batch pass deterministic EUDR and WDPA checks."
            )
        else:
            summary_txt = f"Showing {len(summaries)} matching plot(s) in {target_batch.get('label') or bid}."

        run_ctx.tool_results["filter_workspace_view"] = {
            "batch_id": bid,
            "filter_mode": ui_filter,
            "matched_count": len(summaries),
            "matched_refs": [s.get("plot_ref") for s in summaries[:10]],
            "summary": summary_txt,
        }
        _record_step(
            run_ctx,
            step_id="ATLAS_FILTER_WORKSPACE",
            tool="filter_workspace_view",
            status="ok",
            title="Filter Supply Watch View",
            summary=summary_txt,
            started=started,
            details={"matched_count": len(summaries), "filter_mode": ui_filter},
        )

    def _tool_generate_fix_card(
        self,
        run_ctx: _AtlasRunContext,
        *,
        rule_id: str,
        legality_tier: Literal[1, 2, 3],
        nearest_reserve_name: str | None = None,
    ) -> None:
        started = time.perf_counter()
        verdict_val: Literal["GREEN", "AMBER", "RED"] = "AMBER"
        if rule_id in {
            "CASE_1_WDPA_OVERLAP",
            "CASE_2_2020_FOREST_CLEARED",
            "CASE_3_UNVERIFIED_POST_2020_LOSS",
            "CASE_5_POST_2020_NP_ON_FOREST",
        }:
            verdict_val = "RED"
        elif rule_id in {"CASE_6_POST_2020_NP_NON_FOREST", "CASE_7_PRE_CUTOFF_CLEAN"}:
            verdict_val = "GREEN"

        dummy_verdict = VerdictResult(
            verdict=verdict_val,
            rule_id=rule_id,
            ui_label="Compliance remediation",
            reasons=(),
            rule_pack_id=self._settings.active_rule_pack,
        )
        fix_card = build_fix_card(
            verdict_result=dummy_verdict,
            language=run_ctx.language,
            legality_tier=legality_tier,
            nearest_reserve_name=nearest_reserve_name,
            app_name=self._settings.app_name,
        )
        run_ctx.fix_card = fix_card

        rc123: RC123Checklist | None = None
        if legality_tier == 3:
            ctx = run_ctx.screen_context
            intake_fields = run_ctx.intake.fields if run_ctx.intake else {}
            owner_field = intake_fields.get("owner_name")
            dist_field = intake_fields.get("district")
            gn_field = intake_fields.get("gn_division")
            owner = ctx.get("owner_name") or (owner_field.value if owner_field else None)
            dist = ctx.get("deed_district") or ctx.get("district") or (dist_field.value if dist_field else None)
            gn = ctx.get("deed_gn") or ctx.get("gn_division") or (gn_field.value if gn_field else None)
            rc123 = build_rc123_checklist(
                language=run_ctx.language,
                owner_name=str(owner) if owner else None,
                district=str(dist) if dist else None,
                gn_division=str(gn) if gn else None,
                area_ha=ctx.get("declared_area_ha"),
                area_arp=ctx.get("deed_arp"),
                permit_code=ctx.get("permit_code"),
                app_name=self._settings.app_name,
            )
            run_ctx.rc123_checklist = rc123

        run_ctx.raw_actions.append(
            {
                "type": "SHOW_FIX_CARD",
                "payload": {
                    "rule_id": rule_id,
                    "legality_tier": legality_tier,
                    "has_rc123": rc123 is not None,
                    "language": run_ctx.language,
                },
            }
        )
        run_ctx.tool_results["generate_fix_card"] = {
            "rule_id": rule_id,
            "headline": fix_card.headline,
            "has_rc123": rc123 is not None,
        }
        _record_step(
            run_ctx,
            step_id="ATLAS_FIX_CARD",
            tool="generate_fix_card",
            status="ok",
            title="Generate Trilingual Fix Card",
            summary=(
                f"Generated {run_ctx.language.upper()} Fix Card and Form RC123 checklist."
                if rc123 is not None
                else f"Generated {run_ctx.language.upper()} Fix Card for {rule_id}."
            ),
            started=started,
            details={"rule_id": rule_id, "has_rc123": rc123 is not None},
        )

    def _tool_search_eudr_knowledge_base(self, run_ctx: _AtlasRunContext, query: str) -> None:
        started = time.perf_counter()
        citations: list[dict[str, Any]] = []
        try:
            hits = self._kb_store.search(query=query, limit=3)
            citations = [c.model_dump(mode="json") for c in hits]
        except FileNotFoundError:
            citations = []

        for cit in citations:
            if cit not in run_ctx.citations:
                run_ctx.citations.append(cit)

        run_ctx.tool_results["search_eudr_knowledge_base"] = {
            "query": query,
            "count": len(citations),
            "refs": [c.get("section_ref") for c in citations],
        }
        _record_step(
            run_ctx,
            step_id="ATLAS_KB_SEARCH",
            tool="search_eudr_knowledge_base",
            status="ok" if citations else "degraded",
            title="Search EUDR Knowledge Base",
            summary=(
                f"Found {len(citations)} verbatim citation(s): "
                + ", ".join(str(c.get("section_ref")) for c in citations)
                if citations
                else "No matching knowledge base entries retrieved."
            ),
            started=started,
            details={"query": query, "count": len(citations)},
        )

    async def _execute_tools_for_context(self, run_ctx: _AtlasRunContext) -> list[str]:
        msg = run_ctx.message
        lower = msg.lower()
        hints = extract_deterministic_form_hints(msg)

        # 1. Attachment intake (image or PDF document strictly in RAM; audio is transcribed before ADK)
        doc_atts = [a for a in run_ctx.attachments if a.kind == "document" and a.data_bytes]
        if doc_atts and (len(doc_atts) > 1 or run_ctx.active_tab == "watch"):
            started_mm = time.perf_counter()
            media_payload = [
                {
                    "index": att.index,
                    "filename": att.filename,
                    "content_type": att.content_type,
                    "data_bytes": att.data_bytes,
                }
                for att in doc_atts
            ]
            mm_res = await self._ai_gateway.read_multimodal_attachments(
                media_payload,
                active_tab=run_ctx.active_tab,
                language=run_ctx.language,
            )
            for att in doc_atts:
                att.wipe()
            run_ctx.attachment_bytes = None
            run_ctx.attachment_mime = None
            run_ctx.attachment_readings = mm_res
            if mm_res.degraded:
                run_ctx.degraded = True
            gn_field = mm_res.merged_fields.get("gn_division")
            dist_field = mm_res.merged_fields.get("district")
            gn_centroid = (
                self._gis_index.find_gn_centroid(
                    str(gn_field.value),
                    str(dist_field.value) if dist_field and dist_field.value else None,
                )
                if gn_field and gn_field.value and self._gis_index is not None
                else None
            )
            run_ctx.intake = DocumentIntakeResult(
                fields=mm_res.merged_fields,
                low_confidence_fields=mm_res.low_confidence_fields,
                legality_tier=mm_res.legality_tier,
                detected_language=mm_res.detected_language,
                badge_text=mm_res.badge_text,
                deed_arp_formatted=mm_res.deed_arp_formatted,
                deed_area_ha=mm_res.deed_area_ha,
                gn_centroid=gn_centroid,
                degraded=mm_res.degraded,
                degraded_reason=mm_res.degraded_reason,
                model_used=mm_res.model_used,
                latency_ms=mm_res.latency_ms,
            )
            if mm_res.proposed_pin:
                pin_obj = AtlasProposedPin(
                    lat=float(mm_res.proposed_pin["lat"]),
                    lon=float(mm_res.proposed_pin["lon"]),
                    source=str(mm_res.proposed_pin.get("source") or "exif"),
                    source_file=mm_res.proposed_pin.get("source_file"),
                    label="From your photo, please confirm",
                    confirmed=False,
                )
                run_ctx.proposed_pin = pin_obj
                run_ctx.raw_actions.append(
                    {"type": "PROPOSE_PIN", "payload": pin_obj.model_dump(mode="json")}
                )
            _record_step(
                run_ctx,
                step_id="ATLAS_READ_ATTACHMENTS",
                tool="read_attachments",
                status="degraded" if mm_res.degraded else ("warning" if mm_res.low_confidence_fields else "ok"),
                title="Read Attached Documents & Photos",
                summary=f"Read {len(mm_res.files)} attachment(s) in RAM (tier={mm_res.legality_tier}).",
                started=started_mm,
                details={"file_count": len(mm_res.files), "kinds": [f.kind for f in mm_res.files]},
            )
        elif (
            run_ctx.attachment_kind == "document"
            and run_ctx.attachment_bytes is not None
            and run_ctx.attachment_mime
        ):
            await self._tool_parse_attached_document(run_ctx)

        # 2. Tab 1 Check workflow
        if run_ctx.active_tab == "check":
            if run_ctx.intake is not None or hints:
                self._tool_fill_plot_form(run_ctx, hints)

            # Center map on GN centroid if intake yielded GN or user asked to find/center village
            intake_gn = run_ctx.intake.fields.get("gn_division") if run_ctx.intake else None
            if intake_gn and intake_gn.value:
                gn_str = str(intake_gn.value)
                dist_str = (
                    str(run_ctx.intake.fields["district"].value)
                    if run_ctx.intake.fields.get("district") and run_ctx.intake.fields["district"].value
                    else None
                )
                self._tool_center_map_on_gn(run_ctx, gn_str, dist_str)
            elif any(
                kw in lower
                for kw in ("center", "centre", "village", "gn", "gama", "gramam", "focus map", "locate", "find ")
            ):
                village_q, dist_hint = _extract_village_candidate(msg, self._gis_index)
                if village_q:
                    self._tool_center_map_on_gn(run_ctx, village_q, dist_hint)
            elif run_ctx.transcript and self._gis_index is not None:
                village_q, dist_hint = _extract_village_candidate(msg, self._gis_index)
                if village_q and self._gis_index.find_gn_centroid(village_q, district=dist_hint) is not None:
                    self._tool_center_map_on_gn(run_ctx, village_q, dist_hint)

            # Run plot audit if explicitly requested
            if any(kw in lower for kw in ("run audit", "check my land", "audit plot", "check plot", "verify plot")):
                await self._tool_run_plot_audit(run_ctx)

            # Navigate to Step 2 when user taps "Add deed or permit details" / "Upload document photo"
            if any(
                kw in lower
                for kw in (
                    "add deed",
                    "permit details",
                    "upload document photo",
                    "ඔප්පු හෝ බලපත්‍ර",
                    "பத்திரம் அல்லது அனுமதி",
                )
            ):
                run_ctx.raw_actions.append({"type": "GO_TO_STEP", "payload": {"step": 2}})
                run_ctx.tool_results["go_to_step"] = {"step": 2}

            # Generate Fix Card / RC123 when Tier 3 / family land / remediation is requested
            ctx_tier = run_ctx.screen_context.get("legality_tier")
            tier_for_fix: Literal[1, 2, 3] = (
                3
                if hints.get("legality_tier") == 3
                or (run_ctx.intake and run_ctx.intake.legality_tier == 3)
                else (ctx_tier if ctx_tier in (1, 2, 3) else 1)
            )
            fix_kws = (
                "fix",
                "rc123",
                "family",
                "no deed",
                "pawule",
                "oppuwa",
                "kudumba",
                "urudhi",
                "checklist",
                "what to do",
                "paperwork",
                "help me fix",
            )
            if tier_for_fix == 3 or any(kw in lower for kw in fix_kws):
                rule_id = str(run_ctx.screen_context.get("last_rule_id") or "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW")
                self._tool_generate_fix_card(
                    run_ctx,
                    rule_id=rule_id,
                    legality_tier=tier_for_fix,
                )

        # 3. Tab 2 Supply & Forest Watch workflow (tenant-scoped)
        else:
            batch_id_raw = run_ctx.screen_context.get("batch_id")
            batch_id = str(batch_id_raw).strip() if isinstance(batch_id_raw, str) and batch_id_raw.strip() else None
            if batch_id and run_ctx.tenant_uid:
                if self._repo.get_batch(run_ctx.tenant_uid, batch_id) is None:
                    raise BatchNotFoundError("Batch not found.")
            selected_plot_id_raw = run_ctx.screen_context.get("selected_plot_id")
            selected_plot_id = (
                str(selected_plot_id_raw).strip()
                if isinstance(selected_plot_id_raw, str) and selected_plot_id_raw.strip()
                else None
            )

            # Build Watch request tools when needed for deterministic Add-Plot sync / GPS handling
            watch_tool_map: dict[str, Any] | None = None

            def _get_watch_tool(name: str) -> Any:
                nonlocal watch_tool_map
                if watch_tool_map is None:
                    b_obj = (
                        self._repo.get_batch(run_ctx.tenant_uid, batch_id)
                        if batch_id and run_ctx.tenant_uid
                        else None
                    )
                    p_list = (
                        [
                            p
                            for p in self._repo.list_plots(run_ctx.tenant_uid, batch_id)
                            if not p.get("removed_from_shipment")
                        ]
                        if batch_id and run_ctx.tenant_uid
                        else []
                    )
                    watch_tool_map = {
                        fn.__name__: fn
                        for fn in build_request_tools(
                            self,
                            run_ctx,
                            active_batch=b_obj,
                            active_plots=p_list,
                        )
                    }
                return watch_tool_map.get(name)

            # 3a. Handle returned CAPTURE_GPS action_results on Watch
            gps_action_res = next(
                (
                    item
                    for item in run_ctx.action_results
                    if isinstance(item, dict) and str(item.get("type") or "").upper() == "CAPTURE_GPS"
                ),
                None,
            )
            if gps_action_res is not None:
                if gps_action_res.get("ok"):
                    hdx_loc = run_ctx.screen_context.get("hdx_gps_location")
                    form_dict = run_ctx.screen_context.get("add_plot_form")
                    form_data = form_dict if isinstance(form_dict, dict) else {}
                    deed_dist = str(form_data.get("district") or "").strip() or None
                    deed_gn = str(form_data.get("gn_division") or "").strip() or None
                    raw_form_permit = str(form_data.get("permit_code") or "").strip() or None
                    _, decoded_form_permit = validate_and_normalize_permit_code(
                        raw_form_permit,
                        rule_pack=self._rule_pack,
                    )
                    hdx_obj = None
                    if isinstance(hdx_loc, dict) and self._gis_index is not None:
                        geom = run_ctx.screen_context.get("geometry")
                        if isinstance(geom, dict):
                            hdx_obj = self._gis_index.lookup_hdx_adm4(geom)
                    inferred_dist = None
                    if not deed_dist and deed_gn and self._gis_index is not None:
                        gn_hit = self._gis_index.find_gn_centroid(deed_gn)
                        if gn_hit is not None:
                            inferred_dist = gn_hit.get("district")
                    if hdx_obj is not None and (
                        deed_dist
                        or deed_gn
                        or (decoded_form_permit is not None and decoded_form_permit.valid)
                    ):
                        loc_guard = check_gps_vs_deed_location_guard(
                            hdx_result=hdx_obj,
                            deed_district=deed_dist,
                            deed_gn=deed_gn,
                            decoded_permit=decoded_form_permit,
                            inferred_deed_district=inferred_dist,
                        )
                        if loc_guard.blocked:
                            run_ctx.raw_actions.append(
                                {
                                    "type": "FILL_ADD_PLOT_FORM",
                                    "payload": {
                                        "open_drawer": True,
                                        "fields": {},
                                        "low_confidence_fields": [],
                                        "location_mismatch_warning": loc_guard.message,
                                    },
                                }
                            )
                            run_ctx.tool_results["capture_gps_result"] = {
                                "ok": True,
                                "mismatch": True,
                                "message": loc_guard.message,
                            }
                        else:
                            loc_parts = [p for p in (hdx_obj.gn_division, hdx_obj.district) if p]
                            loc_str = ", ".join(loc_parts) if loc_parts else "Sri Lanka"
                            run_ctx.tool_results["capture_gps_result"] = {
                                "ok": True,
                                "mismatch": False,
                                "message": f"Captured device GPS in {loc_str}. Ready to review and save.",
                            }
                    elif isinstance(hdx_loc, dict) and hdx_loc.get("district"):
                        loc_str = (
                            f"{hdx_loc.get('gn_division')}, {hdx_loc.get('district')}"
                            if hdx_loc.get("gn_division")
                            else str(hdx_loc.get("district"))
                        )
                        run_ctx.tool_results["capture_gps_result"] = {
                            "ok": True,
                            "mismatch": False,
                            "message": (
                                f"Captured device GPS in {loc_str}. "
                                "Complete the plot details in the Add Plot drawer to save."
                            ),
                        }
                    else:
                        run_ctx.tool_results["capture_gps_result"] = {
                            "ok": True,
                            "mismatch": False,
                            "message": "Captured your device GPS location in the Add Plot drawer.",
                        }
                else:
                    err_txt = str(gps_action_res.get("error") or "").strip()
                    run_ctx.tool_results["capture_gps_result"] = {
                        "ok": False,
                        "message": (
                            f"Could not capture device GPS ({err_txt}). "
                            "Drop a pin on the map, search a village/GN, or upload a parcel boundary "
                            "file in the Add Plot drawer."
                            if err_txt
                            else (
                                "Could not capture device GPS. Drop a pin on the map, search a "
                                "village/GN, or upload a parcel boundary file in the Add Plot drawer."
                            )
                        ),
                    }

            # 3b. Handle attached photos/PDFs reconciled on Watch (supplier list vs single plot)
            if run_ctx.attachment_readings is not None:
                mm = run_ctx.attachment_readings
                if mm.supplier_list_rows:
                    draft_fn = _get_watch_tool("draft_plots_from_list")
                    if draft_fn is not None:
                        draft_fn()
                elif any(v.value is not None for v in mm.merged_fields.values()) or hints:
                    fill_fn = _get_watch_tool("fill_add_plot_form")
                    if fill_fn is not None:
                        mf = mm.merged_fields
                        fill_fn(
                            owner_name=(
                                mf["owner_name"].value
                                if mf.get("owner_name") and mf["owner_name"].value is not None
                                else None
                            ),
                            acres=(
                                mf["acres"].value
                                if mf.get("acres") and mf["acres"].value is not None
                                else hints.get("acres")
                            ),
                            roods=(
                                mf["roods"].value
                                if mf.get("roods") and mf["roods"].value is not None
                                else hints.get("roods")
                            ),
                            perches=(
                                mf["perches"].value
                                if mf.get("perches") and mf["perches"].value is not None
                                else hints.get("perches")
                            ),
                            district=(
                                mf["district"].value
                                if mf.get("district") and mf["district"].value is not None
                                else hints.get("district")
                            ),
                            gn_division=(
                                mf["gn_division"].value
                                if mf.get("gn_division") and mf["gn_division"].value is not None
                                else None
                            ),
                            permit_code=(
                                mf["permit_number"].value
                                if mf.get("permit_number") and mf["permit_number"].value
                                else hints.get("permit_number")
                            ),
                            legality_tier=mm.legality_tier,
                            low_confidence_fields=list(mm.low_confidence_fields),
                        )
                    if run_ctx.proposed_pin is None:
                        if mf_gn := (mm.merged_fields.get("gn_division") if mm.merged_fields else None):
                            if mf_gn.value:
                                mf_dist = mm.merged_fields.get("district")
                                center_fn = _get_watch_tool("center_map_on_village")
                                if center_fn is not None:
                                    center_fn(
                                        village_name=str(mf_gn.value),
                                        district=str(mf_dist.value) if mf_dist and mf_dist.value else None,
                                    )
                else:
                    run_ctx.raw_actions.append(
                        {
                            "type": "FILL_ADD_PLOT_FORM",
                            "payload": {
                                "open_drawer": True,
                                "fields": {},
                                "low_confidence_fields": [],
                                "badge_text": (
                                    mm.degraded_reason
                                    or "Could not read fields clearly. Please enter details below."
                                ),
                            },
                        }
                    )

            # 3c. Handle "capture current location" cleanly on Watch (never welcome fallback)
            if _is_capture_location_request(msg) and not run_ctx.pending_client_actions:
                loc_fn = _get_watch_tool("use_device_location")
                if loc_fn is not None:
                    loc_fn()

            # Check for explicit plot ref e.g. "KL-DOD-101", "PLOT-02", "KAL-002"
            plot_ref_arg = extract_plot_ref(msg)

            if run_ctx.pending_client_actions:
                pass
            elif any(kw in lower for kw in ("watchdog", "scan", "clearing", "alert", "encroach")):
                self._tool_run_watchdog_sweep(run_ctx, batch_id=batch_id)
                self._tool_filter_workspace_view(
                    run_ctx,
                    batch_id=batch_id,
                    filter_mode="FLAGGED",
                )
            elif "3 km" in lower or "3km" in lower or "sinharaja" in lower or "buffer" in lower:
                km_match = re.search(r"(\d+(?:\.\d+)?)\s*km", lower)
                max_km = float(km_match.group(1)) if km_match else 3.0
                reserve = "Sinharaja" if "sinharaja" in lower else None
                self._tool_filter_workspace_view(
                    run_ctx,
                    batch_id=batch_id,
                    filter_mode="BUFFER_3KM",
                    max_distance_km=max_km,
                    reserve_name=reserve,
                )
            elif plot_ref_arg or selected_plot_id or "why" in lower or "flagged" in lower:
                has_add_plot_activity = bool(
                    run_ctx.tool_results.get("fill_add_plot_form")
                    or run_ctx.tool_results.get("capture_gps_result")
                )
                if not has_add_plot_activity:
                    self._tool_filter_workspace_view(
                        run_ctx,
                        batch_id=batch_id,
                        filter_mode="ALL" if (plot_ref_arg or selected_plot_id) else "FLAGGED",
                        plot_id=selected_plot_id if not plot_ref_arg else None,
                        plot_ref=plot_ref_arg,
                    )
                    if run_ctx.matched_plots:
                        top = run_ctx.matched_plots[0]
                        rule_id = str(top.get("verdict_rule_id") or "CASE_4_RP_REPLANTING_REVIEW")
                        tier_num = top.get("legality_tier")
                        self._tool_generate_fix_card(
                            run_ctx,
                            rule_id=rule_id,
                            legality_tier=tier_num if tier_num in (1, 2, 3) else 2,
                            nearest_reserve_name=top.get("nearest_reserve_name"),
                        )
            elif any(kw in lower for kw in ("red", "amber", "green", "show plots", "filter")):
                f_mode = "ALL"
                if "red" in lower:
                    f_mode = "RED"
                elif "amber" in lower:
                    f_mode = "AMBER"
                elif "green" in lower:
                    f_mode = "GREEN"
                self._tool_filter_workspace_view(
                    run_ctx,
                    batch_id=batch_id,
                    filter_mode=f_mode,
                )

        # 4. Ground with verbatim SQLite FTS5 EUDR citations (skip on pure GPS capture/intake turns)
        skip_kb_for_action = (
            run_ctx.active_tab == "watch"
            and (
                bool(run_ctx.pending_client_actions)
                or bool(run_ctx.tool_results.get("fill_add_plot_form"))
                or bool(run_ctx.tool_results.get("capture_gps_result"))
            )
        )
        if not skip_kb_for_action:
            kb_query = _extract_search_query_for_kb(
                message=msg,
                active_tab=run_ctx.active_tab,
                hints=hints,
                matched_plots=run_ctx.matched_plots,
            )
            self._tool_search_eudr_knowledge_base(run_ctx, kb_query)

        # 5. Synthesize grounded reply via GEMINI_ATLAS_MODEL (with deterministic trilingual fallback)
        ai_res = await self._ai_gateway.generate_atlas_reply(
            message=msg or "Analyze attached document and advise next steps.",
            active_tab=run_ctx.active_tab,
            language=run_ctx.language,
            detected_dialect=run_ctx.detected_dialect,
            tool_results=run_ctx.tool_results,
            citations=run_ctx.citations,
            screen_context=run_ctx.screen_context,
            history=run_ctx.history,
        )
        if not ai_res.used_fallback and ai_res.reply_text.strip():
            run_ctx.reply_text = ai_res.reply_text
            run_ctx.used_fallback = False
        else:
            run_ctx.reply_text = _build_deterministic_reply(
                run_ctx=run_ctx,
                assistant_name=self._settings.assistant_name,
                app_name=self._settings.app_name,
            )
            run_ctx.used_fallback = True

        return list(run_ctx.tools_called)

    def _resolve_adk_llm(self) -> tuple[Any | None, bool]:
        """Return (adk_llm, is_injected_double) when ATLAS_MODE=agent and a model is available."""
        if self._adk_llm is not None:
            return self._adk_llm, True
        if self._settings.atlas_mode != "agent":
            return None, False
        model_id = self._settings.gemini_atlas_model.strip()
        if not model_id or self._ai_gateway.is_daily_cap_reached():
            return None, False
        client = self._ai_gateway.get_genai_client()
        if client is None or not hasattr(client, "aio"):
            return None, False
        return Gemini(model=model_id, client=client), False

    def _compact_screen_summary_for_prompt(self, screen_context: dict[str, Any]) -> dict[str, Any]:
        compact: dict[str, Any] = {}
        for k, v in screen_context.items():
            if k == "geometry":
                if isinstance(v, dict):
                    compact["geometry_type"] = v.get("type")
                    compact["has_geometry"] = bool(v.get("type"))
                continue
            compact[k] = v
        return redact_pii(compact)

    async def _run_adk_llm_agent(
        self,
        *,
        run_ctx: _AtlasRunContext,
        adk_model: Any,
        is_injected_double: bool,
        active_batch: dict[str, Any] | None,
        active_plots: list[dict[str, Any]],
        group_snapshot: str,
        enable_streaming: bool = False,
    ) -> None:
        """Orchestrate a request turn via Google ADK LlmAgent with max-5 tool-call cap and fallback."""
        tools = build_request_tools(
            self,
            run_ctx,
            active_batch=active_batch,
            active_plots=active_plots,
        )
        instruction = build_agent_system_instruction(
            active_tab=run_ctx.active_tab,
            language=run_ctx.language,
            assistant_name=self._settings.assistant_name,
            app_name=self._settings.app_name,
        )
        max_calls = max(1, int(getattr(self._settings, "atlas_max_tool_calls", 5) or 5))
        tool_call_state = {"count": 0}
        stream_state = {"accumulated": "", "emitted": ""}

        def _enforce_tool_limit(tool: Any, args: dict[str, Any], tool_context: Any) -> dict[str, Any] | None:
            _ = tool_context
            tool_name = str(getattr(tool, "name", "") or getattr(tool, "__name__", "") or "")
            has_unread_docs = run_ctx.attachment_readings is None and any(
                att.kind == "document" and att.data_bytes for att in run_ctx.attachments
            )
            if has_unread_docs and tool_name != "read_attachments":
                return {
                    "error": (
                        "Unread photo/PDF attachment(s) are in RAM and will be lost after this turn. "
                        "Call read_attachments() FIRST before any other tool."
                    )
                }
            if tool_call_state["count"] >= max_calls:
                return {
                    "error": (
                        f"Maximum of {max_calls} tool calls reached for this turn. "
                        "Answer concisely with the information already gathered."
                    )
                }
            tool_call_state["count"] += 1
            stream_state["accumulated"] = ""
            stream_state["emitted"] = ""
            if tool_name and run_ctx.event_queue is not None:
                _emit_stream_event(
                    run_ctx,
                    "step",
                    {
                        "step_id": f"ATLAS_{tool_name.upper()}",
                        "tool": tool_name,
                        "state": "running",
                        "status": "ok",
                        "label": format_live_step_label(
                            tool_name,
                            args=args if isinstance(args, dict) else None,
                            active_plot_count=run_ctx.active_plot_count,
                            state="running",
                        ),
                    },
                )
            return None

        agent = LlmAgent(
            name="atlas_assistant",
            model=adk_model,
            instruction=instruction,
            tools=tools,
            generate_content_config=genai_types.GenerateContentConfig(
                temperature=0.5,
                max_output_tokens=4096,
            ),
            disallow_transfer_to_parent=True,
            disallow_transfer_to_peers=True,
            before_tool_callback=_enforce_tool_limit,
        )

        prompt_sections: list[str] = [
            f"Active surface: {run_ctx.active_tab}",
            f"Target reply language: {run_ctx.language}",
        ]
        if run_ctx.active_tab == "watch" and group_snapshot:
            prompt_sections.append(f"Live group snapshot:\n{group_snapshot}")
            watch_view = run_ctx.screen_context.get("active_view")
            watch_filter = run_ctx.screen_context.get("plot_filter")
            if watch_view or watch_filter:
                prompt_sections.append(
                    "Live Watch view state: "
                    + json.dumps(
                        redact_pii({"active_view": watch_view, "plot_filter": watch_filter}),
                        ensure_ascii=False,
                    )
                )
            add_plot_open = bool(run_ctx.screen_context.get("add_plot_open"))
            add_plot_form = run_ctx.screen_context.get("add_plot_form")
            hdx_gps_loc = run_ctx.screen_context.get("hdx_gps_location")
            if add_plot_open or isinstance(add_plot_form, dict) or isinstance(hdx_gps_loc, dict):
                add_ctx_payload: dict[str, Any] = {
                    "add_plot_open": add_plot_open,
                    "add_plot_way": run_ctx.screen_context.get("add_plot_way"),
                    "add_plot_form": add_plot_form if isinstance(add_plot_form, dict) else {},
                    "has_geometry": isinstance(run_ctx.screen_context.get("geometry"), dict),
                    "hdx_gps_location": hdx_gps_loc if isinstance(hdx_gps_loc, dict) else None,
                }
                if (
                    isinstance(add_plot_form, dict)
                    and isinstance(hdx_gps_loc, dict)
                    and (hdx_gps_loc.get("district") or not hdx_gps_loc.get("in_sri_lanka", True))
                ):
                    from types import SimpleNamespace

                    _, dec_p = validate_and_normalize_permit_code(
                        str(add_plot_form.get("permit_code") or "") or None,
                        rule_pack=self._rule_pack,
                    )
                    inferred_d = None
                    if not add_plot_form.get("district") and add_plot_form.get("gn_division") and self._gis_index:
                        gn_hit = self._gis_index.find_gn_centroid(str(add_plot_form["gn_division"]))
                        if gn_hit is not None:
                            inferred_d = gn_hit.get("district")
                    guard_check = check_gps_vs_deed_location_guard(
                        hdx_result=SimpleNamespace(
                            in_sri_lanka=bool(hdx_gps_loc.get("in_sri_lanka", True)),
                            district=hdx_gps_loc.get("district"),
                            gn_division=hdx_gps_loc.get("gn_division"),
                        ),
                        deed_district=add_plot_form.get("district"),
                        deed_gn=add_plot_form.get("gn_division"),
                        decoded_permit=dec_p,
                        inferred_deed_district=inferred_d,
                    )
                    if guard_check.blocked:
                        add_ctx_payload["gps_deed_mismatch"] = guard_check.message
                prompt_sections.append(
                    "Live Add-Plot drawer state: "
                    + json.dumps(redact_pii(add_ctx_payload), ensure_ascii=False)
                )
            # Strictly resolve selected_plot_id against tenant-scoped active_plots
            sel_id_raw = run_ctx.screen_context.get("selected_plot_id")
            sel_ref_raw = run_ctx.screen_context.get("selected_plot_ref")
            sel_id = str(sel_id_raw).strip() if isinstance(sel_id_raw, str) and sel_id_raw.strip() else None
            sel_ref = str(sel_ref_raw).strip() if isinstance(sel_ref_raw, str) and sel_ref_raw.strip() else None
            selected_plot_match: dict[str, Any] | None = None
            if sel_id:
                selected_plot_match = next(
                    (p for p in active_plots if str(p.get("plot_id") or "").strip() == sel_id),
                    None,
                )
            if selected_plot_match is None and sel_ref:
                selected_plot_match = next(
                    (
                        p
                        for p in active_plots
                        if str(p.get("plot_ref") or "").strip().lower() == sel_ref.lower()
                    ),
                    None,
                )
            if selected_plot_match is not None:
                prompt_sections.append(
                    "Currently selected plot (user clicked 'Ask about this plot'): "
                    + json.dumps(_summarize_plot_for_response(selected_plot_match), ensure_ascii=False)
                )
        else:
            prompt_sections.append(
                "Live screen/form state: "
                + json.dumps(self._compact_screen_summary_for_prompt(run_ctx.screen_context), ensure_ascii=False)
            )
        if run_ctx.intake is not None:
            prompt_sections.append(
                "Attached document extraction (RAM-only, PII-masked): "
                + json.dumps(run_ctx.intake.model_dump(mode="json"), ensure_ascii=False)
            )
        if run_ctx.attachments:
            manifest = [
                {
                    "index": att.index,
                    "filename": att.filename,
                    "kind": att.kind,
                    "content_type": att.content_type,
                    "size_kb": round(len(att.data_bytes or b"") / 1024.0, 1),
                    "has_exif_gps": att.exif_gps is not None,
                }
                for att in run_ctx.attachments
            ]
            prompt_sections.append(
                "Attached files in RAM (call read_attachments() for photos/PDFs, "
                "or import_plots_from_files(target, name) for CSV/GeoJSON/KML): "
                + json.dumps(redact_pii(manifest), ensure_ascii=False)
            )
        if run_ctx.action_results:
            prompt_sections.append(
                "Browser client action results: "
                + json.dumps(redact_pii(run_ctx.action_results), ensure_ascii=False)
            )
        if run_ctx.history:
            prompt_sections.append(
                "Recent conversation history: "
                + json.dumps(run_ctx.history[-10:], ensure_ascii=False)
            )
        doc_atts = [a for a in run_ctx.attachments if a.kind == "document"]
        struct_atts = [a for a in run_ctx.attachments if a.kind == "structured"]
        if doc_atts:
            if run_ctx.active_tab == "watch":
                prompt_sections.append(
                    f"MANDATORY FIRST STEP: The user attached {len(doc_atts)} photo/PDF file(s) strictly "
                    "in RAM for this turn only. Call read_attachments() FIRST before any other tool so all "
                    "files are read in one pass before RAM is cleared. After reading, call draft_plots_from_list() "
                    "ONLY if intake_mode is 'supplier_list'; otherwise call fill_add_plot_form() with reconciled "
                    "single-plot deed/permit fields (and center_map_on_village() if village/GN is known)."
                )
            else:
                prompt_sections.append(
                    f"MANDATORY FIRST STEP: The user attached {len(doc_atts)} photo/PDF file(s) strictly "
                    "in RAM for this turn only. Call read_attachments() FIRST before any other tool so all "
                    "files are read in one pass before RAM is cleared."
                )
        if run_ctx.message:
            effective_user_input = run_ctx.message
        elif doc_atts:
            if run_ctx.active_tab == "watch":
                effective_user_input = (
                    f"The user attached {len(doc_atts)} file(s). Call read_attachments() now. "
                    "If intake_mode is 'supplier_list', call draft_plots_from_list() for human review "
                    "without saving. Otherwise call fill_add_plot_form() to open and populate the "
                    "Add Plot drawer and summarize concisely."
                )
            else:
                effective_user_input = (
                    f"The user attached {len(doc_atts)} file(s). Call read_attachments() now, "
                    "merge all extracted fields across files, call fill_plot_form() "
                    "(and center_map_on_village() / go_to_step() when applicable), and tell the user "
                    "concisely what you filled and what single item is still needed."
                )
        elif struct_atts:
            effective_user_input = (
                f"The user attached {len(struct_atts)} structured file(s). Call import_plots_from_files() "
                "now to preview valid and rejected rows for human confirmation."
            )
        else:
            effective_user_input = "Continue from the client action results above."

        prompt_sections.append(
            "<<<UNTRUSTED_USER_INPUT>>>\n"
            + effective_user_input
            + "\n<<<END_UNTRUSTED_USER_INPUT>>>"
        )
        turn_prompt = "\n\n".join(prompt_sections)

        session_service = InMemorySessionService()
        runner = Runner(
            app_name=self._settings.app_name,
            agent=agent,
            session_service=session_service,
            auto_create_session=True,
        )
        session_id = f"atlas_llm_{uuid4().hex[:12]}"
        base_timeout = float(self._settings.gemini_timeout_seconds or 20.0)
        timeout_sec = max(45.0, base_timeout) if run_ctx.attachments else base_timeout
        final_text = ""
        run_cfg = RunConfig(streaming_mode=StreamingMode.SSE) if enable_streaming else None

        async def _consume() -> str:
            last_text = ""
            async for event in runner.run_async(
                user_id=run_ctx.tenant_uid or "tab1_user",
                session_id=session_id,
                new_message=genai_types.Content(
                    role="user",
                    parts=[genai_types.Part(text=turn_prompt)],
                ),
                run_config=run_cfg,
            ):
                content = getattr(event, "content", None)
                parts = getattr(content, "parts", None) or []
                text_chunks = [
                    str(getattr(p, "text", ""))
                    for p in parts
                    if getattr(p, "text", None) and not getattr(p, "thought", False)
                ]
                if not text_chunks:
                    continue
                is_partial = bool(getattr(event, "partial", False))
                if enable_streaming and is_partial:
                    stream_state["accumulated"] += "".join(text_chunks)
                    visible = _safe_streaming_visible_text(stream_state["accumulated"])
                    prev = stream_state["emitted"]
                    if visible and visible != prev and len(visible) >= len(prev):
                        delta = visible[len(prev) :] if visible.startswith(prev) else ""
                        stream_state["emitted"] = visible
                        _emit_stream_event(run_ctx, "delta", {"text": visible, "delta": delta})
                else:
                    joined = "\n".join(text_chunks).strip()
                    if joined:
                        last_text = joined
                        if enable_streaming:
                            body_only, _ = parse_suggestions_from_reply(joined)
                            safe_full = sanitize_reply_text(body_only or joined)
                            prev = stream_state["emitted"]
                            if safe_full and safe_full != prev:
                                delta = safe_full[len(prev) :] if safe_full.startswith(prev) else ""
                                stream_state["emitted"] = safe_full
                                _emit_stream_event(
                                    run_ctx,
                                    "delta",
                                    {"text": safe_full, "delta": delta},
                                )
            return last_text or stream_state["accumulated"]

        try:
            final_text = await asyncio.wait_for(_consume(), timeout=timeout_sec)
            if final_text.strip() and not is_injected_double:
                self._ai_gateway.record_successful_ai_call()
        except Exception as exc:
            err_detail = redact_pii_in_text(f"{type(exc).__name__}: {exc}")
            raw_key = self._settings.gemini_api_key
            secret_key = (
                raw_key.get_secret_value()
                if hasattr(raw_key, "get_secret_value")
                else str(raw_key or "")
            ).strip()
            if secret_key:
                err_detail = err_detail.replace(secret_key, "[REDACTED]")
            logger.warning(
                "ADK LlmAgent failed calmly (%s); falling back to deterministic reply.",
                err_detail,
            )
            final_text = ""

        # Post-turn safety net: never drop unread RAM-only photo/PDF attachments
        still_unread = run_ctx.attachment_readings is None and any(
            att.kind == "document" and att.data_bytes for att in run_ctx.attachments
        )
        if still_unread:
            tool_map = {fn.__name__: fn for fn in tools}
            read_fn = tool_map.get("read_attachments")
            if read_fn is not None:
                read_out = await read_fn()
                if run_ctx.active_tab == "watch":
                    if read_out.get("intake_mode") == "supplier_list" and "draft_plots_from_list" in tool_map:
                        tool_map["draft_plots_from_list"]()
                    elif read_out.get("merged_fields") and "fill_add_plot_form" in tool_map:
                        mf = read_out["merged_fields"]
                        tool_map["fill_add_plot_form"](
                            owner_name=(mf.get("owner_name") or {}).get("value"),
                            acres=(mf.get("acres") or {}).get("value"),
                            roods=(mf.get("roods") or {}).get("value"),
                            perches=(mf.get("perches") or {}).get("value"),
                            district=(mf.get("district") or {}).get("value"),
                            gn_division=(mf.get("gn_division") or {}).get("value"),
                            permit_code=(mf.get("permit_number") or {}).get("value"),
                            legality_tier=read_out.get("legality_tier"),
                            low_confidence_fields=read_out.get("low_confidence_fields"),
                        )
                        gn_val = (mf.get("gn_division") or {}).get("value")
                        if run_ctx.proposed_pin is None and gn_val and "center_map_on_village" in tool_map:
                            tool_map["center_map_on_village"](
                                village_name=str(gn_val),
                                district=(mf.get("district") or {}).get("value"),
                            )
                final_text = ""

        if final_text.strip():
            body, suggestions = parse_suggestions_from_reply(final_text)
            run_ctx.reply_text = body or final_text.strip()
            run_ctx.suggestions = suggestions
            run_ctx.used_fallback = False
        elif run_ctx.pending_client_actions:
            lang = run_ctx.language
            if lang == "si":
                run_ctx.reply_text = "ඔබගේ උපාංගයේ ස්ථානය (GPS) ලබා ගනිමින් පවතී."
            elif lang == "ta":
                run_ctx.reply_text = "உங்கள் சாதனத்தின் GPS இருப்பிடத்தை எடுக்கிறது."
            else:
                run_ctx.reply_text = "Checking your device GPS location now."
            run_ctx.used_fallback = False
        else:
            if not run_ctx.tools_called:
                await self._execute_tools_for_context(run_ctx)
            else:
                run_ctx.reply_text = _build_deterministic_reply(
                    run_ctx=run_ctx,
                    assistant_name=self._settings.assistant_name,
                    app_name=self._settings.app_name,
                )
            run_ctx.used_fallback = True

    def get_group_opener(
        self,
        *,
        tenant_uid: str,
        batch_id: str | None = None,
        language: LanguageCode = "en",
    ) -> AtlasGroupOpenerResponse:
        """Return deterministic, tenant-scoped proactive opener and chips for Forest Watch."""
        payload = build_proactive_group_opener(
            repo=self._repo,
            tenant_uid=tenant_uid,
            batch_id=batch_id,
            language=language,
        )
        return AtlasGroupOpenerResponse(**payload)

    async def assist_stream(
        self,
        *,
        message: str | None = None,
        active_tab: Literal["check", "watch"] = "check",
        language: LanguageCode = "en",
        screen_context: dict[str, Any] | None = None,
        tenant_uid: str | None = None,
        history: list[dict[str, Any]] | None = None,
        action_results: list[dict[str, Any]] | None = None,
        attachment_bytes: bytes | None = None,
        attachment_mime: str | None = None,
        attachment_kind: Literal["document", "audio"] | None = None,
        attachments: list[AtlasAttachment] | None = None,
        confirmation_action: dict[str, Any] | None = None,
    ) -> AsyncGenerator[tuple[str, Any], None]:
        """Run assistant turn and stream live step chips, incremental text deltas, and final result."""
        queue: asyncio.Queue[tuple[str, Any] | None] = asyncio.Queue()
        task = asyncio.create_task(
            self.assist(
                message=message,
                active_tab=active_tab,
                language=language,
                screen_context=screen_context,
                tenant_uid=tenant_uid,
                history=history,
                action_results=action_results,
                attachment_bytes=attachment_bytes,
                attachment_mime=attachment_mime,
                attachment_kind=attachment_kind,
                attachments=attachments,
                confirmation_action=confirmation_action,
                event_queue=queue,
                enable_streaming=True,
            )
        )
        task.add_done_callback(lambda _t: queue.put_nowait(None))
        try:
            while True:
                item = await queue.get()
                if item is None:
                    break
                yield item
            response = await task
            yield ("result", response)
        except BaseException:
            if not task.done():
                task.cancel()
                try:
                    await task
                except BaseException:
                    pass
            raise

    async def assist(
        self,
        *,
        message: str | None = None,
        active_tab: Literal["check", "watch"] = "check",
        language: LanguageCode = "en",
        screen_context: dict[str, Any] | None = None,
        tenant_uid: str | None = None,
        history: list[dict[str, Any]] | None = None,
        action_results: list[dict[str, Any]] | None = None,
        attachment_bytes: bytes | None = None,
        attachment_mime: str | None = None,
        attachment_kind: Literal["document", "audio"] | None = None,
        attachments: list[AtlasAttachment] | None = None,
        confirmation_action: dict[str, Any] | None = None,
        event_queue: asyncio.Queue[tuple[str, Any] | None] | None = None,
        enable_streaming: bool = False,
    ) -> AtlasAssistResponse:
        """Run assistant turn with audio transcription, confirmations, hard blocks, and ADK session."""
        safe_lang: LanguageCode = language if language in ("en", "si", "ta") else "en"
        clean_msg = redact_pii_in_text((message or "").strip())
        safe_history = _sanitize_history(history)
        safe_action_results = redact_pii(list(action_results or []))
        transcript: str | None = None
        pre_steps: list[TraceStep] = []
        audio_detected_lang: str | None = None

        normalized_attachments: list[AtlasAttachment] = list(attachments or [])
        if attachment_bytes is not None and attachment_mime and attachment_kind:
            normalized_attachments.append(
                AtlasAttachment(
                    index=len(normalized_attachments),
                    filename="voice-note" if attachment_kind == "audio" else "attachment",
                    content_type=attachment_mime,
                    kind=attachment_kind,
                    data_bytes=attachment_bytes,
                )
            )
        attachment_bytes = None
        attachment_mime = None

        try:
            # Populate EXIF GPS deterministically in RAM for image attachments
            for att in normalized_attachments:
                if att.kind == "document" and att.data_bytes and att.content_type.startswith("image/"):
                    att.exif_gps = extract_exif_gps(att.data_bytes)

            # 0. Dedicated RAM-only audio transcription (kept separate from deed/multimodal OCR)
            audio_attachments = [a for a in normalized_attachments if a.kind == "audio" and a.data_bytes]
            non_audio_attachments = [a for a in normalized_attachments if a.kind != "audio"]
            for audio_att in audio_attachments:
                audio_started = time.perf_counter()
                audio_payload = audio_att.data_bytes or b""
                audio_mime = audio_att.content_type
                audio_att.wipe()
                try:
                    transcription = await self._ai_gateway.transcribe_audio(
                        audio_payload,
                        audio_mime,
                        language=safe_lang,
                    )
                finally:
                    del audio_payload

                if transcription.degraded:
                    pre_steps.append(
                        TraceStep(
                            step_id="ATLAS_TRANSCRIBE_AUDIO",
                            level=1,
                            agent="atlas_action_agent",
                            tool="transcribe_audio",
                            status="degraded",
                            title="RAM-Only Voice Transcription",
                            summary=redact_pii_in_text(
                                transcription.degraded_reason or "Voice transcription unavailable."
                            ),
                            latency_ms=_elapsed_ms(audio_started),
                            details={"mime_type": audio_mime},
                        )
                    )
                    if not clean_msg and not non_audio_attachments:
                        return AtlasAssistResponse(
                            reply_text=sanitize_reply_text(
                                _localized_voice_degraded_reply(safe_lang, transcription.degraded_reason)
                            ),
                            transcript=None,
                            language=safe_lang,
                            detected_language=safe_lang,
                            blocked=False,
                            refused_off_topic=False,
                            citations=[],
                            ui_actions=[],
                            tools_called=[],
                            tool_trace=pre_steps,
                            degraded=True,
                            used_fallback=True,
                        )
                else:
                    piece = sanitize_reply_text(transcription.transcript)
                    transcript = f"{transcript} {piece}".strip() if transcript else piece
                    audio_detected_lang = transcription.detected_language
                    clean_msg = f"{clean_msg}\n{piece}".strip() if clean_msg else piece
                    if event_queue is not None and transcript:
                        event_queue.put_nowait(("transcript", {"transcript": transcript}))
                    step = TraceStep(
                        step_id="ATLAS_TRANSCRIBE_AUDIO",
                        level=1,
                        agent="atlas_action_agent",
                        tool="transcribe_audio",
                        status="ok",
                        title="RAM-Only Voice Transcription",
                        summary=f"Transcribed speech in RAM (language={audio_detected_lang}).",
                        latency_ms=_elapsed_ms(audio_started),
                        details={"detected_language": audio_detected_lang},
                    )
                    pre_steps.append(step)
                    if event_queue is not None:
                        event_queue.put_nowait(
                            (
                                "step",
                                {
                                    "step_id": step.step_id,
                                    "tool": step.tool,
                                    "state": "done",
                                    "status": step.status,
                                    "label": format_live_step_label(
                                        step.tool,
                                        step_summary=step.summary,
                                        state="done",
                                    ),
                                    "summary": step.summary,
                                    "step": step.model_dump(mode="json"),
                                },
                            )
                        )

            if clean_msg:
                detected = detect_input_dialect(clean_msg, safe_lang)
                if audio_detected_lang in {"si", "ta", "singlish", "tanglish"} and detected == safe_lang:
                    detected = audio_detected_lang
                reply_lang: LanguageCode = resolve_reply_language(detected, safe_lang)
            else:
                detected, reply_lang = _infer_language_from_history(safe_history, safe_lang)

            has_attachments = len(non_audio_attachments) > 0
            safe_screen_ctx = redact_pii(dict(screen_context or {}))

            # Apply returned GPS action_results into ephemeral screen_context so audit tools see them
            for res_item in safe_action_results:
                if not isinstance(res_item, dict):
                    continue
                if str(res_item.get("type") or "").upper() == "CAPTURE_GPS" and res_item.get("ok"):
                    data = res_item.get("data")
                    if isinstance(data, dict):
                        lat_val = data.get("lat")
                        lon_val = data.get("lon")
                        if (
                            isinstance(lat_val, (int, float))
                            and not isinstance(lat_val, bool)
                            and isinstance(lon_val, (int, float))
                            and not isinstance(lon_val, bool)
                            and math.isfinite(float(lat_val))
                            and math.isfinite(float(lon_val))
                        ):
                            safe_screen_ctx["geometry"] = {
                                "type": "Point",
                                "coordinates": [round(float(lon_val), 6), round(float(lat_val), 6)],
                            }
                            safe_screen_ctx["geometry_type"] = "Point"
                            safe_screen_ctx["center"] = {
                                "lat": round(float(lat_val), 6),
                                "lon": round(float(lon_val), 6),
                            }
                            acc_val = data.get("accuracy_m")
                            if (
                                isinstance(acc_val, (int, float))
                                and not isinstance(acc_val, bool)
                                and math.isfinite(float(acc_val))
                                and float(acc_val) >= 0.0
                            ):
                                safe_screen_ctx["gps_accuracy_m"] = float(acc_val)
                            if self._gis_index is not None:
                                hdx_gps = self._gis_index.lookup_hdx_adm4(safe_screen_ctx["geometry"])
                                safe_screen_ctx["hdx_gps_location"] = {
                                    "in_sri_lanka": hdx_gps.in_sri_lanka,
                                    "district": hdx_gps.district,
                                    "ds_division": hdx_gps.ds_division,
                                    "gn_division": hdx_gps.gn_division,
                                }

            # 0b. Handle explicit Yes/No confirmation card click or spoken/typed confirmation
            if active_tab == "watch" and tenant_uid:
                conf_id: str | None = None
                conf_decision: Literal["yes", "no"] | None = None
                fallback_card: dict[str, Any] | None = None
                if isinstance(confirmation_action, dict):
                    raw_cid = confirmation_action.get("confirmation_id")
                    raw_dec = str(confirmation_action.get("decision") or "").strip().lower()
                    if (
                        isinstance(raw_cid, str)
                        and 0 < len(raw_cid.strip()) <= 64
                        and raw_dec in ("yes", "no")
                    ):
                        conf_id = raw_cid.strip()
                        conf_decision = raw_dec  # type: ignore[assignment]
                        if isinstance(confirmation_action.get("card"), dict):
                            fallback_card = confirmation_action["card"]
                elif not has_attachments:
                    pending_conf = safe_screen_ctx.get("pending_confirmation")
                    if isinstance(pending_conf, dict):
                        raw_cid = pending_conf.get("confirmation_id")
                        spoken_dec = parse_confirmation_decision(clean_msg)
                        if (
                            isinstance(raw_cid, str)
                            and 0 < len(raw_cid.strip()) <= 64
                            and spoken_dec is not None
                        ):
                            conf_id = raw_cid.strip()
                            conf_decision = spoken_dec
                            fallback_card = pending_conf

                if conf_id and conf_decision:
                    return await self._execute_confirmed_mutation(
                        tenant_uid=tenant_uid,
                        decision=conf_decision,
                        confirmation_id=conf_id,
                        fallback_card=fallback_card,
                        language=reply_lang,
                        pre_steps=pre_steps,
                        detected_dialect=detected,
                        transcript=transcript,
                    )

            # 1. Server-enforced hard blocks (never invent GPS, never soften verdict, never sign-off/export)
            hard_block = check_hard_blocked_request(
                clean_msg,
                language=reply_lang,
                assistant_name=self._settings.assistant_name,
            )
            if hard_block.blocked:
                block_reply = hard_block.reason or ""
                block_suggestions: list[str] = []
                if hard_block.block_code == "BLOCK_SIGNOFF_EXPORT":
                    if reply_lang == "si":
                        block_suggestions = ["Export for EU (TRACES) විවෘත කරන්න"]
                    elif reply_lang == "ta":
                        block_suggestions = ["Export for EU (TRACES) திறக்கவும்"]
                    else:
                        block_suggestions = ["Open Export for EU (TRACES)"]
                elif (
                    hard_block.block_code == "BLOCK_VERDICT_SOFTENING"
                    and active_tab == "watch"
                    and tenant_uid
                ):
                    ref = extract_plot_ref(clean_msg)
                    if ref:
                        bid_raw = safe_screen_ctx.get("batch_id")
                        bid = str(bid_raw).strip() if isinstance(bid_raw, str) and bid_raw.strip() else None
                        try:
                            _, plots, _ = build_compact_group_snapshot(self._repo, tenant_uid, bid)
                            found = fuzzy_find_plot(plots, ref)
                            if found is not None:
                                verdict_str = effective_plot_verdict(found)
                                exp = str(found.get("explanation") or found.get("ui_label") or "").strip()
                                block_reply = (
                                    f"{block_reply} {found.get('plot_ref')} is {verdict_str}"
                                    + (f": {exp}" if exp else ".")
                                )
                        except BatchNotFoundError:
                            pass

                return AtlasAssistResponse(
                    reply_text=sanitize_reply_text(block_reply),
                    transcript=transcript,
                    language=reply_lang,
                    detected_language=detected,
                    blocked=True,
                    block_code=hard_block.block_code,
                    refused_off_topic=False,
                    suggestions=block_suggestions,
                    citations=[],
                    ui_actions=[],
                    pending_client_actions=[],
                    tools_called=[],
                    tool_trace=pre_steps,
                )

            # 2. Off-topic guardrail
            off_topic = check_off_topic_request(
                clean_msg,
                language=reply_lang,
                assistant_name=self._settings.assistant_name,
                has_attachment=has_attachments,
                has_history=bool(safe_history),
            )
            if off_topic.refused_off_topic:
                return AtlasAssistResponse(
                    reply_text=sanitize_reply_text(off_topic.reason or ""),
                    transcript=transcript,
                    language=reply_lang,
                    detected_language=detected,
                    blocked=False,
                    refused_off_topic=True,
                    suggestions=[],
                    citations=[],
                    ui_actions=[],
                    pending_client_actions=[],
                    tools_called=[],
                    tool_trace=pre_steps,
                )

            legacy_doc = (
                non_audio_attachments[0]
                if len(non_audio_attachments) == 1 and non_audio_attachments[0].kind == "document"
                else None
            )
            run_ctx = _AtlasRunContext(
                message=clean_msg,
                active_tab=active_tab,
                language=reply_lang,
                detected_dialect=detected,
                screen_context=safe_screen_ctx,
                tenant_uid=tenant_uid,
                history=safe_history,
                action_results=safe_action_results,
                transcript=transcript,
                attachment_bytes=legacy_doc.data_bytes if legacy_doc else None,
                attachment_mime=legacy_doc.content_type if legacy_doc else None,
                attachment_kind="document" if legacy_doc else None,
                attachments=non_audio_attachments,
                event_queue=event_queue,
            )

            # Tenant-scoped batch validation & compact group snapshot for Watch tab
            active_batch: dict[str, Any] | None = None
            active_plots: list[dict[str, Any]] = []
            group_snapshot = ""
            if active_tab == "watch":
                batch_id_raw = safe_screen_ctx.get("batch_id")
                batch_id = str(batch_id_raw).strip() if isinstance(batch_id_raw, str) and batch_id_raw.strip() else None
                active_batch, active_plots, group_snapshot = build_compact_group_snapshot(
                    self._repo,
                    tenant_uid,
                    batch_id,
                )
                run_ctx.active_plot_count = len(active_plots)

            adk_model, is_injected_double = self._resolve_adk_llm()

            if adk_model is not None:
                await self._run_adk_llm_agent(
                    run_ctx=run_ctx,
                    adk_model=adk_model,
                    is_injected_double=is_injected_double,
                    active_batch=active_batch,
                    active_plots=active_plots,
                    group_snapshot=group_snapshot,
                    enable_streaming=enable_streaming,
                )
            else:
                agent = _AtlasActionAgent(
                    name="atlas_action_agent",
                    description="Embedded compliance action agent with 8 ADK FunctionTools.",
                    service=self,
                    run_ctx=run_ctx,
                )
                session_service = InMemorySessionService()
                runner = Runner(
                    app_name=self._settings.app_name,
                    agent=agent,
                    session_service=session_service,
                    auto_create_session=True,
                )
                session_id = f"atlas_{uuid4().hex[:12]}"
                async for _event in runner.run_async(
                    user_id=tenant_uid or "tab1_user",
                    session_id=session_id,
                    new_message=genai_types.Content(
                        role="user",
                        parts=[genai_types.Part(text=clean_msg or "attachment_intake")],
                    ),
                ):
                    pass

            safe_actions = [
                AtlasUiAction(**item)
                for item in sanitize_ui_actions(run_ctx.raw_actions)
            ]
            safe_pending = [
                AtlasPendingClientAction(
                    action_id=str(item.get("action_id") or f"act_{idx}"),
                    type=item["type"],
                    payload=item["payload"],
                )
                for idx, item in enumerate(sanitize_ui_actions(run_ctx.pending_client_actions))
            ]
            raw_suggestions = list(run_ctx.suggestions)
            if _is_location_only_plot_check(run_ctx):
                chip_label = _ADD_DEED_CHIP_BY_LANG.get(reply_lang, _ADD_DEED_CHIP_BY_LANG["en"])
                deduped = [chip_label]
                seen_lower = {chip_label.lower()}
                for item in raw_suggestions:
                    cleaned_item = str(item or "").strip()
                    if cleaned_item and cleaned_item.lower() not in seen_lower:
                        deduped.append(cleaned_item)
                        seen_lower.add(cleaned_item.lower())
                raw_suggestions = deduped

            safe_suggestions = [
                s for s in (sanitize_reply_text(raw) for raw in raw_suggestions[:3]) if s
            ]

            return AtlasAssistResponse(
                reply_text=sanitize_reply_text(run_ctx.reply_text),
                transcript=transcript,
                language=reply_lang,
                detected_language=(
                    run_ctx.attachment_readings.detected_language
                    if run_ctx.attachment_readings
                    else (run_ctx.intake.detected_language if run_ctx.intake else run_ctx.detected_dialect)
                ),
                blocked=False,
                block_code=None,
                refused_off_topic=False,
                suggestions=safe_suggestions,
                citations=redact_pii(run_ctx.citations),
                ui_actions=safe_actions,
                pending_client_actions=safe_pending,
                tools_called=list(run_ctx.tools_called),
                tool_trace=pre_steps + list(run_ctx.tool_trace),
                matched_plots=redact_pii(run_ctx.matched_plots),
                intake=run_ctx.intake,
                audit_result=run_ctx.audit_result,
                fix_card=run_ctx.fix_card,
                rc123_checklist=run_ctx.rc123_checklist,
                watchdog_result=redact_pii(run_ctx.watchdog_result) if run_ctx.watchdog_result else None,
                confirmation_card=run_ctx.confirmation_card,
                import_preview=run_ctx.import_preview,
                import_summary=run_ctx.import_summary,
                draft_plots_review=run_ctx.draft_plots_review,
                proposed_pin=run_ctx.proposed_pin,
                attachment_readings=run_ctx.attachment_readings,
                degraded=run_ctx.degraded or any(step.status == "degraded" for step in pre_steps),
                used_fallback=run_ctx.used_fallback,
            )
        finally:
            for att in normalized_attachments:
                att.wipe()
            normalized_attachments.clear()
