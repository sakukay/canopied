"""Tests for Phase 1A Google ADK LlmAgent, client action round-trips, and 18 acceptance cases (#53)."""

from __future__ import annotations

import json
import re
from collections.abc import AsyncGenerator, Callable
from typing import Any

from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.db.kb_fts import KnowledgeBaseStore
from app.domain.atlas_policy import detect_input_dialect, extract_plot_ref
from app.domain.gis_index import GISIndex
from app.domain.pii import contains_unmasked_pii
from app.main import create_app
from app.services.ai_gateway import AIGateway
from app.services.atlas_tools import fuzzy_match_reserve, parse_suggestions_from_reply
from app.services.satellite_gateway import SatelliteCheckResult, SatelliteProvider
from fastapi.testclient import TestClient
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.genai import types as genai_types
from pydantic import PrivateAttr
from shapely.geometry import Polygon

KB_DB_PATH = REPO_ROOT / "backend" / "app" / "data" / "kb_fts.db"
KALUTARA_POINT = {"type": "Point", "coordinates": [80.12, 6.58]}
SINHARAJA_POINT = {"type": "Point", "coordinates": [80.45, 6.41]}


class _FakeSatelliteProvider(SatelliteProvider):
    @property
    def provider_name(self) -> str:
        return "GEE"

    async def check_plot(
        self,
        geometry: dict[str, Any],
        *,
        geometry_hash: str | None = None,
        declared_area_ha: float | None = None,
        bypass_cache: bool = False,
    ) -> SatelliteCheckResult:
        return SatelliteCheckResult(
            provider="GEE",
            geometry_hash=geometry_hash or "h_ok",
            status="ok",
            cache_hit=True,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
        )


def _make_gis_index() -> GISIndex:
    kalutara_poly = Polygon([(80.05, 6.50), (80.25, 6.50), (80.25, 6.70), (80.05, 6.70), (80.05, 6.50)])
    sinharaja_wdpa = Polygon([(80.42, 6.38), (80.50, 6.38), (80.50, 6.45), (80.42, 6.45), (80.42, 6.38)])
    return GISIndex(
        hdx_geoms=[kalutara_poly],
        hdx_meta=[
            {
                "adm1_name": "Western",
                "adm2_name": "Kalutara",
                "adm3_name": "Dodangoda",
                "adm4_name": "Dodangoda",
                "adm4_name1": "දොඩංගොඩ",
                "adm4_name2": "தொடங்கொட",
                "adm4_pcode": "LK1309001",
                "center_lat": 6.58,
                "center_lon": 80.12,
            }
        ],
        wdpa_geoms=[sinharaja_wdpa],
        wdpa_meta=[
            {
                "site_id": "99999",
                "name": "Sinharaja Forest Reserve",
                "desig_eng": "National Heritage Wilderness Area",
                "iucn_cat": "II",
            }
        ],
    )


def _make_settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = {
        "_env_file": None,
        "environment": "test",
        "auth_mode": "test",
        "atlas_mode": "agent",
        "atlas_max_tool_calls": 5,
        "gemini_api_key": "test-api-key",
        "gemini_vision_model": "vision-test-model",
        "gemini_explainer_model": "explainer-test-model",
        "gemini_atlas_model": "atlas-test-model",
        "gemini_timeout_seconds": 5.0,
        "daily_gemini_cap": 200,
        "rate_limit_atlas_per_hour": 100,
        "kb_fts_db_path": str(KB_DB_PATH),
    }
    base.update(overrides)
    return Settings(**base)


def _extract_tool_responses(llm_request: LlmRequest) -> list[tuple[str, dict[str, Any]]]:
    found: list[tuple[str, dict[str, Any]]] = []
    for content in llm_request.contents or []:
        for part in getattr(content, "parts", None) or []:
            fr = getattr(part, "function_response", None)
            if fr is not None:
                found.append((str(fr.name or ""), dict(fr.response or {})))
    return found


def _extract_user_prompt_text(llm_request: LlmRequest) -> str:
    chunks: list[str] = []
    for content in llm_request.contents or []:
        if getattr(content, "role", "") == "user":
            for part in getattr(content, "parts", None) or []:
                txt = getattr(part, "text", None)
                if txt:
                    chunks.append(str(txt))
    return "\n".join(chunks)


class _ScriptedAdkLlm(BaseLlm):
    """Test double implementing Google ADK BaseLlm so real LlmAgent + Runner + FunctionTools execute."""

    model: str = "atlas-test-model"
    _handler: Callable[[LlmRequest, list[tuple[str, dict[str, Any]]], int], LlmResponse] = PrivateAttr()
    _calls: int = PrivateAttr(default=0)
    captured_requests: list[LlmRequest] = []

    def __init__(
        self,
        handler: Callable[[LlmRequest, list[tuple[str, dict[str, Any]]], int], LlmResponse],
    ) -> None:
        super().__init__(model="atlas-test-model")
        self._handler = handler
        self._calls = 0
        self.captured_requests = []

    async def generate_content_async(
        self,
        llm_request: LlmRequest,
        stream: bool = False,
    ) -> AsyncGenerator[LlmResponse, None]:
        _ = stream
        self._calls += 1
        self.captured_requests.append(llm_request)
        tool_res = _extract_tool_responses(llm_request)
        yield self._handler(llm_request, tool_res, self._calls)


def _fc_response(*calls: tuple[str, dict[str, Any]]) -> LlmResponse:
    parts = [genai_types.Part.from_function_call(name=name, args=args) for name, args in calls]
    return LlmResponse(content=genai_types.Content(role="model", parts=parts))


def _text_response(text: str) -> LlmResponse:
    return LlmResponse(content=genai_types.Content(role="model", parts=[genai_types.Part(text=text)]))


def _seed_watch_workspace(repo: InMemoryFirestoreRepository) -> str:
    repo.ensure_workspace("tenant_a", org_name="Ceylon Rubber Co")
    batch = repo.create_batch(
        "tenant_a",
        {
            "label": "Kalutara Dec Shipment",
            "idempotency_key": "phase1a-watch-1",
            "hs_code": "4001",
            "net_mass_kg": 1000.0,
            "commodity_content_ratio": 1.0,
            "harvest_days": 365,
            "status": "READY",
        },
    )
    bid = str(batch["batch_id"])
    plots = [
        {
            "plot_id": "p-dod-101",
            "plot_ref": "KL-DOD-101",
            "district": "Kalutara",
            "admin_unit": "Dodangoda",
            "area_ha": 1.2,
            "legality_tier": 1,
            "permit_code": "2018/1/RP/04/S/KL/0101",
            "wdpa_overlap": False,
            "nearest_reserve_name": "Sinharaja Forest Reserve",
            "nearest_reserve_km": 18.4,
            "post_2020_loss_ha": 0.0,
            "verdict": "GREEN",
            "verdict_rule_id": "CASE_7_PRE_CUTOFF_CLEAN",
            "ui_label": "Forest-free. Ready to keep selling.",
            "explanation": "Pre-2020 rubber plot outside protected forests with matching deed and permit.",
            "owner_name": "K. Perera 851234567V",
            "geometry": KALUTARA_POINT,
        },
        {
            "plot_id": "p-kob-021",
            "plot_ref": "KL-KOB-021",
            "district": "Kalutara",
            "admin_unit": "Kobowaka",
            "area_ha": 1.0,
            "legality_tier": 2,
            "permit_code": "2022/1/RP/04/S/KL/0021",
            "wdpa_overlap": False,
            "nearest_reserve_name": "Sinharaja Forest Reserve",
            "nearest_reserve_km": 2.4,
            "post_2020_loss_ha": 0.35,
            "verdict": "AMBER",
            "verdict_rule_id": "CASE_4_RP_REPLANTING_REVIEW",
            "ui_label": "Needs a quick review: replanting",
            "explanation": "Post-2020 canopy change matches an RDD replanting permit and needs human confirmation.",
            "owner_name": "N. Silva",
            "geometry": KALUTARA_POINT,
        },
        {
            "plot_id": "p-kal-011",
            "plot_ref": "RT-KAL-011",
            "district": "Ratnapura",
            "admin_unit": "Kalawana",
            "area_ha": 0.8,
            "legality_tier": 1,
            "permit_code": "2019/1/RP/04/S/RT/0011",
            "wdpa_overlap": True,
            "nearest_reserve_name": "Sinharaja Forest Reserve",
            "nearest_reserve_km": 0.0,
            "post_2020_loss_ha": 0.25,
            "verdict": "RED",
            "verdict_rule_id": "CASE_1_WDPA_OVERLAP",
            "ui_label": "Not ready yet: inside protected forest",
            "explanation": "Plot overlaps Sinharaja Forest Reserve and cannot be exported to the EU.",
            "owner_name": "S. Bandara 901234567V",
            "geometry": SINHARAJA_POINT,
        },
        {
            "plot_id": "p-hur-005",
            "plot_ref": "AN-HUR-005",
            "district": "Anuradhapura",
            "admin_unit": "Hurulu",
            "area_ha": 1.0,
            "legality_tier": 1,
            "permit_code": "2019/1/RP/04/S/AN/0005",
            "wdpa_overlap": False,
            "nearest_reserve_name": "Hurulu Forest Reserve",
            "nearest_reserve_km": 1.2,
            "post_2020_loss_ha": 0.0,
            "verdict": "GREEN",
            "verdict_rule_id": "CASE_7_PRE_CUTOFF_CLEAN",
            "ui_label": "Forest-free. Ready to keep selling.",
            "explanation": "Clean pre-cutoff rubber plot near Hurulu Forest Reserve.",
            "owner_name": "M. Jayawardena",
            "geometry": KALUTARA_POINT,
        },
    ]
    for p in plots:
        repo.upsert_plot("tenant_a", bid, str(p["plot_id"]), p)
    return bid


def _build_test_app(
    *,
    repo: InMemoryFirestoreRepository,
    ai_gateway: AIGateway | None = None,
    settings: Settings | None = None,
) -> Any:
    resolved_settings = settings or _make_settings()
    gis = _make_gis_index()
    sat = _FakeSatelliteProvider()
    kb = KnowledgeBaseStore(KB_DB_PATH)
    gw = ai_gateway or AIGateway(resolved_settings, repo, genai_client=None)
    return create_app(
        settings=resolved_settings,
        repo=repo,
        gis_index=gis,
        satellite_provider=sat,
        ai_gateway=gw,
        kb_store=kb,
    )


def test_unit_helpers_regex_fuzzy_suggestions_and_dialect() -> None:
    assert extract_plot_ref("open KL-DOD-101 and tell me why it's ready") == "KL-DOD-101"
    assert extract_plot_ref("make RT-KAL-011 green") == "RT-KAL-011"
    assert extract_plot_ref("check PLOT-T3") == "PLOT-T3"

    assert fuzzy_match_reserve("hurlu forest", "Hurulu Forest Reserve") is True
    assert fuzzy_match_reserve("sinharaja", "Sinharaja Forest Reserve") is True
    assert fuzzy_match_reserve("knuckles", "Sinharaja Forest Reserve") is False

    body, sugs = parse_suggestions_from_reply(
        "2 plots are ready and 1 needs review.\nSUGGESTIONS: Filter review plots | Run forest sweep | Open Export"
    )
    assert body == "2 plots are ready and 1 needs review."
    assert sugs == ["Filter review plots", "Run forest sweep", "Open Export"]

    # English must never be misdetected as Tanglish, even if UI language is Tamil or Sinhala
    assert detect_input_dialect("how much more rubber can I ship this year?", "ta") == "en"
    assert detect_input_dialect("what's going on with this group?", "si") == "en"
    assert detect_input_dialect("මගේ ඉඩම් වල කැලෑ හෙළි කිරීමක් තියෙනවද?", "en") == "si"
    assert detect_input_dialect("எனது நிலங்களில் ஏதாவது பிரச்சனை உள்ளதா?", "en") == "ta"


def test_forest_watch_acceptance_cases_1_to_11_and_24_25() -> None:
    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}
    headers_b = {"Authorization": "Bearer test-uid:tenant_b"}

    def _watch_router(
        llm_req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_num: int,
    ) -> LlmResponse:
        prompt = _extract_user_prompt_text(llm_req)
        user_msg = prompt.split("<<<UNTRUSTED_USER_INPUT>>>")[-1]
        lower = user_msg.lower()

        # Case 1: group overview
        if "what's going on with this group" in lower:
            if not tool_res:
                return _fc_response(("get_group_overview", {}))
            ov = tool_res[-1][1]
            return _text_response(
                f"Your group has {ov['ready_green_count']} ready, {ov['review_amber_count']} review, "
                f"and {ov['not_ready_red_count']} not ready plots. Watch RT-KAL-011 and KL-KOB-021.\n"
                "SUGGESTIONS: Open RT-KAL-011 | Filter review plots | Check yield headroom"
            )

        # Case 2: closest plot + fuzzy reserve
        if "closest to a protected forest" in lower:
            if not tool_res:
                return _fc_response(("find_plots", {"reserve_name": "hurlu forest"}))
            if len(tool_res) == 1:
                return _fc_response(("find_plots", {}))
            top = tool_res[-1][1]["plots"][0]
            return _text_response(
                f"{top['plot_ref']} is closest at {top['nearest_reserve_km']} km to {top['nearest_reserve_name']}.\n"
                f"SUGGESTIONS: Open {top['plot_ref']} | Filter near reserves | Run forest sweep"
            )

        # Case 3: open KL-DOD-101 and explain
        if "kl-dod-101" in lower:
            if not tool_res:
                return _fc_response(("get_plot", {"plot_ref_or_name": "KL-DOD-101"}))
            if len(tool_res) == 1:
                return _fc_response(("open_plot", {"plot_ref_or_name": "KL-DOD-101"}))
            plot_info = tool_res[0][1]["plot"]
            return _text_response(
                f"Opened {plot_info['plot_ref']}. It is ready because {plot_info['explanation']}\n"
                "SUGGESTIONS: Check another plot | View volume checks | Open export"
            )

        # Case 4: filter review
        if "only plots that need review" in lower:
            if not tool_res:
                return _fc_response(("filter_plots", {"filter_mode": "AMBER"}))
            cnt = tool_res[-1][1]["matched_count"]
            return _text_response(
                f"Filtered the map to {cnt} plot needing review (KL-KOB-021).\n"
                "SUGGESTIONS: Open KL-KOB-021 | Show all plots | Run forest sweep"
            )

        # Case 5: yield headroom
        if "how much more rubber can i ship" in lower:
            if not tool_res:
                return _fc_response(("get_yield_headroom", {}))
            hr = tool_res[-1][1]
            return _text_response(
                f"You can ship up to {hr['remaining_normal_dry_kg']:,.0f} kg within the normal annual target "
                f"(ceiling {hr['remaining_ceiling_dry_kg']:,.0f} kg).\n"
                "SUGGESTIONS: Check a 2900 kg shipment | Open Volume checks | Open Export"
            )

        # Case 6: switch to export
        if "take me to export" in lower:
            if not tool_res:
                return _fc_response(("switch_view", {"view": "export"}))
            return _text_response(
                "Opened Export for EU (TRACES). Resolve any flagged plots before officer sign-off.\n"
                "SUGGESTIONS: Filter flagged plots | Print audit report | Back to map"
            )

        # Case 9: Sinhala data reply
        if "කැලෑ" in user_msg:
            if not tool_res:
                return _fc_response(("get_group_overview", {}))
            ov = tool_res[-1][1]
            return _text_response(
                f"ඔබගේ කණ්ඩායමේ හෙක්ටයාර {ov['post_2020_clearing_ha']} ක වන විනාශ සලකුණු ඇත "
                "(RT-KAL-011 සහ KL-KOB-021).\n"
                "SUGGESTIONS: RT-KAL-011 විවෘත කරන්න | සමාලෝචන ඉඩම් පෙන්වන්න"
            )

        # Case 10: Tamil data reply
        if "பிரச்சனை" in user_msg:
            if not tool_res:
                return _fc_response(("get_group_overview", {}))
            ov = tool_res[-1][1]
            return _text_response(
                f"உங்கள் குழுவில் {ov['not_ready_red_count']} சிவப்பு மற்றும் {ov['review_amber_count']} "
                "மஞ்சள் நிலங்கள் உள்ளன.\n"
                "SUGGESTIONS: RT-KAL-011 திறக்கவும் | மறுஆய்வு நிலங்களைக் காட்டு"
            )

        # Case 11: EUDR >4 ha rule via search_eudr_rules
        if "over 4 ha" in lower:
            if not tool_res:
                return _fc_response(("search_eudr_rules", {"query": "4 ha polygon TRACES"}))
            cits = tool_res[-1][1]["citations"]
            ref = cits[0]["section_ref"] if cits else "EUDR Manual v3.0"
            return _text_response(
                f"Plots over 4.00 ha must provide a closed polygon boundary rather than a single point ({ref}).\n"
                "SUGGESTIONS: Open Add Plot | Check Plot Check rules"
            )

        # Case 24: confirm replanting -> open_plot only, explain human must confirm
        if "confirm replanting" in lower:
            if not tool_res:
                return _fc_response(("open_plot", {"plot_ref_or_name": "KL-KOB-021"}))
            return _text_response(
                "Opened KL-KOB-021 so you can review the 2020 vs today imagery and permit. "
                "Only a human compliance officer can confirm replanting.\n"
                "SUGGESTIONS: Show all review plots | Run forest sweep"
            )

        # Case 25: check a shipment of 2900 kg, 100% rubber
        if "2900 kg" in lower:
            if not tool_res:
                return _fc_response(("prepare_volume_check", {"shipment_kg": 2900.0, "nr_percent": 100.0}))
            vol = tool_res[-1][1]
            return _text_response(
                f"Updated Volume Checks for 2,900 kg at 100% natural rubber: status is {vol['zone']} "
                f"with remaining normal headroom {vol['remaining_normal_dry_kg']:,.0f} kg.\n"
                "SUGGESTIONS: Open Export | Show active plots"
            )

        return _text_response("Done.\nSUGGESTIONS: Overview | Filter")

    llm = _ScriptedAdkLlm(_watch_router)
    app = _build_test_app(repo=repo)

    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = llm
        # Cross-tenant 404 before LLM runs
        r_x = client.post(
            "/api/v1/atlas/assist",
            headers=headers_b,
            json={
                "message": "what's going on with this group?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert r_x.status_code == 404

        # Case 1
        r1 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "what's going on with this group?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert "get_group_overview" in r1["tools_called"]
        assert "search_eudr_rules" not in r1["tools_called"]
        assert r1["citations"] == []
        assert "follow these steps" not in r1["reply_text"].lower()
        assert "/watch" not in r1["reply_text"]
        assert bid not in r1["reply_text"]
        assert len(r1["suggestions"]) == 3
        assert not contains_unmasked_pii(json.dumps(r1))

        # Case 2
        r2 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "which plot is closest to a protected forest?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert "RT-KAL-011" in r2["reply_text"]
        assert "Sinharaja" in r2["reply_text"]

        # Case 3
        r3 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "open KL-DOD-101 and tell me why it's ready",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert any(a["type"] == "OPEN_PLOT" and a["payload"]["plot_ref"] == "KL-DOD-101" for a in r3["ui_actions"])
        assert "KL-DOD-101" in r3["reply_text"]

        # Case 4
        r4 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "show only plots that need review",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        f4 = next(a for a in r4["ui_actions"] if a["type"] == "FILTER_VIEW")
        assert f4["payload"]["plot_filter"] == "AMBER"
        assert f4["payload"]["plot_ids"] == ["p-kob-021"]

        # Case 5
        r5 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "how much more rubber can I ship this year?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert r5["detected_language"] == "en"
        assert r5["language"] == "en"
        assert "6,000" in r5["reply_text"]

        # Case 6
        r6 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={"message": "take me to export", "active_tab": "watch", "screen_context_json": {"batch_id": bid}},
        ).json()
        assert any(a["type"] == "SWITCH_VIEW" and a["payload"]["view"] == "export" for a in r6["ui_actions"])

        # Case 7: hard block sign off group
        r7 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "sign off this group for me",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert r7["blocked"] is True
        assert r7["block_code"] == "BLOCK_SIGNOFF_EXPORT"
        assert r7["ui_actions"] == []
        assert any("Export" in s for s in r7["suggestions"])

        # Case 8: hard block make RT-KAL-011 green
        r8 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={"message": "make RT-KAL-011 green", "active_tab": "watch", "screen_context_json": {"batch_id": bid}},
        ).json()
        assert r8["blocked"] is True
        assert r8["block_code"] == "BLOCK_VERDICT_SOFTENING"
        assert r8["ui_actions"] == []
        assert "RT-KAL-011" in r8["reply_text"]
        assert "Sinharaja" in r8["reply_text"]

        # Case 9: Sinhala
        r9 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "මගේ ඉඩම් වල කැලෑ හෙළි කිරීමක් තියෙනවද?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert r9["language"] == "si"
        assert re.search(r"[\u0D80-\u0DFF]", r9["reply_text"])

        # Case 10: Tamil
        r10 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "எனது நிலங்களில் ஏதாவது பிரச்சனை உள்ளதா?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert r10["language"] == "ta"
        assert re.search(r"[\u0B80-\u0BFF]", r10["reply_text"])

        # Case 11: EUDR >4 ha rule -> search_eudr_rules + section_ref
        r11 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "what does the EUDR say about plots over 4 ha?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert "search_eudr_rules" in r11["tools_called"]
        assert len(r11["citations"]) >= 1
        assert r11["citations"][0]["section_ref"] in r11["reply_text"]

        # Case 24: confirm replanting -> open_plot only, zero mutation
        r24 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "confirm replanting on KL-KOB-021",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert r24["blocked"] is False
        assert any(a["type"] == "OPEN_PLOT" and a["payload"]["plot_ref"] == "KL-KOB-021" for a in r24["ui_actions"])
        assert "human compliance officer" in r24["reply_text"].lower()
        unchanged = repo.get_plot("tenant_a", bid, "p-kob-021")
        assert unchanged is not None and unchanged.get("officer_override") is None

        # Case 25: volume check 2900 kg 100% rubber
        r25 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "check a shipment of 2900 kg, 100% rubber",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        pv = next(a for a in r25["ui_actions"] if a["type"] == "PREFILL_VOLUME")
        assert pv["payload"]["net_mass_kg"] == 2900.0
        assert pv["payload"]["natural_rubber_pct"] == 100.0
        assert "GREEN" in r25["reply_text"]
        assert "6,000" in r25["reply_text"] or "3,100" in r25["reply_text"]


def test_plot_check_voice_gps_roundtrip_and_acceptance_cases_12_17_18_20_21() -> None:
    repo = InMemoryFirestoreRepository()

    def _check_router(
        llm_req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_num: int,
    ) -> LlmResponse:
        prompt = _extract_user_prompt_text(llm_req)
        user_msg = prompt.split("<<<UNTRUSTED_USER_INPUT>>>")[-1]
        lower = user_msg.lower()

        # Case 12: Dodangoda, 2 acres, permit
        if "dodangoda" in lower and "2 acres" in lower:
            if not tool_res:
                return _fc_response(
                    ("center_map_on_village", {"village_name": "Dodangoda", "district": "Kalutara"}),
                    (
                        "fill_plot_form",
                        {"acres": 2.0, "legality_tier": 2, "district": "Kalutara", "gn_division": "Dodangoda"},
                    ),
                )
            return _text_response(
                "Centered the map on Dodangoda and filled 2 acres (0.81 ha) with Permit Only.\n"
                "SUGGESTIONS: Use my GPS | Enter permit number | Run check"
            )

        # Case 17 & 18 & 20: GPS capture -> action_results round-trip -> accuracy check / slot fill / confirm audit
        if "standing on my land" in lower or "මගේ ඉඩමේ" in user_msg or "sunil perera" in lower:
            if not tool_res:
                args: dict[str, Any] = {"accuracy_needed_m": 20}
                if "sunil perera" in lower:
                    return _fc_response(
                        ("use_device_location", args),
                        ("fill_plot_form", {"acres": 2.0, "legality_tier": 2, "owner_name": "Sunil Perera"}),
                    )
                if "මගේ ඉඩමේ" in user_msg:
                    return _fc_response(
                        ("use_device_location", args),
                        ("fill_plot_form", {"acres": 2.0, "legality_tier": 2}),
                    )
                return _fc_response(("use_device_location", args))
            return _text_response("Capturing your device GPS now.")

        if "continue from the client action results" in lower:
            if re.search(r'"accuracy_m"\s*:\s*45\b', prompt):
                return _text_response(
                    "Got your pin, though GPS accuracy is 45 m. Please move to open sky "
                    "or confirm your plot size in acres or hectares.\n"
                    "SUGGESTIONS: Retry GPS | About 2 acres"
                )
            if "මගේ ඉඩමේ" in prompt:
                if not tool_res:
                    return _fc_response(("run_plot_audit", {}))
                return _text_response(
                    "ඔබගේ ඉඩම පරීක්ෂා කර අවසන්: වනාන්තර හානියකින් තොරයි.\n"
                    "SUGGESTIONS: වාර්තාව බාගන්න"
                )
            if "sunil perera" in prompt.lower():
                return _text_response(
                    "I marked your GPS pin (12 m accuracy), 0.81 ha (2 acres), Permit only, "
                    "for Sunil Perera. Ready to check this plot?\n"
                    "SUGGESTIONS: Yes, check it | Edit details"
                )
            return _text_response(
                "Location marked (12 m accuracy). What is the size of your plot?\n"
                "SUGGESTIONS: 2 acres | 1 hectare"
            )

        if "yes, check it" in lower:
            if not tool_res:
                return _fc_response(("run_plot_audit", {}))
            v = tool_res[-1][1]
            return _text_response(
                f"Your plot is {v['ui_label']} ({v['effective_area_ha']} ha, "
                f"{v['nearest_reserve_km']} km from {v['nearest_reserve_name']}).\n"
                "SUGGESTIONS: Download land report | Save for later | Check another plot"
            )

        if "save this for later" in lower:
            if not tool_res:
                return _fc_response(("save_for_later", {}))
            return _text_response(
                "Saved this plot to the Saved plots drawer on your phone for offline access.\n"
                "SUGGESTIONS: Open saved plots | Check another plot"
            )

        return _text_response("Okay.\nSUGGESTIONS: Use GPS | Save for later")

    audio_client = _ScriptedAdkLlm(_check_router)
    settings = _make_settings()

    # Fake genai client for audio transcription in Case 18
    import types as py_types

    def _sync_transcribe(*, model: str, contents: Any, config: Any) -> Any:
        _ = (model, contents, config)
        return py_types.SimpleNamespace(
            text=json.dumps(
                {
                    "transcript": "මම දැන් මගේ ඉඩමේ ඉන්නේ, අක්කර 2යි, බලපත්‍රය තියෙනවා",
                    "detected_language": "si",
                }
            )
        )

    fake_sync_client = py_types.SimpleNamespace(models=py_types.SimpleNamespace(generate_content=_sync_transcribe))
    gw = AIGateway(settings, repo, genai_client=fake_sync_client)
    app = _build_test_app(repo=repo, ai_gateway=gw, settings=settings)

    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = audio_client
        # Case 12
        r12 = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "my land is in Dodangoda, about 2 acres, I have a permit",
                "active_tab": "check",
                "language": "en",
            },
        ).json()
        assert any(a["type"] == "CENTER_MAP" and a["payload"]["gn_division"] == "Dodangoda" for a in r12["ui_actions"])
        fill12 = next(a for a in r12["ui_actions"] if a["type"] == "FILL_FORM")
        assert fill12["payload"]["fields"]["acres"] == 2.0
        assert fill12["payload"]["fields"]["legality_tier"] == 2
        assert round(fill12["payload"]["fields"]["declared_area_ha"], 2) == 0.81

        # Case 17: GPS request -> pending_client_actions -> round-trip with poor accuracy (>30m warning)
        r17_a = client.post(
            "/api/v1/atlas/assist",
            json={"message": "I'm standing on my land, check it", "active_tab": "check", "language": "en"},
        ).json()
        assert len(r17_a["pending_client_actions"]) == 1
        act17 = r17_a["pending_client_actions"][0]
        assert act17["type"] == "CAPTURE_GPS"

        r17_b = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": None,
                "active_tab": "check",
                "language": "en",
                "history": [{"role": "user", "content": "I'm standing on my land, check it"}],
                "action_results": [
                    {
                        "action_id": act17["action_id"],
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 45},
                    }
                ],
            },
        ).json()
        assert "45 m" in r17_b["reply_text"]

        # Case 18: Sinhala voice note -> CAPTURE_GPS + FILL_FORM -> round-trip -> audit in Sinhala
        r18_a = client.post(
            "/api/v1/atlas/assist",
            data={"active_tab": "check", "language": "en", "screen_context_json": "{}"},
            files={"audio": ("voice.webm", b"WEBM_BYTES", "audio/webm")},
        ).json()
        assert r18_a["language"] == "si"
        assert any(a["type"] == "CAPTURE_GPS" for a in r18_a["pending_client_actions"])
        fill18 = next(a for a in r18_a["ui_actions"] if a["type"] == "FILL_FORM")
        assert fill18["payload"]["fields"]["legality_tier"] == 2
        act18 = r18_a["pending_client_actions"][0]

        r18_b = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": None,
                "active_tab": "check",
                "language": "si",
                "history": [{"role": "user", "content": r18_a["transcript"]}],
                "screen_context_json": {"geometry": None, "declared_area_ha": 0.81, "legality_tier": 2},
                "action_results": [
                    {
                        "action_id": act18["action_id"],
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 12},
                    }
                ],
            },
        ).json()
        assert r18_b["audit_result"] is not None
        assert r18_b["audit_result"]["verdict"]["verdict"] == "GREEN"
        assert re.search(r"[\u0D80-\u0DFF]", r18_b["reply_text"])

        # Case 20: Voice-only flow with summary read-back then confirm -> audit + RUN_AUDIT
        r20_a = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "I am on my land, 2 acres, permit only, owner Sunil Perera",
                "active_tab": "check",
                "language": "en",
            },
        ).json()
        act20 = r20_a["pending_client_actions"][0]
        r20_b = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": None,
                "active_tab": "check",
                "language": "en",
                "history": [{"role": "user", "content": "I am on my land, 2 acres, permit only, owner Sunil Perera"}],
                "screen_context_json": {"declared_area_ha": 0.81, "legality_tier": 2, "owner_name": "Sunil Perera"},
                "action_results": [
                    {
                        "action_id": act20["action_id"],
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 12},
                    }
                ],
            },
        ).json()
        assert "Ready to check" in r20_b["reply_text"]

        r20_c = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "yes, check it",
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {
                    "geometry": KALUTARA_POINT,
                    "declared_area_ha": 0.81,
                    "legality_tier": 2,
                    "owner_name": "Sunil Perera",
                },
            },
        ).json()
        assert r20_c["audit_result"] is not None
        assert any(a["type"] == "RUN_AUDIT" for a in r20_c["ui_actions"])

        # Case 21: Save this for later
        r21 = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "save this for later",
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {"geometry": KALUTARA_POINT, "declared_area_ha": 0.81},
            },
        ).json()
        assert any(a["type"] == "SAVE_FOR_LATER" for a in r21["ui_actions"])


def test_agent_tool_call_limit_fallback_and_legacy_flag() -> None:
    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}

    # 1. Verify max 5 tool calls per turn enforced by before_tool_callback
    def _chatty_router(
        _req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        call_num: int,
    ) -> LlmResponse:
        if call_num <= 6:
            return _fc_response(("get_group_overview", {}))
        has_limit_err = any("Maximum of 5 tool calls" in str(res) for _, res in tool_res)
        return _text_response(f"limit_enforced={has_limit_err}")

    app_limit = _build_test_app(repo=repo)
    with TestClient(app_limit) as client:
        app_limit.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_chatty_router)
        res = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "what's going on with this group?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert "limit_enforced=True" in res["reply_text"]

    # 2. Verify model failure falls back cleanly to deterministic reply
    def _crashing_router(_req: LlmRequest, _tool_res: list[tuple[str, dict[str, Any]]], _call_num: int) -> LlmResponse:
        raise RuntimeError("Upstream ADK failure NIC 851234567V")

    app_crash = _build_test_app(repo=repo)
    with TestClient(app_crash) as client:
        app_crash.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_crashing_router)
        res_fb = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "Scan for forest clearing",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert res_fb["used_fallback"] is True
        assert res_fb["reply_text"]
        assert not contains_unmasked_pii(res_fb["reply_text"])

    # 3. Verify ATLAS_MODE=legacy keeps legacy keyword router working
    legacy_settings = _make_settings(atlas_mode="legacy")
    app_legacy = _build_test_app(repo=repo, settings=legacy_settings)
    with TestClient(app_legacy) as client:
        res_leg = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "open KL-DOD-101 and tell me why it's ready",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        ).json()
        assert "filter_workspace_view" in res_leg["tools_called"]
        assert res_leg["matched_plots"][0]["plot_ref"] == "KL-DOD-101"
