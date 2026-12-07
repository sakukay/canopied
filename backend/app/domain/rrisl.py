"""RRISL 3-zone yield evaluation, BOM conversion, cumulative ledger math, and NAR check (F-14)."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

DEFAULT_GREEN_MAX = 1500.0
DEFAULT_AMBER_MAX = 2500.0
DEFAULT_HS_NAR_REQUIRED = ("4011", "4013")


class NARCheckResult(BaseModel):
    """Result of checking mandatory Number of Items (NAR) for HS 4011 / 4013."""

    model_config = ConfigDict(frozen=True)

    hs_code: str
    hs_heading: str
    nar_required: bool
    supplementary_unit_code: Literal["NAR"] | None = None
    supplementary_unit_value: int | None = None
    valid: bool
    message: str


class RRISLYieldResult(BaseModel):
    """Deterministic RRISL yield, BOM dry-rubber mass, and cumulative capacity result."""

    model_config = ConfigDict(frozen=True)

    hs_code: str
    net_mass_kg: float
    commodity_content_ratio: float
    implied_dry_nr_kg: float
    total_area_ha: float
    harvest_days: int
    annualized_yield_kg_ha_yr: float
    prior_approved_dry_kg: float
    cumulative_dry_nr_kg: float
    cumulative_yield_kg_ha_yr: float
    effective_yield_kg_ha_yr: float
    normal_annual_capacity_kg: float
    ceiling_annual_capacity_kg: float
    zone: Literal["GREEN", "AMBER", "RED"]
    nar_check: NARCheckResult
    export_blocked: bool
    message: str


def _extract_hs_heading(hs_code: str) -> str:
    digits = re.sub(r"\D", "", hs_code or "")
    if len(digits) < 4:
        raise ValueError(f"Invalid HS code: {hs_code!r}. Expected at least 4 digits.")
    return digits[:4]


def resolve_bom_ratio(
    hs_code: str,
    preset_key: str | None = None,
    custom_ratio: float | None = None,
    rule_pack: dict[str, Any] | None = None,
) -> float:
    """Resolve natural rubber BOM content ratio (0 < ratio <= 1.0)."""
    if custom_ratio is not None:
        ratio = float(custom_ratio)
        if not (0.0 < ratio <= 1.0):
            raise ValueError("Custom natural rubber content ratio must be in (0, 1.0].")
        return round(ratio, 4)

    presets = (rule_pack or {}).get("bom_presets") or {}
    if preset_key:
        if preset_key not in presets:
            raise ValueError(f"Unknown BOM preset key: {preset_key!r}")
        return float(presets[preset_key]["ratio"])

    heading = _extract_hs_heading(hs_code)
    for key, entry in presets.items():
        if key.startswith(f"{heading}_"):
            return float(entry["ratio"])

    default_by_heading = {
        "4001": 1.00,
        "4011": 0.20,
        "4013": 0.25,
        "4015": 0.90,
    }
    if heading in default_by_heading:
        return default_by_heading[heading]
    raise ValueError(f"No default BOM ratio for HS heading {heading}; provide custom_ratio.")


def check_nar_requirement(
    hs_code: str,
    supplementary_unit_value: int | None,
    rule_pack: dict[str, Any] | None = None,
) -> NARCheckResult:
    """Validate mandatory supplementary unit NAR (Number of items) for HS 4011 and 4013."""
    heading = _extract_hs_heading(hs_code)
    required_headings = tuple(
        str(x) for x in ((rule_pack or {}).get("hs_nar_required") or DEFAULT_HS_NAR_REQUIRED)
    )
    nar_required = heading in required_headings

    if not nar_required:
        return NARCheckResult(
            hs_code=hs_code,
            hs_heading=heading,
            nar_required=False,
            supplementary_unit_code=None,
            supplementary_unit_value=supplementary_unit_value,
            valid=True,
            message=f"HS {heading} does not require supplementary unit NAR.",
        )

    if supplementary_unit_value is None or supplementary_unit_value <= 0:
        return NARCheckResult(
            hs_code=hs_code,
            hs_heading=heading,
            nar_required=True,
            supplementary_unit_code="NAR",
            supplementary_unit_value=supplementary_unit_value,
            valid=False,
            message=f"HS {heading} requires a positive integer NAR item count.",
        )

    return NARCheckResult(
        hs_code=hs_code,
        hs_heading=heading,
        nar_required=True,
        supplementary_unit_code="NAR",
        supplementary_unit_value=int(supplementary_unit_value),
        valid=True,
        message=f"HS {heading} NAR count verified ({int(supplementary_unit_value)} items).",
    )


def evaluate_rrisl_yield(
    *,
    net_mass_kg: float,
    commodity_content_ratio: float,
    total_area_ha: float,
    harvest_days: int = 365,
    hs_code: str = "4001",
    supplementary_unit_value: int | None = None,
    prior_approved_dry_kg: float = 0.0,
    rule_pack: dict[str, Any] | None = None,
) -> RRISLYieldResult:
    """Compute Implied Dry NR, Annualized Yield, RRISL 3-zone status, and NAR check."""
    if net_mass_kg <= 0:
        raise ValueError("net_mass_kg must be positive.")
    if not (0.0 < commodity_content_ratio <= 1.0):
        raise ValueError("commodity_content_ratio must be in (0, 1.0].")
    if total_area_ha <= 0:
        raise ValueError("total_area_ha must be positive.")
    if not (1 <= harvest_days <= 366):
        raise ValueError("harvest_days must be between 1 and 366.")
    if prior_approved_dry_kg < 0:
        raise ValueError("prior_approved_dry_kg cannot be negative.")

    yield_cfg = (rule_pack or {}).get("rrisl_yield_kg_per_ha_yr") or {}
    green_max = float(yield_cfg.get("green_max", DEFAULT_GREEN_MAX))
    amber_max = float(yield_cfg.get("amber_max", DEFAULT_AMBER_MAX))

    implied_dry_nr_kg = round(net_mass_kg * commodity_content_ratio, 3)
    annualized_yield = round(implied_dry_nr_kg / (total_area_ha * (harvest_days / 365.0)), 2)

    cumulative_dry_nr_kg = round(prior_approved_dry_kg + implied_dry_nr_kg, 3)
    cumulative_yield = round(cumulative_dry_nr_kg / total_area_ha, 2)

    effective_yield = (
        max(annualized_yield, cumulative_yield) if prior_approved_dry_kg > 0 else annualized_yield
    )

    if effective_yield <= green_max:
        zone: Literal["GREEN", "AMBER", "RED"] = "GREEN"
        zone_msg = (
            f"Yield {effective_yield:.2f} kg/ha/yr is within RRISL {green_max:.0f} kg/ha/yr target."
        )
    elif effective_yield <= amber_max:
        zone = "AMBER"
        zone_msg = (
            f"Yield {effective_yield:.2f} kg/ha/yr is between {green_max:.0f} and "
            f"{amber_max:.0f} kg/ha/yr; verify elite clone RRIC 121 or buffer stock."
        )
    else:
        zone = "RED"
        zone_msg = (
            f"Yield {effective_yield:.2f} kg/ha/yr exceeds {amber_max:.0f} kg/ha/yr ceiling; "
            "possible mixing or plot reuse."
        )

    nar_check = check_nar_requirement(
        hs_code=hs_code,
        supplementary_unit_value=supplementary_unit_value,
        rule_pack=rule_pack,
    )
    export_blocked = (zone == "RED") or (not nar_check.valid)
    full_msg = zone_msg if nar_check.valid else f"{zone_msg} {nar_check.message}"

    return RRISLYieldResult(
        hs_code=hs_code,
        net_mass_kg=round(net_mass_kg, 3),
        commodity_content_ratio=round(commodity_content_ratio, 4),
        implied_dry_nr_kg=implied_dry_nr_kg,
        total_area_ha=round(total_area_ha, 6),
        harvest_days=harvest_days,
        annualized_yield_kg_ha_yr=annualized_yield,
        prior_approved_dry_kg=round(prior_approved_dry_kg, 3),
        cumulative_dry_nr_kg=cumulative_dry_nr_kg,
        cumulative_yield_kg_ha_yr=cumulative_yield,
        effective_yield_kg_ha_yr=effective_yield,
        normal_annual_capacity_kg=round(green_max * total_area_ha, 2),
        ceiling_annual_capacity_kg=round(amber_max * total_area_ha, 2),
        zone=zone,
        nar_check=nar_check,
        export_blocked=export_blocked,
        message=full_msg,
    )
