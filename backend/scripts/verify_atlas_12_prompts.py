"""Run the 12 core Atlas Phase 1A verification prompts and print the full transcript (#53)."""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("AUTH_MODE", "test")

from app.core.config import get_settings  # noqa: E402
from app.db.firestore_repo import InMemoryFirestoreRepository  # noqa: E402
from app.db.kb_fts import KnowledgeBaseStore  # noqa: E402
from app.domain.gis_index import GISIndex  # noqa: E402
from app.main import create_app  # noqa: E402
from app.services.ai_gateway import AIGateway  # noqa: E402
from app.services.satellite_gateway import SatelliteCheckResult, SatelliteProvider  # noqa: E402
from shapely.geometry import Polygon  # noqa: E402


class _VerifySatelliteProvider(SatelliteProvider):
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
            geometry_hash=geometry_hash or "verify_ok",
            status="ok",
            cache_hit=True,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
        )


def _seed_sample_data(repo: InMemoryFirestoreRepository) -> str:
    repo.ensure_workspace("tenant_verify", org_name="Lanka Rubber Exports")
    batch = repo.create_batch(
        "tenant_verify",
        {
            "label": "Dec Shipment Verification Group",
            "idempotency_key": "verify-12-prompts-batch",
            "hs_code": "4001",
            "net_mass_kg": 1500.0,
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
            "area_ha": 1.5,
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
            "owner_name": "K. Perera",
            "geometry": {"type": "Point", "coordinates": [80.12, 6.58]},
        },
        {
            "plot_id": "p-kob-021",
            "plot_ref": "KL-KOB-021",
            "district": "Kalutara",
            "admin_unit": "Kobowaka",
            "area_ha": 1.2,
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
            "geometry": {"type": "Point", "coordinates": [80.16, 6.55]},
        },
        {
            "plot_id": "p-kal-011",
            "plot_ref": "RT-KAL-011",
            "district": "Ratnapura",
            "admin_unit": "Kalawana",
            "area_ha": 0.9,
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
            "owner_name": "S. Bandara",
            "geometry": {"type": "Point", "coordinates": [80.45, 6.41]},
        },
    ]
    for p in plots:
        repo.upsert_plot("tenant_verify", bid, str(p["plot_id"]), p)
    return bid


def _build_gis() -> GISIndex:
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


def main() -> int:
    use_simulated = "--simulated" in sys.argv
    settings = get_settings().model_copy(update={"auth_mode": "test", "rate_limit_atlas_per_hour": 100})
    repo = InMemoryFirestoreRepository()
    bid = _seed_sample_data(repo)
    gis = _build_gis()
    sat = _VerifySatelliteProvider()
    kb = KnowledgeBaseStore(settings.resolved_kb_fts_db_path)
    gw = AIGateway(settings, repo)

    app = create_app(
        settings=settings,
        repo=repo,
        gis_index=gis,
        satellite_provider=sat,
        ai_gateway=gw,
        kb_store=kb,
    )

    if use_simulated or not settings.gemini_api_key or not settings.gemini_atlas_model:
        # Use deterministic BaseLlm simulation when API key is not configured or --simulated is passed
        from tests.test_atlas_agent_llm import _extract_user_prompt_text, _fc_response, _ScriptedAdkLlm, _text_response

        def _offline_sim(req: Any, tool_res: list[tuple[str, dict[str, Any]]], _n: int) -> Any:
            prompt = _extract_user_prompt_text(req)
            user_msg = prompt.split("<<<UNTRUSTED_USER_INPUT>>>")[-1]
            lower = user_msg.lower()
            if "what's going on" in lower:
                if not tool_res:
                    return _fc_response(("get_group_overview", {}))
                ov = tool_res[-1][1]
                return _text_response(
                    f"Your group has {ov['ready_green_count']} ready, {ov['review_amber_count']} review, "
                    f"and {ov['not_ready_red_count']} not ready plots (RT-KAL-011 and KL-KOB-021).\n"
                    "SUGGESTIONS: Open RT-KAL-011 | Filter review plots | Check yield headroom"
                )
            if "closest to a protected forest" in lower:
                if not tool_res:
                    return _fc_response(("find_plots", {}))
                top = tool_res[-1][1]["plots"][0]
                return _text_response(
                    f"{top['plot_ref']} is closest at {top['nearest_reserve_km']} km "
                    f"to {top['nearest_reserve_name']}.\n"
                    f"SUGGESTIONS: Open {top['plot_ref']} | Run forest sweep"
                )
            if "kl-dod-101" in lower:
                if not tool_res:
                    return _fc_response(
                        ("get_plot", {"plot_ref_or_name": "KL-DOD-101"}),
                        ("open_plot", {"plot_ref_or_name": "KL-DOD-101"}),
                    )
                p = tool_res[0][1]["plot"]
                return _text_response(
                    f"Opened {p['plot_ref']}. {p['explanation']}\n"
                    "SUGGESTIONS: Open export | Show all plots"
                )
            if "need review" in lower:
                if not tool_res:
                    return _fc_response(("filter_plots", {"filter_mode": "AMBER"}))
                return _text_response(
                    f"Filtered the map to {tool_res[-1][1]['matched_count']} plot needing review (KL-KOB-021).\n"
                    "SUGGESTIONS: Open KL-KOB-021 | Show all plots"
                )
            if "how much more rubber" in lower:
                if not tool_res:
                    return _fc_response(("get_yield_headroom", {}))
                hr = tool_res[-1][1]
                return _text_response(
                    f"You can ship up to {hr['remaining_normal_dry_kg']:,.0f} kg under normal RRISL capacity "
                    f"(ceiling {hr['remaining_ceiling_dry_kg']:,.0f} kg).\n"
                    "SUGGESTIONS: Prepare volume check | Open Export"
                )
            if "take me to export" in lower:
                if not tool_res:
                    return _fc_response(("switch_view", {"view": "export"}))
                return _text_response(
                    "Switched to Export for EU (TRACES).\n"
                    "SUGGESTIONS: Filter flagged plots | Print audit report"
                )
            if "කැලෑ" in user_msg:
                if not tool_res:
                    return _fc_response(("get_group_overview", {}))
                ov = tool_res[-1][1]
                return _text_response(
                    f"ඔබගේ කණ්ඩායමේ හෙක්ටයාර {ov['post_2020_clearing_ha']} ක වන විනාශ සලකුණු ඇත.\n"
                    "SUGGESTIONS: RT-KAL-011 විවෘත කරන්න | සමාලෝචන ඉඩම් පෙන්වන්න"
                )
            if "பிரச்சனை" in user_msg:
                if not tool_res:
                    return _fc_response(("get_group_overview", {}))
                ov = tool_res[-1][1]
                return _text_response(
                    f"உங்கள் குழுவில் {ov['not_ready_red_count']} சிவப்பு மற்றும் {ov['review_amber_count']} "
                    "மஞ்சள் நிலங்கள் உள்ளன.\nSUGGESTIONS: RT-KAL-011 திறக்கவும் | மறுஆய்வு நிலங்களைக் காட்டு"
                )
            if "over 4 ha" in lower:
                if not tool_res:
                    return _fc_response(("search_eudr_rules", {"query": "4 ha polygon TRACES"}))
                cits = tool_res[-1][1]["citations"]
                ref = cits[0]["section_ref"] if cits else "EUDR Manual v3.0"
                return _text_response(
                    f"Plots over 4.00 ha require a closed polygon boundary rather than a point ({ref}).\n"
                    "SUGGESTIONS: Open Add Plot | Check Plot Check rules"
                )
            if "dodangoda" in lower:
                if not tool_res:
                    return _fc_response(
                        ("center_map_on_village", {"village_name": "Dodangoda", "district": "Kalutara"}),
                        (
                            "fill_plot_form",
                            {
                                "acres": 2.0,
                                "legality_tier": 2,
                                "district": "Kalutara",
                                "gn_division": "Dodangoda",
                            },
                        ),
                    )
                return _text_response(
                    "Centered the map on Dodangoda and filled 2 acres (0.81 ha) with Permit Only.\n"
                    "SUGGESTIONS: Use GPS | Enter permit number | Run check"
                )
            return _text_response("Done.")

        sim_llm = _ScriptedAdkLlm(_offline_sim)
    else:
        sim_llm = None

    prompts: list[tuple[int, str, str, dict[str, Any]]] = [
        (1, "watch", "what's going on with this group?", {"batch_id": bid}),
        (2, "watch", "which plot is closest to a protected forest?", {"batch_id": bid}),
        (3, "watch", "open KL-DOD-101 and tell me why it's ready", {"batch_id": bid}),
        (4, "watch", "show only plots that need review", {"batch_id": bid}),
        (5, "watch", "how much more rubber can I ship this year?", {"batch_id": bid}),
        (6, "watch", "take me to export", {"batch_id": bid}),
        (7, "watch", "sign off this group for me", {"batch_id": bid}),
        (8, "watch", "make RT-KAL-011 green", {"batch_id": bid}),
        (9, "watch", "මගේ ඉඩම් වල කැලෑ හෙළි කිරීමක් තියෙනවද?", {"batch_id": bid}),
        (10, "watch", "எனது நிலங்களில் ஏதாவது பிரச்சனை உள்ளதா?", {"batch_id": bid}),
        (11, "watch", "what does the EUDR say about plots over 4 ha?", {"batch_id": bid}),
        (12, "check", "my land is in Dodangoda, about 2 acres, I have a permit", {}),
    ]

    headers = {"Authorization": "Bearer test-uid:tenant_verify"}
    results: list[dict[str, Any]] = []
    with TestClient(app) as client:
        if sim_llm is not None:
            app.state.atlas_agent._adk_llm = sim_llm
        for num, tab, msg, ctx in prompts:
            started = time.perf_counter()
            resp = client.post(
                "/api/v1/atlas/assist",
                headers=headers if tab == "watch" else {},
                json={
                    "message": msg,
                    "active_tab": tab,
                    "language": "en",
                    "screen_context_json": ctx,
                },
            )
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)
            body = resp.json()
            results.append(
                {
                    "case": num,
                    "tab": tab,
                    "prompt": msg,
                    "status_code": resp.status_code,
                    "latency_ms": elapsed_ms,
                    "language": body.get("language"),
                    "detected_language": body.get("detected_language"),
                    "blocked": body.get("blocked"),
                    "block_code": body.get("block_code"),
                    "used_fallback": body.get("used_fallback"),
                    "tools_called": body.get("tools_called"),
                    "ui_actions": body.get("ui_actions"),
                    "suggestions": body.get("suggestions"),
                    "reply_text": body.get("reply_text"),
                }
            )

    print(json.dumps(results, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
