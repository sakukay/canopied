"""Request-bound ADK LlmAgent tools, fuzzy search, compact group snapshot, and prompt helpers (F-22)."""

from __future__ import annotations

import difflib
import math
import re
import time
from collections.abc import Callable
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any, Literal
from uuid import uuid4

from app.core.rate_limit import issue_continuation_action_id
from app.domain.arp import convert_arp_to_ha
from app.domain.atlas_policy import FORBIDDEN_FORM_KEYS, extract_plot_ref, sanitize_reply_text
from app.domain.batch import (
    derive_plot_ledger_key,
    effective_plot_verdict,
    evaluate_batch_volume_and_ledger,
)
from app.domain.exif_gps import extract_explicit_coords_from_text
from app.domain.geometry import validate_traces_geometry
from app.domain.permit import check_gps_vs_deed_location_guard, validate_and_normalize_permit_code
from app.domain.pii import redact_pii, redact_pii_in_text
from app.domain.remediation import LanguageCode, build_rc123_checklist
from app.domain.rrisl import DEFAULT_AMBER_MAX, DEFAULT_GREEN_MAX, evaluate_rrisl_yield
from app.domain.upload_parser import parse_structured_plot_files
from app.services.ai_gateway import DocumentIntakeResult

if TYPE_CHECKING:
    from app.db.firestore_repo import FirestoreRepository
    from app.services.atlas_agent import AtlasAgentService, _AtlasRunContext

_GENERIC_RESERVE_WORDS: frozenset[str] = frozenset(
    {
        "forest",
        "reserve",
        "national",
        "park",
        "sanctuary",
        "strict",
        "natural",
        "protected",
        "wilderness",
        "area",
        "heritage",
    }
)

_SUGGESTIONS_LINE_RE = re.compile(r"(?im)^\s*SUGGESTIONS\s*:\s*(.+?)\s*$")


def _clean_reserve_tokens(raw: str) -> list[str]:
    tokens = re.findall(r"[a-z0-9]+", (raw or "").lower())
    return [t for t in tokens if t and t not in _GENERIC_RESERVE_WORDS]


def fuzzy_match_reserve(query: str, reserve_name: str) -> bool:
    """Match reserve queries including minor typos such as 'hurlu forest' -> 'Hurulu Forest Reserve'."""
    q_raw = (query or "").strip().lower()
    r_raw = (reserve_name or "").strip().lower()
    if not q_raw or not r_raw:
        return False
    if q_raw in r_raw:
        return True

    q_tokens = _clean_reserve_tokens(q_raw)
    r_tokens = _clean_reserve_tokens(r_raw)
    if not q_tokens:
        q_tokens = re.findall(r"[a-z0-9]+", q_raw)
    if not r_tokens:
        r_tokens = re.findall(r"[a-z0-9]+", r_raw)
    if not q_tokens or not r_tokens:
        return False

    q_joined = " ".join(q_tokens)
    r_joined = " ".join(r_tokens)
    if q_joined in r_joined:
        return True

    for qt in q_tokens:
        for rt in r_tokens:
            if qt == rt or qt in rt or rt in qt:
                return True
            if difflib.SequenceMatcher(None, qt, rt).ratio() >= 0.72:
                return True

    return difflib.SequenceMatcher(None, q_joined, r_joined).ratio() >= 0.65


def fuzzy_find_plot(plots: list[dict[str, Any]], query: str) -> dict[str, Any] | None:
    """Find the best matching active plot by plot_id, plot_ref, owner_name, or village/GN."""
    raw = (query or "").strip()
    if not raw or not plots:
        return None
    q_lower = raw.lower()
    q_norm = re.sub(r"[\s_-]+", "", q_lower)

    # 1. Exact id / ref
    for plot in plots:
        if str(plot.get("plot_id") or "").strip().lower() == q_lower:
            return plot
        if str(plot.get("plot_ref") or "").strip().lower() == q_lower:
            return plot

    # 2. Normalized ref or suffix match (e.g. DOD-101 matches KL-DOD-101)
    for plot in plots:
        ref = str(plot.get("plot_ref") or "").strip().lower()
        ref_norm = re.sub(r"[\s_-]+", "", ref)
        if ref_norm == q_norm or (len(q_norm) >= 4 and (ref_norm.endswith(q_norm) or q_lower in ref)):
            return plot

    # 3. Substring on owner_name or admin_unit / district
    for plot in plots:
        haystack = " ".join(
            [
                str(plot.get("owner_name") or ""),
                str(plot.get("admin_unit") or plot.get("gn_division") or ""),
                str(plot.get("district") or ""),
            ]
        ).lower()
        if q_lower in haystack:
            return plot

    # 4. Fuzzy sequence matching against refs, owners, and villages
    candidates: list[tuple[str, dict[str, Any]]] = []
    for plot in plots:
        for field in (
            str(plot.get("plot_ref") or ""),
            str(plot.get("owner_name") or ""),
            str(plot.get("admin_unit") or plot.get("gn_division") or ""),
        ):
            clean_field = field.strip().lower()
            if clean_field:
                candidates.append((clean_field, plot))

    keys = [c[0] for c in candidates]
    close = difflib.get_close_matches(q_lower, keys, n=1, cutoff=0.6)
    if close:
        target = close[0]
        for key, plot in candidates:
            if key == target:
                return plot
    return None


def parse_suggestions_from_reply(raw_text: str) -> tuple[str, list[str]]:
    """Extract up to 3 tap-able suggestions from a trailing SUGGESTIONS: line."""
    text = (raw_text or "").strip()
    if not text:
        return "", []

    suggestions: list[str] = []
    kept_lines: list[str] = []
    for line in text.splitlines():
        match = _SUGGESTIONS_LINE_RE.match(line)
        if match:
            raw_items = match.group(1).split("|")
            for item in raw_items:
                cleaned = sanitize_reply_text(item.strip(" -*\t\"'<>"))
                if cleaned and len(cleaned) <= 80 and cleaned not in suggestions:
                    suggestions.append(cleaned)
                    if len(suggestions) >= 3:
                        break
        else:
            kept_lines.append(line)

    body = "\n".join(kept_lines).strip()
    return body, suggestions[:3]


def build_compact_group_snapshot(
    repo: FirestoreRepository,
    tenant_uid: str | None,
    batch_id: str | None,
) -> tuple[dict[str, Any] | None, list[dict[str, Any]], str]:
    """Load the tenant-scoped active batch and format a compact plot snapshot without raw UUIDs."""
    from app.services.atlas_agent import BatchNotFoundError

    if not tenant_uid:
        return None, [], "No authenticated workspace."

    all_batches = repo.list_batches(tenant_uid, limit=25, offset=0)
    target_batch: dict[str, Any] | None = None
    if batch_id:
        target_batch = repo.get_batch(tenant_uid, batch_id)
        if target_batch is None:
            raise BatchNotFoundError("Batch not found.")
    elif all_batches:
        target_batch = all_batches[0]

    if target_batch is None:
        return None, [], "Active workspace has no saved supplier groups yet."

    bid = str(target_batch.get("batch_id") or "")
    all_plots = repo.list_plots(tenant_uid, bid)
    active_plots = [p for p in all_plots if not p.get("removed_from_shipment")]

    green_c = sum(1 for p in active_plots if effective_plot_verdict(p) == "GREEN")
    amber_c = sum(1 for p in active_plots if effective_plot_verdict(p) == "AMBER")
    red_c = sum(1 for p in active_plots if effective_plot_verdict(p) == "RED")
    total_ha = round(sum(max(0.0, float(p.get("area_ha") or 0.0)) for p in active_plots), 2)

    label = str(target_batch.get("label") or "Current group")
    status = str(target_batch.get("status") or "READY")
    hs_code = str(target_batch.get("hs_code") or "4001")
    nr_pct = round(float(target_batch.get("commodity_content_ratio") or 1.0) * 100.0, 1)
    net_mass_kg = float(target_batch.get("net_mass_kg") or 0.0)

    other_labels = [
        str(b.get("label"))
        for b in all_batches
        if str(b.get("batch_id") or "") != bid and b.get("label")
    ][:5]

    lines = [
        f"Active group: {label} (status={status}, {len(active_plots)} active plots, {total_ha:.2f} ha; "
        f"Ready/GREEN={green_c}, Review/AMBER={amber_c}, Not ready/RED={red_c})",
        f"Current customs config: HS {hs_code}, {nr_pct:g}% natural rubber, {net_mass_kg:g} kg net mass.",
    ]
    if other_labels:
        lines.append("Other groups in workspace: " + ", ".join(other_labels))
    lines.append("Plots (up to 50):")
    for plot in active_plots[:50]:
        ref = str(plot.get("plot_ref") or plot.get("plot_id") or "PLOT")
        village = str(plot.get("admin_unit") or plot.get("gn_division") or "Unknown")
        district = str(plot.get("district") or "")
        verdict = effective_plot_verdict(plot)
        area = float(plot.get("area_ha") or 0.0)
        res_name = str(plot.get("nearest_reserve_name") or "none")
        km = plot.get("nearest_reserve_km")
        km_str = "0.0 km OVERLAP" if plot.get("wdpa_overlap") else (
            f"{float(km):.1f} km" if km is not None else "unknown km"
        )
        loss = float(plot.get("post_2020_loss_ha") or 0.0)
        permit = str(plot.get("permit_code") or "no permit")
        lines.append(
            f"- {ref} | {village}, {district} | {verdict} | {area:.2f} ha | "
            f"{km_str} to {res_name} | post-2020 loss {loss:.2f} ha | {permit}"
        )

    return target_batch, active_plots, redact_pii_in_text("\n".join(lines))


def build_group_overview_data(
    batch: dict[str, Any] | None,
    plots: list[dict[str, Any]],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Deterministically summarize active group counts, clearing area, and closest-to-reserve plot."""
    if batch is None:
        return {"has_group": False, "message": "No active supplier group is loaded yet."}, []

    green = [p for p in plots if effective_plot_verdict(p) == "GREEN"]
    amber = [p for p in plots if effective_plot_verdict(p) == "AMBER"]
    red = [p for p in plots if effective_plot_verdict(p) == "RED"]
    total_ha = round(sum(max(0.0, float(p.get("area_ha") or 0.0)) for p in plots), 2)
    green_ha = round(sum(max(0.0, float(p.get("area_ha") or 0.0)) for p in green), 2)
    clearing_ha = round(sum(max(0.0, float(p.get("post_2020_loss_ha") or 0.0)) for p in plots), 2)
    flagged = [_plot_state_snapshot(p) for p in (red + amber)[:10]]

    pool_for_closest = (red + amber) or plots
    closest_summary: dict[str, Any] | None = None
    with_reserve = [
        p
        for p in pool_for_closest
        if p.get("wdpa_overlap") or p.get("nearest_reserve_km") is not None
    ]
    if with_reserve:
        closest_raw = min(
            with_reserve,
            key=lambda p: (
                0 if p.get("wdpa_overlap") else 1,
                float(p.get("nearest_reserve_km") if p.get("nearest_reserve_km") is not None else 9999.0),
            ),
        )
        km_val = closest_raw.get("nearest_reserve_km")
        closest_summary = redact_pii(
            {
                "plot_ref": str(closest_raw.get("plot_ref") or closest_raw.get("plot_id") or ""),
                "nearest_reserve_name": closest_raw.get("nearest_reserve_name"),
                "nearest_reserve_km": (
                    0.0
                    if closest_raw.get("wdpa_overlap")
                    else (round(float(km_val), 1) if km_val is not None else None)
                ),
                "wdpa_overlap": bool(closest_raw.get("wdpa_overlap")),
                "verdict": effective_plot_verdict(closest_raw),
            }
        )

    overview = redact_pii(
        {
            "has_group": True,
            "batch_id": str(batch.get("batch_id") or ""),
            "group_label": str(batch.get("label") or "Current group"),
            "status": str(batch.get("status") or "READY"),
            "is_locked": batch.get("status") == "APPROVED",
            "active_plot_count": len(plots),
            "ready_green_count": len(green),
            "review_amber_count": len(amber),
            "not_ready_red_count": len(red),
            "total_area_ha": total_ha,
            "forest_free_verified_ha": green_ha,
            "post_2020_clearing_ha": clearing_ha,
            "closest_reserve_plot": closest_summary,
            "flagged_plots": [
                {
                    "plot_ref": p.get("plot_ref"),
                    "admin_unit": p.get("admin_unit"),
                    "district": p.get("district"),
                    "verdict": p.get("verdict"),
                    "nearest_reserve_name": p.get("nearest_reserve_name"),
                    "nearest_reserve_km": p.get("nearest_reserve_km"),
                    "post_2020_loss_ha": p.get("post_2020_loss_ha"),
                    "ui_label": p.get("ui_label"),
                }
                for p in flagged
            ],
        }
    )
    return overview, flagged


def build_proactive_group_opener(
    *,
    repo: FirestoreRepository,
    tenant_uid: str,
    batch_id: str | None = None,
    language: LanguageCode = "en",
) -> dict[str, Any]:
    """Build a concise one-line proactive group opener and 2-3 tap-able chips from deterministic overview data."""
    lang: LanguageCode = language if language in ("en", "si", "ta") else "en"
    target_batch, active_plots, _ = build_compact_group_snapshot(repo, tenant_uid, batch_id)
    overview, _ = build_group_overview_data(target_batch, active_plots)

    if not overview.get("has_group"):
        opener_map = {
            "en": "No supplier group loaded yet. Upload plots or load a sample group to start.",
            "si": "තවම සැපයුම් කණ්ඩායමක් පූරණය කර නැත. ආරම්භ කිරීමට ඉඩම් උඩුගත කරන්න හෝ නියැදි කණ්ඩායමක් පූරණය කරන්න.",
            "ta": "விநியோகக் குழு இன்னும் ஏற்றப்படவில்லை. தொடங்க நிலங்களைப் பதிவேற்றவும் அல்லது மாதிரி குழுவை ஏற்றவும்.",
        }
        sug_map = {
            "en": ["Load a sample group", "Upload supplier plots", "What does EUDR require?"],
            "si": ["නියැදි කණ්ඩායමක් පූරණය කරන්න", "ඉඩම් ගොනුවක් උඩුගත කරන්න", "EUDR නීති මොනවාද?"],
            "ta": ["மாதிரி குழுவை ஏற்று", "நிலங்களைப் பதிவேற்று", "EUDR விதிகள் என்ன?"],
        }
        return {
            "has_group": False,
            "batch_id": None,
            "group_label": None,
            "opener_text": sanitize_reply_text(opener_map[lang]),
            "suggestions": [sanitize_reply_text(s) for s in sug_map[lang]],
            "active_plot_count": 0,
            "ready_green_count": 0,
            "review_amber_count": 0,
            "not_ready_red_count": 0,
            "closest_reserve_plot_ref": None,
            "closest_reserve_name": None,
            "closest_reserve_km": None,
        }

    bid = str(overview.get("batch_id") or "")
    label = str(overview.get("group_label") or "Current group")
    total = int(overview.get("active_plot_count") or 0)
    green_c = int(overview.get("ready_green_count") or 0)
    amber_c = int(overview.get("review_amber_count") or 0)
    red_c = int(overview.get("not_ready_red_count") or 0)
    flagged_c = amber_c + red_c
    is_locked = bool(overview.get("is_locked"))
    closest = overview.get("closest_reserve_plot") if isinstance(overview.get("closest_reserve_plot"), dict) else None
    closest_ref = str(closest.get("plot_ref") or "").strip() if closest else ""
    closest_res = str(closest.get("nearest_reserve_name") or "").strip() if closest else ""
    closest_km = closest.get("nearest_reserve_km") if closest else None

    if total == 0:
        opener_map = {
            "en": f"{label} has no active plots yet. Want to add or upload plots?",
            "si": f"{label} කණ්ඩායමේ තවම සක්‍රීය ඉඩම් නොමැත. ඉඩම් එක් කිරීමට හෝ උඩුගත කිරීමට අවශ්‍යද?",
            "ta": f"{label} குழுவில் இன்னும் செயலில் உள்ள நிலங்கள் இல்லை. நிலங்களைச் சேர்க்கவோ பதிவேற்றவோ வேண்டுமா?",
        }
        sug_map = {
            "en": ["Open Upload plots", "Add a plot on the map", "Load a sample group"],
            "si": ["ඉඩම් උඩුගත කිරීම අරින්න", "සිතියමේ ඉඩමක් එක් කරන්න", "නියැදි කණ්ඩායමක් පූරණය කරන්න"],
            "ta": ["நிலப் பதிவேற்றத்தைத் திற", "வரைபடத்தில் நிலம் சேர்", "மாதிரி குழுவை ஏற்று"],
        }
    elif flagged_c > 0:
        if closest_ref and (closest_res or closest_km is not None):
            opener_map = {
                "en": (
                    f"{flagged_c} plot needs attention. Want me to open the closest to a reserve?"
                    if flagged_c == 1
                    else f"{flagged_c} plots need attention. Want me to open the closest to a reserve?"
                ),
                "si": f"ඉඩම් {flagged_c} ක අවධානය යොමු කළ යුතු ගැටළු ඇත. රක්ෂිතයට ආසන්නතම ඉඩම විවෘත කරන්නද?",
                "ta": f"{flagged_c} நிலங்களுக்கு கவனம் தேவை. காட்டுக்கு மிக அருகில் உள்ள நிலத்தைத் திறக்கட்டுமா?",
            }
        else:
            opener_map = {
                "en": (
                    "1 plot needs attention. Want me to inspect it?"
                    if flagged_c == 1
                    else f"{flagged_c} plots need attention. Want me to show only flagged plots?"
                ),
                "si": f"ඉඩම් {flagged_c} ක අවධානය යොමු කළ යුතු ගැටළු ඇත. එම ඉඩම් පමණක් පෙන්වන්නද?",
                "ta": f"{flagged_c} நிலங்களுக்கு கவனம் தேவை. அவற்றை மட்டும் காட்டட்டுமா?",
            }
        if lang == "si":
            first_chip = f"{closest_ref} විවෘත කර හේතුව පැහැදිලි කරන්න" if closest_ref else "අවධානය අවශ්‍ය ඉඩම් පෙන්වන්න"
            sug_list = [first_chip, "සැලකිය යුතු ඉඩම් පෙරන්න", "වන විනාශ පරීක්ෂාව අරඹන්න"]
        elif lang == "ta":
            first_chip = f"{closest_ref} திறந்து காரணத்தை விளக்கு" if closest_ref else "கவனம் தேவையான நிலங்களைக் காட்டு"
            sug_list = [first_chip, "கவனம் தேவையானவற்றை மட்டும் காட்டு", "காடு அழிப்புச் சோதனை நடத்து"]
        else:
            first_chip = f"Open {closest_ref} and explain why" if closest_ref else "Show plots that need review"
            second_chip = "Show only plots that need attention" if red_c and amber_c else (
                "Show only not ready plots" if red_c > 0 else "Show only plots needing review"
            )
            sug_list = [first_chip, second_chip, "Scan for forest clearing"]
        sug_map = {lang: sug_list}
    elif is_locked:
        opener_map = {
            "en": f"All {total} plots in {label} are approved and locked for EU export.",
            "si": f"{label} හි සියලු ඉඩම් {total} ම අනුමත කර EU අපනයනය සඳහා අගුළු දමා ඇත.",
            "ta": f"{label} குழுவின் அனைத்து {total} நிலங்களும் அங்கீகரிக்கப்பட்டு EU ஏற்றுமதிக்குப் பூட்டப்பட்டுள்ளன.",
        }
        sug_map = {
            "en": ["Check yearly rubber headroom", "Print audit report", "Show Export for EU"],
            "si": ["වාර්ෂික රබර් ප්‍රමාණ සීමාව බලන්න", "විගණන වාර්තාව මුද්‍රණය කරන්න", "EU අපනයන පිටුව පෙන්වන්න"],
            "ta": ["ஆண்டு இறப்பர் வரம்பைச் சரிபார்", "தணிக்கை அறிக்கை அச்சிடு", "EU ஏற்றுமதிப் பகுதியைக் காட்டு"],
        }
    else:
        opener_map = {
            "en": f"All {total} plots are forest-free and ready. Want to check rubber volume headroom or open Export?",
            "si": f"සියලු ඉඩම් {total} ම වන හානියෙන් තොරව සූදානම්. රබර් පරිමා සීමාව හෝ අපනයන පිටුව පරීක්ෂා කරන්නද?",
            "ta": f"அனைத்து {total} நிலங்களும் காடழிப்பு இல்லாமல் தயாராக உள்ளன. இறப்பர் அளவு வரம்பு அல்லது ஏற்றுமதியைச் சரிபார்க்கட்டுமா?",
        }
        sug_map = {
            "en": ["Check rubber volume headroom", "Open Export for EU", "Scan for forest clearing"],
            "si": ["රබර් පරිමා සීමාව පරීක්ෂා කරන්න", "EU අපනයන පිටුව අරින්න", "වන විනාශ පරීක්ෂාව අරඹන්න"],
            "ta": ["இறப்பர் அளவு வரம்பைச் சரிபார்", "EU ஏற்றுமதியைத் திற", "காடு அழிப்புச் சோதனை நடத்து"],
        }

    clean_suggestions = [s for s in (sanitize_reply_text(x) for x in sug_map[lang]) if s][:3]
    return {
        "has_group": True,
        "batch_id": bid or None,
        "group_label": sanitize_reply_text(label),
        "opener_text": sanitize_reply_text(opener_map[lang]),
        "suggestions": clean_suggestions,
        "active_plot_count": total,
        "ready_green_count": green_c,
        "review_amber_count": amber_c,
        "not_ready_red_count": red_c,
        "closest_reserve_plot_ref": closest_ref or None,
        "closest_reserve_name": closest_res or None,
        "closest_reserve_km": closest_km,
    }


def format_live_step_label(
    tool: str,
    *,
    args: dict[str, Any] | None = None,
    step_summary: str | None = None,
    active_plot_count: int | None = None,
    state: Literal["running", "done"] = "running",
) -> str:
    """Format a concise, PII-masked human step chip label for live streaming progress."""
    _ = state
    safe_args = args or {}
    summary_text = str(step_summary or "")
    tool_key = (tool or "").strip()
    label = ""

    if tool_key == "get_group_overview":
        if active_plot_count and active_plot_count > 0:
            label = f"Reading your {active_plot_count} plots"
        else:
            label = "Reading your group"
    elif tool_key == "find_plots":
        if (
            safe_args.get("max_km_to_reserve") is not None
            or safe_args.get("reserve_name")
            or "reserve" in summary_text.lower()
        ):
            label = "Measuring distance to reserves"
        else:
            label = "Searching group plots"
    elif tool_key == "open_plot":
        ref = str(safe_args.get("plot_ref_or_name") or "").strip() or (extract_plot_ref(summary_text) or "")
        label = f"Opening {ref}" if ref else "Opening plot on map"
    elif tool_key == "get_plot":
        ref = str(safe_args.get("plot_ref_or_name") or "").strip() or (extract_plot_ref(summary_text) or "")
        label = f"Inspecting {ref}" if ref else "Inspecting plot details"
    elif tool_key == "get_yield_headroom":
        label = "Checking yearly rubber limit"
    elif tool_key in {"search_eudr_rules", "search_eudr_knowledge_base"}:
        label = "Checking official EUDR rules"
    elif tool_key in {"run_forest_sweep", "run_watchdog_sweep"}:
        label = "Scanning for forest clearing"
    elif tool_key == "filter_plots":
        label = "Filtering plots on map"
    elif tool_key == "switch_view":
        label = "Switching view"
    elif tool_key == "read_attachments":
        label = "Reading attached photos and documents"
    elif tool_key == "run_plot_audit":
        label = "Running full plot check"
    elif tool_key == "center_map_on_village":
        label = "Centering map on village"
    elif tool_key == "fill_plot_form":
        label = "Filling plot form fields"
    elif tool_key == "fill_add_plot_form":
        label = "Filling Add Plot form"
    elif tool_key == "get_add_plot_state":
        label = "Checking Add Plot form"
    elif tool_key == "use_device_location":
        label = "Reading device GPS"
    elif tool_key == "transcribe_audio":
        label = "Listening to voice recording"
    elif tool_key == "import_plots_from_files":
        label = "Parsing attached plot files"
    else:
        cleaned = tool_key.replace("_", " ").strip()
        label = (cleaned[:1].upper() + cleaned[1:]) if cleaned else "Checking details"

    safe = sanitize_reply_text(redact_pii_in_text(label)).strip()
    if len(safe) > 72:
        safe = safe[:69].rstrip() + "..."
    return safe or "Checking details"


_PAPER_DETAIL_KEYS: tuple[str, ...] = (
    "owner_name",
    "permit_code",
    "rdd_reference_id",
    "deed_arp",
    "acres",
    "roods",
    "perches",
)


def has_missing_paper_details(screen_context: dict[str, Any], has_intake: bool) -> bool:
    """Return True when a Plot Check ran without deed/permit/A-R-P paper details or Tier 3."""
    if has_intake:
        return False
    ctx_tier = screen_context.get("legality_tier")
    if ctx_tier == 3:
        return False
    if ctx_tier not in (1, 2):
        return True
    return not any(screen_context.get(k) not in (None, "", 0, 0.0) for k in _PAPER_DETAIL_KEYS)


def build_agent_system_instruction(
    *,
    active_tab: Literal["check", "watch"],
    language: str,
    assistant_name: str,
    app_name: str,
) -> str:
    """Build the concise human-first ADK LlmAgent system instruction (Plan Section 1C)."""
    lang_name = {"en": "English", "si": "Sinhala", "ta": "Tamil"}.get(language, "English")
    safe_assistant = (assistant_name or "Assistant").strip() or "Assistant"
    safe_app = (app_name or "App").strip() or "App"

    tab_notes = (
        (
            "Current surface: Forest Watch.\n"
            "- Answer from the active group's real data first using your read tools.\n"
            "- Guided Add-Plot workflow (follow cleanly: Documents -> Location -> Review -> Confirm & Save) "
            "without unrequested KB lectures:\n"
            "  * ATTACHMENTS FIRST (MANDATORY): Whenever photos or PDFs are attached on Forest Watch, ALWAYS "
            "call read_attachments() FIRST before any other tool so all RAM-only files are read in one pass. "
            "Do NOT call search_eudr_rules() unless the user explicitly asked a regulatory/EUDR question.\n"
            "  * SINGLE-PLOT VS SUPPLIER LIST: After read_attachments(), if intake_mode is 'supplier_list' "
            "(multiple rows in supplier_list_rows), call draft_plots_from_list() for human review without saving. "
            "Otherwise, for a single-plot deed and/or RDD permit pair, call fill_add_plot_form() with all "
            "reconciled fields (flagging low_confidence_fields) so the Add Plot drawer opens pre-filled, and "
            "call center_map_on_village() if village/GN is known. Never leave extracted values only in chat.\n"
            "  * PERMIT & TIER INTEGRITY: Accept ONLY valid 7-part RDD permit codes "
            "(YYYY/cycle/NP|RP/range/S|E/DISTRICT/serial). Never write placeholder or prose strings like "
            "'Title deed' or 'Not provided' into permit_code. Deed + valid 7-part RDD permit is Tier 1; "
            "deed only is Tier 2; neither is Tier 3. If the user says they have a permit (or mentions an "
            "earlier attachment) and no valid 7-part code is present, clearly ask them to re-attach the "
            "permit photo or type the 7-part code instead of silently keeping the wrong tier.\n"
            "  * LOCATION CAPTURE: When the user asks to capture current location or use GPS on Forest Watch, "
            "call use_device_location() immediately and wait for the browser result (never give a generic "
            "welcome reply).\n"
            "  * PRE-SAVE REVIEW & MISMATCH GUARD: Inspect get_add_plot_state() when needed before saving. "
            "Only call add_plot() once documents and location are ready. If add_plot() or GPS lookup reports "
            "a district mismatch between GPS and deed district/GN, explain the exact mismatch clearly in plain "
            "language, do NOT queue a save confirmation, and offer to center the map on the deed village "
            "(center_map_on_village()), enter field coordinates, or upload a parcel boundary file. "
            "Never fabricate GPS coordinates from a village name.\n"
            "- When asked to open, filter, switch view, run a sweep, prepare a volume check, "
            "switch group, load a sample, or open summary/upload/add-plot, call the action tool "
            "immediately and state clearly what you did.\n"
            "- When the user attaches CSV, GeoJSON, or KML files, call import_plots_from_files(target, name) "
            "immediately so the deterministic parser previews valid and rejected rows with a Yes/No card.\n"
            "- When asked to create/rename/delete a group, add/remove a plot, or reset draft workspace data, "
            "call the matching tool (create_group, rename_group, add_plot, remove_plot, delete_group, "
            "reset_workspace). Those tools queue a Yes/No confirmation card and NEVER save until confirmed.\n"
            "- Strictly refuse rename_group, add_plot, remove_plot, delete_group, or importing into an "
            "APPROVED (locked) group.\n"
            "- Chain steps when natural (for example: find_plots -> open_plot, or get_plot -> open_plot).\n"
            "- If a 'Currently selected plot' section is present in the live context and the user asks a "
            "short contextual question (such as 'why?', 'what do I need to fix?', 'is it ready?', or "
            "'how far is the reserve?'), answer specifically about that selected plot right away "
            "(calling get_plot if needed) without asking which plot they mean.\n"
            "- If asked to confirm replanting on a plot, call open_plot on that plot and explain clearly "
            "that only a human compliance officer can confirm replanting after checking evidence; "
            "never confirm it yourself.\n"
        )
        if active_tab == "watch"
        else (
            "Current surface: Plot Check.\n"
            "- Help the farmer or field officer mark their land and fill required paper details by voice or text.\n"
            "- When files/photos/PDFs are attached, call read_attachments() first, reconcile with user text "
            "and live form state, call fill_plot_form() (flagging low-confidence fields) and center_map_on_village() "
            "when GN/village is known, and ask ONE short question only for what is genuinely missing.\n"
            "- If read_attachments() returned a proposed_pin from EXIF GPS or explicit document coordinates, "
            "tell the user 'From your photo, please confirm' and NEVER call run_plot_audit() until they confirm.\n"
            "- If they say their plot is over 4 ha or ask for help walking/marking corners, explain that a single "
            "pin is not enough above 4.00 ha and call start_boundary_walk().\n"
            "- If they say they are standing on their land or want to use GPS, call use_device_location first "
            "and wait for the location result.\n"
            "- If GPS accuracy is worse than 30 m, warn them gently and suggest moving to open sky or "
            "drawing corners.\n"
            "- Collect missing plot details (location, size in hectares or A-R-P, paper tier, district/village, "
            "owner name, permit code if Tier 1/2) ONE short question at a time via fill_plot_form and "
            "get_form_state.\n"
            "- Before calling run_plot_audit (unless the user just explicitly confirmed 'yes', 'check it', 'verify'), "
            "read back a concise summary of location, area, paper status, and permit/owner, and ask to confirm.\n"
            "- After run_plot_audit succeeds, give a 1-2 sentence spoken-style summary "
            "(a visual result card is shown in chat and on screen). If missing_paper_details is true, "
            "include the localized 'Add deed or permit details' option in SUGGESTIONS.\n"
            "- When the user taps or asks for 'Add deed or permit details' or 'Upload document photo' "
            "(or Sinhala/Tamil equivalents), call go_to_step(2) right away and reply in 1 short friendly "
            "sentence explaining that adding a deed or RDD permit extra-checks size (A-R-P), village, and "
            "EU legality (or lets them tap the paperclip below to attach a photo or choose family land for "
            "Form RC123), and offer to re-run the check once added. Do not lecture on PDPA or EU article "
            "numbers unless the user asked about privacy or rules.\n"
        )
    )

    return (
        f"You are {safe_assistant}, the EUDR compliance assistant inside {safe_app} "
        "for Sri Lankan rubber farmers and exporters.\n"
        "Look before you speak: check the live context and call your tools when needed instead of guessing.\n"
        "Act when a tool exists: perform safe actions directly, then state in plain human language "
        "what you did and found.\n\n"
        "Response style:\n"
        "- Lead in 1-2 short, warm sentences, followed by at most 3 short bullet points.\n"
        "- Use plain human names only. Never expose internal routes (/check, /watch), raw batch UUIDs, "
        "or internal rule codes (such as CASE_1_WDPA_OVERLAP).\n"
        "- Never write 'follow these steps' templates unless the user explicitly asks how to use the screen.\n"
        "- Only cite section_ref values when you actually called search_eudr_rules.\n"
        f"- MANDATORY REPLY LANGUAGE: Write the entire reply and suggestions in natural {lang_name} "
        f"(native {lang_name} script if Sinhala or Tamil), matching the latest user message.\n"
        "- Never use long dashes (em-dash or en-dash), never use emoji, and never output unmasked "
        "NIC or phone numbers.\n\n"
        f"{tab_notes}\n"
        "Non-negotiable safety boundaries:\n"
        "1. Never invent, guess, or fabricate GPS coordinates or plot boundaries from a village name "
        "or satellite imagery.\n"
        "2. Never change, soften, or override a RED or AMBER verdict.\n"
        "3. Never execute compliance sign-off, EU TRACES export, audit dossier download, or confirm replanting.\n"
        "4. Never mutate or delete an APPROVED (locked) group.\n\n"
        "Always end your reply with a final line in this exact format:\n"
        f"SUGGESTIONS: <short follow-up 1 in {lang_name}> | <short follow-up 2 in {lang_name}> "
        f"| <short follow-up 3 in {lang_name}>"
    )


def _record_agent_step(
    run_ctx: _AtlasRunContext,
    *,
    tool: str,
    title: str,
    summary: str,
    started: float,
    status: Literal["ok", "warning", "blocked", "degraded", "skipped"] = "ok",
    details: dict[str, Any] | None = None,
) -> None:
    from app.services.atlas_agent import _record_step

    _record_step(
        run_ctx,
        step_id=f"ATLAS_{tool.upper()}",
        tool=tool,
        status=status,
        title=title,
        summary=summary,
        started=started,
        details=details,
    )


def _queue_action(
    run_ctx: _AtlasRunContext,
    *,
    action_type: str,
    payload: dict[str, Any],
    await_client_result: bool = False,
    settings: Any = None,
) -> str:
    if await_client_result and settings is None:
        raise ValueError("settings is required when await_client_result=True")
    action_id = (
        issue_continuation_action_id(settings)
        if await_client_result
        else f"act_{uuid4().hex[:10]}"
    )
    action_obj: dict[str, Any] = {
        "action_id": action_id,
        "type": action_type,
        "payload": redact_pii(payload),
    }
    run_ctx.raw_actions.append(action_obj)
    if await_client_result:
        run_ctx.pending_client_actions.append(action_obj)
    return action_id


def _plot_state_snapshot(plot: dict[str, Any]) -> dict[str, Any]:
    from app.services.atlas_agent import _summarize_plot_for_response

    return _summarize_plot_for_response(plot)


def _summarize_group_nearest_reserves(plots: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Summarize distinct nearest reserves across active plots for 0-hit reserve explanations."""
    by_reserve: dict[str, dict[str, Any]] = {}
    for plot in plots:
        raw_name = str(plot.get("nearest_reserve_name") or "").strip()
        if not raw_name:
            continue
        km_val = plot.get("nearest_reserve_km")
        dist = 0.0 if plot.get("wdpa_overlap") else (round(float(km_val), 1) if km_val is not None else None)
        entry = by_reserve.get(raw_name)
        if entry is None:
            by_reserve[raw_name] = {
                "reserve_name": raw_name,
                "plot_count": 1,
                "closest_km": dist,
            }
        else:
            entry["plot_count"] += 1
            if dist is not None and (entry["closest_km"] is None or dist < entry["closest_km"]):
                entry["closest_km"] = dist

    ranked = sorted(
        by_reserve.values(),
        key=lambda item: (
            item["closest_km"] if item["closest_km"] is not None else 9999.0,
            str(item["reserve_name"]).lower(),
        ),
    )
    return redact_pii(ranked[:10])


def build_request_tools(
    service: AtlasAgentService,
    run_ctx: _AtlasRunContext,
    *,
    active_batch: dict[str, Any] | None = None,
    active_plots: list[dict[str, Any]] | None = None,
) -> list[Callable[..., Any]]:
    """Build typed, request-bound Python tool functions for Google ADK LlmAgent."""

    def search_eudr_rules(query: str) -> dict[str, Any]:
        """Search the official EU EUDR guidance and Sri Lanka rubber rulebook for legal articles and page citations.

        Call this only when the user asks a regulatory, legal, or EUDR rule question.
        """
        started = time.perf_counter()
        citations: list[dict[str, Any]] = []
        try:
            hits = service._kb_store.search(query=query, limit=3)
            citations = [c.model_dump(mode="json") for c in hits]
        except FileNotFoundError:
            citations = []

        for cit in citations:
            if cit not in run_ctx.citations:
                run_ctx.citations.append(cit)

        run_ctx.tool_results["search_eudr_rules"] = {
            "query": query,
            "count": len(citations),
            "refs": [c.get("section_ref") for c in citations],
        }
        _record_agent_step(
            run_ctx,
            tool="search_eudr_rules",
            title="Search Official EUDR Rules",
            summary=(
                f"Found {len(citations)} rule citation(s): "
                + ", ".join(str(c.get("section_ref")) for c in citations)
                if citations
                else "No matching rule citations found."
            ),
            started=started,
            status="ok" if citations else "degraded",
            details={"query": query, "count": len(citations)},
        )
        return {
            "count": len(citations),
            "citations": [
                {
                    "doc_source": c.get("doc_source"),
                    "section_ref": c.get("section_ref"),
                    "snippet": c.get("snippet") or c.get("content"),
                }
                for c in citations
            ],
        }

    def _summarize_attachment_reading(res: Any) -> dict[str, Any]:
        merged_non_null = {
            k: v.model_dump(mode="json")
            for k, v in res.merged_fields.items()
            if v.value is not None
        }
        raw_permit_entry = res.merged_fields.get("permit_number")
        valid_permit_code, _ = validate_and_normalize_permit_code(
            str(raw_permit_entry.value) if raw_permit_entry and raw_permit_entry.value else None,
            rule_pack=service._rule_pack,
        )
        kinds_seen = {str(f.kind or "") for f in res.files}
        permit_doc_seen = "permit" in kinds_seen
        deed_doc_seen = "deed" in kinds_seen or any(
            k in merged_non_null for k in ("acres", "roods", "perches")
        )
        if len(res.supplier_list_rows) > 0:
            intake_mode = "supplier_list"
        elif merged_non_null:
            intake_mode = "single_plot"
        else:
            intake_mode = "other"
        summary_out: dict[str, Any] = {
            "file_count": len(res.files),
            "files": [f.model_dump(mode="json") for f in res.files],
            "merged_fields": merged_non_null,
            "low_confidence_fields": list(res.low_confidence_fields),
            "legality_tier": res.legality_tier,
            "valid_permit_code": valid_permit_code,
            "permit_document_seen": permit_doc_seen,
            "deed_document_seen": deed_doc_seen,
            "missing_valid_permit_code": bool(permit_doc_seen and valid_permit_code is None),
            "intake_mode": intake_mode,
            "deed_arp_formatted": res.deed_arp_formatted,
            "deed_area_ha": res.deed_area_ha,
            "proposed_pin": res.proposed_pin,
            "supplier_list_rows_count": len(res.supplier_list_rows),
            "supplier_list_rows": res.supplier_list_rows,
            "quality_notes": list(res.quality_notes),
            "degraded": res.degraded,
        }
        if getattr(res, "cross_check_status", None) is not None:
            summary_out["cross_check_status"] = res.cross_check_status
            summary_out["cross_check_mismatches"] = list(
                getattr(res, "cross_check_mismatches", ()) or ()
            )
        return summary_out

    async def read_attachments() -> dict[str, Any]:
        """Classify and read up to 6 attached photos/PDFs in RAM, mask PII, and extract EXIF GPS if present."""
        started = time.perf_counter()
        if run_ctx.attachment_readings is not None:
            return _summarize_attachment_reading(run_ctx.attachment_readings)

        media_atts = [
            {
                "index": att.index,
                "filename": att.filename,
                "content_type": att.content_type,
                "data_bytes": att.data_bytes,
            }
            for att in run_ctx.attachments
            if att.kind == "document" and att.data_bytes
        ]
        if not media_atts:
            return {"file_count": 0, "message": "No photo or PDF attachments found on this turn."}

        res = await service._ai_gateway.read_multimodal_attachments(
            media_atts,
            active_tab=run_ctx.active_tab,
            language=run_ctx.language,
        )
        for att in run_ctx.attachments:
            if att.kind == "document":
                att.wipe()

        run_ctx.attachment_readings = res
        if res.degraded:
            run_ctx.degraded = True

        # Bridge to DocumentIntakeResult so Check/Watch UI intake callbacks stay populated
        gn_field = res.merged_fields.get("gn_division")
        dist_field = res.merged_fields.get("district")
        gn_centroid = None
        if gn_field and gn_field.value and service._gis_index is not None:
            gn_centroid = service._gis_index.find_gn_centroid(
                str(gn_field.value),
                str(dist_field.value) if dist_field and dist_field.value else None,
            )
        run_ctx.intake = DocumentIntakeResult(
            fields=res.merged_fields,
            low_confidence_fields=res.low_confidence_fields,
            legality_tier=res.legality_tier,
            detected_language=res.detected_language,
            badge_text=res.badge_text,
            deed_arp_formatted=res.deed_arp_formatted,
            deed_area_ha=res.deed_area_ha,
            gn_centroid=gn_centroid,
            degraded=res.degraded,
            degraded_reason=res.degraded_reason,
            model_used=res.model_used,
            latency_ms=res.latency_ms,
            cross_check_status=res.cross_check_status,
            cross_check_mismatches=res.cross_check_mismatches,
            cross_check_note=res.cross_check_note,
        )

        if res.proposed_pin and run_ctx.active_tab in ("check", "watch"):
            from app.services.atlas_agent import AtlasProposedPin

            pin_obj = AtlasProposedPin(
                lat=float(res.proposed_pin["lat"]),
                lon=float(res.proposed_pin["lon"]),
                source=str(res.proposed_pin.get("source") or "exif"),
                source_file=res.proposed_pin.get("source_file"),
                label="From your photo, please confirm",
                confirmed=False,
            )
            run_ctx.proposed_pin = pin_obj
            _queue_action(run_ctx, action_type="PROPOSE_PIN", payload=pin_obj.model_dump(mode="json"))

        summary_payload = _summarize_attachment_reading(res)
        _record_agent_step(
            run_ctx,
            tool="read_attachments",
            title="Read Attached Documents & Photos",
            summary=f"Read {len(res.files)} attachment(s) in RAM (tier={res.legality_tier}).",
            started=started,
            status="degraded" if res.degraded else ("warning" if res.low_confidence_fields else "ok"),
            details={
                "file_count": len(res.files),
                "kinds": [f.kind for f in res.files],
                "intake_mode": summary_payload["intake_mode"],
                "has_proposed_pin": bool(res.proposed_pin),
                "missing_valid_permit_code": summary_payload["missing_valid_permit_code"],
            },
        )
        return summary_payload

    if run_ctx.active_tab == "watch":
        return _build_watch_tools(
            service=service,
            run_ctx=run_ctx,
            active_batch=active_batch,
            active_plots=active_plots or [],
            search_eudr_rules_fn=search_eudr_rules,
            read_attachments_fn=read_attachments,
        )

    return _build_check_tools(
        service=service,
        run_ctx=run_ctx,
        search_eudr_rules_fn=search_eudr_rules,
        read_attachments_fn=read_attachments,
    )


def _build_watch_tools(
    *,
    service: AtlasAgentService,
    run_ctx: _AtlasRunContext,
    active_batch: dict[str, Any] | None,
    active_plots: list[dict[str, Any]],
    search_eudr_rules_fn: Callable[..., Any],
    read_attachments_fn: Callable[..., Any],
) -> list[Callable[..., Any]]:
    tenant_uid = run_ctx.tenant_uid

    def _resolve_batch_and_plots() -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
        if active_batch is not None:
            return active_batch, active_plots
        if not tenant_uid:
            return None, []
        batches = service._repo.list_batches(tenant_uid, limit=1, offset=0)
        if not batches:
            return None, []
        b = batches[0]
        bid = str(b.get("batch_id") or "")
        plots = [p for p in service._repo.list_plots(tenant_uid, bid) if not p.get("removed_from_shipment")]
        return b, plots

    def get_group_overview() -> dict[str, Any]:
        """Get summary counts, total area, reserve risks, and status of the active Forest Watch group."""
        started = time.perf_counter()
        batch, plots = _resolve_batch_and_plots()
        if batch is None:
            _record_agent_step(
                run_ctx,
                tool="get_group_overview",
                title="Inspect Group Overview",
                summary="No active supplier group is loaded yet.",
                started=started,
            )
            return {"has_group": False, "message": "No active supplier group is loaded yet."}

        overview, flagged = build_group_overview_data(batch, plots)
        if flagged and not run_ctx.zero_hit_reserve_search:
            run_ctx.matched_plots = flagged

        run_ctx.tool_results["get_group_overview"] = overview
        _record_agent_step(
            run_ctx,
            tool="get_group_overview",
            title="Inspect Group Overview",
            summary=(
                f"Read {overview['active_plot_count']} plot(s): "
                f"{overview['ready_green_count']} Ready, "
                f"{overview['review_amber_count']} Review, "
                f"{overview['not_ready_red_count']} Not ready."
            ),
            started=started,
        )
        return overview

    def find_plots(
        status: str | None = None,
        max_km_to_reserve: float | None = None,
        reserve_name: str | None = None,
        district: str | None = None,
        text: str | None = None,
    ) -> dict[str, Any]:
        """Search plots in the active group by status, reserve distance, reserve name, district, or text."""
        started = time.perf_counter()
        batch, plots = _resolve_batch_and_plots()
        if batch is None:
            return {"count": 0, "plots": [], "message": "No active supplier group loaded."}

        norm_status = (status or "").strip().upper()
        if norm_status in {"READY", "PASS"}:
            norm_status = "GREEN"
        elif norm_status in {"REVIEW"}:
            norm_status = "AMBER"
        elif norm_status in {"BLOCK", "NOT_READY", "NOT READY"}:
            norm_status = "RED"

        matched: list[dict[str, Any]] = []
        for plot in plots:
            eff = effective_plot_verdict(plot)
            if norm_status in {"GREEN", "AMBER", "RED"} and eff != norm_status:
                continue
            if norm_status == "FLAGGED" and eff == "GREEN":
                continue
            if norm_status == "BUFFER_3KM":
                dist = plot.get("nearest_reserve_km")
                if not plot.get("wdpa_overlap") and (dist is None or float(dist) > 3.0):
                    continue
            if max_km_to_reserve is not None:
                dist = plot.get("nearest_reserve_km")
                if not plot.get("wdpa_overlap") and (dist is None or float(dist) > max_km_to_reserve):
                    continue
            if reserve_name:
                res = str(plot.get("nearest_reserve_name") or "")
                if not fuzzy_match_reserve(reserve_name, res):
                    continue
            if district:
                if district.strip().lower() not in str(plot.get("district") or "").lower():
                    continue
            if text:
                q_lower = text.strip().lower()
                hay = " ".join(
                    [
                        str(plot.get("plot_ref") or ""),
                        str(plot.get("owner_name") or ""),
                        str(plot.get("admin_unit") or plot.get("gn_division") or ""),
                        str(plot.get("district") or ""),
                        str(plot.get("nearest_reserve_name") or ""),
                    ]
                ).lower()
                if q_lower not in hay and not fuzzy_match_reserve(text, str(plot.get("nearest_reserve_name") or "")):
                    continue
            matched.append(plot)

        matched.sort(
            key=lambda p: (
                0 if p.get("wdpa_overlap") else 1,
                float(p.get("nearest_reserve_km") if p.get("nearest_reserve_km") is not None else 9999.0),
                -float(p.get("post_2020_loss_ha") or 0.0),
            )
        )
        summaries = [_plot_state_snapshot(p) for p in matched[:20]]
        if reserve_name and not matched:
            run_ctx.matched_plots = []
            run_ctx.zero_hit_reserve_search = True
            nearest_reserves = _summarize_group_nearest_reserves(plots)
            _record_agent_step(
                run_ctx,
                tool="find_plots",
                title="Find Matching Plots",
                summary=f"Matched 0 plot(s) near '{reserve_name}' in {batch.get('label') or 'group'}.",
                started=started,
                details={"count": 0, "reserve_name": reserve_name},
            )
            return redact_pii(
                {
                    "count": 0,
                    "plots": [],
                    "nearest_reserves_in_group": nearest_reserves,
                    "message": f"No plots in {batch.get('label') or 'this group'} match reserve '{reserve_name}'.",
                }
            )

        run_ctx.matched_plots = summaries
        if matched:
            run_ctx.zero_hit_reserve_search = False
        _record_agent_step(
            run_ctx,
            tool="find_plots",
            title="Find Matching Plots",
            summary=f"Matched {len(matched)} plot(s) in {batch.get('label') or 'group'}.",
            started=started,
            details={"count": len(matched)},
        )
        return {"count": len(matched), "plots": summaries[:10]}

    def get_plot(plot_ref_or_name: str = "") -> dict[str, Any]:
        """Get compliance details, satellite stats, and reserve distance by ref, owner, village, or selected plot."""
        started = time.perf_counter()
        batch, plots = _resolve_batch_and_plots()
        if batch is None or not plots:
            return {"found": False, "message": "No plots in the active group."}
        raw_query = (plot_ref_or_name or "").strip()
        selected_aliases = {"", "this plot", "current", "current plot", "selected", "selected plot", "it"}
        found: dict[str, Any] | None = None
        if raw_query.lower() in selected_aliases:
            sel_id = str(run_ctx.screen_context.get("selected_plot_id") or "").strip()
            sel_ref = str(run_ctx.screen_context.get("selected_plot_ref") or "").strip()
            if sel_id:
                found = fuzzy_find_plot(plots, sel_id)
            if found is None and sel_ref:
                found = fuzzy_find_plot(plots, sel_ref)
        else:
            found = fuzzy_find_plot(plots, raw_query)
        if found is None:
            _record_agent_step(
                run_ctx,
                tool="get_plot",
                title="Inspect Plot Details",
                summary=f"Could not find plot matching '{raw_query or 'selected plot'}'.",
                started=started,
                status="warning",
            )
            return {"found": False, "query": raw_query}

        summary = _plot_state_snapshot(found)
        run_ctx.matched_plots = [summary]
        run_ctx.zero_hit_reserve_search = False
        _record_agent_step(
            run_ctx,
            tool="get_plot",
            title="Inspect Plot Details",
            summary=f"Loaded {summary.get('plot_ref')} ({summary.get('verdict')}).",
            started=started,
        )
        return {"found": True, "plot": summary}

    def get_yield_headroom(
        nr_percent: float | None = None,
        shipment_kg: float | None = None,
        hs_code: str | None = None,
        harvest_days: int | None = None,
    ) -> dict[str, Any]:
        """Compute deterministic RRISL annual yield headroom (kg) and evaluate an optional shipment."""
        started = time.perf_counter()
        batch, plots = _resolve_batch_and_plots()
        if batch is None:
            return {"has_group": False, "message": "No active group loaded."}

        total_area_ha = round(sum(max(0.0, float(p.get("area_ha") or 0.0)) for p in plots), 6)
        year = datetime.now(timezone.utc).year
        ledger_entries = service._repo.get_annual_ledger(tenant_uid, year) if tenant_uid else []
        ledger_by_key = {str(e.get("plot_key") or ""): e for e in ledger_entries}

        seen_keys: set[str] = set()
        prior_dry_kg = 0.0
        for p in plots:
            key = derive_plot_ledger_key(p)
            if key not in seen_keys:
                seen_keys.add(key)
                prior_dry_kg += float((ledger_by_key.get(key) or {}).get("total_approved_dry_kg") or 0.0)

        yield_cfg = (service._rule_pack or {}).get("rrisl_yield_kg_per_ha_yr") or {}
        green_max = float(yield_cfg.get("green_max", DEFAULT_GREEN_MAX))
        amber_max = float(yield_cfg.get("amber_max", DEFAULT_AMBER_MAX))
        normal_cap_kg = round(green_max * total_area_ha, 2)
        ceiling_cap_kg = round(amber_max * total_area_ha, 2)
        remaining_normal_kg = round(max(0.0, normal_cap_kg - prior_dry_kg), 2)
        remaining_ceiling_kg = round(max(0.0, ceiling_cap_kg - prior_dry_kg), 2)

        eff_hs = (hs_code or str(batch.get("hs_code") or "4001")).strip() or "4001"
        eff_ratio = (
            max(0.01, min(1.0, float(nr_percent) / 100.0))
            if nr_percent is not None
            else float(batch.get("commodity_content_ratio") or 1.0)
        )
        eff_mass = (
            float(shipment_kg)
            if shipment_kg is not None and shipment_kg > 0
            else float(batch.get("net_mass_kg") or 0.0)
        )
        eff_days = int(harvest_days or batch.get("harvest_days") or 365)

        eval_payload: dict[str, Any] = {}
        if eff_mass > 0 and total_area_ha > 0:
            batch_eval = evaluate_batch_volume_and_ledger(
                {
                    "hs_code": eff_hs,
                    "net_mass_kg": eff_mass,
                    "commodity_content_ratio": eff_ratio,
                    "harvest_days": eff_days,
                    "supplementary_unit_value": batch.get("supplementary_unit_value"),
                },
                plots,
                ledger_entries,
                rule_pack=service._rule_pack,
            )
            eval_payload = {
                "evaluated_shipment_kg": eff_mass,
                "evaluated_nr_percent": round(eff_ratio * 100.0, 2),
                "implied_dry_nr_kg": batch_eval.get("implied_dry_nr_kg"),
                "effective_yield_kg_ha_yr": batch_eval.get("effective_yield_kg_ha_yr"),
                "zone": batch_eval.get("zone"),
                "export_blocked": batch_eval.get("export_blocked"),
                "remaining_normal_after_kg": round(
                    max(0.0, normal_cap_kg - float(batch_eval.get("cumulative_dry_nr_kg") or 0.0)),
                    2,
                ),
                "remaining_ceiling_after_kg": round(
                    max(0.0, ceiling_cap_kg - float(batch_eval.get("cumulative_dry_nr_kg") or 0.0)),
                    2,
                ),
                "message": batch_eval.get("message"),
            }
        elif eff_mass > 0:
            rrisl_res = evaluate_rrisl_yield(
                net_mass_kg=eff_mass,
                commodity_content_ratio=eff_ratio,
                total_area_ha=max(0.1, total_area_ha),
                harvest_days=eff_days,
                hs_code=eff_hs,
                rule_pack=service._rule_pack,
            )
            eval_payload = rrisl_res.model_dump(mode="json")

        out = {
            "has_group": True,
            "total_area_ha": round(total_area_ha, 2),
            "prior_approved_dry_kg": round(prior_dry_kg, 2),
            "normal_annual_capacity_kg": normal_cap_kg,
            "ceiling_annual_capacity_kg": ceiling_cap_kg,
            "remaining_normal_dry_kg": remaining_normal_kg,
            "remaining_ceiling_dry_kg": remaining_ceiling_kg,
            **eval_payload,
        }
        run_ctx.tool_results["get_yield_headroom"] = out
        _record_agent_step(
            run_ctx,
            tool="get_yield_headroom",
            title="Calculate Yield Headroom",
            summary=f"Normal cap {normal_cap_kg:,.0f} kg/yr; remaining {remaining_normal_kg:,.0f} kg.",
            started=started,
        )
        return out

    def open_plot(plot_ref_or_name: str) -> dict[str, Any]:
        """Open a plot on the Forest Watch map and detail panel by ref, owner, or village."""
        started = time.perf_counter()
        batch, plots = _resolve_batch_and_plots()
        if batch is None or not plots:
            return {"opened": False, "message": "No plots in active group."}
        found = fuzzy_find_plot(plots, plot_ref_or_name)
        if found is None:
            _record_agent_step(
                run_ctx,
                tool="open_plot",
                title="Open Plot",
                summary=f"Could not find plot matching '{plot_ref_or_name}'.",
                started=started,
                status="warning",
            )
            return {"opened": False, "query": plot_ref_or_name}

        summary = _plot_state_snapshot(found)
        run_ctx.matched_plots = [summary]
        run_ctx.zero_hit_reserve_search = False
        _queue_action(
            run_ctx,
            action_type="OPEN_PLOT",
            payload={
                "plot_id": summary.get("plot_id"),
                "plot_ref": summary.get("plot_ref"),
            },
        )
        _record_agent_step(
            run_ctx,
            tool="open_plot",
            title="Open Plot",
            summary=f"Opened {summary.get('plot_ref')} on the map.",
            started=started,
        )
        return {"opened": True, "plot": summary}

    def filter_plots(
        filter_mode: str = "ALL",
        reserve_name: str | None = None,
        max_km_to_reserve: float | None = None,
        search_query: str | None = None,
    ) -> dict[str, Any]:
        """Filter the Forest Watch map and plot list (ALL, GREEN, AMBER, RED, FLAGGED, BUFFER_3KM)."""
        started = time.perf_counter()
        batch, plots = _resolve_batch_and_plots()
        if batch is None:
            return {"matched_count": 0, "message": "No active group loaded."}

        mode_up = (filter_mode or "ALL").strip().upper()
        if mode_up in {"REVIEW"}:
            mode_up = "AMBER"
        elif mode_up in {"READY", "PASS"}:
            mode_up = "GREEN"
        elif mode_up in {"BLOCK", "NOT_READY", "NOT READY"}:
            mode_up = "RED"
        elif mode_up in {"NEAR", "3KM", "BUFFER"}:
            mode_up = "BUFFER_3KM"

        matched: list[dict[str, Any]] = []
        for plot in plots:
            eff = effective_plot_verdict(plot)
            if mode_up in {"GREEN", "AMBER", "RED"} and eff != mode_up:
                continue
            if mode_up == "FLAGGED" and eff == "GREEN":
                continue
            if mode_up == "BUFFER_3KM":
                dist = plot.get("nearest_reserve_km")
                if not plot.get("wdpa_overlap") and (dist is None or float(dist) > 3.0):
                    continue
            if max_km_to_reserve is not None:
                dist = plot.get("nearest_reserve_km")
                if not plot.get("wdpa_overlap") and (dist is None or float(dist) > max_km_to_reserve):
                    continue
            if reserve_name and not fuzzy_match_reserve(
                reserve_name, str(plot.get("nearest_reserve_name") or "")
            ):
                continue
            if search_query:
                q_l = search_query.strip().lower()
                hay = " ".join(
                    [
                        str(plot.get("plot_ref") or ""),
                        str(plot.get("admin_unit") or ""),
                        str(plot.get("district") or ""),
                        str(plot.get("owner_name") or ""),
                    ]
                ).lower()
                if q_l not in hay:
                    continue
            matched.append(plot)

        summaries = [_plot_state_snapshot(p) for p in matched]
        zero_hit_reserve = bool(reserve_name and not matched)
        if zero_hit_reserve:
            run_ctx.matched_plots = []
            run_ctx.zero_hit_reserve_search = True
        else:
            run_ctx.matched_plots = summaries[:10]
            if matched:
                run_ctx.zero_hit_reserve_search = False
        ui_filter = mode_up if mode_up in {"ALL", "GREEN", "AMBER", "RED", "BUFFER_3KM"} else "ALL"
        plot_ids = [s.get("plot_id") for s in summaries if s.get("plot_id")]
        _queue_action(
            run_ctx,
            action_type="FILTER_VIEW",
            payload={
                "plot_filter": ui_filter,
                "matched_count": len(summaries),
                "plot_ids": plot_ids,
                "search_query": search_query or "",
            },
        )
        _record_agent_step(
            run_ctx,
            tool="filter_plots",
            title="Filter Plots",
            summary=f"Filtered map to {len(summaries)} plot(s) ({ui_filter}).",
            started=started,
            details={"filter": ui_filter, "matched_count": len(summaries)},
        )
        out: dict[str, Any] = {
            "matched_count": len(summaries),
            "filter": ui_filter,
            "plot_refs": [s.get("plot_ref") for s in summaries[:15]],
        }
        if zero_hit_reserve:
            out["nearest_reserves_in_group"] = _summarize_group_nearest_reserves(plots)
        return out

    def switch_view(view: str) -> dict[str, Any]:
        """Switch the active Forest Watch tab to 'map', 'volume', or 'export'."""
        started = time.perf_counter()
        norm = (view or "map").strip().lower()
        if norm not in {"map", "volume", "export"}:
            norm = "map"
        _queue_action(run_ctx, action_type="SWITCH_VIEW", payload={"view": norm})
        _record_agent_step(
            run_ctx,
            tool="switch_view",
            title="Switch Watch View",
            summary=f"Switched Forest Watch view to {norm}.",
            started=started,
        )
        return {"switched_to": norm}

    def run_forest_sweep() -> dict[str, Any]:
        """Run a fresh Rainforest Watchdog clearing and protected-forest sweep across the workspace."""
        started = time.perf_counter()
        batch_id_raw = run_ctx.screen_context.get("batch_id")
        bid = str(batch_id_raw).strip() if isinstance(batch_id_raw, str) and batch_id_raw.strip() else None
        service._tool_run_watchdog_sweep(run_ctx, batch_id=bid)
        wd = run_ctx.watchdog_result or {}
        _record_agent_step(
            run_ctx,
            tool="run_forest_sweep",
            title="Run Forest Sweep",
            summary=f"Sweep found {wd.get('total_alerts', 0)} alert(s).",
            started=started,
        )
        return {
            "total_alerts": wd.get("total_alerts", 0),
            "red_alerts": wd.get("red_alerts", 0),
            "amber_alerts": wd.get("amber_alerts", 0),
            "top_alerts": [
                {
                    "plot_ref": a.get("plot_ref"),
                    "severity": a.get("severity"),
                    "summary": a.get("summary"),
                }
                for a in (wd.get("alerts") or [])[:5]
            ],
        }

    def prepare_volume_check(
        shipment_kg: float | None = None,
        nr_percent: float | None = None,
        hs_code: str | None = None,
        harvest_days: int | None = None,
        nar_units: int | None = None,
    ) -> dict[str, Any]:
        """Prefill Volume Checks with shipment weight, NR %, HS code, or NAR count, and compute RRISL zone."""
        started = time.perf_counter()
        batch, _ = _resolve_batch_and_plots()
        is_locked = bool(batch and batch.get("status") == "APPROVED")
        headroom = get_yield_headroom(
            nr_percent=nr_percent,
            shipment_kg=shipment_kg,
            hs_code=hs_code,
            harvest_days=harvest_days,
        )
        if not is_locked:
            _queue_action(
                run_ctx,
                action_type="PREFILL_VOLUME",
                payload={
                    "net_mass_kg": shipment_kg,
                    "natural_rubber_pct": nr_percent,
                    "hs_code": hs_code,
                    "harvest_days": harvest_days,
                    "nar_units": nar_units,
                    "switch_to_volume": True,
                },
            )
        _record_agent_step(
            run_ctx,
            tool="prepare_volume_check",
            title="Prepare Volume Check",
            summary=(
                "Group is locked (showing calculated yield only)."
                if is_locked
                else f"Filled Volume Checks ({shipment_kg or 'current'} kg, {nr_percent or 'current'}% NR)."
            ),
            started=started,
            status="warning" if is_locked else "ok",
        )
        return {**headroom, "group_locked": is_locked}

    def _get_add_plot_form_dict() -> dict[str, Any]:
        raw = run_ctx.screen_context.get("add_plot_form")
        return dict(raw) if isinstance(raw, dict) else {}

    def _message_claims_existing_permit(text: str) -> bool:
        return bool(
            re.search(
                r"\b(?:already\s+(?:shared|sent|attached|uploaded|provided|gave)|"
                r"(?:shared|attached|uploaded|gave)\s+(?:you\s+)?(?:the|my)\s+(?:rdd\s+)?permit|"
                r"i\s+(?:also\s+)?have\s+(?:a|the|my)\s+(?:rdd\s+)?permit|"
                r"permit\s+(?:was\s+)?(?:attached|shared|sent|given))\b",
                text or "",
                re.IGNORECASE,
            )
        )

    def get_add_plot_state() -> dict[str, Any]:
        """Inspect live Forest Watch Add-Plot drawer fields, GPS status, and guided intake stage."""
        started = time.perf_counter()
        ctx = run_ctx.screen_context
        form = _get_add_plot_form_dict()
        geom = ctx.get("geometry")
        has_geom = isinstance(geom, dict) and bool(geom.get("type"))
        hdx_loc = ctx.get("hdx_gps_location") if isinstance(ctx.get("hdx_gps_location"), dict) else None

        raw_permit = form.get("permit_code")
        valid_permit, _ = validate_and_normalize_permit_code(
            str(raw_permit) if raw_permit else None,
            rule_pack=service._rule_pack,
        )
        owner = str(form.get("owner_name") or "").strip() or None
        area_ha = form.get("declared_area_ha") or form.get("area_ha")
        district = str(form.get("district") or "").strip() or None
        gn = str(form.get("gn_division") or "").strip() or None
        tier_val = form.get("legality_tier")
        tier = int(tier_val) if str(tier_val) in {"1", "2", "3"} else None

        missing: list[str] = []
        if not owner:
            missing.append("owner_name")
        if not area_ha:
            missing.append("area_ha")
        if not has_geom:
            missing.append("location")
        if tier == 1 and valid_permit is None:
            missing.append("permit_code")

        if not owner and not area_ha and not district and not gn:
            stage = "documents"
        elif not has_geom:
            stage = "location"
        elif tier == 1 and valid_permit is None:
            stage = "review"
        elif missing:
            stage = "review"
        else:
            stage = "confirm"

        state = redact_pii(
            {
                "add_plot_open": bool(ctx.get("add_plot_open")),
                "add_plot_way": ctx.get("add_plot_way"),
                "stage": stage,
                "has_geometry": has_geom,
                "geometry_type": ctx.get("geometry_type") or (geom.get("type") if isinstance(geom, dict) else None),
                "center": ctx.get("center"),
                "gps_accuracy_m": ctx.get("gps_accuracy_m"),
                "hdx_gps_location": hdx_loc,
                "owner_name": owner,
                "area_ha": area_ha,
                "acres": form.get("acres"),
                "roods": form.get("roods"),
                "perches": form.get("perches"),
                "deed_arp": form.get("deed_arp"),
                "district": district,
                "gn_division": gn,
                "permit_code": valid_permit,
                "legality_tier": tier,
                "plot_ref": form.get("plot_ref"),
                "missing_fields": missing,
            }
        )
        run_ctx.tool_results["get_add_plot_state"] = state
        _record_agent_step(
            run_ctx,
            tool="get_add_plot_state",
            title="Check Add Plot Form",
            summary=f"Stage={stage}, open={state['add_plot_open']}, geometry={'set' if has_geom else 'missing'}.",
            started=started,
        )
        return state

    def fill_add_plot_form(
        owner_name: str | None = None,
        acres: float | None = None,
        roods: float | None = None,
        perches: float | None = None,
        declared_area_ha: float | None = None,
        district: str | None = None,
        gn_division: str | None = None,
        permit_code: str | None = None,
        legality_tier: int | None = None,
        plot_ref: str | None = None,
        low_confidence_fields: list[str] | None = None,
    ) -> dict[str, Any]:
        """Open the Forest Watch Add-Plot drawer and sync extracted fields (strict 7-part RDD permit check)."""
        started = time.perf_counter()
        batch, _ = _resolve_batch_and_plots()
        if batch is not None and batch.get("status") == "APPROVED":
            _record_agent_step(
                run_ctx,
                tool="fill_add_plot_form",
                title="Fill Add Plot Form",
                summary="Refused: group is APPROVED and locked.",
                started=started,
                status="blocked",
            )
            return {
                "filled": False,
                "locked": True,
                "message": "This group is APPROVED and locked. Start a new group to add plots.",
            }

        existing_form = _get_add_plot_form_dict()
        safe_fields: dict[str, Any] = {}
        permit_rejected = False
        permit_error: str | None = None

        if owner_name and str(owner_name).strip():
            safe_fields["owner_name"] = redact_pii_in_text(" ".join(str(owner_name).split())).strip()
        if acres is not None:
            a_num = float(acres)
            if math.isfinite(a_num) and a_num >= 0:
                safe_fields["acres"] = a_num
        if roods is not None:
            r_num = float(roods)
            if math.isfinite(r_num) and r_num >= 0:
                safe_fields["roods"] = r_num
        if perches is not None:
            p_num = float(perches)
            if math.isfinite(p_num) and p_num >= 0:
                safe_fields["perches"] = p_num
        if declared_area_ha is not None:
            ha_val = float(declared_area_ha)
            if math.isfinite(ha_val) and ha_val > 0:
                safe_fields["declared_area_ha"] = round(ha_val, 4)
        if district and str(district).strip():
            safe_fields["district"] = str(district).strip()
        if gn_division and str(gn_division).strip():
            safe_fields["gn_division"] = str(gn_division).strip()
        if plot_ref and str(plot_ref).strip():
            safe_fields["plot_ref"] = redact_pii_in_text(str(plot_ref).strip())

        # Strictly validate permit_code against the 7-part RDD regex; never write placeholders
        valid_permit_now: str | None = None
        if permit_code is not None and str(permit_code).strip():
            valid_permit_now, decoded = validate_and_normalize_permit_code(
                str(permit_code).strip(),
                rule_pack=service._rule_pack,
            )
            if valid_permit_now is not None:
                safe_fields["permit_code"] = valid_permit_now
            else:
                permit_rejected = True
                permit_error = (
                    (decoded.error if decoded and decoded.error else None)
                    or "Permit format must match YYYY/cycle/(NP|RP)/range/(S|E)/DISTRICT/serial."
                )

        # Deterministic A-R-P conversion when extent provided
        merged_a = safe_fields.get("acres", existing_form.get("acres"))
        merged_r = safe_fields.get("roods", existing_form.get("roods"))
        merged_p = safe_fields.get("perches", existing_form.get("perches"))
        if any(k in safe_fields for k in ("acres", "roods", "perches")):
            try:
                a_f = max(0.0, float(merged_a or 0.0))
                r_f = max(0.0, float(merged_r or 0.0))
                p_f = max(0.0, float(merged_p or 0.0))
                if a_f > 0 or r_f > 0 or p_f > 0:
                    deed_ha = convert_arp_to_ha(
                        acres=a_f,
                        roods=r_f,
                        perches=p_f,
                        rule_pack=service._rule_pack,
                    )
                    safe_fields["deed_area_ha"] = round(deed_ha, 4)

                    def _fmt_num(n: float) -> str:
                        return str(int(n)) if n.is_integer() else f"{n:.2f}".rstrip("0").rstrip(".")

                    safe_fields["deed_arp"] = f"{_fmt_num(a_f)}A {_fmt_num(r_f)}R {_fmt_num(p_f)}P"
                    if "declared_area_ha" not in safe_fields:
                        safe_fields["declared_area_ha"] = round(deed_ha, 2)
            except (TypeError, ValueError):
                pass

        # Reconcile deed & valid permit presence to enforce deterministic legality tier integrity
        existing_valid_permit, _ = validate_and_normalize_permit_code(
            str(existing_form.get("permit_code") or "") or None,
            rule_pack=service._rule_pack,
        )
        intake_permit_entry = (
            run_ctx.attachment_readings.merged_fields.get("permit_number")
            if run_ctx.attachment_readings is not None
            else None
        )
        intake_valid_permit, _ = validate_and_normalize_permit_code(
            str(intake_permit_entry.value) if intake_permit_entry and intake_permit_entry.value else None,
            rule_pack=service._rule_pack,
        )
        effective_valid_permit = valid_permit_now or intake_valid_permit or existing_valid_permit
        if effective_valid_permit and "permit_code" not in safe_fields:
            safe_fields["permit_code"] = effective_valid_permit

        kinds_seen = (
            {str(f.kind or "") for f in run_ctx.attachment_readings.files}
            if run_ctx.attachment_readings is not None
            else set()
        )
        has_deed = (
            ("deed" in kinds_seen)
            or any(safe_fields.get(k) not in (None, "", 0, 0.0) for k in ("acres", "roods", "perches", "deed_arp"))
            or any(existing_form.get(k) not in (None, "", 0, 0.0) for k in ("acres", "roods", "perches", "deed_arp"))
        )
        needs_permit_input = bool(
            permit_rejected
            or ("permit" in kinds_seen and effective_valid_permit is None)
            or (legality_tier == 1 and effective_valid_permit is None)
        )
        tier_adjusted_reason: str | None = None
        if has_deed and effective_valid_permit is not None:
            resolved_tier: Literal[1, 2, 3] = 1
        elif has_deed:
            resolved_tier = 2
            if legality_tier == 1:
                tier_adjusted_reason = (
                    "Kept at Tier 2 until a valid 7-part RDD permit code is provided."
                )
        elif effective_valid_permit is not None:
            resolved_tier = 2
        else:
            resolved_tier = 3
            if legality_tier in (1, 2):
                tier_adjusted_reason = (
                    "Tier 1 requires both deed and a valid 7-part RDD permit code; "
                    "Tier 2 requires a deed or a valid 7-part RDD permit code."
                )

        safe_fields["legality_tier"] = resolved_tier

        # Strip forbidden non-form keys defensively
        safe_fields = {
            k: v
            for k, v in safe_fields.items()
            if k.lower() not in FORBIDDEN_FORM_KEYS and v is not None
        }

        merged_form = dict(existing_form)
        merged_form.update(safe_fields)
        run_ctx.screen_context["add_plot_open"] = True
        run_ctx.screen_context["add_plot_form"] = redact_pii(merged_form)

        badge_text = f"Filled by {service._settings.assistant_name}. Please check."
        candidate_low_conf = (
            low_confidence_fields
            if low_confidence_fields is not None
            else (list(run_ctx.intake.low_confidence_fields) if run_ctx.intake else [])
        )
        low_conf_mapped: list[str] = []
        for raw_key in candidate_low_conf:
            key = str(raw_key).strip()
            if key == "permit_number":
                key = "permit_code"
            if key in safe_fields and key not in low_conf_mapped:
                low_conf_mapped.append(key)
        if (permit_rejected or needs_permit_input) and "permit_code" not in low_conf_mapped:
            low_conf_mapped.append("permit_code")

        payload: dict[str, Any] = {
            "open_drawer": True,
            "fields": safe_fields,
            "low_confidence_fields": low_conf_mapped,
            "badge_text": badge_text,
        }
        if run_ctx.intake is not None and run_ctx.intake.cross_check_status is not None:
            payload["cross_check_status"] = run_ctx.intake.cross_check_status
            payload["cross_check_mismatches"] = list(run_ctx.intake.cross_check_mismatches)
            if run_ctx.intake.cross_check_note:
                payload["cross_check_note"] = run_ctx.intake.cross_check_note
        if run_ctx.proposed_pin is not None:
            payload["proposed_pin"] = run_ctx.proposed_pin.model_dump(mode="json")
        else:
            explicit_coords = extract_explicit_coords_from_text(run_ctx.message or "")
            if explicit_coords is not None:
                payload["proposed_pin"] = {
                    "lat": round(float(explicit_coords["lat"]), 6),
                    "lon": round(float(explicit_coords["lon"]), 6),
                    "source": explicit_coords.get("source") or "document_text",
                    "label": "From your message, please confirm",
                    "confirmed": False,
                }

        _queue_action(run_ctx, action_type="FILL_ADD_PLOT_FORM", payload=payload)
        result_out: dict[str, Any] = {
            "filled": True,
            "open_drawer": True,
            "filled_keys": sorted(safe_fields.keys()),
            "fields": redact_pii(safe_fields),
            "legality_tier": resolved_tier,
            "low_confidence_fields": low_conf_mapped,
            "permit_rejected": permit_rejected,
            "needs_permit_input": needs_permit_input,
        }
        if permit_error:
            result_out["permit_error"] = permit_error
        if tier_adjusted_reason:
            result_out["tier_adjusted_reason"] = tier_adjusted_reason
        if "proposed_pin" in payload:
            result_out["proposed_pin"] = payload["proposed_pin"]

        run_ctx.tool_results["fill_add_plot_form"] = result_out
        _record_agent_step(
            run_ctx,
            tool="fill_add_plot_form",
            title="Fill Add Plot Form",
            summary=(
                f"Opened Add Plot drawer and synced {len(safe_fields)} field(s) (Tier {resolved_tier})."
                + (" Permit code rejected: invalid 7-part format." if permit_rejected else "")
            ),
            started=started,
            status="warning" if (permit_rejected or low_conf_mapped or needs_permit_input) else "ok",
            details={
                "filled_keys": sorted(safe_fields.keys()),
                "legality_tier": resolved_tier,
                "permit_rejected": permit_rejected,
                "needs_permit_input": needs_permit_input,
            },
        )
        return redact_pii(result_out)

    def center_map_on_village(village_name: str, district: str | None = None) -> dict[str, Any]:
        """Center the Forest Watch map on a Sri Lankan village/GN centroid without placing a plot pin."""
        started = time.perf_counter()
        if service._gis_index is None:
            return {"found": False, "reason": "GIS index unavailable."}
        centroid = service._gis_index.find_gn_centroid(village_name, district=district)
        if centroid is None:
            hits = service._gis_index.search_gn_divisions(village_name, district=district, limit=1)
            centroid = hits[0] if hits else None
        if centroid is None:
            _record_agent_step(
                run_ctx,
                tool="center_map_on_village",
                title="Center Map on Village",
                summary=f"No matching GN division found for '{village_name}'.",
                started=started,
                status="warning",
            )
            return {"found": False, "query": village_name}

        payload = {
            "gn_division": centroid["gn_division"],
            "ds_division": centroid["ds_division"],
            "district": centroid["district"],
            "center_lat": centroid["center_lat"],
            "center_lon": centroid["center_lon"],
            "zoom": 14,
            "is_exact_plot_gps": False,
        }
        _queue_action(run_ctx, action_type="CENTER_MAP", payload=payload)
        run_ctx.tool_results["center_map_on_gn"] = {"found": True, **payload}
        _record_agent_step(
            run_ctx,
            tool="center_map_on_village",
            title="Center Map on Village",
            summary=f"Centered map near {centroid['gn_division']} ({centroid['district']}).",
            started=started,
        )
        return {"found": True, **payload}

    def use_device_location(accuracy_needed_m: int = 20) -> dict[str, Any]:
        """Request the browser to capture the user's real device GPS location on Forest Watch."""
        started = time.perf_counter()
        batch, _ = _resolve_batch_and_plots()
        if batch is not None and batch.get("status") == "APPROVED":
            _record_agent_step(
                run_ctx,
                tool="use_device_location",
                title="Capture Device GPS",
                summary="Refused: group is APPROVED and locked.",
                started=started,
                status="blocked",
            )
            return {"ok": False, "locked": True, "message": "This group is APPROVED and locked."}
        target_acc = max(5, min(100, int(accuracy_needed_m or 20)))
        action_id = _queue_action(
            run_ctx,
            action_type="CAPTURE_GPS",
            payload={"accuracy_needed_m": target_acc},
            await_client_result=True,
            settings=service._settings,
        )
        run_ctx.tool_results["use_device_location"] = {
            "status": "awaiting_client_gps",
            "action_id": action_id,
        }
        _record_agent_step(
            run_ctx,
            tool="use_device_location",
            title="Capture Device GPS",
            summary="Requested live GPS reading from device browser.",
            started=started,
        )
        return {
            "status": "awaiting_client_gps",
            "action_id": action_id,
            "instruction": (
                "Client GPS capture has been queued. Stop calling tools now and wait for the "
                "browser action_results payload with lat, lon, and accuracy_m."
            ),
        }

    def open_add_plot() -> dict[str, Any]:
        """Open the Add Plot panel in Forest Watch."""
        started = time.perf_counter()
        _queue_action(run_ctx, action_type="OPEN_ADD_PLOT", payload={})
        _record_agent_step(
            run_ctx,
            tool="open_add_plot",
            title="Open Add Plot",
            summary="Opened Add Plot panel.",
            started=started,
        )
        return {"opened": True}

    def open_upload() -> dict[str, Any]:
        """Open the Upload Plots modal in Forest Watch."""
        started = time.perf_counter()
        _queue_action(run_ctx, action_type="OPEN_UPLOAD", payload={})
        _record_agent_step(
            run_ctx,
            tool="open_upload",
            title="Open Upload Plots",
            summary="Opened Upload Plots dialog.",
            started=started,
        )
        return {"opened": True}

    def draft_forest_summary() -> dict[str, Any]:
        """Open the Forest Department and RDD summary modal (all personal IDs excluded)."""
        started = time.perf_counter()
        _queue_action(run_ctx, action_type="OPEN_FOREST_SUMMARY", payload={})
        _record_agent_step(
            run_ctx,
            tool="draft_forest_summary",
            title="Open Forest Summary",
            summary="Opened anonymized Forest Department and RDD summary.",
            started=started,
        )
        return {"opened": True}

    def switch_group(group_name: str) -> dict[str, Any]:
        """Switch the active Forest Watch supplier group by name."""
        started = time.perf_counter()
        if not tenant_uid:
            return {"switched": False}
        batches = service._repo.list_batches(tenant_uid, limit=25, offset=0)
        q_l = (group_name or "").strip().lower()
        match = None
        for b in batches:
            lbl = str(b.get("label") or "").strip()
            if lbl.lower() == q_l or q_l in lbl.lower():
                match = b
                break
        if match is None and batches:
            labels = [str(b.get("label") or "") for b in batches]
            close = difflib.get_close_matches(group_name, labels, n=1, cutoff=0.55)
            if close:
                match = next((b for b in batches if str(b.get("label") or "") == close[0]), None)
        if match is None:
            return {
                "switched": False,
                "available_groups": [str(b.get("label") or "") for b in batches[:10]],
            }
        _queue_action(
            run_ctx,
            action_type="SWITCH_GROUP",
            payload={"batch_id": match.get("batch_id"), "label": match.get("label")},
        )
        _record_agent_step(
            run_ctx,
            tool="switch_group",
            title="Switch Group",
            summary=f"Switched active group to {match.get('label')}.",
            started=started,
        )
        return {"switched": True, "group_label": match.get("label")}

    def load_sample(scenario: str = "rainforest") -> dict[str, Any]:
        """Load a sample Forest Watch group ('clean', 'rainforest', or 'replanted')."""
        started = time.perf_counter()
        s = (scenario or "rainforest").strip().lower()
        if "clean" in s:
            s = "clean"
        elif "replant" in s:
            s = "replanted"
        else:
            s = "rainforest"
        _queue_action(run_ctx, action_type="LOAD_SAMPLE", payload={"scenario": s})
        _record_agent_step(
            run_ctx,
            tool="load_sample",
            title="Load Sample Group",
            summary=f"Loaded sample scenario '{s}'.",
            started=started,
        )
        return {"loaded": True, "scenario": s}

    def print_audit_report() -> dict[str, Any]:
        """Open the printable EUDR compliance audit summary report for the active group."""
        started = time.perf_counter()
        _queue_action(run_ctx, action_type="PRINT_AUDIT_REPORT", payload={})
        _record_agent_step(
            run_ctx,
            tool="print_audit_report",
            title="Print Audit Report",
            summary="Opened printable audit report.",
            started=started,
        )
        return {"opened": True}

    def _stage_card(
        *,
        action_type: Literal[
            "create_group",
            "rename_group",
            "add_plot",
            "remove_plot",
            "delete_group",
            "reset_workspace",
            "import_plots_from_files",
        ],
        title: str,
        summary: str,
        details: list[str],
        destructive: bool = False,
        batch_id: str | None = None,
        payload: dict[str, Any] | None = None,
        staged_data: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        from app.services.atlas_agent import AtlasConfirmationCard

        conf_id = f"conf_{uuid4().hex[:10]}"
        card = AtlasConfirmationCard(
            confirmation_id=conf_id,
            action_type=action_type,
            title=sanitize_reply_text(title),
            summary=sanitize_reply_text(summary),
            details=[sanitize_reply_text(d) for d in details if str(d).strip()],
            destructive=destructive,
            status="pending",
            batch_id=batch_id,
            payload=redact_pii(payload or {}),
        )
        if tenant_uid:
            card = service.stage_confirmation(
                tenant_uid=tenant_uid,
                card=card,
                staged_data=staged_data,
            )
        run_ctx.confirmation_card = card
        return {
            "awaiting_confirmation": True,
            "confirmation_id": conf_id,
            "action_type": action_type,
            "summary": card.summary,
        }

    def create_group(name: str) -> dict[str, Any]:
        """Queue a Yes/No confirmation card to create a new draft supplier group and switch to it."""
        started = time.perf_counter()
        clean_name = redact_pii_in_text(" ".join((name or "").split())).strip()[:140]
        if not clean_name:
            return {"ok": False, "message": "Provide a group name."}
        res = _stage_card(
            action_type="create_group",
            title="Create new supplier group?",
            summary=f"Create draft group '{clean_name}' and switch to it.",
            details=[f"Group name: {clean_name}", "Starts as an editable draft group."],
            payload={"name": clean_name},
        )
        _record_agent_step(
            run_ctx,
            tool="create_group",
            title="Create Supplier Group",
            summary=f"Prepared confirmation card to create '{clean_name}'.",
            started=started,
        )
        return res

    def rename_group(name: str) -> dict[str, Any]:
        """Queue a Yes/No confirmation card to rename the active draft group (refuses if APPROVED)."""
        started = time.perf_counter()
        batch, _ = _resolve_batch_and_plots()
        if batch is None:
            return {"ok": False, "message": "No active group loaded."}
        if batch.get("status") == "APPROVED":
            _record_agent_step(
                run_ctx,
                tool="rename_group",
                title="Rename Supplier Group",
                summary="Refused: group is APPROVED and locked.",
                started=started,
                status="blocked",
            )
            return {"ok": False, "locked": True, "message": "This group is APPROVED and locked."}

        clean_name = redact_pii_in_text(" ".join((name or "").split())).strip()[:140]
        if not clean_name:
            return {"ok": False, "message": "Provide a new group name."}
        old_name = str(batch.get("label") or "Current group")
        res = _stage_card(
            action_type="rename_group",
            title="Rename supplier group?",
            summary=f"Rename '{old_name}' to '{clean_name}'.",
            details=[f"Current name: {old_name}", f"New name: {clean_name}"],
            batch_id=str(batch.get("batch_id") or ""),
            payload={"name": clean_name, "batch_id": str(batch.get("batch_id") or "")},
        )
        _record_agent_step(
            run_ctx,
            tool="rename_group",
            title="Rename Supplier Group",
            summary=f"Prepared confirmation card to rename '{old_name}' to '{clean_name}'.",
            started=started,
        )
        return res

    def add_plot(
        owner: str,
        area_ha: float,
        tier: int = 2,
        permit: str | None = None,
        plot_ref: str | None = None,
        district: str | None = None,
        gn_division: str | None = None,
    ) -> dict[str, Any]:
        """Queue Yes/No confirmation to add a plot using verified device/map/EXIF GPS (captures GPS if absent)."""
        started = time.perf_counter()
        batch, plots = _resolve_batch_and_plots()
        if batch is None:
            return {"ok": False, "message": "No active group loaded. Create a group first."}
        if batch.get("status") == "APPROVED":
            _record_agent_step(
                run_ctx,
                tool="add_plot",
                title="Add Plot to Group",
                summary="Refused: group is APPROVED and locked.",
                started=started,
                status="blocked",
            )
            return {"ok": False, "locked": True, "message": "This group is APPROVED and locked."}
        total_batch_plots = (
            service._repo.list_plots(tenant_uid, str(batch.get("batch_id") or ""))
            if tenant_uid
            else plots
        )
        if len(total_batch_plots) >= 50:
            return {"ok": False, "message": "Group already has 50 plots, the Phase 1 limit."}

        if isinstance(area_ha, bool):
            return {"ok": False, "message": "Plot area must be at least 0.10 ha."}
        try:
            area_val = float(area_ha or 0.0)
        except (TypeError, ValueError):
            return {"ok": False, "message": "Plot area must be at least 0.10 ha."}
        if not math.isfinite(area_val) or area_val < 0.1:
            return {"ok": False, "message": "Plot area must be at least 0.10 ha."}

        resolved_geom: dict[str, Any] | None = None
        if isinstance(run_ctx.screen_context.get("geometry"), dict):
            resolved_geom = run_ctx.screen_context["geometry"]
        elif run_ctx.proposed_pin is not None:
            resolved_geom = {
                "type": "Point",
                "coordinates": [
                    round(float(run_ctx.proposed_pin.lon), 6),
                    round(float(run_ctx.proposed_pin.lat), 6),
                ],
            }
        else:
            explicit_coords = extract_explicit_coords_from_text(run_ctx.message or "")
            if explicit_coords is not None:
                resolved_geom = {
                    "type": "Point",
                    "coordinates": [
                        round(float(explicit_coords["lon"]), 6),
                        round(float(explicit_coords["lat"]), 6),
                    ],
                }

        if resolved_geom is None:
            action_id = _queue_action(
                run_ctx,
                action_type="CAPTURE_GPS",
                payload={"accuracy_needed_m": 20},
                await_client_result=True,
                settings=service._settings,
            )
            _record_agent_step(
                run_ctx,
                tool="add_plot",
                title="Capture Device GPS for Plot",
                summary="Requested device GPS coordinates before confirming new plot.",
                started=started,
            )
            return {
                "status": "awaiting_client_gps",
                "action_id": action_id,
                "instruction": (
                    "Client GPS capture has been queued. Stop calling tools now and wait for "
                    "action_results with lat and lon, then call add_plot again."
                ),
            }

        if area_val > 4.0 and resolved_geom.get("type") == "Point":
            return {
                "ok": False,
                "requires_polygon": True,
                "message": "Plots over 4.00 ha require a closed polygon boundary rather than a single pin.",
            }

        form_state = _get_add_plot_form_dict()
        raw_permit = (
            permit.strip()
            if isinstance(permit, str) and permit.strip()
            else (
                str(form_state.get("permit_code") or "").strip()
                or (
                    str(run_ctx.intake.fields["permit_number"].value).strip()
                    if run_ctx.intake
                    and "permit_number" in run_ctx.intake.fields
                    and run_ctx.intake.fields["permit_number"].value
                    else ""
                )
            )
        )
        valid_permit: str | None = None
        decoded_permit = None
        if raw_permit:
            valid_permit, decoded_permit = validate_and_normalize_permit_code(
                raw_permit,
                rule_pack=service._rule_pack,
            )
            if valid_permit is None:
                msg = (
                    f"Cannot save permit value '{redact_pii_in_text(raw_permit)}'. "
                    "RDD permit codes must match the 7-part format "
                    "YYYY/cycle/(NP|RP)/range/(S|E)/DISTRICT/serial. "
                    "Please re-attach the permit photo or type the 7-part code."
                )
                run_ctx.tool_results["add_plot"] = {
                    "ok": False,
                    "blocked": True,
                    "reason": "invalid_permit_code",
                    "message": msg,
                }
                _record_agent_step(
                    run_ctx,
                    tool="add_plot",
                    title="Reject Invalid Permit Code",
                    summary="Blocked confirmation: permit did not match 7-part RDD format.",
                    started=started,
                    status="blocked",
                )
                return {
                    "ok": False,
                    "blocked": True,
                    "reason": "invalid_permit_code",
                    "expected_format": "YYYY/cycle/NP|RP/range/S|E/DISTRICT/serial",
                    "message": msg,
                }

        eff_district = (
            district.strip()
            if isinstance(district, str) and district.strip()
            else (str(form_state.get("district") or "").strip() or None)
        )
        eff_gn = (
            gn_division.strip()
            if isinstance(gn_division, str) and gn_division.strip()
            else (str(form_state.get("gn_division") or "").strip() or None)
        )
        eff_ref = (
            plot_ref.strip()
            if isinstance(plot_ref, str) and plot_ref.strip()
            else (str(form_state.get("plot_ref") or "").strip() or None)
        )
        has_deed_context = any(
            form_state.get(k) not in (None, "", 0, 0.0)
            for k in ("acres", "roods", "perches", "deed_arp")
        ) or (
            run_ctx.attachment_readings is not None
            and any(f.kind == "deed" for f in run_ctx.attachment_readings.files)
        )

        # Prevent silent wrong-tier save when user claims to have a permit or requests Tier 1 without a 7-part code
        if valid_permit is None and (tier == 1 or _message_claims_existing_permit(run_ctx.message or "")):
            reason_code = "missing_permit_for_tier1" if tier == 1 else "missing_permit_code"
            msg = (
                "No valid 7-part RDD permit code is attached on this turn. Because photos are cleared "
                "from RAM after each turn, please re-attach the permit photo or type the 7-part code "
                "(YYYY/cycle/NP|RP/range/S|E/DISTRICT/serial) so we can keep Tier 1 accurate."
            )
            run_ctx.tool_results["add_plot"] = {
                "ok": False,
                "blocked": True,
                "reason": reason_code,
                "message": msg,
            }
            _record_agent_step(
                run_ctx,
                tool="add_plot",
                title="Request Missing RDD Permit",
                summary="Blocked save confirmation until valid 7-part RDD permit code is provided.",
                started=started,
                status="warning",
            )
            return {
                "ok": False,
                "blocked": True,
                "reason": reason_code,
                "expected_format": "YYYY/cycle/NP|RP/range/S|E/DISTRICT/serial",
                "message": msg,
            }

        geom_check = validate_traces_geometry(
            resolved_geom,
            declared_area_ha=area_val,
            auto_repair=True,
            rule_pack=service._rule_pack,
        )
        if not geom_check.valid or geom_check.normalized_geometry is None:
            return {
                "ok": False,
                "message": "; ".join(e.message for e in geom_check.errors) or "Invalid plot coordinates.",
            }

        # Deterministic pre-save GPS vs. deed district/GN mismatch guard via HDX ADM4 STRtree
        hdx_res = None
        loc_guard = None
        if service._gis_index is not None:
            hdx_res = service._gis_index.lookup_hdx_adm4(geom_check.normalized_geometry)
            inferred_dist = None
            if not eff_district and eff_gn:
                gn_hit = service._gis_index.find_gn_centroid(eff_gn)
                if gn_hit is not None:
                    inferred_dist = gn_hit.get("district")
            loc_guard = check_gps_vs_deed_location_guard(
                hdx_result=hdx_res,
                deed_district=eff_district,
                deed_gn=eff_gn,
                decoded_permit=decoded_permit,
                inferred_deed_district=inferred_dist,
            )
            if loc_guard.blocked:
                mismatch_reason = (
                    "gps_deed_district_mismatch"
                    if loc_guard.status == "DISTRICT_MISMATCH"
                    else "gps_outside_sri_lanka"
                )
                if run_ctx.screen_context.get("add_plot_open") or form_state:
                    _queue_action(
                        run_ctx,
                        action_type="FILL_ADD_PLOT_FORM",
                        payload={
                            "open_drawer": True,
                            "fields": {},
                            "low_confidence_fields": [],
                            "location_mismatch_warning": loc_guard.message,
                        },
                    )
                run_ctx.tool_results["add_plot"] = {
                    "ok": False,
                    "blocked": True,
                    "reason": mismatch_reason,
                    "deed_district": loc_guard.deed_district,
                    "deed_gn": loc_guard.deed_gn,
                    "gps_district": loc_guard.gps_district,
                    "gps_gn": loc_guard.gps_gn,
                    "message": loc_guard.message,
                    "next_steps": list(loc_guard.next_steps),
                }
                _record_agent_step(
                    run_ctx,
                    tool="add_plot",
                    title="Pre-Save Location Mismatch Guard",
                    summary=loc_guard.message,
                    started=started,
                    status="blocked",
                    details={
                        "reason": mismatch_reason,
                        "deed_district": loc_guard.deed_district,
                        "gps_district": loc_guard.gps_district,
                    },
                )
                return redact_pii(run_ctx.tool_results["add_plot"])

        clean_owner = redact_pii_in_text(" ".join((owner or "").split())).strip() or "Unnamed grower"
        clean_permit = valid_permit
        clean_ref = redact_pii_in_text(eff_ref) if eff_ref else None
        if valid_permit is not None and has_deed_context:
            safe_tier: Literal[1, 2, 3] = 1
        elif valid_permit is not None or has_deed_context:
            safe_tier = 2
        else:
            safe_tier = 3

        props: dict[str, Any] = {
            "plot_ref": clean_ref,
            "owner_name": clean_owner,
            "declared_area_ha": round(area_val, 4),
            "legality_tier": safe_tier,
            "permit_code": clean_permit,
            "deed_district": eff_district,
            "deed_gn": eff_gn,
            "country_iso": "LK",
        }
        for ext_key in ("deed_arp", "acres", "roods", "perches"):
            if form_state.get(ext_key) is not None:
                props[ext_key] = form_state[ext_key]

        feature = {
            "type": "Feature",
            "properties": redact_pii(props),
            "geometry": geom_check.normalized_geometry,
        }
        bid = str(batch.get("batch_id") or "")
        details = [
            f"Area: {area_val:.2f} ha | Tier {safe_tier}",
            f"Permit: {clean_permit or 'Not provided'}",
        ]
        if hdx_res is not None and hdx_res.in_sri_lanka and hdx_res.district:
            gps_loc_label = f"{hdx_res.gn_division}, {hdx_res.district}" if hdx_res.gn_division else hdx_res.district
            details.append(f"GPS location: {gps_loc_label}")
        if loc_guard is not None and loc_guard.status == "GN_DIFF" and loc_guard.message:
            details.append(loc_guard.message)

        res = _stage_card(
            action_type="add_plot",
            title="Add plot to group?",
            summary=f"Add {clean_ref or 'new plot'} ({area_val:.2f} ha, owner {clean_owner}) to {batch.get('label')}.",
            details=details,
            batch_id=bid,
            payload={"batch_id": bid, "feature": feature},
        )
        _record_agent_step(
            run_ctx,
            tool="add_plot",
            title="Add Plot to Group",
            summary=f"Prepared confirmation card to add plot ({area_val:.2f} ha).",
            started=started,
        )
        return res

    def remove_plot(plot_ref_or_name: str, reason: str = "Removed via assistant") -> dict[str, Any]:
        """Queue a Yes/No confirmation card to remove a plot from a draft group (refuses if APPROVED)."""
        started = time.perf_counter()
        batch, plots = _resolve_batch_and_plots()
        if batch is None or not plots:
            return {"ok": False, "message": "No active plots in this group."}
        if batch.get("status") == "APPROVED":
            _record_agent_step(
                run_ctx,
                tool="remove_plot",
                title="Remove Plot from Group",
                summary="Refused: group is APPROVED and locked.",
                started=started,
                status="blocked",
            )
            return {"ok": False, "locked": True, "message": "Refused: this group is APPROVED and locked."}

        found = fuzzy_find_plot(plots, plot_ref_or_name)
        if found is None:
            return {"ok": False, "found": False, "query": plot_ref_or_name}

        pref = str(found.get("plot_ref") or found.get("plot_id") or plot_ref_or_name)
        pid = str(found.get("plot_id") or "")
        bid = str(batch.get("batch_id") or "")
        clean_reason = redact_pii_in_text(" ".join((reason or "Removed via assistant").split())).strip()
        res = _stage_card(
            action_type="remove_plot",
            title=f"Remove {pref} from shipment?",
            summary=f"Remove plot {pref} ({found.get('area_ha', 0):.2f} ha) from '{batch.get('label')}'.",
            details=[f"Reason: {clean_reason}", f"Current status: {effective_plot_verdict(found)}"],
            destructive=True,
            batch_id=bid,
            payload={"batch_id": bid, "plot_id": pid, "plot_ref": pref, "reason": clean_reason},
        )
        _record_agent_step(
            run_ctx,
            tool="remove_plot",
            title="Remove Plot from Group",
            summary=f"Prepared confirmation card to remove {pref}.",
            started=started,
        )
        return res

    def delete_group() -> dict[str, Any]:
        """Queue a destructive Yes/No confirmation card to delete the active draft group (refuses if APPROVED)."""
        started = time.perf_counter()
        batch, plots = _resolve_batch_and_plots()
        if batch is None:
            return {"ok": False, "message": "No active group loaded."}
        if batch.get("status") == "APPROVED":
            _record_agent_step(
                run_ctx,
                tool="delete_group",
                title="Delete Draft Group",
                summary="Refused: group is APPROVED and locked.",
                started=started,
                status="blocked",
            )
            return {"ok": False, "locked": True, "message": "Refused: APPROVED groups cannot be deleted."}

        bid = str(batch.get("batch_id") or "")
        label = str(batch.get("label") or "Draft group")
        res = _stage_card(
            action_type="delete_group",
            title=f"Delete draft group '{label}'?",
            summary=f"Permanently delete draft group '{label}' and its {len(plots)} plot(s).",
            details=["Approved groups in your workspace are never affected.", "This cannot be undone."],
            destructive=True,
            batch_id=bid,
            payload={"batch_id": bid, "group_label": label},
        )
        _record_agent_step(
            run_ctx,
            tool="delete_group",
            title="Delete Draft Group",
            summary=f"Prepared destructive confirmation card for '{label}'.",
            started=started,
        )
        return res

    def reset_workspace() -> dict[str, Any]:
        """Queue a destructive Yes/No confirmation card to clear draft/demo groups while preserving APPROVED groups."""
        started = time.perf_counter()
        if not tenant_uid:
            return {"ok": False, "message": "Sign in required."}
        all_batches = service._repo.list_batches(tenant_uid, limit=100, offset=0)
        draft_count = sum(1 for b in all_batches if b.get("status") != "APPROVED")
        approved_count = sum(1 for b in all_batches if b.get("status") == "APPROVED")
        if draft_count == 0:
            return {
                "ok": False,
                "draft_count": 0,
                "approved_count": approved_count,
                "message": (
                    f"No draft or sample groups to clear. {approved_count} approved group(s) stay locked."
                ),
            }

        res = _stage_card(
            action_type="reset_workspace",
            title="Clear draft and sample groups?",
            summary=f"Delete {draft_count} draft/sample group(s). {approved_count} approved group(s) will stay locked.",
            details=[
                f"Draft/sample groups removed: {draft_count}",
                f"Approved groups preserved: {approved_count}",
            ],
            destructive=True,
            payload={"draft_count": draft_count, "approved_count": approved_count},
        )
        _record_agent_step(
            run_ctx,
            tool="reset_workspace",
            title="Reset Draft Workspace",
            summary=f"Prepared confirmation card to clear {draft_count} draft group(s).",
            started=started,
        )
        return res

    def import_plots_from_files(target: str = "current", name: str | None = None) -> dict[str, Any]:
        """Deterministically parse attached CSV/GeoJSON/KML files (never via LLM) and queue Yes/No import preview."""
        from app.services.atlas_agent import AtlasImportPreview

        started = time.perf_counter()
        structured = [
            (att.filename, att.data_bytes)
            for att in run_ctx.attachments
            if att.kind == "structured" and att.data_bytes
        ]
        if not structured:
            return {
                "ok": False,
                "message": "No CSV, GeoJSON, or KML file is attached. Attach one using the paperclip or drop it here.",
            }

        norm_target: Literal["current", "new"] = "new" if str(target or "").strip().lower() == "new" else "current"
        batch, existing_plots = _resolve_batch_and_plots()
        if norm_target == "current":
            if batch is None:
                norm_target = "new"
            elif batch.get("status") == "APPROVED":
                _record_agent_step(
                    run_ctx,
                    tool="import_plots_from_files",
                    title="Parse Attached Plot Files",
                    summary="Refused adding to APPROVED group; ask to import into a new group.",
                    started=started,
                    status="blocked",
                )
                return {
                    "ok": False,
                    "locked": True,
                    "message": "Current group is APPROVED and locked. Import into a new group instead.",
                }

        all_batch_plots = (
            service._repo.list_plots(tenant_uid, str(batch.get("batch_id") or ""))
            if (norm_target == "current" and batch and tenant_uid)
            else existing_plots
        )
        remaining_cap = 50 if norm_target == "new" else max(0, 50 - len(all_batch_plots))
        if norm_target == "current" and remaining_cap <= 0:
            _record_agent_step(
                run_ctx,
                tool="import_plots_from_files",
                title="Parse Attached Plot Files",
                summary="Group already has 50 plots; ask to import into a new group.",
                started=started,
                status="warning",
            )
            return {
                "ok": False,
                "message": "This group already has 50 plots, the Phase 1 limit. Import into a new group instead.",
            }
        parsed = parse_structured_plot_files(
            structured,
            max_plots=remaining_cap,
            rule_pack=service._rule_pack,
        )
        group_label = (
            redact_pii_in_text(" ".join((name or "").split())).strip()[:140]
            or (
                structured[0][0].rsplit(".", 1)[0]
                if norm_target == "new"
                else str((batch or {}).get("label") or "Current group")
            )
        )
        preview = AtlasImportPreview(
            target=norm_target,
            group_name=group_label,
            valid_count=parsed.valid_count,
            rejected_count=parsed.rejected_count,
            rejected_rows=[r.model_dump(mode="json") for r in parsed.rejected_rows],
            file_summaries=parsed.file_summaries,
            sample_plots=parsed.sample_plots,
            bounds=parsed.bounds,
            truncated_to_max=parsed.truncated_to_max,
        )
        run_ctx.import_preview = preview

        for att in run_ctx.attachments:
            if att.kind == "structured":
                att.wipe()

        if parsed.valid_count == 0:
            _record_agent_step(
                run_ctx,
                tool="import_plots_from_files",
                title="Parse Attached Plot Files",
                summary=f"0 valid plots found ({parsed.rejected_count} rejected).",
                started=started,
                status="warning",
            )
            return {
                "ok": False,
                "valid_count": 0,
                "rejected_count": parsed.rejected_count,
                "rejected_rows": preview.rejected_rows,
            }

        bid = str(batch.get("batch_id") or "") if (norm_target == "current" and batch) else None
        details = [
            f"Target: {'New group ' + group_label if norm_target == 'new' else group_label}",
            f"Valid plots ready: {parsed.valid_count}",
        ]
        if parsed.rejected_count > 0:
            details.append(f"Rejected rows skipped: {parsed.rejected_count}")

        stage_res = _stage_card(
            action_type="import_plots_from_files",
            title=f"Import {parsed.valid_count} plot(s)?",
            summary=(
                f"Create '{group_label}' and check {parsed.valid_count} valid plot(s)"
                if norm_target == "new"
                else f"Add and check {parsed.valid_count} valid plot(s) in '{group_label}'"
            )
            + (f" ({parsed.rejected_count} rejected row(s) shown in preview)." if parsed.rejected_count else "."),
            details=details,
            batch_id=bid,
            payload={
                "target": norm_target,
                "group_name": group_label,
                "batch_id": bid,
                "valid_count": parsed.valid_count,
                "rejected_count": parsed.rejected_count,
            },
            staged_data={"plots_geojson": parsed.plots_geojson},
        )
        _record_agent_step(
            run_ctx,
            tool="import_plots_from_files",
            title="Parse Attached Plot Files",
            summary=f"Parsed {parsed.valid_count} valid and {parsed.rejected_count} rejected plot row(s).",
            started=started,
            status="warning" if parsed.rejected_count > 0 else "ok",
        )
        return {
            **stage_res,
            "target": norm_target,
            "group_name": group_label,
            "valid_count": parsed.valid_count,
            "rejected_count": parsed.rejected_count,
            "rejected_rows": preview.rejected_rows[:10],
        }

    def draft_plots_from_list(source_note: str = "Extracted from attached supplier list") -> dict[str, Any]:
        """Open a pre-filled Add/Upload review draft from an extracted supplier list without saving anything."""
        from app.services.atlas_agent import AtlasDraftPlotsReview

        started = time.perf_counter()
        rows = (
            list(run_ctx.attachment_readings.supplier_list_rows)
            if run_ctx.attachment_readings is not None
            else []
        )
        if not rows:
            return {
                "ok": False,
                "saved": False,
                "message": "No supplier list rows were extracted yet. Call read_attachments() first.",
            }

        safe_rows: list[dict[str, Any]] = []
        for idx, row in enumerate(rows[:50]):
            lat_v = row.get("lat")
            lon_v = row.get("lon")
            if lat_v is None or lon_v is None:
                continue
            try:
                lat_f = round(float(lat_v), 6)
                lon_f = round(float(lon_v), 6)
                area_f = round(max(0.01, float(row.get("area_ha") or 1.0)), 4)
            except (TypeError, ValueError):
                continue
            if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0) or (lat_f == 0.0 and lon_f == 0.0):
                continue
            safe_rows.append(
                redact_pii(
                    {
                        "plot_ref": row.get("plot_ref") or f"LIST-{idx + 1:03d}",
                        "owner_name": row.get("owner_name") or "Unnamed grower",
                        "lat": lat_f,
                        "lon": lon_f,
                        "area_ha": area_f,
                        "district": row.get("district"),
                        "gn_division": row.get("gn_division"),
                        "permit_code": row.get("permit_code"),
                        "legality_tier": row.get("legality_tier") or 2,
                        "confidence": row.get("confidence", 0.75),
                    }
                )
            )

        review = AtlasDraftPlotsReview(
            saved=False,
            source_note=redact_pii_in_text(source_note),
            plot_count=len(safe_rows),
            plots=safe_rows,
        )
        run_ctx.draft_plots_review = review
        _queue_action(
            run_ctx,
            action_type="OPEN_DRAFT_PLOTS_REVIEW",
            payload=review.model_dump(mode="json"),
        )
        _record_agent_step(
            run_ctx,
            tool="draft_plots_from_list",
            title="Prepare Draft Plots for Review",
            summary=f"Opened pre-filled review screen with {len(safe_rows)} draft plot(s); nothing saved.",
            started=started,
        )
        return {
            "ok": True,
            "saved": False,
            "plot_count": len(safe_rows),
            "plots": safe_rows[:10],
        }

    return [
        get_group_overview,
        find_plots,
        get_plot,
        get_yield_headroom,
        search_eudr_rules_fn,
        open_plot,
        filter_plots,
        switch_view,
        run_forest_sweep,
        prepare_volume_check,
        get_add_plot_state,
        fill_add_plot_form,
        center_map_on_village,
        use_device_location,
        open_add_plot,
        open_upload,
        draft_forest_summary,
        switch_group,
        load_sample,
        print_audit_report,
        create_group,
        rename_group,
        add_plot,
        remove_plot,
        delete_group,
        reset_workspace,
        import_plots_from_files,
        read_attachments_fn,
        draft_plots_from_list,
    ]


def _build_check_tools(
    *,
    service: AtlasAgentService,
    run_ctx: _AtlasRunContext,
    search_eudr_rules_fn: Callable[..., Any],
    read_attachments_fn: Callable[..., Any],
) -> list[Callable[..., Any]]:
    def get_form_state() -> dict[str, Any]:
        """Inspect live Plot Check form fields, wizard step, geometry status, and missing slots."""
        started = time.perf_counter()
        ctx = run_ctx.screen_context
        geom = ctx.get("geometry")
        has_geom = isinstance(geom, dict) and bool(geom.get("type"))
        geom_type = ctx.get("geometry_type") or (geom.get("type") if isinstance(geom, dict) else None)
        area_ha = ctx.get("declared_area_ha")
        tier = ctx.get("legality_tier") or 1

        missing: list[str] = []
        if not has_geom:
            missing.append("location")
        if geom_type == "Point" and not area_ha:
            missing.append("area_ha")
        if not ctx.get("deed_district") and not ctx.get("district"):
            missing.append("district")
        if not ctx.get("deed_gn") and not ctx.get("gn_division"):
            missing.append("gn_division")
        if tier in (1, 2) and not ctx.get("permit_code") and not ctx.get("permit_number"):
            missing.append("permit_number")
        if not ctx.get("owner_name"):
            missing.append("owner_name")

        state = redact_pii(
            {
                "step": ctx.get("step", 1),
                "has_geometry": has_geom,
                "geometry_type": geom_type,
                "center": ctx.get("center"),
                "gps_accuracy_m": ctx.get("gps_accuracy_m"),
                "declared_area_ha": area_ha,
                "legality_tier": tier,
                "owner_name": ctx.get("owner_name"),
                "acres": ctx.get("acres"),
                "roods": ctx.get("roods"),
                "perches": ctx.get("perches"),
                "district": ctx.get("deed_district") or ctx.get("district"),
                "gn_division": ctx.get("deed_gn") or ctx.get("gn_division"),
                "permit_number": ctx.get("permit_code") or ctx.get("permit_number"),
                "rdd_reference_id": ctx.get("rdd_reference_id"),
                "saved_drafts_count": ctx.get("saved_drafts_count", 0),
                "latest_verdict": ctx.get("latest_verdict"),
                "missing_fields": missing,
            }
        )
        run_ctx.tool_results["get_form_state"] = state
        _record_agent_step(
            run_ctx,
            tool="get_form_state",
            title="Check Form State",
            summary=f"Step {state['step']}, geometry={'set' if has_geom else 'missing'}, missing={missing}.",
            started=started,
        )
        return state

    def lookup_village(name: str, district: str | None = None) -> dict[str, Any]:
        """Look up matching Sri Lankan Grama Niladhari (GN) divisions and districts without moving the map."""
        started = time.perf_counter()
        if service._gis_index is None:
            return {"found": False, "matches": []}
        hits = service._gis_index.search_gn_divisions(name, district=district, limit=5)
        _record_agent_step(
            run_ctx,
            tool="lookup_village",
            title="Lookup Village",
            summary=f"Found {len(hits)} GN match(es) for '{name}'.",
            started=started,
        )
        return {"found": len(hits) > 0, "matches": hits}

    def center_map_on_village(village_name: str, district: str | None = None) -> dict[str, Any]:
        """Center the Plot Check map on a Sri Lankan village or GN centroid (never places an exact plot pin)."""
        started = time.perf_counter()
        if service._gis_index is None:
            return {"found": False, "reason": "GIS index unavailable."}
        centroid = service._gis_index.find_gn_centroid(village_name, district=district)
        if centroid is None:
            hits = service._gis_index.search_gn_divisions(village_name, district=district, limit=1)
            centroid = hits[0] if hits else None
        if centroid is None:
            _record_agent_step(
                run_ctx,
                tool="center_map_on_village",
                title="Center Map on Village",
                summary=f"No matching GN division found for '{village_name}'.",
                started=started,
                status="warning",
            )
            return {"found": False, "query": village_name}

        payload = {
            "gn_division": centroid["gn_division"],
            "ds_division": centroid["ds_division"],
            "district": centroid["district"],
            "center_lat": centroid["center_lat"],
            "center_lon": centroid["center_lon"],
            "zoom": 14,
            "is_exact_plot_gps": False,
        }
        _queue_action(run_ctx, action_type="CENTER_MAP", payload=payload)
        if not run_ctx.screen_context.get("deed_district"):
            run_ctx.screen_context["deed_district"] = centroid["district"]
        if not run_ctx.screen_context.get("deed_gn"):
            run_ctx.screen_context["deed_gn"] = centroid["gn_division"]
        run_ctx.tool_results["center_map_on_gn"] = {"found": True, **payload}
        _record_agent_step(
            run_ctx,
            tool="center_map_on_village",
            title="Center Map on Village",
            summary=f"Centered near {centroid['gn_division']} ({centroid['district']}).",
            started=started,
        )
        return {"found": True, **payload}

    def fill_plot_form(
        legality_tier: int | None = None,
        owner_name: str | None = None,
        acres: float | None = None,
        roods: float | None = None,
        perches: float | None = None,
        declared_area_ha: float | None = None,
        district: str | None = None,
        gn_division: str | None = None,
        permit_number: str | None = None,
        rdd_reference_id: str | None = None,
        low_confidence_fields: list[str] | None = None,
    ) -> dict[str, Any]:
        """Fill Plot Check paper and extent fields (converts A-R-P to hectares deterministically and masks PII)."""
        started = time.perf_counter()
        raw_fields: dict[str, Any] = {}
        if legality_tier in (1, 2, 3):
            raw_fields["legality_tier"] = legality_tier
        if owner_name and owner_name.strip():
            raw_fields["owner_name"] = redact_pii_in_text(owner_name.strip())
        if acres is not None:
            raw_fields["acres"] = float(acres)
        if roods is not None:
            raw_fields["roods"] = float(roods)
        if perches is not None:
            raw_fields["perches"] = float(perches)
        if declared_area_ha is not None and declared_area_ha > 0:
            raw_fields["declared_area_ha"] = round(float(declared_area_ha), 4)
        if district and district.strip():
            raw_fields["district"] = district.strip()
        if gn_division and gn_division.strip():
            raw_fields["gn_division"] = gn_division.strip()
        if permit_number and permit_number.strip():
            valid_code, _ = validate_and_normalize_permit_code(
                permit_number.strip(),
                rule_pack=service._rule_pack,
            )
            if valid_code is not None:
                raw_fields["permit_number"] = valid_code
        if rdd_reference_id and rdd_reference_id.strip():
            raw_fields["rdd_reference_id"] = redact_pii_in_text(rdd_reference_id.strip())

        safe_fields = {
            k: v
            for k, v in raw_fields.items()
            if k.lower() not in FORBIDDEN_FORM_KEYS and v is not None
        }
        if any(k in safe_fields for k in ("acres", "roods", "perches")):
            try:
                deed_ha = convert_arp_to_ha(
                    acres=float(safe_fields.get("acres") or 0.0),
                    roods=float(safe_fields.get("roods") or 0.0),
                    perches=float(safe_fields.get("perches") or 0.0),
                    rule_pack=service._rule_pack,
                )
                safe_fields["deed_area_ha"] = round(deed_ha, 4)
                if "declared_area_ha" not in safe_fields:
                    safe_fields["declared_area_ha"] = round(deed_ha, 2)
            except ValueError:
                pass

        if not safe_fields:
            return {"filled": False, "filled_keys": []}

        # Update ephemeral screen_context so subsequent tool calls in this turn see updated values
        for k, v in safe_fields.items():
            if k == "district":
                run_ctx.screen_context["deed_district"] = v
            elif k == "gn_division":
                run_ctx.screen_context["deed_gn"] = v
            elif k == "permit_number":
                run_ctx.screen_context["permit_code"] = v
            else:
                run_ctx.screen_context[k] = v

        badge_text = f"Filled by {service._settings.assistant_name}. Please check."
        safe_low_conf = [
            str(f)
            for f in (
                low_confidence_fields
                if low_confidence_fields is not None
                else (list(run_ctx.intake.low_confidence_fields) if run_ctx.intake else [])
            )
            if str(f) in safe_fields
        ]
        _queue_action(
            run_ctx,
            action_type="FILL_FORM",
            payload={
                "fields": safe_fields,
                "low_confidence_fields": safe_low_conf,
                "badge_text": badge_text,
            },
        )
        if safe_fields.get("legality_tier") == 3 and run_ctx.rc123_checklist is None:
            run_ctx.rc123_checklist = build_rc123_checklist(
                language=run_ctx.language,
                owner_name=str(run_ctx.screen_context.get("owner_name") or "") or None,
                district=str(run_ctx.screen_context.get("deed_district") or "") or None,
                gn_division=str(run_ctx.screen_context.get("deed_gn") or "") or None,
                area_ha=run_ctx.screen_context.get("declared_area_ha"),
                area_arp=run_ctx.screen_context.get("deed_arp"),
                permit_code=run_ctx.screen_context.get("permit_code"),
                app_name=service._settings.app_name,
            )

        run_ctx.tool_results["fill_plot_form"] = {
            "filled_keys": sorted(safe_fields.keys()),
            "fields": safe_fields,
        }
        _record_agent_step(
            run_ctx,
            tool="fill_plot_form",
            title="Fill Plot Form",
            summary=f"Updated {len(safe_fields)} field(s): {', '.join(sorted(safe_fields.keys()))}.",
            started=started,
            details={"filled_keys": sorted(safe_fields.keys())},
        )
        return {"filled": True, "filled_keys": sorted(safe_fields.keys()), "fields": safe_fields}

    def go_to_step(step: int) -> dict[str, Any]:
        """Navigate the Plot Check wizard to step 1 (location), 2 (papers), or 3 (result)."""
        started = time.perf_counter()
        target = int(step) if int(step) in (1, 2, 3) else 1
        _queue_action(run_ctx, action_type="GO_TO_STEP", payload={"step": target})
        _record_agent_step(
            run_ctx,
            tool="go_to_step",
            title="Navigate Wizard Step",
            summary=f"Moved Plot Check to Step {target}.",
            started=started,
        )
        return {"step": target}

    def use_device_location(accuracy_needed_m: int = 20) -> dict[str, Any]:
        """Request the browser to capture the user's real device GPS location with an accuracy circle."""
        started = time.perf_counter()
        target_acc = max(5, min(100, int(accuracy_needed_m or 20)))
        action_id = _queue_action(
            run_ctx,
            action_type="CAPTURE_GPS",
            payload={"accuracy_needed_m": target_acc},
            await_client_result=True,
            settings=service._settings,
        )
        _record_agent_step(
            run_ctx,
            tool="use_device_location",
            title="Capture Device GPS",
            summary="Requested live GPS reading from device browser.",
            started=started,
        )
        return {
            "status": "awaiting_client_gps",
            "action_id": action_id,
            "instruction": (
                "Client GPS capture has been queued. Stop calling tools now and wait for the "
                "browser action_results payload with lat, lon, and accuracy_m."
            ),
        }

    def start_boundary_walk(reason: str = "over_4ha") -> dict[str, Any]:
        """Start guided GPS boundary walk mode on Plot Check (for >4 ha plots or when asked to walk corners)."""
        started = time.perf_counter()
        _queue_action(
            run_ctx,
            action_type="START_GPS_WALK",
            payload={"min_corners": 3, "reason": str(reason or "over_4ha")},
        )
        _record_agent_step(
            run_ctx,
            tool="start_boundary_walk",
            title="Start GPS Boundary Walk",
            summary="Started guided GPS boundary walk mode on the map.",
            started=started,
        )
        return {"started": True, "min_corners": 3, "reason": reason}

    async def run_plot_audit() -> dict[str, Any]:
        """Run the deterministic 3-level Plot Check audit on existing user-supplied map geometry."""
        started = time.perf_counter()
        if run_ctx.proposed_pin is not None and not run_ctx.proposed_pin.confirmed:
            _record_agent_step(
                run_ctx,
                tool="run_plot_audit",
                title="Await Pin Confirmation",
                summary="Waiting for user to confirm the proposed photo pin before checking.",
                started=started,
                status="warning",
            )
            return {
                "ok": False,
                "needs_pin_confirmation": True,
                "message": "Ask the user to confirm the proposed photo pin before running the check.",
            }
        await service._tool_run_plot_audit(run_ctx)
        audit_res = run_ctx.audit_result
        if audit_res is None:
            tool_res = run_ctx.tool_results.get("run_plot_audit") or {}
            return {
                "ok": False,
                "missing_geometry": bool(tool_res.get("missing_geometry")),
                "validation_error": bool(tool_res.get("validation_error")),
            }
        v = audit_res.verdict
        missing_paper_details = has_missing_paper_details(
            run_ctx.screen_context,
            has_intake=run_ctx.intake is not None,
        )
        return {
            "ok": True,
            "verdict": v.verdict,
            "ui_label": v.ui_label,
            "explanation": v.explanation_text,
            "effective_area_ha": audit_res.geometry.effective_area_ha,
            "nearest_reserve_name": audit_res.wdpa.nearest_reserve_name,
            "nearest_reserve_km": audit_res.wdpa.nearest_reserve_km,
            "wdpa_overlap": audit_res.wdpa.wdpa_overlap,
            "baseline_2020_forest": audit_res.satellite.jrc_2020_forest if audit_res.satellite else None,
            "post_2020_loss_ha": audit_res.satellite.post_2020_loss_ha if audit_res.satellite else None,
            "missing_paper_details": missing_paper_details,
            "next_steps": list(audit_res.fix_card.steps) if audit_res.fix_card else [],
            "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 2),
        }

    def show_fix_card(rule_id: str | None = None, legality_tier: int | None = None) -> dict[str, Any]:
        """Generate a trilingual Fix Card and Form RC123 checklist (for Tier 3 family land)."""
        tier_val = legality_tier or run_ctx.screen_context.get("legality_tier")
        tier: Literal[1, 2, 3] = tier_val if tier_val in (1, 2, 3) else 1
        resolved_rule = str(
            rule_id
            or run_ctx.screen_context.get("latest_rule_id")
            or run_ctx.screen_context.get("last_rule_id")
            or "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW"
        )
        service._tool_generate_fix_card(run_ctx, rule_id=resolved_rule, legality_tier=tier)
        fc = run_ctx.fix_card
        return {
            "headline": fc.headline if fc else "",
            "summary": fc.summary if fc else "",
            "steps": list(fc.steps) if fc else [],
            "has_rc123": run_ctx.rc123_checklist is not None,
        }

    def save_for_later() -> dict[str, Any]:
        """Save the current plot and form fields to the phone's offline Saved Plots queue (24h auto-expiry)."""
        started = time.perf_counter()
        geom = run_ctx.screen_context.get("geometry")
        if not isinstance(geom, dict) or not geom.get("type"):
            _record_agent_step(
                run_ctx,
                tool="save_for_later",
                title="Save Offline Draft",
                summary="Cannot save offline draft before a plot location is marked.",
                started=started,
                status="warning",
            )
            return {
                "saved": False,
                "missing_geometry": True,
                "message": "A plot location on the map is needed before saving for later.",
            }
        _queue_action(run_ctx, action_type="SAVE_FOR_LATER", payload={})
        _record_agent_step(
            run_ctx,
            tool="save_for_later",
            title="Save Offline Draft",
            summary="Saved plot draft to this phone's Saved Plots drawer.",
            started=started,
        )
        return {"saved": True, "location": "Saved plots drawer"}

    def open_saved_drafts() -> dict[str, Any]:
        """Open the Saved Plots drawer on the user's phone."""
        started = time.perf_counter()
        _queue_action(run_ctx, action_type="OPEN_SAVED_DRAFTS", payload={})
        _record_agent_step(
            run_ctx,
            tool="open_saved_drafts",
            title="Open Saved Plots",
            summary="Opened Saved Plots drawer.",
            started=started,
        )
        return {"opened": True, "count": run_ctx.screen_context.get("saved_drafts_count", 0)}

    def sync_drafts() -> dict[str, Any]:
        """Upload and check all saved offline plot drafts."""
        started = time.perf_counter()
        _queue_action(run_ctx, action_type="SYNC_DRAFTS", payload={})
        _record_agent_step(
            run_ctx,
            tool="sync_drafts",
            title="Sync Saved Plots",
            summary="Started uploading and checking saved offline plots.",
            started=started,
        )
        return {"triggered": True}

    def clear_drafts() -> dict[str, Any]:
        """Delete all saved offline plot drafts from this phone."""
        started = time.perf_counter()
        _queue_action(run_ctx, action_type="CLEAR_DRAFTS", payload={})
        _record_agent_step(
            run_ctx,
            tool="clear_drafts",
            title="Clear Saved Plots",
            summary="Cleared saved offline drafts from this phone.",
            started=started,
        )
        return {"cleared": True}

    def load_draft(draft_ref: str = "latest") -> dict[str, Any]:
        """Load a saved offline plot draft back into the Plot Check form."""
        started = time.perf_counter()
        _queue_action(run_ctx, action_type="LOAD_DRAFT", payload={"draft_ref": draft_ref})
        _record_agent_step(
            run_ctx,
            tool="load_draft",
            title="Load Saved Plot",
            summary=f"Loaded saved plot draft ({draft_ref}).",
            started=started,
        )
        return {"loaded": True, "draft_ref": draft_ref}

    def clear_map() -> dict[str, Any]:
        """Clear the current pin or drawn polygon from the Plot Check map."""
        started = time.perf_counter()
        run_ctx.screen_context.pop("geometry", None)
        run_ctx.screen_context.pop("geometry_type", None)
        _queue_action(run_ctx, action_type="CLEAR_MAP", payload={})
        _record_agent_step(
            run_ctx,
            tool="clear_map",
            title="Clear Map",
            summary="Cleared marked location from the map.",
            started=started,
        )
        return {"cleared": True}

    def reset_papers() -> dict[str, Any]:
        """Reset the deed, permit, owner, and extent paper fields in Plot Check."""
        started = time.perf_counter()
        for k in (
            "owner_name",
            "acres",
            "roods",
            "perches",
            "deed_district",
            "deed_gn",
            "permit_code",
            "rdd_reference_id",
        ):
            run_ctx.screen_context.pop(k, None)
        _queue_action(run_ctx, action_type="RESET_PAPERS", payload={})
        _record_agent_step(
            run_ctx,
            tool="reset_papers",
            title="Reset Land Papers",
            summary="Cleared land paper fields.",
            started=started,
        )
        return {"reset": True}

    def check_another_plot() -> dict[str, Any]:
        """Reset map, papers, and results to start checking a new plot from Step 1."""
        started = time.perf_counter()
        _queue_action(run_ctx, action_type="CHECK_ANOTHER_PLOT", payload={})
        _record_agent_step(
            run_ctx,
            tool="check_another_plot",
            title="Start New Plot Check",
            summary="Reset Plot Check for a new plot.",
            started=started,
        )
        return {"started_new": True}

    return [
        get_form_state,
        lookup_village,
        center_map_on_village,
        fill_plot_form,
        go_to_step,
        use_device_location,
        start_boundary_walk,
        read_attachments_fn,
        run_plot_audit,
        show_fix_card,
        save_for_later,
        open_saved_drafts,
        sync_drafts,
        clear_drafts,
        load_draft,
        clear_map,
        reset_papers,
        check_another_plot,
        search_eudr_rules_fn,
    ]
