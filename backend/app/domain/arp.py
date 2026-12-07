"""Deterministic Sri Lankan A-R-P extent math and deed-vs-GPS cross-check (F-04)."""

from __future__ import annotations

import re
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

DEFAULT_ACRE_TO_HA = Decimal("0.40468564224")
DEFAULT_ROOD_TO_HA = Decimal("0.10117141056")
DEFAULT_PERCH_TO_HA = Decimal("0.002529285264")
DEFAULT_GREEN_MAX_DIFF_PCT = 15.0
DEFAULT_AMBER_MAX_DIFF_PCT = 30.0
SIX_DEC = Decimal("0.000001")

_ARP_PATTERN = re.compile(
    r"^\s*(?:(?P<a>\d+(?:\.\d+)?)\s*A)?[\s,-]*(?:(?P<r>\d+(?:\.\d+)?)\s*R)?[\s,-]*(?:(?P<p>\d+(?:\.\d+)?)\s*P)?\s*$",
    re.IGNORECASE,
)


class AreaComparisonResult(BaseModel):
    """Deterministic comparison between declared deed area and measured GPS area."""

    model_config = ConfigDict(frozen=True)

    deed_ha: float
    gps_ha: float
    diff_ha: float
    diff_pct: float
    status: Literal["GREEN", "AMBER", "RED"]
    message: str


def _arp_constants(rule_pack: dict[str, Any] | None) -> tuple[Decimal, Decimal, Decimal, float, float]:
    cfg = (rule_pack or {}).get("arp_conversion") or {}
    acre_to_ha = Decimal(str(cfg.get("acre_to_ha", DEFAULT_ACRE_TO_HA)))
    rood_to_ha = Decimal(str(cfg.get("rood_to_ha", DEFAULT_ROOD_TO_HA)))
    perch_to_ha = Decimal(str(cfg.get("perch_to_ha", DEFAULT_PERCH_TO_HA)))
    green_max = float(cfg.get("green_max_diff_pct", DEFAULT_GREEN_MAX_DIFF_PCT))
    amber_max = float(cfg.get("amber_max_diff_pct", DEFAULT_AMBER_MAX_DIFF_PCT))
    return acre_to_ha, rood_to_ha, perch_to_ha, green_max, amber_max


def convert_arp_to_ha(
    acres: float | int | Decimal = 0,
    roods: float | int | Decimal = 0,
    perches: float | int | Decimal = 0,
    rule_pack: dict[str, Any] | None = None,
) -> float:
    """Convert Sri Lankan Acres-Roods-Perches (A-R-P) to hectares (6 decimals)."""
    a = Decimal(str(acres))
    r = Decimal(str(roods))
    p = Decimal(str(perches))
    if a < 0 or r < 0 or p < 0:
        raise ValueError("Acres, roods, and perches must be non-negative.")

    acre_to_ha, rood_to_ha, perch_to_ha, _, _ = _arp_constants(rule_pack)
    total_ha = (a * acre_to_ha) + (r * rood_to_ha) + (p * perch_to_ha)
    return float(total_ha.quantize(SIX_DEC, rounding=ROUND_HALF_UP))


def convert_ha_to_arp(
    area_ha: float | int | Decimal,
    rule_pack: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Convert metric hectares into Sri Lankan Acres-Roods-Perches."""
    ha = Decimal(str(area_ha))
    if ha < 0:
        raise ValueError("Area in hectares must be non-negative.")

    _, _, perch_to_ha, _, _ = _arp_constants(rule_pack)
    total_perches = (ha / perch_to_ha).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    whole_perches = int(total_perches)
    acres, rem_perches = divmod(whole_perches, 160)
    roods, int_perches = divmod(rem_perches, 40)
    frac = total_perches - Decimal(whole_perches)
    perches_val = float((Decimal(int_perches) + frac).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    perch_str = (
        f"{int(perches_val)}"
        if perches_val == int(perches_val)
        else f"{perches_val:.2f}".rstrip("0").rstrip(".")
    )

    return {
        "acres": acres,
        "roods": roods,
        "perches": perches_val,
        "formatted": f"{acres}A {roods}R {perch_str}P",
    }


def parse_arp_string(raw: str) -> tuple[float, float, float]:
    """Parse an A-R-P string such as '1A 2R 20P' or '1A-2R-20.5P'."""
    if not raw or not raw.strip():
        raise ValueError("A-R-P string cannot be empty.")
    match = _ARP_PATTERN.match(raw)
    if not match or not any(match.group(k) is not None for k in ("a", "r", "p")):
        raise ValueError(f"Invalid A-R-P format: {raw!r}")
    acres = float(match.group("a") or 0.0)
    roods = float(match.group("r") or 0.0)
    perches = float(match.group("p") or 0.0)
    return acres, roods, perches


def compare_deed_vs_gps_area(
    deed_ha: float,
    gps_ha: float,
    rule_pack: dict[str, Any] | None = None,
) -> AreaComparisonResult:
    """Cross-check deed extent against GPS geodesic area using rule-pack tolerances."""
    if deed_ha <= 0 or gps_ha <= 0:
        raise ValueError("Both deed_ha and gps_ha must be positive.")

    _, _, _, green_max, amber_max = _arp_constants(rule_pack)
    diff_ha = abs(gps_ha - deed_ha)
    diff_pct = round((diff_ha / deed_ha) * 100.0, 2)

    if diff_pct <= green_max:
        status: Literal["GREEN", "AMBER", "RED"] = "GREEN"
        msg = f"Deed and GPS areas match within {green_max:.0f}% ({diff_pct:.2f}% difference)."
    elif diff_pct <= amber_max:
        status = "AMBER"
        msg = f"Deed and GPS areas differ by {diff_pct:.2f}% (needs boundary review)."
    else:
        status = "RED"
        msg = f"Deed and GPS areas differ by {diff_pct:.2f}% (exceeds {amber_max:.0f}% limit)."

    return AreaComparisonResult(
        deed_ha=round(deed_ha, 6),
        gps_ha=round(gps_ha, 6),
        diff_ha=round(diff_ha, 6),
        diff_pct=diff_pct,
        status=status,
        message=msg,
    )
