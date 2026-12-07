"""Unit tests for RRISL yield/BOM/NAR (F-14) and NIC/phone PII redaction (F-17)."""

from __future__ import annotations

import logging
from pathlib import Path

import pytest
from app.domain.pii import (
    PIIRedactingLogFilter,
    contains_unmasked_pii,
    redact_pii,
    redact_pii_in_text,
)
from app.domain.rrisl import (
    check_nar_requirement,
    evaluate_rrisl_yield,
    resolve_bom_ratio,
)
from app.domain.rule_pack import load_rule_pack

RULE_PACK_PATH = Path(__file__).resolve().parents[1] / "rule_packs" / "EUDR_SL_RUBBER_2026.json"
RULE_PACK = load_rule_pack(RULE_PACK_PATH)


def test_rrisl_yield_zones_for_hs4001_and_hs4011_and_hs4013_and_hs4015() -> None:
    # HS 4001 (100% BOM), 2.0 ha, 2400 kg -> 1200 kg/ha/yr -> GREEN
    ratio_4001 = resolve_bom_ratio("4001", preset_key="4001_dry", rule_pack=RULE_PACK)
    assert ratio_4001 == 1.0
    green = evaluate_rrisl_yield(
        net_mass_kg=2400.0,
        commodity_content_ratio=ratio_4001,
        total_area_ha=2.0,
        hs_code="4001",
        rule_pack=RULE_PACK,
    )
    assert green.implied_dry_nr_kg == 2400.0
    assert green.annualized_yield_kg_ha_yr == 1200.0
    assert green.zone == "GREEN"
    assert green.export_blocked is False

    # HS 4011 pneumatic tire (20% BOM), 1.0 ha, 10000 kg -> 2000 kg dry NR -> AMBER (with NAR)
    ratio_4011 = resolve_bom_ratio("4011.10", preset_key="4011_pneumatic_tire", rule_pack=RULE_PACK)
    assert ratio_4011 == 0.20
    amber = evaluate_rrisl_yield(
        net_mass_kg=10000.0,
        commodity_content_ratio=ratio_4011,
        total_area_ha=1.0,
        hs_code="4011.10",
        supplementary_unit_value=1000,
        rule_pack=RULE_PACK,
    )
    assert amber.implied_dry_nr_kg == 2000.0
    assert amber.annualized_yield_kg_ha_yr == 2000.0
    assert amber.zone == "AMBER"
    assert amber.nar_check.valid is True
    assert amber.export_blocked is False

    # HS 4013 inner tube (25% BOM) missing NAR -> export blocked even when yield is GREEN
    ratio_4013 = resolve_bom_ratio("4013", preset_key="4013_inner_tube", rule_pack=RULE_PACK)
    assert ratio_4013 == 0.25
    missing_nar = evaluate_rrisl_yield(
        net_mass_kg=4000.0,
        commodity_content_ratio=ratio_4013,
        total_area_ha=2.0,
        hs_code="4013",
        supplementary_unit_value=None,
        rule_pack=RULE_PACK,
    )
    assert missing_nar.zone == "GREEN"
    assert missing_nar.nar_check.nar_required is True
    assert missing_nar.nar_check.valid is False
    assert missing_nar.export_blocked is True

    # HS 4015 glove (90% BOM), 1.0 ha, 3000 kg -> 2700 kg/ha/yr -> RED (>2500)
    ratio_4015 = resolve_bom_ratio("4015", preset_key="4015_unlined_glove", rule_pack=RULE_PACK)
    assert ratio_4015 == 0.90
    red = evaluate_rrisl_yield(
        net_mass_kg=3000.0,
        commodity_content_ratio=ratio_4015,
        total_area_ha=1.0,
        hs_code="4015",
        rule_pack=RULE_PACK,
    )
    assert red.implied_dry_nr_kg == 2700.0
    assert red.zone == "RED"
    assert red.export_blocked is True


def test_rrisl_partial_year_and_cumulative_annual_ledger_abuse() -> None:
    # 730 kg over 73 days (0.2 yr) on 1 ha -> 3650 kg/ha/yr -> RED
    short_window = evaluate_rrisl_yield(
        net_mass_kg=730.0,
        commodity_content_ratio=1.0,
        total_area_ha=1.0,
        harvest_days=73,
        hs_code="4001",
        rule_pack=RULE_PACK,
    )
    assert short_window.annualized_yield_kg_ha_yr == 3650.0
    assert short_window.zone == "RED"

    # Shipment 1 used 1400 kg on 1.0 ha; Shipment 2 adds 1200 kg -> 2600 kg cumulative -> RED
    second_shipment = evaluate_rrisl_yield(
        net_mass_kg=1200.0,
        commodity_content_ratio=1.0,
        total_area_ha=1.0,
        harvest_days=365,
        hs_code="4001",
        prior_approved_dry_kg=1400.0,
        rule_pack=RULE_PACK,
    )
    assert second_shipment.annualized_yield_kg_ha_yr == 1200.0
    assert second_shipment.cumulative_dry_nr_kg == 2600.0
    assert second_shipment.cumulative_yield_kg_ha_yr == 2600.0
    assert second_shipment.zone == "RED"
    assert second_shipment.export_blocked is True


def test_nar_check_helper() -> None:
    assert check_nar_requirement("4011", 500, rule_pack=RULE_PACK).valid is True
    assert check_nar_requirement("4011", 0, rule_pack=RULE_PACK).valid is False
    assert check_nar_requirement("4001", None, rule_pack=RULE_PACK).valid is True
    with pytest.raises(ValueError, match="Invalid HS code"):
        check_nar_requirement("40", None, rule_pack=RULE_PACK)


def test_pii_masking_nics_phones_dicts_and_log_filter() -> None:
    raw_text = (
        "Owner NICs 851234567V, 912345678x and 198512345678; "
        "phones 0771234589, 034-2223456, 011 2 123 456, +94 77 123 4589, +94 11 2 123 456."
    )
    masked = redact_pii_in_text(raw_text)
    assert "85*****67V" in masked
    assert "91*****78x" in masked
    assert "1985******78" in masked
    assert "07******89" in masked
    assert "03******56" in masked
    assert "01******56" in masked
    assert "+94*******89" in masked
    assert "+94*******56" in masked
    assert contains_unmasked_pii(raw_text) is True
    assert contains_unmasked_pii(masked) is False

    # Non-mutating recursive dict/list masking
    payload = {
        "owner_nic": "198512345678",
        "contacts": ["0771234589", "851234567V"],
        "nested": {"note": "Call +94771234589"},
    }
    clean = redact_pii(payload)
    assert clean["owner_nic"] == "1985******78"
    assert clean["contacts"] == ["07******89", "85*****67V"]
    assert clean["nested"]["note"] == "Call +94*******89"
    assert payload["owner_nic"] == "198512345678"

    # Logging filter verification
    record = logging.LogRecord(
        name="test.pii",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="Deed owner %s phone %s",
        args=("198512345678", "0771234589"),
        exc_info=None,
    )
    flt = PIIRedactingLogFilter()
    assert flt.filter(record) is True
    formatted = record.getMessage()
    assert "198512345678" not in formatted
    assert "0771234589" not in formatted
    assert "1985******78" in formatted
    assert "07******89" in formatted
