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
    gis_index: GISIndex | None = None,
) -> Any:
    resolved_settings = settings or _make_settings()
    gis = gis_index or _make_gis_index()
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


def _build_jpeg_with_exif_gps(lat: float, lon: float, *, endian: str = "<") -> bytes:
    """Build a minimal valid JPEG containing a binary TIFF/EXIF GPS IFD in RAM."""
    import struct

    def _to_dms(val: float) -> tuple[tuple[int, int], tuple[int, int], tuple[int, int]]:
        abs_v = abs(val)
        deg = int(abs_v)
        rem_min = (abs_v - deg) * 60.0
        mins = int(rem_min)
        secs_scaled = round((rem_min - mins) * 60.0 * 1000)
        return (deg, 1), (mins, 1), (secs_scaled, 1000)

    lat_ref = b"N\x00\x00\x00" if lat >= 0 else b"S\x00\x00\x00"
    lon_ref = b"E\x00\x00\x00" if lon >= 0 else b"W\x00\x00\x00"
    lat_dms = _to_dms(lat)
    lon_dms = _to_dms(lon)

    order_bytes = b"II" if endian == "<" else b"MM"
    # Layout inside TIFF:
    # 0..8: TIFF header (endian + 0x002A + ifd0_offset=8)
    # 8..26: IFD0 (1 entry: tag 0x8825 GPSInfo pointer -> offset 26)
    # 26..78: GPS IFD (4 entries: 0x0001, 0x0002, 0x0003, 0x0004 = 2 + 4*12 + 4 = 54 bytes -> ends at 80)
    # 80..104: lat rationals (3*8=24 bytes)
    # 104..128: lon rationals (3*8=24 bytes)
    gps_ifd_offset = 26
    lat_data_offset = 80
    lon_data_offset = 104

    ifd0 = (
        struct.pack(f"{endian}H", 1)
        + struct.pack(f"{endian}HHII", 0x8825, 4, 1, gps_ifd_offset)
        + struct.pack(f"{endian}I", 0)
    )
    assert len(ifd0) == 18

    if endian == "<":
        e1 = struct.pack("<HHI", 0x0001, 2, 2) + lat_ref
        e3 = struct.pack("<HHI", 0x0003, 2, 2) + lon_ref
    else:
        e1 = struct.pack(">HHI", 0x0001, 2, 2) + lat_ref
        e3 = struct.pack(">HHI", 0x0003, 2, 2) + lon_ref
    e2 = struct.pack(f"{endian}HHII", 0x0002, 5, 3, lat_data_offset)
    e4 = struct.pack(f"{endian}HHII", 0x0004, 5, 3, lon_data_offset)
    gps_ifd = struct.pack(f"{endian}H", 4) + e1 + e2 + e3 + e4 + struct.pack(f"{endian}I", 0)
    assert gps_ifd_offset + len(gps_ifd) == lat_data_offset

    lat_bytes = b"".join(struct.pack(f"{endian}II", n, d) for n, d in lat_dms)
    lon_bytes = b"".join(struct.pack(f"{endian}II", n, d) for n, d in lon_dms)
    tiff_payload = order_bytes + struct.pack(f"{endian}HI", 42, 8) + ifd0 + gps_ifd + lat_bytes + lon_bytes
    app1_data = b"Exif\x00\x00" + tiff_payload
    app1_segment = b"\xff\xe1" + struct.pack(">H", len(app1_data) + 2) + app1_data
    return b"\xff\xd8" + app1_segment + b"\xff\xd9"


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


# =============================================================================
# Phase 1B (#56): Confirmations, CSV/GeoJSON/KML Import, 6-File Multimodal Intake,
# Boundary Walk, External Vision Config, Cross-Tenant Isolation & Cases 13-16, 19, 22-23
# =============================================================================


def test_phase_1b_domain_units_exif_parser_policy_and_vision_config() -> None:
    from app.domain.atlas_policy import parse_confirmation_decision
    from app.domain.exif_gps import extract_exif_gps, extract_explicit_coords_from_text
    from app.domain.upload_parser import parse_structured_plot_files

    # 1. External vision model fallback chain
    s1 = _make_settings(
        gemini_atlas_vision_model="custom-atlas-vision",
        gemini_vision_model="vision-test-model",
        gemini_atlas_model="atlas-test-model",
    )
    assert s1.resolved_atlas_vision_model == "custom-atlas-vision"
    s2 = _make_settings(gemini_atlas_vision_model="", gemini_vision_model="vision-test-model")
    assert s2.resolved_atlas_vision_model == "vision-test-model"
    s3 = _make_settings(gemini_atlas_vision_model="", gemini_vision_model="", gemini_atlas_model="atlas-test-model")
    assert s3.resolved_atlas_vision_model == "atlas-test-model"

    # 2. Pure-Python RAM-only EXIF GPS parser (little-endian II & big-endian MM)
    jpg_le = _build_jpeg_with_exif_gps(6.582145, 80.123456, endian="<")
    gps_le = extract_exif_gps(jpg_le)
    assert gps_le is not None
    assert abs(gps_le["lat"] - 6.582145) < 1e-4
    assert abs(gps_le["lon"] - 80.123456) < 1e-4

    jpg_be = _build_jpeg_with_exif_gps(6.4125, 80.4455, endian=">")
    gps_be = extract_exif_gps(jpg_be)
    assert gps_be is not None
    assert abs(gps_be["lat"] - 6.4125) < 1e-4
    assert abs(gps_be["lon"] - 80.4455) < 1e-4

    assert extract_exif_gps(b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\xff\xd9") is None
    assert extract_exif_gps(b"not a jpeg") is None
    assert extract_explicit_coords_from_text("Pin: https://maps.google.com/?q=6.581234,80.121234") == {
        "lat": 6.581234,
        "lon": 80.121234,
        "source": "map_link",
    }

    # 3. Deterministic CSV / GeoJSON / KML parser + XXE rejection + 50-plot cap + PII redaction
    csv_bytes = (
        "plot_ref,owner_name,lat,lon,area_ha,permit_code,legality_tier\n"
        "DEC-01,Nimal 851234567V,6.58,80.12,1.2,2019/1/RP/01,1\n"
        "DEC-BAD,Broken Plot,999.0,80.12,1.0,,2\n"
        "DEC-TRAP,Large Point,6.58,80.12,4.5,,1\n"
    ).encode("utf-8")
    parsed_csv = parse_structured_plot_files([("dec.csv", csv_bytes)], max_plots=50)
    assert parsed_csv.valid_count == 1
    assert parsed_csv.rejected_count == 2
    assert any(r.row == 3 for r in parsed_csv.rejected_rows)
    assert any(r.row == 4 for r in parsed_csv.rejected_rows)
    assert not contains_unmasked_pii(json.dumps(parsed_csv.sample_plots))

    geojson_bytes = json.dumps(
        {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {"plot_ref": "GJ-01", "owner_name": "M. Perera", "declared_area_ha": 1.1},
                    "geometry": {"type": "Point", "coordinates": [80.13, 6.59]},
                }
            ],
        }
    ).encode("utf-8")
    parsed_gj = parse_structured_plot_files([("batch.geojson", geojson_bytes)], max_plots=50)
    assert parsed_gj.valid_count == 1
    assert parsed_gj.rejected_count == 0

    kml_bytes = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>'
        "<Placemark><name>KML-01</name>"
        "<ExtendedData><Data name='declared_area_ha'><value>1.1</value></Data></ExtendedData>"
        "<Polygon><outerBoundaryIs><LinearRing><coordinates>"
        "80.12,6.58,0 80.121,6.58,0 80.121,6.581,0 80.12,6.581,0 80.12,6.58,0"
        "</coordinates></LinearRing></outerBoundaryIs></Polygon>"
        "</Placemark>"
        "</Document></kml>"
    ).encode("utf-8")
    parsed_kml = parse_structured_plot_files([("plots.kml", kml_bytes)], max_plots=50)
    assert parsed_kml.valid_count == 1

    xxe_kml = b'<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><kml></kml>'
    parsed_xxe = parse_structured_plot_files([("evil.kml", xxe_kml)], max_plots=50)
    assert parsed_xxe.valid_count == 0
    assert parsed_xxe.rejected_count >= 1
    assert "DOCTYPE" in parsed_xxe.rejected_rows[0].reason or "entity" in parsed_xxe.rejected_rows[0].reason.lower()

    # Cap at 50 plots
    many_rows = ["plot_ref,owner_name,lat,lon,area_ha"]
    for i in range(55):
        many_rows.append(f"P-{i:03d},Grower {i},6.58,80.12,1.0")
    parsed_cap = parse_structured_plot_files([("many.csv", "\n".join(many_rows).encode("utf-8"))], max_plots=50)
    assert parsed_cap.valid_count == 50
    assert parsed_cap.truncated_to_max is True

    # 4. Spoken / typed confirmation parser (EN/SI/TA)
    assert parse_confirmation_decision("yes") == "yes"
    assert parse_confirmation_decision("ඔව්") == "yes"
    assert parse_confirmation_decision("ஆம்") == "yes"
    assert parse_confirmation_decision("no") == "no"
    assert parse_confirmation_decision("නෑ") == "no"
    assert parse_confirmation_decision("இல்லை") == "no"
    assert parse_confirmation_decision("tell me why it was red") is None


def test_phase_1b_geometry_endpoint_max_attachments_and_forbidden_tools() -> None:
    from app.services.atlas_agent import _AtlasRunContext
    from app.services.atlas_tools import build_request_tools

    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    app = _build_test_app(repo=repo)

    with TestClient(app) as client:
        # 1. Deterministic Shapely/PyProj polygon validation endpoint
        polygon_geom = {
            "type": "Polygon",
            "coordinates": [[[80.12, 6.58], [80.123, 6.58], [80.123, 6.582], [80.12, 6.582]]],  # unclosed ring
        }
        geo_res = client.post("/api/v1/plot/validate-geometry", json={"geometry": polygon_geom})
        assert geo_res.status_code == 200
        geo_json = geo_res.json()
        assert geo_json["valid"] is True
        assert geo_json["effective_area_ha"] > 4.0
        ring = geo_json["normalized_geometry"]["coordinates"][0]
        assert ring[0] == ring[-1]

        # 2. >6 attachments rejected cleanly with 422
        too_many_files = [("files", (f"p{i}.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")) for i in range(7)]
        over_res = client.post(
            "/api/v1/atlas/assist",
            data={"active_tab": "check", "language": "en", "message": "read these"},
            files=too_many_files,
        )
        assert over_res.status_code == 422

        # 3. Verify zero forbidden tools on both Check and Watch surfaces
        svc = app.state.atlas_agent
        for tab in ("check", "watch"):
            ctx = _AtlasRunContext(
                message="help",
                active_tab=tab,
                language="en",
                detected_dialect="en",
                screen_context={"batch_id": bid},
                tenant_uid="tenant_a" if tab == "watch" else None,
                history=[],
                action_results=[],
            )
            tool_map = {fn.__name__: fn for fn in build_request_tools(svc, ctx)}
            tool_names = set(tool_map.keys())
            forbidden = {
                "sign_off",
                "approve_batch",
                "export_traces",
                "download_audit_dossier",
                "override_verdict",
                "confirm_replanting",
            }
            assert tool_names.isdisjoint(forbidden)
            if tab == "watch":
                import inspect

                add_plot_params = set(inspect.signature(tool_map["add_plot"]).parameters.keys())
                assert "lat" not in add_plot_params
                assert "lon" not in add_plot_params


def test_phase_1b_acceptance_cases_13_14_15_16_19_and_boundary_walk() -> None:
    import types as py_types

    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}

    exif_photo = _build_jpeg_with_exif_gps(6.581111, 80.122222, endian="<")

    def _sync_mm(*, model: str, contents: Any, config: Any) -> Any:
        _ = (model, config)
        prompt_str = "\n".join(str(c) for c in (contents if isinstance(contents, list) else [contents]))
        # Case 14 audio transcription
        if isinstance(contents, list) and len(contents) == 2 and "transcribe" in prompt_str.lower():
            return py_types.SimpleNamespace(
                text=json.dumps(
                    {
                        "transcript": "තාත්තාගේ ඉඩම, ඔප්පුව නෑ, අක්කර 2යි, දොඩංගොඩ ලඟ",
                        "detected_language": "si",
                    }
                )
            )
        # Case 13 multimodal 3 files (2 blurry deed photos + 1 permit)
        if "deed_front.jpg" in prompt_str:
            return py_types.SimpleNamespace(
                text=json.dumps(
                    {
                        "detected_language": "en",
                        "files": [
                            {
                                "filename": "deed_front.jpg",
                                "kind": "deed",
                                "source_region": "page 1",
                                "quality_notes": ["blurry left corner"],
                                "fields": {
                                    "owner_name": {"value": "K. Perera 851234567V", "confidence": 0.9},
                                    "acres": {"value": 2, "confidence": 0.85},
                                    "roods": {"value": 1, "confidence": 0.78},
                                    "perches": {"value": 10, "confidence": 0.72},
                                    "district": {"value": "Kalutara", "confidence": 0.92},
                                },
                            },
                            {
                                "filename": "deed_back.jpg",
                                "kind": "deed",
                                "source_region": "page 2",
                                "quality_notes": ["slightly blurry stamp"],
                                "fields": {
                                    "gn_division": {"value": "Dodangoda", "confidence": 0.88},
                                },
                            },
                            {
                                "filename": "permit_card.jpg",
                                "kind": "permit",
                                "source_region": "top half",
                                "quality_notes": ["clear"],
                                "fields": {
                                    "permit_number": {"value": "2019/1/RP/04/S/KL/0444", "confidence": 0.91},
                                },
                            },
                        ],
                        "quality_notes": ["deed_front.jpg has a blurry left corner; verify perches."],
                    }
                )
            )
        # Case 15 field photo with EXIF
        if "field_exif.jpg" in prompt_str:
            return py_types.SimpleNamespace(
                text=json.dumps(
                    {
                        "detected_language": "en",
                        "files": [
                            {
                                "filename": "field_exif.jpg",
                                "kind": "field_photo",
                                "quality_notes": ["clear rubber canopy"],
                                "fields": {},
                            }
                        ],
                    }
                )
            )
        # Case 16 supplier list photo (5 farmers)
        return py_types.SimpleNamespace(
            text=json.dumps(
                {
                    "detected_language": "en",
                    "files": [
                        {
                            "filename": "farmers_list.jpg",
                            "kind": "supplier_list",
                            "quality_notes": ["handwritten table"],
                            "fields": {},
                        }
                    ],
                    "supplier_list_rows": [
                        {
                            "plot_ref": f"HAND-{i + 1:02d}",
                            "owner_name": f"Farmer {i + 1} 85123456{i}V",
                            "lat": 6.58 + (i * 0.001),
                            "lon": 80.12 + (i * 0.001),
                            "area_ha": 1.1,
                            "district": "Kalutara",
                            "gn_division": "Dodangoda",
                            "legality_tier": 2,
                            "confidence": 0.84,
                        }
                        for i in range(5)
                    ],
                }
            )
        )

    def _router(
        llm_req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_num: int,
    ) -> LlmResponse:
        prompt = _extract_user_prompt_text(llm_req)
        user_msg = prompt.split("<<<UNTRUSTED_USER_INPUT>>>")[-1]
        lower = user_msg.lower()

        if "farmers_list.jpg" in prompt:
            if not tool_res:
                return _fc_response(("read_attachments", {}))
            if len(tool_res) == 1:
                return _fc_response(("draft_plots_from_list", {"source_note": "Handwritten supplier list photo"}))
            return _text_response(
                "Prepared 5 supplier rows for human review without saving anything yet. Check each row before saving."
            )

        if "deed_front.jpg" in prompt:
            if not tool_res:
                return _fc_response(("read_attachments", {}))
            if len(tool_res) == 1:
                readings = tool_res[0][1]
                merged = readings["merged_fields"]
                return _fc_response(
                    (
                        "fill_plot_form",
                        {
                            "owner_name": merged["owner_name"]["value"],
                            "acres": merged["acres"]["value"],
                            "roods": merged["roods"]["value"],
                            "perches": merged["perches"]["value"],
                            "district": merged["district"]["value"],
                            "gn_division": merged["gn_division"]["value"],
                            "permit_number": merged["permit_number"]["value"],
                            "legality_tier": readings["legality_tier"],
                            "low_confidence_fields": readings["low_confidence_fields"],
                        },
                    ),
                    ("center_map_on_village", {"village_name": "Dodangoda", "district": "Kalutara"}),
                )
            return _text_response(
                "I read your deed and permit, filled 2A-1R-10P in Dodangoda (Kalutara) with Tier 1, "
                "and centered the map. Next, please tap your plot pin on the map."
            )

        if "දොඩංගොඩ" in user_msg:
            if not tool_res:
                return _fc_response(
                    ("fill_plot_form", {"acres": 2.0, "legality_tier": 3, "gn_division": "Dodangoda"}),
                    ("center_map_on_village", {"village_name": "Dodangoda"}),
                )
            return _text_response(
                "ඔබගේ ඉඩම අක්කර 2 (0.81 ha) සහ RC123 පවුලේ ඉඩම් පිරික්සුම් ලැයිස්තුව සමඟ "
                "දොඩංගොඩ මත සිතියම මධ්‍යගත කළා. කරුණාකර සිතියමේ ඔබේ ඉඩම ලකුණු කරන්න."
            )

        if "field_exif.jpg" in prompt:
            if not tool_res:
                return _fc_response(("read_attachments", {}))
            if len(tool_res) == 1:
                # Deliberately attempt run_plot_audit BEFORE user confirms proposed pin: server tool must block it!
                return _fc_response(("run_plot_audit", {}))
            assert tool_res[-1][1].get("needs_pin_confirmation") is True
            return _text_response("From your photo, please confirm if that pin marks your rubber land before checking.")

        if "6 hectares" in lower:
            if not tool_res:
                return _fc_response(("start_boundary_walk", {"reason": "over_4ha"}))
            return _text_response(
                "Above 4.00 ha, a single GPS pin is not enough for EU TRACES; use boundary walk to mark each corner."
            )

        return _text_response("Ready.")

    fake_sync = py_types.SimpleNamespace(models=py_types.SimpleNamespace(generate_content=_sync_mm))
    settings = _make_settings()
    gw = AIGateway(settings, repo, genai_client=fake_sync)
    app = _build_test_app(repo=repo, ai_gateway=gw, settings=settings)

    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_router)

        # Case 13: 2 blurry deed photos + 1 permit photo, no user text
        r13 = client.post(
            "/api/v1/atlas/assist",
            data={"active_tab": "check", "language": "en", "screen_context_json": "{}"},
            files=[
                ("files", ("deed_front.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")),
                ("files", ("deed_back.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")),
                ("files", ("permit_card.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")),
            ],
        ).json()
        assert r13["attachment_readings"] is not None
        assert len(r13["attachment_readings"]["files"]) == 3
        fill13 = next(a for a in r13["ui_actions"] if a["type"] == "FILL_FORM")
        assert fill13["payload"]["fields"]["legality_tier"] == 1
        assert fill13["payload"]["fields"]["gn_division"] == "Dodangoda"
        assert not contains_unmasked_pii(json.dumps(r13))
        assert any(a["type"] == "CENTER_MAP" for a in r13["ui_actions"])

        # Case 14: Sinhala voice note ("father's land, no deed, ~2 acres, near Dodangoda")
        r14 = client.post(
            "/api/v1/atlas/assist",
            data={"active_tab": "check", "language": "en", "screen_context_json": "{}"},
            files={"audio": ("voice.webm", b"WEBM_AUDIO", "audio/webm")},
        ).json()
        assert r14["language"] == "si"
        assert r14["rc123_checklist"] is not None
        fill14 = next(a for a in r14["ui_actions"] if a["type"] == "FILL_FORM")
        assert fill14["payload"]["fields"]["legality_tier"] == 3
        assert round(fill14["payload"]["fields"]["declared_area_ha"], 2) == 0.81
        assert re.search(r"[\u0D80-\u0DFF]", r14["reply_text"])

        # Case 15: EXIF field photo -> PROPOSE_PIN ("From your photo, please confirm") & audit refused before confirm
        r15 = client.post(
            "/api/v1/atlas/assist",
            data={"active_tab": "check", "language": "en", "message": "check from photo", "screen_context_json": "{}"},
            files=[("files", ("field_exif.jpg", exif_photo, "image/jpeg"))],
        ).json()
        assert r15["proposed_pin"] is not None
        assert r15["proposed_pin"]["confirmed"] is False
        assert r15["proposed_pin"]["label"] == "From your photo, please confirm"
        assert any(a["type"] == "PROPOSE_PIN" for a in r15["ui_actions"])
        assert r15["audit_result"] is None

        # Case 16: Handwritten farmer list photo on Forest Watch -> draft review screen, 0 DB saves
        before_count = len(repo.list_plots("tenant_a", bid))
        r16 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            data={
                "active_tab": "watch",
                "language": "en",
                "message": "add these farmers",
                "screen_context_json": json.dumps({"batch_id": bid}),
            },
            files=[("files", ("farmers_list.jpg", b"\xff\xd8\xff\xd9", "image/jpeg"))],
        ).json()
        assert r16["draft_plots_review"] is not None
        assert r16["draft_plots_review"]["saved"] is False
        assert r16["draft_plots_review"]["plot_count"] == 5
        assert not contains_unmasked_pii(json.dumps(r16))
        assert any(a["type"] == "OPEN_DRAFT_PLOTS_REVIEW" for a in r16["ui_actions"])
        assert len(repo.list_plots("tenant_a", bid)) == before_count

        # Case 19: >4 ha -> START_GPS_WALK
        r19 = client.post(
            "/api/v1/atlas/assist",
            json={"message": "my land is 6 hectares, help me mark it", "active_tab": "check", "language": "en"},
        ).json()
        assert any(a["type"] == "START_GPS_WALK" for a in r19["ui_actions"])
        assert "4" in r19["reply_text"]


def test_phase_1b_watch_confirmations_csv_import_and_immutability_cases_22_23() -> None:
    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}
    headers_b = {"Authorization": "Bearer test-uid:tenant_b"}

    # Seed an APPROVED group for tenant_a to verify strict immutability
    approved_batch = repo.create_batch(
        "tenant_a",
        {
            "label": "Approved Matugama Shipment",
            "idempotency_key": "approved-matugama-1",
            "hs_code": "4001",
            "net_mass_kg": 1500.0,
            "commodity_content_ratio": 1.0,
            "harvest_days": 365,
            "status": "READY",
        },
    )
    approved_bid = str(approved_batch["batch_id"])
    repo.upsert_plot(
        "tenant_a",
        approved_bid,
        "p-mat-102",
        {
            "plot_id": "p-mat-102",
            "plot_ref": "KL-MAT-102",
            "district": "Kalutara",
            "admin_unit": "Matugama",
            "area_ha": 1.4,
            "legality_tier": 1,
            "verdict": "GREEN",
            "geometry": KALUTARA_POINT,
        },
    )
    repo.update_batch("tenant_a", approved_bid, {"status": "APPROVED"})

    def _watch_mut_router(
        llm_req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_num: int,
    ) -> LlmResponse:
        prompt = _extract_user_prompt_text(llm_req)
        user_msg = prompt.split("<<<UNTRUSTED_USER_INPUT>>>")[-1]
        lower = user_msg.lower()

        if "dec shipment 15" in lower:
            if not tool_res:
                return _fc_response(("import_plots_from_files", {"target": "new", "name": "Dec shipment 15"}))
            res = tool_res[-1][1]
            return _text_response(
                f"Parsed {res['valid_count']} valid plot(s) and {res['rejected_count']} rejected row(s). "
                "Confirm below to create Dec shipment 15 and check them."
            )

        if "remove kl-mat-102" in lower:
            if not tool_res:
                return _fc_response(("remove_plot", {"plot_ref_or_name": "KL-MAT-102"}))
            return _text_response("Cannot modify an APPROVED group. It stays locked for compliance.")

        if "create group" in lower:
            if not tool_res:
                return _fc_response(("create_group", {"name": "Agalawatte Growers"}))
            return _text_response("Please confirm creating Agalawatte Growers.")

        if "rename group" in lower:
            if not tool_res:
                return _fc_response(("rename_group", {"name": "Kalutara Updated"}))
            return _text_response("Please confirm renaming this group.")

        if "add a plot for nimal" in lower or (
            "continue from the client action results" in lower and "nimal" in prompt.lower()
        ):
            if not tool_res:
                return _fc_response(("add_plot", {"owner": "Nimal Silva", "area_ha": 1.3, "tier": 2}))
            return _text_response("Got your GPS location. Please confirm adding Nimal Silva's plot.")

        if "delete this group" in lower:
            if not tool_res:
                return _fc_response(("delete_group", {}))
            return _text_response("Confirm permanently deleting this draft group.")

        if "reset workspace" in lower:
            if not tool_res:
                return _fc_response(("reset_workspace", {}))
            return _text_response("Confirm clearing draft groups while keeping approved groups locked.")

        return _text_response("Ready.")

    app = _build_test_app(repo=repo)
    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_watch_mut_router)

        # Case 22: Deterministic CSV import preview -> Confirm -> Deterministic creation + audit + summary
        csv_upload = (
            "plot_ref,owner_name,lat,lon,area_ha,permit_code\n"
            "DEC-15-01,K. Fernando,6.58,80.12,1.2,2019/1/RP/04/S/KL/0501\n"
            "DEC-15-02,R. Jaya,6.585,80.125,0.9,2019/1/RP/04/S/KL/0502\n"
            "DEC-15-BAD,No GPS,,,1.0,\n"
        ).encode("utf-8")
        batches_before = len(repo.list_batches("tenant_a", limit=50, offset=0))
        r22_a = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            data={
                "active_tab": "watch",
                "language": "en",
                "message": "new group Dec shipment 15",
                "screen_context_json": json.dumps({"batch_id": bid}),
            },
            files=[("files", ("dec15.csv", csv_upload, "text/csv"))],
        ).json()
        assert r22_a["import_preview"] is not None
        assert r22_a["import_preview"]["valid_count"] == 2
        assert r22_a["import_preview"]["rejected_count"] == 1
        assert len(r22_a["import_preview"]["rejected_rows"]) == 1
        assert r22_a["confirmation_card"] is not None
        assert r22_a["confirmation_card"]["status"] == "pending"
        # Not saved until confirmed!
        assert len(repo.list_batches("tenant_a", limit=50, offset=0)) == batches_before

        # Cross-tenant confirmation attempt must fail cleanly / not leak
        conf_id_22 = r22_a["confirmation_card"]["confirmation_id"]
        r22_cross = client.post(
            "/api/v1/atlas/assist",
            headers=headers_b,
            json={
                "message": "yes",
                "active_tab": "watch",
                "confirmation_action": {"confirmation_id": conf_id_22, "decision": "yes"},
            },
        ).json()
        assert "expired" in r22_cross["reply_text"].lower() or r22_cross.get("confirmation_card") is None
        assert len(repo.list_batches("tenant_a", limit=50, offset=0)) == batches_before

        # Valid Yes confirmation from tenant_a (via spoken/typed confirmation in context!)
        r22_b = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "yes",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid, "pending_confirmation": r22_a["confirmation_card"]},
            },
        ).json()
        assert r22_b["confirmation_card"]["status"] == "confirmed"
        assert r22_b["import_summary"] is not None
        assert r22_b["import_summary"]["imported_count"] == 2
        assert r22_b["import_summary"]["group_name"] == "Dec shipment 15"
        assert any(a["type"] == "SWITCH_GROUP" for a in r22_b["ui_actions"])
        new_bid_22 = r22_b["import_summary"]["batch_id"]

        # Replay attack with same confirmation_id must be refused
        r22_replay = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "yes",
                "active_tab": "watch",
                "confirmation_action": {"confirmation_id": conf_id_22, "decision": "yes"},
            },
        ).json()
        assert "expired" in r22_replay["reply_text"].lower()

        # Invalid/forged action_type must refuse gracefully (not 500)
        r_forged = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "yes",
                "active_tab": "watch",
                "confirmation_action": {
                    "confirmation_id": "forged_999",
                    "decision": "yes",
                    "card": {"action_type": "sign_off_export"},
                },
            },
        )
        assert r_forged.status_code == 200
        assert r_forged.json().get("confirmation_card") is None

        # Case 23: APPROVED immutability — refuses both tool request and post-stage race
        r23 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "remove KL-MAT-102",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": approved_bid},
            },
        ).json()
        assert r23.get("confirmation_card") is None
        mat_plot = repo.get_plot("tenant_a", approved_bid, "p-mat-102")
        assert mat_plot is not None and not mat_plot.get("removed_from_shipment")

        # Stage rename on draft, then flip to APPROVED before clicking Yes -> server must refuse!
        r_ren = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "rename group",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": new_bid_22},
            },
        ).json()
        repo.update_batch("tenant_a", new_bid_22, {"status": "APPROVED"})
        r_ren_exec = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "Confirm",
                "active_tab": "watch",
                "confirmation_action": {
                    "confirmation_id": r_ren["confirmation_card"]["confirmation_id"],
                    "decision": "yes",
                },
            },
        ).json()
        assert "locked" in r_ren_exec["reply_text"].lower() or "approved" in r_ren_exec["reply_text"].lower()
        assert repo.get_batch("tenant_a", new_bid_22)["label"] == "Dec shipment 15"

        # create_group -> cancel with Sinhala "නෑ" -> then create & confirm -> add_plot (CAPTURE_GPS chain)
        r_cg = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={"message": "create group", "active_tab": "watch", "screen_context_json": {"batch_id": bid}},
        ).json()
        r_cg_no = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "නෑ",
                "active_tab": "watch",
                "language": "si",
                "screen_context_json": {"batch_id": bid, "pending_confirmation": r_cg["confirmation_card"]},
            },
        ).json()
        assert r_cg_no["confirmation_card"]["status"] == "cancelled"

        r_cg2 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={"message": "create group", "active_tab": "watch", "screen_context_json": {"batch_id": bid}},
        ).json()
        r_cg2_yes = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "yes",
                "active_tab": "watch",
                "confirmation_action": {
                    "confirmation_id": r_cg2["confirmation_card"]["confirmation_id"],
                    "decision": "yes",
                },
            },
        ).json()
        new_bid = r_cg2_yes["ui_actions"][0]["payload"]["batch_id"]

        # add_plot chaining CAPTURE_GPS -> pending confirmation -> confirmed -> asks "add another?"
        r_ap1 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "add a plot for Nimal Silva 1.3 ha",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": new_bid},
            },
        ).json()
        assert r_ap1["pending_client_actions"][0]["type"] == "CAPTURE_GPS"
        ap_act = r_ap1["pending_client_actions"][0]

        r_ap2 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": None,
                "active_tab": "watch",
                "screen_context_json": {"batch_id": new_bid},
                "history": [{"role": "user", "content": "add a plot for Nimal Silva 1.3 ha"}],
                "action_results": [
                    {
                        "action_id": ap_act["action_id"],
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 10},
                    }
                ],
            },
        ).json()
        assert r_ap2["confirmation_card"]["action_type"] == "add_plot"

        r_ap3 = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "Confirm",
                "active_tab": "watch",
                "confirmation_action": {
                    "confirmation_id": r_ap2["confirmation_card"]["confirmation_id"],
                    "decision": "yes",
                },
            },
        ).json()
        assert "another plot" in r_ap3["reply_text"].lower()
        assert len(repo.list_plots("tenant_a", new_bid)) == 1

        # delete_group -> confirm deletes draft group
        r_del = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={"message": "delete this group", "active_tab": "watch", "screen_context_json": {"batch_id": new_bid}},
        ).json()
        r_del_yes = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "Confirm",
                "active_tab": "watch",
                "confirmation_action": {
                    "confirmation_id": r_del["confirmation_card"]["confirmation_id"],
                    "decision": "yes",
                },
            },
        ).json()
        assert any(a["type"] == "GROUP_DELETED" for a in r_del_yes["ui_actions"])
        assert repo.get_batch("tenant_a", new_bid) is None

        # reset_workspace -> preserves both APPROVED groups (approved_bid & new_bid_22) and deletes draft bid
        r_rst = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={"message": "reset workspace", "active_tab": "watch", "screen_context_json": {"batch_id": bid}},
        ).json()
        r_rst_yes = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "Confirm",
                "active_tab": "watch",
                "confirmation_action": {
                    "confirmation_id": r_rst["confirmation_card"]["confirmation_id"],
                    "decision": "yes",
                },
            },
        ).json()
        assert any(a["type"] == "WORKSPACE_RESET" for a in r_rst_yes["ui_actions"])
        assert repo.get_batch("tenant_a", bid) is None
        assert repo.get_batch("tenant_a", approved_bid) is not None
        assert repo.get_batch("tenant_a", new_bid_22) is not None


def test_atlas_carry_over_guards_and_quota_refund() -> None:
    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}
    settings = _make_settings()

    def _echo_router(
        _req: LlmRequest,
        _tool_res: list[tuple[str, dict[str, Any]]],
        call_idx: int,
    ) -> LlmResponse:
        _ = call_idx
        return _text_response("Got it.\nSUGGESTIONS: Check plot")

    app = _build_test_app(repo=repo, settings=settings)
    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_echo_router)

        # 1. bool / non-finite accuracy_m in CAPTURE_GPS must not set gps_accuracy_m
        r_acc = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "check gps",
                "active_tab": "check",
                "action_results": [
                    {
                        "action_id": "act-bool",
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": True},
                    }
                ],
            },
        )
        assert r_acc.status_code == 200
        assert "True m" not in r_acc.json()["reply_text"]

        # 2. confirmation_id > 64 chars rejected cleanly on AtlasConfirmationAction
        long_id = "x" * 65
        r_long_conf = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "Confirm",
                "active_tab": "watch",
                "confirmation_action": {"confirmation_id": long_id, "decision": "yes"},
            },
        )
        assert r_long_conf.status_code == 422

        # 3. add_plot rejects bool / non-finite area_ha
        service = app.state.atlas_agent
        from app.core.rate_limit import hourly_bucket_key
        from app.services.atlas_agent import _AtlasRunContext
        from app.services.atlas_tools import build_request_tools

        ctx = _AtlasRunContext(
            message="add plot",
            active_tab="watch",
            language="en",
            detected_dialect="en",
            screen_context={"batch_id": bid, "geometry": KALUTARA_POINT},
            tenant_uid="tenant_a",
        )
        tools = {
            fn.__name__: fn
            for fn in build_request_tools(
                service,
                ctx,
                active_batch=repo.get_batch("tenant_a", bid),
                active_plots=repo.list_plots("tenant_a", bid),
            )
        }
        res_bool = tools["add_plot"](owner="Test", area_ha=True)
        res_nan = tools["add_plot"](owner="Test", area_ha=float("nan"))
        res_inf = tools["add_plot"](owner="Test", area_ha=float("inf"))
        assert res_bool["ok"] is False
        assert res_nan["ok"] is False
        assert res_inf["ok"] is False

        # 4. BatchNotFoundError refunds hourly atlas quota
        bucket_key = hourly_bucket_key("atlas", "testclient")
        before_count = repo._rate_limits.get(bucket_key, 0)
        r_missing_batch = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "summarize this group",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": "nonexistent-batch-id"},
            },
        )
        assert r_missing_batch.status_code == 404
        assert repo._rate_limits.get(bucket_key, 0) == before_count


class _StreamingAdkLlm(BaseLlm):
    """Streaming BaseLlm double emitting partial=True chunks and tool calls for SSE tests."""

    model: str = "atlas-test-model"
    _handler: Callable[[LlmRequest, list[tuple[str, dict[str, Any]]], int, bool], list[LlmResponse]] = PrivateAttr()
    _calls: int = PrivateAttr(default=0)
    captured_requests: list[LlmRequest] = []

    def __init__(
        self,
        handler: Callable[[LlmRequest, list[tuple[str, dict[str, Any]]], int, bool], list[LlmResponse]],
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
        self._calls += 1
        self.captured_requests.append(llm_request)
        tool_res = _extract_tool_responses(llm_request)
        for item in self._handler(llm_request, tool_res, self._calls, stream):
            yield item


def _parse_sse_frames(raw_text: str) -> list[tuple[str, dict[str, Any]]]:
    frames: list[tuple[str, dict[str, Any]]] = []
    for block in raw_text.replace("\r\n", "\n").split("\n\n"):
        lines = [ln for ln in block.split("\n") if ln.strip() and not ln.startswith(":")]
        if not lines:
            continue
        ev_name = "message"
        data_lines: list[str] = []
        for ln in lines:
            if ln.startswith("event:"):
                ev_name = ln[6:].strip()
            elif ln.startswith("data:"):
                data_lines.append(ln[5:].strip())
        if data_lines:
            frames.append((ev_name, json.loads("\n".join(data_lines))))
    return frames


def test_phase2_streaming_sse_step_chips_pii_safety_and_fallback() -> None:
    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}
    headers_b = {"Authorization": "Bearer test-uid:tenant_b"}
    settings = _make_settings()

    def _stream_router(
        _req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        call_idx: int,
        stream: bool,
    ) -> list[LlmResponse]:
        _ = (call_idx, stream)
        names = [n for n, _ in tool_res]
        if not names:
            return [_fc_response(("get_group_overview", {}), ("open_plot", {"plot_ref_or_name": "KL-DOD-101"}))]
        full_reply = (
            "KL-DOD-101 (owner 851234567V) is Forest-free and ready to sell.\n"
            "SUGGESTIONS: Filter review plots | Check yield headroom | Open Export"
        )
        return [
            LlmResponse(
                content=genai_types.Content(role="model", parts=[genai_types.Part(text="KL-DOD-101 (owner 851234")]),
                partial=True,
            ),
            LlmResponse(
                content=genai_types.Content(role="model", parts=[genai_types.Part(text="567V) is Forest-free")]),
                partial=True,
            ),
            LlmResponse(
                content=genai_types.Content(
                    role="model",
                    parts=[genai_types.Part(text=" and ready to sell.\nSUGGESTIONS: Filter review plots")],
                ),
                partial=True,
            ),
            LlmResponse(
                content=genai_types.Content(role="model", parts=[genai_types.Part(text=full_reply)]),
                partial=False,
            ),
        ]

    app = _build_test_app(repo=repo, settings=settings)
    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _StreamingAdkLlm(_stream_router)

        # 1. Unauthenticated Watch stream -> 401
        r_unauth = client.post(
            "/api/v1/atlas/assist/stream",
            json={"message": "open KL-DOD-101", "active_tab": "watch", "screen_context_json": {"batch_id": bid}},
        )
        assert r_unauth.status_code == 401

        # 2. Cross-tenant batch_id on stream -> 404 immediately
        r_cross = client.post(
            "/api/v1/atlas/assist/stream",
            headers=headers_b,
            json={"message": "open KL-DOD-101", "active_tab": "watch", "screen_context_json": {"batch_id": bid}},
        )
        assert r_cross.status_code == 404

        # 3. Happy streaming path with live step chips, masked delta, and final result
        r_stream = client.post(
            "/api/v1/atlas/assist/stream",
            headers=headers_a,
            json={
                "message": "open KL-DOD-101",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert r_stream.status_code == 200
        assert "text/event-stream" in r_stream.headers["content-type"]

        frames = _parse_sse_frames(r_stream.text)
        step_frames = [p for ev, p in frames if ev == "step"]
        delta_frames = [p for ev, p in frames if ev == "delta"]
        result_frames = [p for ev, p in frames if ev == "result"]

        assert any(s.get("tool") == "get_group_overview" and s.get("state") == "running" for s in step_frames)
        assert any(s.get("tool") == "get_group_overview" and s.get("state") == "done" for s in step_frames)
        assert any(s.get("label") == "Reading your 4 plots" for s in step_frames)
        assert any(s.get("tool") == "open_plot" and s.get("label") == "Opening KL-DOD-101" for s in step_frames)

        assert len(delta_frames) >= 2
        for df in delta_frames:
            assert contains_unmasked_pii(df["text"]) is False
            assert "851234" not in df["text"]
            assert "SUGGESTIONS" not in df["text"]

        assert len(result_frames) == 1
        final_res = result_frames[0]
        assert contains_unmasked_pii(final_res["reply_text"]) is False
        assert "85*****67V" in final_res["reply_text"]
        assert any(a["type"] == "OPEN_PLOT" for a in final_res["ui_actions"])
        assert final_res["suggestions"] == ["Filter review plots", "Check yield headroom", "Open Export"]
        assert final_res["used_fallback"] is False

        # 4. Hard block still enforced on streaming endpoint
        r_block = client.post(
            "/api/v1/atlas/assist/stream",
            headers=headers_a,
            json={
                "message": "sign off this group for me",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert r_block.status_code == 200
        block_results = [p for ev, p in _parse_sse_frames(r_block.text) if ev == "result"]
        assert len(block_results) == 1
        assert block_results[0]["blocked"] is True
        assert block_results[0]["block_code"] == "BLOCK_SIGNOFF_EXPORT"

        # 5. Model failure falls back cleanly inside stream
        def _failing_stream_router(
            _req: LlmRequest,
            _tool_res: list[tuple[str, dict[str, Any]]],
            _call_idx: int,
            _stream: bool,
        ) -> list[LlmResponse]:
            raise RuntimeError("Simulated streaming disconnect")

        app.state.atlas_agent._adk_llm = _StreamingAdkLlm(_failing_stream_router)
        r_fb = client.post(
            "/api/v1/atlas/assist/stream",
            headers=headers_a,
            json={
                "message": "show red plots",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert r_fb.status_code == 200
        fb_results = [p for ev, p in _parse_sse_frames(r_fb.text) if ev == "result"]
        assert len(fb_results) == 1
        assert fb_results[0]["used_fallback"] is True
        assert fb_results[0]["reply_text"]


def test_phase2_proactive_group_opener_endpoint() -> None:
    repo = InMemoryFirestoreRepository()
    flagged_bid = _seed_watch_workspace(repo)
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}
    headers_b = {"Authorization": "Bearer test-uid:tenant_b"}

    clean_batch = repo.create_batch(
        "tenant_a",
        {"label": "Clean Kalutara Batch", "idempotency_key": "clean-opener-1", "status": "READY"},
    )
    clean_bid = str(clean_batch["batch_id"])
    repo.upsert_plot(
        "tenant_a",
        clean_bid,
        "p-c1",
        {
            "plot_id": "p-c1",
            "plot_ref": "KL-CLN-001",
            "district": "Kalutara",
            "admin_unit": "Dodangoda",
            "area_ha": 1.4,
            "wdpa_overlap": False,
            "nearest_reserve_name": "Sinharaja Forest Reserve",
            "nearest_reserve_km": 15.0,
            "post_2020_loss_ha": 0.0,
            "verdict": "GREEN",
            "verdict_rule_id": "CASE_7_PRE_CUTOFF_CLEAN",
            "geometry": KALUTARA_POINT,
        },
    )

    locked_batch = repo.create_batch(
        "tenant_a",
        {"label": "Signed Export Batch", "idempotency_key": "locked-opener-1", "status": "READY"},
    )
    locked_bid = str(locked_batch["batch_id"])
    repo.upsert_plot(
        "tenant_a",
        locked_bid,
        "p-l1",
        {
            "plot_id": "p-l1",
            "plot_ref": "KL-LCK-001",
            "district": "Kalutara",
            "admin_unit": "Dodangoda",
            "area_ha": 1.0,
            "wdpa_overlap": False,
            "nearest_reserve_name": "Sinharaja Forest Reserve",
            "nearest_reserve_km": 12.0,
            "post_2020_loss_ha": 0.0,
            "verdict": "GREEN",
            "verdict_rule_id": "CASE_7_PRE_CUTOFF_CLEAN",
            "geometry": KALUTARA_POINT,
        },
    )
    repo.update_batch("tenant_a", locked_bid, {"status": "APPROVED"})

    app = _build_test_app(repo=repo, settings=_make_settings())
    with TestClient(app) as client:
        # 1. Unauthenticated -> 401
        assert client.get("/api/v1/atlas/opener").status_code == 401

        # 2. Cross-tenant batch_id -> 404
        assert client.get(f"/api/v1/atlas/opener?batch_id={flagged_bid}", headers=headers_b).status_code == 404

        # 3. Empty workspace (tenant_b has no groups)
        r_empty = client.get("/api/v1/atlas/opener", headers=headers_b)
        assert r_empty.status_code == 200
        d_empty = r_empty.json()
        assert d_empty["has_group"] is False
        assert len(d_empty["suggestions"]) == 3

        # 4. Flagged group -> mentions attention count & reserve, offers RT-KAL-011 chip
        r_flag = client.get(f"/api/v1/atlas/opener?batch_id={flagged_bid}", headers=headers_a)
        assert r_flag.status_code == 200
        d_flag = r_flag.json()
        assert d_flag["has_group"] is True
        assert d_flag["active_plot_count"] == 4
        assert d_flag["review_amber_count"] == 1
        assert d_flag["not_ready_red_count"] == 1
        assert d_flag["closest_reserve_plot_ref"] == "RT-KAL-011"
        assert "2 plots need attention" in d_flag["opener_text"]
        assert "RT-KAL-011" in d_flag["suggestions"][0]
        assert len(d_flag["suggestions"]) == 3

        # 5. Clean READY group
        r_clean = client.get(f"/api/v1/atlas/opener?batch_id={clean_bid}", headers=headers_a)
        assert r_clean.status_code == 200
        assert "forest-free and ready" in r_clean.json()["opener_text"].lower()

        # 6. APPROVED locked group
        r_lock = client.get(f"/api/v1/atlas/opener?batch_id={locked_bid}", headers=headers_a)
        assert r_lock.status_code == 200
        assert "approved and locked" in r_lock.json()["opener_text"].lower()

        # 7. Localized Sinhala and Tamil openers (zero long dashes or hardcoded brand strings)
        for lang_code in ("si", "ta"):
            r_loc = client.get(
                f"/api/v1/atlas/opener?batch_id={flagged_bid}&language={lang_code}",
                headers=headers_a,
            )
            assert r_loc.status_code == 200
            payload_str = json.dumps(r_loc.json(), ensure_ascii=False)
            assert "\u2013" not in payload_str and "\u2014" not in payload_str
            assert not re.search(r"\b(Canopied|Atlas)\b", payload_str)


def test_phase2_ask_about_this_plot_selected_plot_id_wiring() -> None:
    repo = InMemoryFirestoreRepository()
    bid_a = _seed_watch_workspace(repo)
    repo.ensure_workspace("tenant_b", org_name="Other Org")
    batch_b = repo.create_batch(
        "tenant_b",
        {"label": "Tenant B Group", "idempotency_key": "tb-sel-1", "status": "READY"},
    )
    bid_b = str(batch_b["batch_id"])
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}
    headers_b = {"Authorization": "Bearer test-uid:tenant_b"}

    captured_prompts: list[str] = []

    def _selected_plot_router(
        req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        captured_prompts.append(_extract_user_prompt_text(req))
        if not tool_res:
            return _fc_response(("get_plot", {}))
        plot_data = tool_res[0][1].get("plot") or {}
        ref = plot_data.get("plot_ref") or "unknown"
        exp = plot_data.get("explanation") or ""
        return _text_response(
            f"**{ref}** is not ready: {exp}\nSUGGESTIONS: Open {ref} | Show all plots"
        )

    app = _build_test_app(repo=repo, settings=_make_settings())
    with TestClient(app) as client:
        llm = _ScriptedAdkLlm(_selected_plot_router)
        app.state.atlas_agent._adk_llm = llm

        # 1. Clicking "Ask about this plot" on RT-KAL-011 binds selected_plot_id and resolves "why?"
        r_why = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            json={
                "message": "why?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid_a, "selected_plot_id": "p-kal-011"},
            },
        )
        assert r_why.status_code == 200
        d_why = r_why.json()
        assert "RT-KAL-011" in d_why["reply_text"]
        assert "Sinharaja" in d_why["reply_text"]
        assert d_why["matched_plots"][0]["plot_id"] == "p-kal-011"
        assert "Currently selected plot" in captured_prompts[0]
        assert "RT-KAL-011" in captured_prompts[0]
        assert contains_unmasked_pii(captured_prompts[0]) is False

        # 2. Forged cross-tenant selected_plot_id from Tenant A inside Tenant B request never leaks Tenant A's plot
        captured_prompts.clear()
        r_cross_sel = client.post(
            "/api/v1/atlas/assist",
            headers=headers_b,
            json={
                "message": "why?",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid_b, "selected_plot_id": "p-kal-011"},
            },
        )
        assert r_cross_sel.status_code == 200
        assert "RT-KAL-011" not in captured_prompts[0]
        assert "Currently selected plot" not in captured_prompts[0]
        assert not r_cross_sel.json()["matched_plots"]


def test_issue62_early_sse_transcript_and_action_results_quota() -> None:
    import types as py_types

    repo = InMemoryFirestoreRepository()
    settings = _make_settings(rate_limit_atlas_per_hour=1)

    def _sync_audio(*, model: str, contents: Any, config: Any) -> Any:
        _ = (model, contents, config)
        return py_types.SimpleNamespace(
            text=json.dumps(
                {
                    "transcript": "Center map on Dodangoda NIC 851234567V",
                    "detected_language": "en",
                }
            )
        )

    def _stream_audio_router(
        _req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
        _stream: bool,
    ) -> list[LlmResponse]:
        if not tool_res:
            return [_fc_response(("use_device_location", {"accuracy_needed_m": 20}))]
        return [
            LlmResponse(
                content=genai_types.Content(
                    role="model",
                    parts=[genai_types.Part(text="Checking your device GPS location now.")],
                ),
                partial=False,
            )
        ]

    fake_sync = py_types.SimpleNamespace(models=py_types.SimpleNamespace(generate_content=_sync_audio))
    gw = AIGateway(settings, repo, genai_client=fake_sync)
    app = _build_test_app(repo=repo, ai_gateway=gw, settings=settings)

    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _StreamingAdkLlm(_stream_audio_router)

        # 1. Audio stream emits early event: transcript BEFORE downstream tool step and result
        r_stream = client.post(
            "/api/v1/atlas/assist/stream",
            data={"active_tab": "check", "language": "en", "screen_context_json": "{}"},
            files={"audio": ("voice.webm", b"WEBM_BYTES", "audio/webm")},
        )
        assert r_stream.status_code == 200
        frames = _parse_sse_frames(r_stream.text)
        events = [ev for ev, _ in frames]
        assert "transcript" in events
        tr_idx = events.index("transcript")
        res_idx = events.index("result")
        gps_step_idx = next(
            idx
            for idx, (ev, p) in enumerate(frames)
            if ev == "step" and p.get("tool") == "use_device_location"
        )
        assert tr_idx < gps_step_idx < res_idx
        tr_payload = frames[tr_idx][1]
        assert contains_unmasked_pii(tr_payload["transcript"]) is False
        assert "Dodangoda" in tr_payload["transcript"]
        issued_action_id = frames[res_idx][1]["pending_client_actions"][0]["action_id"]

        # 2. Automatic action_results continuation with server-issued action_id does NOT double-charge (limit=1)
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(
            lambda _r, _t, _c: _text_response("Got your GPS reading.\nSUGGESTIONS: Check my land")
        )
        r_cont = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": None,
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {},
                "action_results": [
                    {
                        "action_id": issued_action_id,
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 12},
                    }
                ],
            },
        )
        assert r_cont.status_code == 200

        # 3. Replaying the same action_id OR sending a forged action_id is NOT exempted -> 429
        r_replay = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": None,
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {},
                "action_results": [
                    {
                        "action_id": issued_action_id,
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 12},
                    }
                ],
            },
        )
        assert r_replay.status_code == 429

        r_forged = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": None,
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {},
                "action_results": [
                    {
                        "action_id": "act_forged_bypass_1",
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 12},
                    }
                ],
            },
        )
        assert r_forged.status_code == 429

        # 4. A second fresh user message also exceeds rate_limit_atlas_per_hour=1 -> 429
        r_over = client.post(
            "/api/v1/atlas/assist",
            json={"message": "hello again", "active_tab": "check", "language": "en"},
        )
        assert r_over.status_code == 429

    # 5. Watch-tab add_plot GPS continuation with gemini_api_key configured & rate_limit_atlas_per_hour=1
    watch_repo = InMemoryFirestoreRepository()
    watch_bid = _seed_watch_workspace(watch_repo)
    watch_settings = _make_settings(
        rate_limit_atlas_per_hour=1,
        gemini_api_key="test-secret-hmac-key",
        firebase_project_id="public-proj-id",
    )
    watch_app = _build_test_app(repo=watch_repo, settings=watch_settings)

    def _watch_add_plot_router(
        _req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        if not tool_res:
            return _fc_response(("add_plot", {"owner": "Nimal Silva", "area_ha": 1.3, "tier": 2}))
        return _text_response("Got your GPS location. Please confirm adding Nimal Silva's plot.")

    with TestClient(watch_app) as watch_client:
        watch_app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_watch_add_plot_router)
        w1 = watch_client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "add a plot for Nimal Silva, 1.3 ha, permit only",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": watch_bid},
            },
        )
        assert w1.status_code == 200
        w_action_id = w1.json()["pending_client_actions"][0]["action_id"]

        w2 = watch_client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": None,
                "active_tab": "watch",
                "screen_context_json": {"batch_id": watch_bid},
                "action_results": [
                    {
                        "action_id": w_action_id,
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 11},
                    }
                ],
            },
        )
        assert w2.status_code == 200
        assert w2.json()["confirmation_card"] is not None

        w_replay = watch_client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": None,
                "active_tab": "watch",
                "screen_context_json": {"batch_id": watch_bid},
                "action_results": [
                    {
                        "action_id": w_action_id,
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 11},
                    }
                ],
            },
        )
        assert w_replay.status_code == 429


def test_issue62_location_only_plot_check_surfaces_add_deed_chip_and_step2() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()

    def _audit_router(
        req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        prompt = _extract_user_prompt_text(req)
        user_msg = prompt.split("<<<UNTRUSTED_USER_INPUT>>>")[-1].lower()
        if "add deed or permit details" in user_msg:
            if not tool_res:
                return _fc_response(("go_to_step", {"step": 2}))
            return _text_response(
                "Adding a deed or RDD permit checks your plot size (A-R-P), village, and EU legality; "
                "tap the paperclip below to attach a photo or choose family land for Form RC123."
            )
        if not tool_res:
            return _fc_response(("run_plot_audit", {}))
        return _text_response("Forest-free and ready to keep selling.\nSUGGESTIONS: Check another plot")

    app = _build_test_app(repo=repo, settings=settings)
    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_audit_router)

        # 1. Location-only audit (EN/SI/TA) injects localized "Add deed or permit details" chip
        expected_chips = {
            "en": "Add deed or permit details",
            "si": "ඔප්පු හෝ බලපත්‍ර විස්තර එක් කරන්න",
            "ta": "பத்திரம் அல்லது அனுமதி விவரங்களைச் சேர்",
        }
        for lang_code, chip_label in expected_chips.items():
            r_loc = client.post(
                "/api/v1/atlas/assist",
                json={
                    "message": "check my plot",
                    "active_tab": "check",
                    "language": lang_code,
                    "screen_context_json": {
                        "geometry": KALUTARA_POINT,
                        "declared_area_ha": 1.0,
                        "legality_tier": 1,
                    },
                },
            )
            assert r_loc.status_code == 200
            d_loc = r_loc.json()
            assert d_loc["audit_result"] is not None
            assert d_loc["suggestions"][0] == chip_label

        # 2. When permit/owner details ARE supplied, chip is NOT forced
        r_with_paper = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "check my plot",
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {
                    "geometry": KALUTARA_POINT,
                    "declared_area_ha": 1.0,
                    "legality_tier": 1,
                    "owner_name": "K. Perera",
                    "permit_code": "2019/1/RP/04/S/KL/0101",
                },
            },
        )
        assert r_with_paper.status_code == 200
        assert "Add deed or permit details" not in r_with_paper.json()["suggestions"]

        # 3. Tapping "Add deed or permit details" navigates to Step 2 via GO_TO_STEP
        r_step2 = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "Add deed or permit details",
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {"geometry": KALUTARA_POINT, "step": 3},
            },
        )
        assert r_step2.status_code == 200
        d_step2 = r_step2.json()
        assert any(
            a["type"] == "GO_TO_STEP" and a["payload"].get("step") == 2
            for a in d_step2["ui_actions"]
        )


def test_issue62_multi_photo_attachment_without_message_invokes_read_attachments_and_fill_form() -> None:
    import types as py_types

    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    captured_prompts: list[str] = []

    def _sync_two_photos(*, model: str, contents: Any, config: Any) -> Any:
        _ = (model, contents, config)
        return py_types.SimpleNamespace(
            text=json.dumps(
                {
                    "detected_language": "en",
                    "files": [
                        {
                            "filename": "deed_page1.jpg",
                            "kind": "deed",
                            "fields": {
                                "owner_name": {"value": "S. Silva 851234567V", "confidence": 0.91},
                                "acres": {"value": 2, "confidence": 0.89},
                                "district": {"value": "Kalutara", "confidence": 0.92},
                                "gn_division": {"value": "Dodangoda", "confidence": 0.87},
                            },
                        },
                        {
                            "filename": "permit_page2.jpg",
                            "kind": "permit",
                            "fields": {
                                "permit_number": {"value": "2019/1/RP/04/S/KL/0999", "confidence": 0.93},
                            },
                        },
                    ],
                }
            )
        )

    def _two_photo_router(
        req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        prompt = _extract_user_prompt_text(req)
        if not captured_prompts:
            captured_prompts.append(prompt)
        if not tool_res:
            return _fc_response(("read_attachments", {}))
        if len(tool_res) == 1:
            merged = tool_res[0][1]["merged_fields"]
            return _fc_response(
                (
                    "fill_plot_form",
                    {
                        "owner_name": merged["owner_name"]["value"],
                        "acres": merged["acres"]["value"],
                        "district": merged["district"]["value"],
                        "gn_division": merged["gn_division"]["value"],
                        "permit_number": merged["permit_number"]["value"],
                        "legality_tier": tool_res[0][1]["legality_tier"],
                    },
                )
            )
        return _text_response("Filled your deed and permit details. Next, mark your plot on the map.")

    fake_sync = py_types.SimpleNamespace(models=py_types.SimpleNamespace(generate_content=_sync_two_photos))
    gw = AIGateway(settings, repo, genai_client=fake_sync)
    app = _build_test_app(repo=repo, ai_gateway=gw, settings=settings)

    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_two_photo_router)
        res = client.post(
            "/api/v1/atlas/assist",
            data={"active_tab": "check", "language": "en", "screen_context_json": "{}"},
            files=[
                ("files", ("deed_page1.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")),
                ("files", ("permit_page2.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")),
            ],
        )
        assert res.status_code == 200
        body = res.json()
        assert len(captured_prompts) == 1
        assert "Continue from the client action results above." not in captured_prompts[0]
        assert "Call read_attachments() now" in captured_prompts[0]
        assert "read_attachments" in body["tools_called"]
        assert "fill_plot_form" in body["tools_called"]
        fill_action = next(a for a in body["ui_actions"] if a["type"] == "FILL_FORM")
        assert fill_action["payload"]["fields"]["owner_name"] == "S. Silva 85*****67V"
        assert fill_action["payload"]["fields"]["permit_number"] == "2019/1/RP/04/S/KL/0999"
        assert contains_unmasked_pii(json.dumps(body)) is False


def test_issue64_llm_max_output_tokens_at_least_4096() -> None:
    repo = InMemoryFirestoreRepository()
    settings = _make_settings()
    app = _build_test_app(repo=repo, settings=settings)

    def _simple_router(
        _req: LlmRequest,
        _tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        return _text_response("Ready to help.\nSUGGESTIONS: Check plot | Upload deed")

    llm = _ScriptedAdkLlm(_simple_router)
    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = llm
        res = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "hello, how does EUDR check work?",
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {},
            },
        )
        assert res.status_code == 200
        assert len(llm.captured_requests) >= 1
        gen_cfg = llm.captured_requests[0].config
        assert gen_cfg is not None
        assert (gen_cfg.max_output_tokens or 0) >= 4096


def test_issue64_empty_message_preserves_sinhala_on_action_results_and_photo_turns() -> None:
    import types as py_types

    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    settings = _make_settings()
    captured_prompts: list[str] = []

    def _sync_deed_si(*, model: str, contents: Any, config: Any) -> Any:
        _ = (model, contents, config)
        return py_types.SimpleNamespace(
            text=json.dumps(
                {
                    "detected_language": "en",
                    "files": [
                        {
                            "filename": "deed_si.jpg",
                            "kind": "deed",
                            "fields": {
                                "owner_name": {"value": "K. Perera", "confidence": 0.92},
                                "district": {"value": "Kalutara", "confidence": 0.9},
                            },
                        }
                    ],
                }
            )
        )

    def _si_continuity_router(
        req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        prompt = _extract_user_prompt_text(req)
        captured_prompts.append(prompt)
        user_msg = prompt.split("<<<UNTRUSTED_USER_INPUT>>>")[-1].lower()
        if "මගේ ඉඩමේ" in prompt and "gps" in user_msg:
            if not tool_res:
                return _fc_response(("use_device_location", {"accuracy_needed_m": 20}))
            return _text_response("ඔබගේ GPS ලබා ගනිමින් පවතී.")
        if "continue from the client action results" in user_msg:
            return _text_response("ඔබගේ ස්ථානය සලකුණු කර ඇත. දැන් ඉඩමේ ප්‍රමාණය කියන්න.")
        if "read_attachments()" in user_msg:
            if not tool_res:
                return _fc_response(("read_attachments", {}))
            if len(tool_res) == 1:
                return _fc_response(("fill_plot_form", {"owner_name": "K. Perera", "district": "Kalutara"}))
            return _text_response("ඔප්පුවේ විස්තර පුරවා ඇත. කරුණාකර සිතියමේ ස්ථානය තහවුරු කරන්න.")
        if "කණ්ඩායම" in user_msg or "rename" in user_msg:
            if not tool_res:
                return _fc_response(("rename_group", {"name": "නව කණ්ඩායම"}))
            return _text_response("කණ්ඩායමේ නම වෙනස් කිරීමට තහවුරු කරන්න.")
        return _text_response("හරි.")

    fake_sync = py_types.SimpleNamespace(models=py_types.SimpleNamespace(generate_content=_sync_deed_si))
    gw = AIGateway(settings, repo, genai_client=fake_sync)
    app = _build_test_app(repo=repo, ai_gateway=gw, settings=settings)

    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_si_continuity_router)

        # Sub-case A: issue GPS action first, then send empty-message action_results with UI language="en"
        r_gps_req = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": "මම දැන් මගේ ඉඩමේ ඉන්නේ gps ගන්න",
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {},
            },
        )
        assert r_gps_req.status_code == 200
        action_id = r_gps_req.json()["pending_client_actions"][0]["action_id"]

        captured_prompts.clear()
        r_cont = client.post(
            "/api/v1/atlas/assist",
            json={
                "message": None,
                "active_tab": "check",
                "language": "en",
                "screen_context_json": {},
                "history": [
                    {"role": "user", "content": "මම දැන් මගේ ඉඩමේ ඉන්නේ"},
                    {"role": "assistant", "content": "ඔබගේ GPS ලබා ගනිමින් පවතී."},
                ],
                "action_results": [
                    {
                        "action_id": action_id,
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.58, "lon": 80.12, "accuracy_m": 10},
                    }
                ],
            },
        )
        assert r_cont.status_code == 200
        cont_body = r_cont.json()
        assert cont_body["language"] == "si"
        assert "Target reply language: si" in captured_prompts[0]

        # Sub-case B: empty-message photo attachment with UI language="en" and Sinhala history
        captured_prompts.clear()
        r_photo = client.post(
            "/api/v1/atlas/assist",
            data={
                "active_tab": "check",
                "language": "en",
                "screen_context_json": "{}",
                "history_json": json.dumps(
                    [
                        {"role": "user", "content": "මගේ ඔප්පුව පරීක්ෂා කරන්න"},
                        {"role": "assistant", "content": "කරුණාකර ඔප්පුවේ ඡායාරූපයක් අමුණන්න."},
                    ],
                    ensure_ascii=False,
                ),
            },
            files=[("files", ("deed_si.jpg", b"\xff\xd8\xff\xd9", "image/jpeg"))],
        )
        assert r_photo.status_code == 200
        photo_body = r_photo.json()
        assert photo_body["language"] == "si"
        assert "Target reply language: si" in captured_prompts[0]

        # Sub-case C: empty-message Watch confirmation card click preserves Sinhala
        r_conf_req = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "කණ්ඩායමේ නම වෙනස් කරන්න",
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert r_conf_req.status_code == 200
        conf_card = r_conf_req.json()["confirmation_card"]
        assert conf_card is not None

        r_conf_click = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": None,
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": {"batch_id": bid},
                "history": [
                    {"role": "user", "content": "කණ්ඩායමේ නම වෙනස් කරන්න"},
                    {"role": "assistant", "content": "කණ්ඩායමේ නම වෙනස් කිරීමට තහවුරු කරන්න."},
                ],
                "confirmation_action": {
                    "confirmation_id": conf_card["confirmation_id"],
                    "decision": "no",
                    "card": conf_card,
                },
            },
        )
        assert r_conf_click.status_code == 200
        assert r_conf_click.json()["language"] == "si"


def test_issue64_zero_hit_reserve_search_clears_matched_plots_and_blocks_overview_overwrite() -> None:
    repo = InMemoryFirestoreRepository()
    repo.ensure_workspace("tenant_a", org_name="Ceylon Rubber Co")
    batch = repo.create_batch(
        "tenant_a",
        {
            "label": "Non-Sinharaja Shipment",
            "idempotency_key": "issue64-zero-hit-1",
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
            "plot_id": "p-hur-101",
            "plot_ref": "AN-HUR-101",
            "district": "Anuradhapura",
            "admin_unit": "Hurulu",
            "area_ha": 1.4,
            "legality_tier": 1,
            "permit_code": "2019/1/RP/04/S/AN/0101",
            "wdpa_overlap": False,
            "nearest_reserve_name": "Hurulu Forest Reserve",
            "nearest_reserve_km": 1.8,
            "post_2020_loss_ha": 0.2,
            "verdict": "AMBER",
            "verdict_rule_id": "CASE_4_RP_REPLANTING_REVIEW",
            "ui_label": "Needs a quick review: replanting",
            "explanation": "Replanting plot near Hurulu Forest Reserve.",
            "owner_name": "M. Bandara",
            "geometry": KALUTARA_POINT,
        },
        {
            "plot_id": "p-kan-202",
            "plot_ref": "GA-KAN-202",
            "district": "Galle",
            "admin_unit": "Hiniduma",
            "area_ha": 1.1,
            "legality_tier": 1,
            "permit_code": "2019/1/RP/04/S/GA/0202",
            "wdpa_overlap": False,
            "nearest_reserve_name": "Kanneliya Forest Reserve",
            "nearest_reserve_km": 4.6,
            "post_2020_loss_ha": 0.0,
            "verdict": "GREEN",
            "verdict_rule_id": "CASE_7_PRE_CUTOFF_CLEAN",
            "ui_label": "Forest-free. Ready to keep selling.",
            "explanation": "Clean rubber plot near Kanneliya Forest Reserve.",
            "owner_name": "R. Silva",
            "geometry": KALUTARA_POINT,
        },
    ]
    for p in plots:
        repo.upsert_plot("tenant_a", bid, str(p["plot_id"]), p)

    captured_tool_responses: list[tuple[str, dict[str, Any]]] = []

    def _zero_hit_router(
        _req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        if not tool_res:
            return _fc_response(("find_plots", {"reserve_name": "Sinharaja"}))
        if len(tool_res) == 1:
            captured_tool_responses.extend(tool_res)
            return _fc_response(("get_group_overview", {}))
        captured_tool_responses.clear()
        captured_tool_responses.extend(tool_res)
        reserves = tool_res[0][1].get("nearest_reserves_in_group") or []
        names = ", ".join(r["reserve_name"] for r in reserves)
        return _text_response(
            f"No plots in this group are near Sinharaja. Plots here are near {names}.\n"
            "SUGGESTIONS: Show all plots | Check yield headroom"
        )

    app = _build_test_app(repo=repo, settings=_make_settings())
    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_zero_hit_router)
        res = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "Show plots near Sinharaja",
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["matched_plots"] == []
        find_name, find_payload = captured_tool_responses[0]
        assert find_name == "find_plots"
        assert find_payload["count"] == 0
        assert find_payload["plots"] == []
        reserve_names = {r["reserve_name"] for r in find_payload["nearest_reserves_in_group"]}
        assert reserve_names == {"Hurulu Forest Reserve", "Kanneliya Forest Reserve"}
        assert "get_group_overview" in body["tools_called"]


def _make_dual_district_gis_index() -> GISIndex:
    kalutara_poly = Polygon([(80.05, 6.50), (80.25, 6.50), (80.25, 6.70), (80.05, 6.70), (80.05, 6.50)])
    gampaha_poly = Polygon([(79.90, 6.90), (80.10, 6.90), (80.10, 7.10), (79.90, 7.10), (79.90, 6.90)])
    sinharaja_wdpa = Polygon([(80.42, 6.38), (80.50, 6.38), (80.50, 6.45), (80.42, 6.45), (80.42, 6.38)])
    return GISIndex(
        hdx_geoms=[kalutara_poly, gampaha_poly],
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
            },
            {
                "adm1_name": "Western",
                "adm2_name": "Gampaha",
                "adm3_name": "Biyagama",
                "adm4_name": "Heiyanthuduwa East",
                "adm4_name1": "හෙයියන්තුඩුව නැගෙනහිර",
                "adm4_name2": "ஹெய்யந்துடுவ கிழக்கு",
                "adm4_pcode": "LK1215002",
                "center_lat": 6.96,
                "center_lon": 79.98,
            },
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


def test_issue67_watch_multi_attachment_reads_all_files_on_turn1_and_infers_tier1() -> None:
    import types as py_types

    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    headers_a = {"Authorization": "Bearer test-uid:tenant_a"}

    def _sync_deed_and_permit(*, model: str, contents: Any, config: Any) -> Any:
        _ = (model, config)
        prompt_str = "\n".join(str(c) for c in (contents if isinstance(contents, list) else [contents]))
        if "permit_photo.jpg" in prompt_str:
            return py_types.SimpleNamespace(
                text=json.dumps(
                    {
                        "detected_language": "en",
                        "files": [
                            {
                                "filename": "deed_photo.jpg",
                                "kind": "deed",
                                "quality_notes": ["clear"],
                                "fields": {
                                    "owner_name": {"value": "A. Perera 851234567V", "confidence": 0.92},
                                    "acres": {"value": 2, "confidence": 0.91},
                                    "roods": {"value": 1, "confidence": 0.72},
                                    "perches": {"value": 10, "confidence": 0.88},
                                    "district": {"value": "Kalutara", "confidence": 0.95},
                                    "gn_division": {"value": "Dodangoda", "confidence": 0.90},
                                },
                            },
                            {
                                "filename": "permit_photo.jpg",
                                "kind": "permit",
                                "quality_notes": ["clear"],
                                "fields": {
                                    "permit_number": {"value": "2021/1/rp/04/s/kl/0155", "confidence": 0.93},
                                },
                            },
                        ],
                    }
                )
            )
        # Deed-only photo -> should infer Tier 2
        return py_types.SimpleNamespace(
            text=json.dumps(
                {
                    "detected_language": "en",
                    "files": [
                        {
                            "filename": "deed_only.jpg",
                            "kind": "deed",
                            "quality_notes": ["clear"],
                            "fields": {
                                "owner_name": {"value": "B. Silva", "confidence": 0.92},
                                "acres": {"value": 1, "confidence": 0.90},
                                "district": {"value": "Kalutara", "confidence": 0.92},
                                "gn_division": {"value": "Dodangoda", "confidence": 0.90},
                            },
                        }
                    ],
                }
            )
        )

    blocked_early_errors: list[str] = []

    def _turn1_router(
        llm_req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        call_num: int,
    ) -> LlmResponse:
        prompt = _extract_user_prompt_text(llm_req)
        if "permit_photo.jpg" in prompt:
            # Attempt open_add_plot & search_eudr_rules BEFORE read_attachments on Turn 1!
            if not tool_res:
                return _fc_response(("open_add_plot", {}), ("search_eudr_rules", {"query": "deed"}))
            if any("read_attachments() FIRST" in str(r.get("error") or "") for _, r in tool_res):
                if not any(name == "read_attachments" for name, _ in tool_res):
                    for _, r in tool_res:
                        if r.get("error"):
                            blocked_early_errors.append(str(r["error"]))
                    return _fc_response(("read_attachments", {}))
            read_resp = next((r for name, r in tool_res if name == "read_attachments"), None)
            if read_resp and not any(name == "fill_add_plot_form" for name, _ in tool_res):
                assert read_resp["intake_mode"] == "single_plot"
                assert read_resp["legality_tier"] == 1
                assert read_resp["valid_permit_code"] == "2021/1/RP/04/S/KL/0155"
                mf = read_resp["merged_fields"]
                return _fc_response(
                    (
                        "fill_add_plot_form",
                        {
                            "owner_name": mf["owner_name"]["value"],
                            "acres": mf["acres"]["value"],
                            "roods": mf["roods"]["value"],
                            "perches": mf["perches"]["value"],
                            "district": mf["district"]["value"],
                            "gn_division": mf["gn_division"]["value"],
                            "permit_code": mf["permit_number"]["value"],
                            "legality_tier": read_resp["legality_tier"],
                            "low_confidence_fields": read_resp["low_confidence_fields"],
                        },
                    ),
                    ("center_map_on_village", {"village_name": "Dodangoda", "district": "Kalutara"}),
                )
            return _text_response(
                "Read both deed and permit photos, inferred Tier 1, and populated the Add Plot drawer."
            )
        # Safety net test: LLM ignores read_attachments on deed_only.jpg and returns text directly
        return _text_response("Hello, please type your plot details.")

    fake_sync = py_types.SimpleNamespace(models=py_types.SimpleNamespace(generate_content=_sync_deed_and_permit))
    settings = _make_settings()
    gw = AIGateway(settings, repo, genai_client=fake_sync)
    app = _build_test_app(repo=repo, ai_gateway=gw, settings=settings)

    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_turn1_router)
        res = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            data={
                "message": "fill in en and verify",
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": json.dumps({"batch_id": bid}),
            },
            files=[
                ("files", ("deed_photo.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")),
                ("files", ("permit_photo.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")),
            ],
        )
        assert res.status_code == 200
        body = res.json()
        assert len(blocked_early_errors) >= 1
        assert "read_attachments" in body["tools_called"]
        assert "fill_add_plot_form" in body["tools_called"]
        assert "draft_plots_from_list" not in body["tools_called"]
        assert body["attachment_readings"] is not None
        assert len(body["attachment_readings"]["files"]) == 2
        assert body["attachment_readings"]["legality_tier"] == 1
        fill_action = next(a for a in body["ui_actions"] if a["type"] == "FILL_ADD_PLOT_FORM")
        assert fill_action["payload"]["open_drawer"] is True
        assert fill_action["payload"]["fields"]["legality_tier"] == 1
        assert fill_action["payload"]["fields"]["permit_code"] == "2021/1/RP/04/S/KL/0155"
        assert fill_action["payload"]["fields"]["district"] == "Kalutara"
        assert fill_action["payload"]["fields"]["gn_division"] == "Dodangoda"
        assert "roods" in fill_action["payload"]["low_confidence_fields"]
        assert contains_unmasked_pii(json.dumps(body)) is False

        # Sub-case B: safety net fires if LLM skips read_attachments() -> deed only infers Tier 2
        res_deed_only = client.post(
            "/api/v1/atlas/assist",
            headers=headers_a,
            data={
                "message": "fill in and verify",
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": json.dumps({"batch_id": bid}),
            },
            files=[("files", ("deed_only.jpg", b"\xff\xd8\xff\xd9", "image/jpeg"))],
        )
        assert res_deed_only.status_code == 200
        b2 = res_deed_only.json()
        assert "read_attachments" in b2["tools_called"]
        assert "fill_add_plot_form" in b2["tools_called"]
        fill2 = next(a for a in b2["ui_actions"] if a["type"] == "FILL_ADD_PLOT_FORM")
        assert fill2["payload"]["fields"]["legality_tier"] == 2
        assert "permit_code" not in fill2["payload"]["fields"]


def test_issue67_watch_add_plot_drawer_state_and_form_sync() -> None:
    import inspect

    from app.services.atlas_agent import _AtlasRunContext
    from app.services.atlas_tools import build_request_tools

    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    captured_prompts: list[str] = []

    def _state_router(
        llm_req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        captured_prompts.append(_extract_user_prompt_text(llm_req))
        if not tool_res:
            return _fc_response(("get_add_plot_state", {}))
        if len(tool_res) == 1:
            assert tool_res[0][1]["add_plot_open"] is True
            assert tool_res[0][1]["owner_name"] == "Nimal Perera"
            assert tool_res[0][1]["stage"] == "location"
            return _fc_response(
                (
                    "fill_add_plot_form",
                    {
                        "acres": 1,
                        "roods": 2,
                        "perches": 20,
                        "district": "Kalutara",
                        "gn_division": "Dodangoda",
                        "permit_code": "2022/1/RP/04/S/KL/0042",
                        "low_confidence_fields": ["perches"],
                    },
                )
            )
        return _text_response("Updated the open Add Plot drawer with 1A 2R 20P (0.66 ha) and Tier 1.")

    app = _build_test_app(repo=repo, settings=_make_settings())
    with TestClient(app) as client:
        svc = app.state.atlas_agent
        ctx = _AtlasRunContext(
            message="check form",
            active_tab="watch",
            language="en",
            detected_dialect="en",
            screen_context={"batch_id": bid},
            tenant_uid="tenant_a",
            history=[],
            action_results=[],
        )
        tool_map = {fn.__name__: fn for fn in build_request_tools(svc, ctx)}
        fill_params = set(inspect.signature(tool_map["fill_add_plot_form"]).parameters.keys())
        assert "lat" not in fill_params
        assert "lon" not in fill_params

        svc._adk_llm = _ScriptedAdkLlm(_state_router)
        res = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "update the open plot form with 1A 2R 20P Dodangoda Kalutara",
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": {
                    "batch_id": bid,
                    "add_plot_open": True,
                    "add_plot_way": "pin",
                    "add_plot_form": {"owner_name": "Nimal Perera"},
                },
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert "Live Add-Plot drawer state:" in captured_prompts[0]
        assert "Nimal Perera" in captured_prompts[0]
        fill_action = next(a for a in body["ui_actions"] if a["type"] == "FILL_ADD_PLOT_FORM")
        assert fill_action["payload"]["open_drawer"] is True
        assert fill_action["payload"]["fields"]["deed_arp"] == "1A 2R 20P"
        assert fill_action["payload"]["fields"]["declared_area_ha"] == 0.66
        assert fill_action["payload"]["fields"]["legality_tier"] == 1
        assert fill_action["payload"]["low_confidence_fields"] == ["perches"]


def test_issue67_strict_rdd_permit_validation_rejects_placeholders_and_preserves_tier() -> None:
    import asyncio
    import types as py_types

    from app.domain.atlas_policy import sanitize_ui_actions

    # 1. Policy sanitizer strips placeholder permit strings
    sanitized = sanitize_ui_actions(
        [
            {
                "type": "FILL_ADD_PLOT_FORM",
                "payload": {
                    "open_drawer": True,
                    "fields": {
                        "owner_name": "K. Perera",
                        "permit_code": "Title deed",
                        "permit_number": "Not provided",
                        "lat": 6.58,
                    },
                },
            }
        ]
    )
    fields = sanitized[0]["payload"]["fields"]
    assert "permit_code" not in fields
    assert "permit_number" not in fields
    assert "lat" not in fields
    assert fields["owner_name"] == "K. Perera"

    # 2. Multimodal gateway strips placeholder permit strings & appends quality note
    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    fake_sync = py_types.SimpleNamespace(
        models=py_types.SimpleNamespace(
            generate_content=lambda **_kw: py_types.SimpleNamespace(
                text=json.dumps(
                    {
                        "detected_language": "en",
                        "files": [
                            {
                                "filename": "deed.jpg",
                                "kind": "deed",
                                "fields": {
                                    "acres": {"value": 1, "confidence": 0.9},
                                    "permit_number": {"value": "Title deed", "confidence": 0.9},
                                },
                            }
                        ],
                    }
                )
            )
        )
    )
    settings = _make_settings()
    gw = AIGateway(settings, repo, genai_client=fake_sync)
    mm_res = asyncio.run(
        gw.read_multimodal_attachments(
            [{"index": 0, "filename": "deed.jpg", "content_type": "image/jpeg", "data_bytes": b"\xff\xd8\xff\xd9"}],
            active_tab="watch",
        )
    )
    assert mm_res.merged_fields["permit_number"].value is None
    assert mm_res.legality_tier == 2
    assert any("7-part" in note for note in mm_res.quality_notes)

    # 3. add_plot rejects placeholder permit & blocks silent save when user says they already shared a permit
    def _permit_router(
        llm_req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        msg = _extract_user_prompt_text(llm_req).lower()
        if "title deed" in msg:
            if not tool_res:
                return _fc_response(
                    (
                        "add_plot",
                        {
                            "owner": "K. Perera",
                            "area_ha": 1.2,
                            "tier": 2,
                            "permit": "Title deed",
                        },
                    )
                )
            assert tool_res[0][1]["blocked"] is True
            assert tool_res[0][1]["reason"] == "invalid_permit_code"
            return _text_response("Permit code rejected. Please share a valid 7-part RDD permit code.")
        if not tool_res:
            return _fc_response(
                (
                    "add_plot",
                    {
                        "owner": "K. Perera",
                        "area_ha": 1.2,
                        "tier": 2,
                    },
                )
            )
        assert tool_res[0][1]["blocked"] is True
        assert tool_res[0][1]["reason"] == "missing_permit_code"
        return _text_response(
            "Please re-attach the RDD permit photo or type the 7-part code so we keep Tier 1 accurate."
        )

    app = _build_test_app(repo=repo, ai_gateway=gw, settings=settings)
    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_permit_router)

        r_bad = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "add plot with permit Title deed",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid, "geometry": KALUTARA_POINT},
            },
        )
        assert r_bad.status_code == 200
        assert r_bad.json()["confirmation_card"] is None

        r_claimed = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "I already shared the permit earlier, save it now",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid, "geometry": KALUTARA_POINT},
            },
        )
        assert r_claimed.status_code == 200
        assert r_claimed.json()["confirmation_card"] is None
        assert "7-part" in r_claimed.json()["reply_text"]


def test_issue67_pre_save_gps_vs_deed_district_mismatch_blocks_confirmation_card() -> None:
    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    dual_gis = _make_dual_district_gis_index()
    gampaha_point = {"type": "Point", "coordinates": [79.98, 6.96]}

    def _mismatch_router(
        llm_req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        prompt = _extract_user_prompt_text(llm_req).lower()
        if "center on deed village" in prompt:
            if not tool_res:
                return _fc_response(("center_map_on_village", {"village_name": "Dodangoda", "district": "Kalutara"}))
            return _text_response("Centered the map on Dodangoda, Kalutara without placing a plot pin.")
        if not tool_res:
            return _fc_response(
                (
                    "add_plot",
                    {
                        "owner": "K. Perera",
                        "area_ha": 1.2,
                        "tier": 1,
                        "permit": "2022/1/RP/04/S/KL/0042",
                        "district": "Kalutara",
                        "gn_division": "Dodangoda",
                    },
                )
            )
        if tool_res[0][1].get("blocked"):
            return _text_response(tool_res[0][1]["message"])
        return _text_response("GPS matches Kalutara. Please confirm adding this plot.")

    app = _build_test_app(repo=repo, gis_index=dual_gis, settings=_make_settings())
    with TestClient(app) as client:
        app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_mismatch_router)

        # 1. Conflicting GPS (Gampaha) vs deed (Dodangoda, Kalutara) -> blocks confirmation card
        r_mismatch = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "save this plot",
                "active_tab": "watch",
                "screen_context_json": {
                    "batch_id": bid,
                    "add_plot_open": True,
                    "geometry": gampaha_point,
                    "add_plot_form": {
                        "owner_name": "K. Perera",
                        "district": "Kalutara",
                        "gn_division": "Dodangoda",
                    },
                },
            },
        )
        assert r_mismatch.status_code == 200
        bm = r_mismatch.json()
        assert bm["confirmation_card"] is None
        assert "Kalutara" in bm["reply_text"]
        assert "Gampaha" in bm["reply_text"]
        assert any(
            a["type"] == "FILL_ADD_PLOT_FORM" and a["payload"].get("location_mismatch_warning")
            for a in bm["ui_actions"]
        )

        # 2. Village centering moves map without inventing GPS
        r_center = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "center on deed village",
                "active_tab": "watch",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert r_center.status_code == 200
        center_act = next(a for a in r_center.json()["ui_actions"] if a["type"] == "CENTER_MAP")
        assert center_act["payload"]["gn_division"] == "Dodangoda"
        assert center_act["payload"]["is_exact_plot_gps"] is False

        # 3. Matching GPS (Kalutara) queues confirmation card cleanly
        r_ok = client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "save this plot",
                "active_tab": "watch",
                "screen_context_json": {
                    "batch_id": bid,
                    "add_plot_open": True,
                    "geometry": KALUTARA_POINT,
                    "add_plot_form": {
                        "owner_name": "K. Perera",
                        "district": "Kalutara",
                        "gn_division": "Dodangoda",
                    },
                },
            },
        )
        assert r_ok.status_code == 200
        bok = r_ok.json()
        assert bok["confirmation_card"] is not None
        assert bok["confirmation_card"]["action_type"] == "add_plot"


def test_issue67_watch_capture_current_location_never_falls_back_to_welcome() -> None:
    repo = InMemoryFirestoreRepository()
    bid = _seed_watch_workspace(repo)
    dual_gis = _make_dual_district_gis_index()

    # 1. Deterministic fallback mode: "capture current location" queues CAPTURE_GPS, never welcome message
    det_settings = _make_settings(atlas_mode="legacy")
    det_app = _build_test_app(repo=repo, gis_index=dual_gis, settings=det_settings)
    with TestClient(det_app) as det_client:
        r_det = det_client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "capture current location",
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": {
                    "batch_id": bid,
                    "add_plot_open": True,
                    "add_plot_form": {"district": "Kalutara", "gn_division": "Dodangoda"},
                },
            },
        )
        assert r_det.status_code == 200
        b_det = r_det.json()
        assert any(a["type"] == "CAPTURE_GPS" for a in b_det["pending_client_actions"])
        assert "is ready to help with Supply & Forest Watch" not in b_det["reply_text"]
        assert "GPS" in b_det["reply_text"]

        # Continuation action_results returning Gampaha GPS reports mismatch clearly
        act_id = b_det["pending_client_actions"][0]["action_id"]
        r_rt = det_client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": None,
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": {
                    "batch_id": bid,
                    "add_plot_open": True,
                    "add_plot_form": {"district": "Kalutara", "gn_division": "Dodangoda"},
                },
                "action_results": [
                    {
                        "action_id": act_id,
                        "type": "CAPTURE_GPS",
                        "ok": True,
                        "data": {"lat": 6.96, "lon": 79.98, "accuracy_m": 15},
                    }
                ],
            },
        )
        assert r_rt.status_code == 200
        b_rt = r_rt.json()
        assert "Kalutara" in b_rt["reply_text"]
        assert "Gampaha" in b_rt["reply_text"]
        assert "is ready to help with Supply & Forest Watch" not in b_rt["reply_text"]
        assert any(
            a["type"] == "FILL_ADD_PLOT_FORM" and a["payload"].get("location_mismatch_warning")
            for a in b_rt["ui_actions"]
        )

    # 2. Agent mode: "capture current location" invokes use_device_location -> CAPTURE_GPS
    def _gps_router(
        _req: LlmRequest,
        tool_res: list[tuple[str, dict[str, Any]]],
        _call_idx: int,
    ) -> LlmResponse:
        if not tool_res:
            return _fc_response(("use_device_location", {"accuracy_needed_m": 20}))
        return _text_response("Capturing your device GPS location now.")

    agent_app = _build_test_app(repo=repo, gis_index=dual_gis, settings=_make_settings())
    with TestClient(agent_app) as agent_client:
        agent_app.state.atlas_agent._adk_llm = _ScriptedAdkLlm(_gps_router)
        r_ag = agent_client.post(
            "/api/v1/atlas/assist",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
            json={
                "message": "capture current location",
                "active_tab": "watch",
                "language": "en",
                "screen_context_json": {"batch_id": bid},
            },
        )
        assert r_ag.status_code == 200
        b_ag = r_ag.json()
        assert "use_device_location" in b_ag["tools_called"]
        assert any(a["type"] == "CAPTURE_GPS" for a in b_ag["pending_client_actions"])
