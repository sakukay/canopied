"""Unit tests for all 8 cases of the deterministic Verdict Decision Table (F-11)."""

from __future__ import annotations

from pathlib import Path

import pytest
from app.domain.rule_pack import load_rule_pack
from app.domain.verdict import VerdictInput, attach_explanation, evaluate_deterministic_verdict
from pydantic import ValidationError

RULE_PACK_PATH = Path(__file__).resolve().parents[1] / "rule_packs" / "EUDR_SL_RUBBER_2026.json"
RULE_PACK = load_rule_pack(RULE_PACK_PATH)


def test_case_1_wdpa_overlap_always_red() -> None:
    res = evaluate_deterministic_verdict(
        VerdictInput(
            wdpa_overlap=True,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
            permit_type="NP",
            permit_year=2015,
            permit_valid=True,
            legality_tier=1,
        ),
        RULE_PACK,
    )
    assert res.verdict == "RED"
    assert res.rule_id == "CASE_1_WDPA_OVERLAP"
    assert res.ui_label == "Not ready yet: inside protected forest"


def test_case_2_2020_forest_cleared_always_red_even_with_rp() -> None:
    res = evaluate_deterministic_verdict(
        VerdictInput(
            wdpa_overlap=False,
            jrc_2020_forest=True,
            post_2020_loss_ha=0.45,
            permit_type="RP",
            permit_year=2022,
            permit_valid=True,
            permit_matches_loss_window=True,
            legality_tier=1,
        ),
        RULE_PACK,
    )
    assert res.verdict == "RED"
    assert res.rule_id == "CASE_2_2020_FOREST_CLEARED"
    assert res.ui_label == "Not ready yet: forest clearing after 2020"


def test_case_3_unverified_post_2020_loss_no_permit_red() -> None:
    res = evaluate_deterministic_verdict(
        VerdictInput(
            wdpa_overlap=False,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.25,
            permit_valid=False,
            legality_tier=3,
        ),
        RULE_PACK,
    )
    assert res.verdict == "RED"
    assert res.rule_id == "CASE_3_UNVERIFIED_POST_2020_LOSS"
    assert res.ui_label == "Not ready yet: permit needed for post-2020 clearing"


def test_case_4_rp_replanting_matching_loss_window_amber() -> None:
    res = evaluate_deterministic_verdict(
        VerdictInput(
            wdpa_overlap=False,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.35,
            permit_type="RP",
            permit_year=2022,
            permit_valid=True,
            permit_matches_loss_window=True,
            loss_year=2023,
            legality_tier=1,
        ),
        RULE_PACK,
    )
    assert res.verdict == "AMBER"
    assert res.rule_id == "CASE_4_RP_REPLANTING_REVIEW"
    assert res.ui_label == "Needs a quick review: replanting"


def test_case_5_post_2020_np_on_2020_forest_red() -> None:
    res = evaluate_deterministic_verdict(
        VerdictInput(
            wdpa_overlap=False,
            jrc_2020_forest=True,
            post_2020_loss_ha=0.0,
            permit_type="NP",
            permit_year=2022,
            permit_valid=True,
            legality_tier=1,
        ),
        RULE_PACK,
    )
    assert res.verdict == "RED"
    assert res.rule_id == "CASE_5_POST_2020_NP_ON_FOREST"
    assert res.ui_label == "Not ready yet: new planting on 2020 forest"


def test_case_6_post_2020_np_on_non_forest_green() -> None:
    res = evaluate_deterministic_verdict(
        VerdictInput(
            wdpa_overlap=False,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
            permit_type="NP",
            permit_year=2023,
            permit_valid=True,
            legality_tier=1,
            area_diff_pct=4.5,
        ),
        RULE_PACK,
    )
    assert res.verdict == "GREEN"
    assert res.rule_id == "CASE_6_POST_2020_NP_NON_FOREST"
    assert res.ui_label == "Forest-free. Ready to keep selling."


def test_case_7_pre_cutoff_clean_green_on_forest_or_non_forest() -> None:
    for jrc_forest in (False, True):
        res = evaluate_deterministic_verdict(
            VerdictInput(
                wdpa_overlap=False,
                jrc_2020_forest=jrc_forest,
                post_2020_loss_ha=0.0,
                permit_type="RP",
                permit_year=2018,
                permit_valid=True,
                legality_tier=2,
                area_diff_pct=10.0,
            ),
            RULE_PACK,
        )
        assert res.verdict == "GREEN"
        assert res.rule_id == "CASE_7_PRE_CUTOFF_CLEAN"
        assert res.ui_label == "Forest-free. Ready to keep selling."


def test_case_8_tier3_or_boundary_gap_15_to_30_amber() -> None:
    res_tier3 = evaluate_deterministic_verdict(
        VerdictInput(
            wdpa_overlap=False,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
            legality_tier=3,
        ),
        RULE_PACK,
    )
    assert res_tier3.verdict == "AMBER"
    assert res_tier3.rule_id == "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW"
    assert res_tier3.ui_label == "Needs a quick review: paperwork or boundary"

    res_gap = evaluate_deterministic_verdict(
        VerdictInput(
            wdpa_overlap=False,
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
            legality_tier=1,
            area_diff_pct=22.4,
        ),
        RULE_PACK,
    )
    assert res_gap.verdict == "AMBER"
    assert res_gap.rule_id == "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW"

    res_gap_on_forest = evaluate_deterministic_verdict(
        VerdictInput(
            wdpa_overlap=False,
            jrc_2020_forest=True,
            post_2020_loss_ha=0.0,
            legality_tier=1,
            area_diff_pct=22.4,
        ),
        RULE_PACK,
    )
    assert res_gap_on_forest.verdict == "AMBER"
    assert res_gap_on_forest.rule_id == "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW"


def test_geometry_and_boundary_hard_guards() -> None:
    bad_geom = evaluate_deterministic_verdict(
        VerdictInput(geometry_valid=False),
        RULE_PACK,
    )
    assert bad_geom.verdict == "RED"
    assert bad_geom.rule_id == "GEOMETRY_INVALID"

    outside = evaluate_deterministic_verdict(
        VerdictInput(in_sri_lanka=False),
        RULE_PACK,
    )
    assert outside.verdict == "RED"
    assert outside.rule_id == "OUTSIDE_SRI_LANKA"

    huge_gap = evaluate_deterministic_verdict(
        VerdictInput(area_diff_pct=35.0),
        RULE_PACK,
    )
    assert huge_gap.verdict == "RED"
    assert huge_gap.rule_id == "AREA_GAP_EXCEEDS_30_PCT"


def test_mocked_ai_explanation_cannot_soften_or_mutate_verdict() -> None:
    locked = evaluate_deterministic_verdict(
        VerdictInput(wdpa_overlap=True),
        RULE_PACK,
    )
    assert locked.verdict == "RED"

    with pytest.raises(ValidationError):
        locked.verdict = "GREEN"  # type: ignore[misc]

    # Simulated adversarial LLM payload attempting to downgrade RED -> GREEN
    mocked_llm_payload = {
        "verdict": "GREEN",
        "rule_id": "CASE_7_PRE_CUTOFF_CLEAN",
        "ui_label": "Forest-free. Ready to keep selling.",
        "explanation_text": "Plot lies inside Sinharaja protected forest boundary.",
        "photo_observation_note": "Mature rubber rows visible in user photo.",
    }
    explained = attach_explanation(locked, mocked_llm_payload)
    assert explained.verdict == "RED"
    assert explained.rule_id == "CASE_1_WDPA_OVERLAP"
    assert explained.ui_label == "Not ready yet: inside protected forest"
    assert explained.explanation_text == "Plot lies inside Sinharaja protected forest boundary."
    assert explained.photo_observation_note == "Mature rubber rows visible in user photo."
