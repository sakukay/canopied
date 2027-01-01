"""Unit tests for A-R-P math (F-04) and ethical RDD permit decoder + 4-way checks (F-05)."""

from __future__ import annotations

from pathlib import Path

import pytest
from app.domain.arp import (
    compare_deed_vs_gps_area,
    convert_arp_to_ha,
    convert_ha_to_arp,
    parse_arp_string,
)
from app.domain.permit import (
    check_four_way_consistency,
    check_gps_vs_deed_location_guard,
    decode_rdd_permit,
    is_valid_rdd_permit_code,
    validate_and_normalize_permit_code,
)
from app.domain.rule_pack import load_rule_pack

RULE_PACK_PATH = Path(__file__).resolve().parents[1] / "rule_packs" / "EUDR_SL_RUBBER_2026.json"
RULE_PACK = load_rule_pack(RULE_PACK_PATH)


def test_convert_arp_to_ha_exact_six_decimals() -> None:
    # 1A 2R 20P -> 0.40468564224 + 2*0.10117141056 + 20*0.002529285264 = 0.65761416864 -> 0.657614
    assert convert_arp_to_ha(1, 2, 20, rule_pack=RULE_PACK) == 0.657614
    assert convert_arp_to_ha(0, 0, 40, rule_pack=RULE_PACK) == convert_arp_to_ha(0, 1, 0, rule_pack=RULE_PACK)
    assert convert_arp_to_ha(0, 4, 0, rule_pack=RULE_PACK) == convert_arp_to_ha(1, 0, 0, rule_pack=RULE_PACK)


def test_convert_arp_rejects_negative_and_parses_strings() -> None:
    with pytest.raises(ValueError, match="non-negative"):
        convert_arp_to_ha(-1, 0, 0)

    assert parse_arp_string("1A 2R 20P") == (1.0, 2.0, 20.0)
    assert parse_arp_string("2a-1r-15.5p") == (2.0, 1.0, 15.5)

    with pytest.raises(ValueError):
        parse_arp_string("no arp here")


def test_convert_ha_to_arp_round_trip() -> None:
    arp = convert_ha_to_arp(0.657614, rule_pack=RULE_PACK)
    assert arp["acres"] == 1
    assert arp["roods"] == 2
    assert arp["perches"] == 20.0
    assert arp["formatted"] == "1A 2R 20P"


def test_compare_deed_vs_gps_area_thresholds() -> None:
    green_exact = compare_deed_vs_gps_area(1.0, 1.15, rule_pack=RULE_PACK)
    assert green_exact.status == "GREEN"
    assert green_exact.diff_pct == 15.0

    amber_low = compare_deed_vs_gps_area(1.0, 1.1501, rule_pack=RULE_PACK)
    assert amber_low.status == "AMBER"

    amber_high = compare_deed_vs_gps_area(1.0, 1.30, rule_pack=RULE_PACK)
    assert amber_high.status == "AMBER"
    assert amber_high.diff_pct == 30.0

    red = compare_deed_vs_gps_area(1.0, 1.3001, rule_pack=RULE_PACK)
    assert red.status == "RED"


def test_decode_rdd_permit_valid_and_invalid() -> None:
    rp = decode_rdd_permit("2022/1/RP/04/S/KL/0042", rdd_reference_id="RDD-REF-88", rule_pack=RULE_PACK)
    assert rp.valid is True
    assert rp.year == 2022
    assert rp.cycle == 1
    assert rp.permit_type == "RP"
    assert rp.range_code == "04"
    assert rp.land_class == "S"
    assert rp.land_class_label == "Smallholder"
    assert rp.district_code == "KL"
    assert rp.district_name == "Kalutara"
    assert rp.serial == "0042"
    assert rp.is_post_cutoff is True
    assert rp.rdd_reference_id == "RDD-REF-88"
    assert "human buyer" in rp.verification_notice.lower()

    np_pre = decode_rdd_permit("2018/2/NP/01/E/KG/0109", rule_pack=RULE_PACK)
    assert np_pre.valid is True
    assert np_pre.permit_type == "NP"
    assert np_pre.land_class_label == "Estate"
    assert np_pre.district_name == "Kegalle"
    assert np_pre.is_post_cutoff is False

    bad = decode_rdd_permit("INVALID-PERMIT-123", rule_pack=RULE_PACK)
    assert bad.valid is False
    assert bad.error is not None
    assert "human buyer" in bad.verification_notice.lower()


def test_four_way_consistency_check_match_and_mismatch() -> None:
    decoded = decode_rdd_permit("2022/1/RP/04/S/KL/0042", rule_pack=RULE_PACK)
    matched = check_four_way_consistency(
        deed_owner_name="K. A. Sunil Perera",
        permit_owner_name="K A Sunil Perera",
        deed_ha=1.0,
        gps_ha=1.05,
        deed_district="Kalutara",
        deed_gn="Ihala Kudaligama",
        hdx_district="Kalutara",
        hdx_gn="Ihala Kudaligama",
        decoded_permit=decoded,
        rule_pack=RULE_PACK,
    )
    assert matched.overall_status == "GREEN"
    assert matched.owner_vs_permit_name == "MATCH"
    assert matched.deed_vs_gps_area == "MATCH"
    assert matched.deed_vs_hdx_location == "MATCH"
    assert matched.permit_vs_hdx_district == "MATCH"

    mismatched = check_four_way_consistency(
        deed_owner_name="Sunil Perera",
        permit_owner_name="Nimal Fernando",
        deed_ha=1.0,
        gps_ha=1.45,
        deed_district="Kegalle",
        hdx_district="Kalutara",
        decoded_permit=decoded,
        rule_pack=RULE_PACK,
    )
    assert mismatched.overall_status == "RED"
    assert mismatched.owner_vs_permit_name == "MISMATCH"
    assert mismatched.deed_vs_gps_area == "MISMATCH"
    assert mismatched.deed_vs_hdx_location == "MISMATCH"
    assert mismatched.permit_vs_hdx_district == "MATCH"


def test_validate_and_normalize_permit_code_rejects_placeholders() -> None:
    code, dec = validate_and_normalize_permit_code(" 2022/1/rp/04/s/kl/0042 ", rule_pack=RULE_PACK)
    assert code == "2022/1/RP/04/S/KL/0042"
    assert dec is not None and dec.valid is True
    assert is_valid_rdd_permit_code("2022/1/RP/04/S/KL/0042", rule_pack=RULE_PACK) is True

    for bad in ("", "   ", None, "Title deed", "Not provided", "Deed #1234", "2022/1/XX/04/S/KL/0042"):
        norm, bad_dec = validate_and_normalize_permit_code(bad, rule_pack=RULE_PACK)
        assert norm is None
        assert is_valid_rdd_permit_code(bad, rule_pack=RULE_PACK) is False
        if bad and bad.strip():
            assert bad_dec is not None and bad_dec.valid is False


def test_check_gps_vs_deed_location_guard() -> None:
    from types import SimpleNamespace

    kalutara_hdx = SimpleNamespace(in_sri_lanka=True, district="Kalutara", gn_division="Dodangoda")
    kalutara_other_gn = SimpleNamespace(in_sri_lanka=True, district="Kalutara", gn_division="Neboda")
    gampaha_hdx = SimpleNamespace(in_sri_lanka=True, district="Gampaha", gn_division="Heiyanthuduwa East")
    outside_hdx = SimpleNamespace(in_sri_lanka=False, district=None, gn_division=None, message="Outside Sri Lanka.")
    kl_permit = decode_rdd_permit("2022/1/RP/04/S/KL/0042", rule_pack=RULE_PACK)

    ok_match = check_gps_vs_deed_location_guard(
        hdx_result=kalutara_hdx,
        deed_district="Kalutara",
        deed_gn="Dodangoda",
        decoded_permit=kl_permit,
    )
    assert ok_match.status == "MATCH"
    assert ok_match.blocked is False

    gn_diff = check_gps_vs_deed_location_guard(
        hdx_result=kalutara_other_gn,
        deed_district="Kalutara",
        deed_gn="Dodangoda",
    )
    assert gn_diff.status == "GN_DIFF"
    assert gn_diff.blocked is False

    dist_mismatch = check_gps_vs_deed_location_guard(
        hdx_result=gampaha_hdx,
        deed_district="Kalutara",
        deed_gn="Dodangoda",
    )
    assert dist_mismatch.status == "DISTRICT_MISMATCH"
    assert dist_mismatch.blocked is True
    assert "Dodangoda, Kalutara" in dist_mismatch.message
    assert "Heiyanthuduwa East, Gampaha" in dist_mismatch.message

    permit_mismatch = check_gps_vs_deed_location_guard(
        hdx_result=gampaha_hdx,
        decoded_permit=kl_permit,
    )
    assert permit_mismatch.status == "DISTRICT_MISMATCH"
    assert permit_mismatch.blocked is True
    assert "Kalutara" in permit_mismatch.message

    outside = check_gps_vs_deed_location_guard(
        hdx_result=outside_hdx,
        deed_district="Kalutara",
    )
    assert outside.status == "OUTSIDE_SRI_LANKA"
    assert outside.blocked is True

    no_deed_info = check_gps_vs_deed_location_guard(hdx_result=gampaha_hdx)
    assert no_deed_info.status == "MATCH"
    assert no_deed_info.blocked is False
