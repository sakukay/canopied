"""Tests for deterministic trilingual Form RC123 checklists and Fix Cards (F-06, F-18)."""

from __future__ import annotations

from pathlib import Path

from app.domain.pii import contains_unmasked_pii
from app.domain.remediation import build_fix_card, build_rc123_checklist
from app.domain.rule_pack import load_rule_pack
from app.domain.verdict import VerdictInput, VerdictResult, evaluate_deterministic_verdict

RULE_PACK = load_rule_pack(Path(__file__).resolve().parents[1] / "rule_packs" / "EUDR_SL_RUBBER_2026.json")


def test_rc123_trilingual_generation_and_pii_masking() -> None:
    for lang, expected_marker in (
        ("en", "Form RC123"),
        ("si", "RC123 පෝරමය"),
        ("ta", "படிவம் RC123"),
    ):
        checklist = build_rc123_checklist(
            language=lang,  # type: ignore[arg-type]
            owner_name="K. Perera NIC 851234567V Tel 0771234567",
            district="Kalutara",
            ds_division="Agalawatta",
            gn_division="Ihala Kudaligama",
            area_ha=0.657614,
            area_arp="1A 2R 20P",
            app_name="RubberGuard",
        )
        assert checklist.form_code == "RC123"
        assert checklist.language == lang
        assert len(checklist.checklist_items) == 5
        assert expected_marker in checklist.title
        assert "RubberGuard" in checklist.printable_summary
        assert "\u2013" not in checklist.printable_summary
        assert "\u2014" not in checklist.printable_summary
        assert not contains_unmasked_pii(checklist.printable_summary)
        assert not contains_unmasked_pii(checklist.whatsapp_text)
        assert "85*****67V" in str(checklist.prefilled_fields["owner_name"])
        assert "07******67" in str(checklist.prefilled_fields["owner_name"])


def test_fix_cards_cover_all_verdict_cases_and_guard_rules() -> None:
    verdict_cases = [
        evaluate_deterministic_verdict(VerdictInput(wdpa_overlap=True), RULE_PACK),
        evaluate_deterministic_verdict(VerdictInput(jrc_2020_forest=True, post_2020_loss_ha=0.4), RULE_PACK),
        evaluate_deterministic_verdict(VerdictInput(post_2020_loss_ha=0.2), RULE_PACK),
        evaluate_deterministic_verdict(
            VerdictInput(
                post_2020_loss_ha=0.2,
                permit_valid=True,
                permit_type="RP",
                permit_year=2022,
                permit_matches_loss_window=True,
                loss_year=2023,
                legality_tier=1,
            ),
            RULE_PACK,
        ),
        evaluate_deterministic_verdict(
            VerdictInput(jrc_2020_forest=True, permit_valid=True, permit_type="NP", permit_year=2022),
            RULE_PACK,
        ),
        evaluate_deterministic_verdict(
            VerdictInput(jrc_2020_forest=False, permit_valid=True, permit_type="NP", permit_year=2022),
            RULE_PACK,
        ),
        evaluate_deterministic_verdict(
            VerdictInput(jrc_2020_forest=False, permit_valid=True, permit_type="RP", permit_year=2019),
            RULE_PACK,
        ),
        evaluate_deterministic_verdict(VerdictInput(legality_tier=3), RULE_PACK),
        evaluate_deterministic_verdict(VerdictInput(geometry_valid=False), RULE_PACK),
        evaluate_deterministic_verdict(VerdictInput(in_sri_lanka=False), RULE_PACK),
        evaluate_deterministic_verdict(VerdictInput(area_diff_pct=42.0), RULE_PACK),
        VerdictResult(
            verdict="AMBER",
            rule_id="SATELLITE_UNVERIFIED_REVIEW",
            ui_label="Needs a quick review: verification incomplete",
            reasons=("Satellite check degraded.",),
            rule_pack_id="EUDR_SL_RUBBER_2026",
        ),
    ]

    for vr in verdict_cases:
        for lang in ("en", "si", "ta"):
            card = build_fix_card(
                verdict_result=vr,
                language=lang,  # type: ignore[arg-type]
                legality_tier=3 if vr.rule_id == "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW" else 1,
                nearest_reserve_name="Sinharaja Forest Reserve",
                area_diff_pct=21.5,
                app_name="RubberGuard",
            )
            assert card.verdict == vr.verdict
            assert card.rule_id == vr.rule_id
            assert len(card.steps) >= 3
            assert card.headline
            assert card.summary
            assert "\u2013" not in card.whatsapp_text
            assert "\u2014" not in card.whatsapp_text
            if lang == "en":
                assert card.watermark_notice == "Pre-check only. Your buyer completes the EU export check."
                if vr.rule_id == "SATELLITE_UNVERIFIED_REVIEW":
                    assert "15%" not in card.summary
                    assert "temporarily unavailable" in card.summary.lower()
