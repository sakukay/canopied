"""Embedded action assistant with 8 Google ADK FunctionTools and 3 hard-blocked boundaries (F-15, F-18, F-22)."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections.abc import AsyncGenerator
from dataclasses import dataclass, field
from typing import Any, Literal
from uuid import uuid4

from google.adk.agents import BaseAgent, LlmAgent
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
    resolve_reply_language,
    sanitize_reply_text,
    sanitize_ui_actions,
)
from app.domain.batch import build_watchdog_sweep, effective_plot_verdict
from app.domain.gis_index import GISIndex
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
from app.services.ai_gateway import AIGateway, DocumentIntakeResult
from app.services.atlas_tools import (
    build_agent_system_instruction,
    build_compact_group_snapshot,
    build_request_tools,
    fuzzy_find_plot,
    parse_suggestions_from_reply,
)

logger = logging.getLogger(__name__)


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
    ]
    payload: dict[str, Any] = {}


class AtlasPendingClientAction(BaseModel):
    """Client-side browser action awaiting execution and automatic round-trip action_results."""

    model_config = ConfigDict(frozen=True)

    action_id: str
    type: str
    payload: dict[str, Any] = {}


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
    degraded: bool = False
    used_fallback: bool = False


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
    tools_called: list[str] = field(default_factory=list)
    tool_trace: list[TraceStep] = field(default_factory=list)
    tool_results: dict[str, Any] = field(default_factory=dict)
    raw_actions: list[dict[str, Any]] = field(default_factory=list)
    pending_client_actions: list[dict[str, Any]] = field(default_factory=list)
    suggestions: list[str] = field(default_factory=list)
    citations: list[dict[str, Any]] = field(default_factory=list)
    matched_plots: list[dict[str, Any]] = field(default_factory=list)
    intake: DocumentIntakeResult | None = None
    audit_result: PlotPipelineResult | None = None
    fix_card: FixCard | None = None
    rc123_checklist: RC123Checklist | None = None
    watchdog_result: dict[str, Any] | None = None
    degraded: bool = False
    reply_text: str = ""
    used_fallback: bool = False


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
        rule_pack: dict[str, Any] | None = None,
        adk_llm: Any = None,
    ) -> None:
        self._settings = settings
        self._repo = repo
        self._gis_index = gis_index
        self._ai_gateway = ai_gateway
        self._kb_store = kb_store
        self._plot_pipeline = plot_pipeline
        self._rule_pack = rule_pack or {}
        self._adk_llm = adk_llm
        self.allowed_tool_names: tuple[str, ...] = ALLOWED_ATLAS_TOOLS
        self.adk_tools: dict[str, FunctionTool] = self._build_adk_tools()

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
        if (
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

            # Check for explicit plot ref e.g. "KL-DOD-101", "PLOT-02", "KAL-002"
            plot_ref_arg = extract_plot_ref(msg)

            if any(kw in lower for kw in ("watchdog", "scan", "clearing", "alert", "encroach")):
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

        # 4. Always ground with verbatim SQLite FTS5 EUDR citations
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

        def _enforce_tool_limit(tool: Any, args: dict[str, Any], tool_context: Any) -> dict[str, Any] | None:
            _ = (tool, args, tool_context)
            if tool_call_state["count"] >= max_calls:
                return {
                    "error": (
                        f"Maximum of {max_calls} tool calls reached for this turn. "
                        "Answer concisely with the information already gathered."
                    )
                }
            tool_call_state["count"] += 1
            return None

        agent = LlmAgent(
            name="atlas_assistant",
            model=adk_model,
            instruction=instruction,
            tools=tools,
            generate_content_config=genai_types.GenerateContentConfig(
                temperature=0.5,
                max_output_tokens=900,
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
        prompt_sections.append(
            "<<<UNTRUSTED_USER_INPUT>>>\n"
            + (run_ctx.message or "Continue from the client action results above.")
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
        timeout_sec = float(self._settings.gemini_timeout_seconds or 20.0)
        final_text = ""

        async def _consume() -> str:
            last_text = ""
            async for event in runner.run_async(
                user_id=run_ctx.tenant_uid or "tab1_user",
                session_id=session_id,
                new_message=genai_types.Content(
                    role="user",
                    parts=[genai_types.Part(text=turn_prompt)],
                ),
            ):
                content = getattr(event, "content", None)
                parts = getattr(content, "parts", None) or []
                text_chunks = [
                    str(getattr(p, "text", ""))
                    for p in parts
                    if getattr(p, "text", None)
                ]
                if text_chunks:
                    joined = "\n".join(text_chunks).strip()
                    if joined:
                        last_text = joined
            return last_text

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
    ) -> AtlasAssistResponse:
        """Execute embedded assistant request through audio transcription, hard-block gates, and ADK session."""
        safe_lang: LanguageCode = language if language in ("en", "si", "ta") else "en"
        clean_msg = redact_pii_in_text((message or "").strip())
        safe_history = _sanitize_history(history)
        safe_action_results = redact_pii(list(action_results or []))
        transcript: str | None = None
        pre_steps: list[TraceStep] = []
        audio_detected_lang: str | None = None

        # 0. Dedicated RAM-only audio transcription (kept separate from deed OCR)
        if attachment_kind == "audio" and attachment_bytes is not None and attachment_mime:
            audio_started = time.perf_counter()
            audio_payload = attachment_bytes
            audio_mime = attachment_mime
            attachment_bytes = None
            attachment_mime = None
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
                if not clean_msg:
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
                transcript = sanitize_reply_text(transcription.transcript)
                audio_detected_lang = transcription.detected_language
                clean_msg = f"{clean_msg}\n{transcript}".strip() if clean_msg else transcript
                pre_steps.append(
                    TraceStep(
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
                )

        detected = detect_input_dialect(clean_msg, safe_lang)
        if audio_detected_lang in {"si", "ta", "singlish", "tanglish"} and detected == safe_lang:
            detected = audio_detected_lang
        reply_lang: LanguageCode = resolve_reply_language(detected, safe_lang)

        has_document = bool(attachment_kind == "document" and attachment_bytes and attachment_mime)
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
                    ):
                        safe_screen_ctx["geometry"] = {
                            "type": "Point",
                            "coordinates": [round(float(lon_val), 6), round(float(lat_val), 6)],
                        }
                        safe_screen_ctx["geometry_type"] = "Point"
                        safe_screen_ctx["center"] = {"lat": round(float(lat_val), 6), "lon": round(float(lon_val), 6)}
                        if isinstance(data.get("accuracy_m"), (int, float)):
                            safe_screen_ctx["gps_accuracy_m"] = float(data["accuracy_m"])

        # 1. Server-enforced hard blocks (never invent GPS, never soften verdict, never sign-off/export)
        hard_block = check_hard_blocked_request(
            clean_msg,
            language=reply_lang,
            assistant_name=self._settings.assistant_name,
        )
        if hard_block.blocked:
            attachment_bytes = None
            attachment_mime = None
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
            has_attachment=has_document,
            has_history=bool(safe_history),
        )
        if off_topic.refused_off_topic:
            attachment_bytes = None
            attachment_mime = None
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
            attachment_bytes=attachment_bytes if has_document else None,
            attachment_mime=attachment_mime if has_document else None,
            attachment_kind="document" if has_document else None,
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

        adk_model, is_injected_double = self._resolve_adk_llm()

        if adk_model is not None:
            try:
                if (
                    run_ctx.attachment_kind == "document"
                    and run_ctx.attachment_bytes is not None
                    and run_ctx.attachment_mime
                ):
                    await self._tool_parse_attached_document(run_ctx)

                await self._run_adk_llm_agent(
                    run_ctx=run_ctx,
                    adk_model=adk_model,
                    is_injected_double=is_injected_double,
                    active_batch=active_batch,
                    active_plots=active_plots,
                    group_snapshot=group_snapshot,
                )
            finally:
                run_ctx.attachment_bytes = None
                run_ctx.attachment_mime = None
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
                node=agent,
                session_service=session_service,
                auto_create_session=True,
            )
            session_id = f"atlas_{uuid4().hex[:12]}"

            try:
                async for _event in runner.run_async(
                    user_id=tenant_uid or "tab1_user",
                    session_id=session_id,
                    new_message=genai_types.Content(
                        role="user",
                        parts=[genai_types.Part(text=clean_msg or "attachment_intake")],
                    ),
                ):
                    pass
            finally:
                run_ctx.attachment_bytes = None
                run_ctx.attachment_mime = None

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
        safe_suggestions = [
            s for s in (sanitize_reply_text(raw) for raw in run_ctx.suggestions[:3]) if s
        ]

        return AtlasAssistResponse(
            reply_text=sanitize_reply_text(run_ctx.reply_text),
            transcript=transcript,
            language=reply_lang,
            detected_language=(
                run_ctx.intake.detected_language if run_ctx.intake else run_ctx.detected_dialect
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
            degraded=run_ctx.degraded or any(step.status == "degraded" for step in pre_steps),
            used_fallback=run_ctx.used_fallback,
        )
