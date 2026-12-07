"""100% deterministic 8-case Verdict Decision Table engine (F-11)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

VerdictType = Literal["GREEN", "AMBER", "RED"]


class VerdictInput(BaseModel):
    """Inputs evaluated deterministically against the rule-pack verdict table."""

    model_config = ConfigDict(frozen=True)

    wdpa_overlap: bool = False
    jrc_2020_forest: bool = False
    post_2020_loss_ha: float = 0.0
    permit_type: Literal["NP", "RP"] | None = None
    permit_year: int | None = None
    permit_valid: bool = False
    permit_matches_loss_window: bool = False
    loss_year: int | None = None
    legality_tier: Literal[1, 2, 3] = 1
    area_diff_pct: float | None = None
    geometry_valid: bool = True
    in_sri_lanka: bool = True


class VerdictResult(BaseModel):
    """Immutable deterministic compliance verdict."""

    model_config = ConfigDict(frozen=True)

    verdict: VerdictType
    rule_id: str
    ui_label: str
    reasons: tuple[str, ...]
    rule_pack_id: str


class ExplainedVerdict(BaseModel):
    """Locked deterministic verdict paired with an optional plain-language explanation."""

    model_config = ConfigDict(frozen=True)

    verdict: VerdictType
    rule_id: str
    ui_label: str
    reasons: tuple[str, ...]
    rule_pack_id: str
    explanation_text: str
    photo_observation_note: str | None = None


def _table_by_rule_id(rule_pack: dict[str, Any]) -> dict[str, dict[str, Any]]:
    rows = rule_pack.get("verdict_decision_table")
    if not isinstance(rows, list) or len(rows) != 8:
        raise ValueError("Rule pack must define exactly 8 rows in verdict_decision_table.")
    return {str(row["rule_id"]): row for row in rows}


def _from_row(
    table: dict[str, dict[str, Any]],
    rule_id: str,
    reasons: list[str],
    rule_pack_id: str,
) -> VerdictResult:
    row = table[rule_id]
    return VerdictResult(
        verdict=row["verdict"],
        rule_id=rule_id,
        ui_label=str(row["ui_label"]),
        reasons=tuple(reasons),
        rule_pack_id=rule_pack_id,
    )


def evaluate_deterministic_verdict(
    inputs: VerdictInput,
    rule_pack: dict[str, Any],
) -> VerdictResult:
    """Evaluate all 8 cases of the rule-pack Verdict Decision Table deterministically."""
    table = _table_by_rule_id(rule_pack)
    rule_pack_id = str(rule_pack.get("rule_pack_id") or "EUDR_SL_RUBBER_2026")
    cutoff_str = str(rule_pack.get("cutoff_date") or "2020-12-31")
    cutoff_year = int(cutoff_str.split("-")[0])
    amber_max_diff = float(((rule_pack.get("arp_conversion") or {}).get("amber_max_diff_pct")) or 30.0)
    green_max_diff = float(((rule_pack.get("arp_conversion") or {}).get("green_max_diff_pct")) or 15.0)

    # Case 1: WDPA protected forest overlap is always an immediate hard RED block.
    if inputs.wdpa_overlap:
        return _from_row(
            table,
            "CASE_1_WDPA_OVERLAP",
            ["Plot intersects a WDPA protected forest boundary."],
            rule_pack_id,
        )

    # Geometry and country-boundary hard guards prevent invalid data from receiving GREEN.
    if not inputs.geometry_valid:
        return VerdictResult(
            verdict="RED",
            rule_id="GEOMETRY_INVALID",
            ui_label="Not ready yet: invalid plot boundary or coordinates",
            reasons=("Plot geometry failed TRACES NT v3.0 validation.",),
            rule_pack_id=rule_pack_id,
        )

    if not inputs.in_sri_lanka:
        return VerdictResult(
            verdict="RED",
            rule_id="OUTSIDE_SRI_LANKA",
            ui_label="Not ready yet: coordinates fall outside Sri Lanka",
            reasons=("Plot coordinates did not match any Sri Lankan Grama Niladhari division.",),
            rule_pack_id=rule_pack_id,
        )

    if inputs.area_diff_pct is not None and inputs.area_diff_pct > amber_max_diff:
        return VerdictResult(
            verdict="RED",
            rule_id="AREA_GAP_EXCEEDS_30_PCT",
            ui_label="Not ready yet: deed and GPS area mismatch",
            reasons=(
                f"Deed vs GPS area difference ({inputs.area_diff_pct:.2f}%) exceeds {amber_max_diff:.0f}%.",
            ),
            rule_pack_id=rule_pack_id,
        )

    has_loss = inputs.post_2020_loss_ha > 0.0

    # Case 2: 2020 forest baseline cleared after 2020 -> RED (even with RP).
    if inputs.jrc_2020_forest and has_loss:
        return _from_row(
            table,
            "CASE_2_2020_FOREST_CLEARED",
            ["JRC 2020 forest baseline present and post-2020 tree-cover loss detected."],
            rule_pack_id,
        )

    # Case 4 vs Case 3: check window alignment if both permit_year and loss_year are supplied.
    window_matches = inputs.permit_matches_loss_window
    if (
        window_matches
        and inputs.permit_year is not None
        and inputs.loss_year is not None
        and inputs.loss_year < inputs.permit_year
    ):
        window_matches = False

    # Cases 3 & 4: Post-2020 tree-cover loss outside 2020 primary/natural forest baseline.
    if not inputs.jrc_2020_forest and has_loss:
        if (
            inputs.permit_valid
            and inputs.permit_type == "RP"
            and window_matches
            and inputs.legality_tier in (1, 2)
        ):
            return _from_row(
                table,
                "CASE_4_RP_REPLANTING_REVIEW",
                ["Post-2020 tree-cover loss on non-forest land matches a valid RP replanting permit."],
                rule_pack_id,
            )
        return _from_row(
            table,
            "CASE_3_UNVERIFIED_POST_2020_LOSS",
            ["Post-2020 tree-cover loss detected without a matching valid RP replanting permit."],
            rule_pack_id,
        )

    # Zero post-2020 loss below this point.
    is_post_cutoff_np = (
        inputs.permit_valid
        and inputs.permit_type == "NP"
        and inputs.permit_year is not None
        and inputs.permit_year > cutoff_year
    )

    # Case 5: Post-2020 New Planting permit on 2020 forest -> RED.
    if inputs.jrc_2020_forest and is_post_cutoff_np:
        return _from_row(
            table,
            "CASE_5_POST_2020_NP_ON_FOREST",
            ["New planting permit dated after 2020 falls on JRC 2020 forest baseline."],
            rule_pack_id,
        )

    # Case 8: Zero-loss plot with Tier 3 family land or 15%-30% area discrepancy -> AMBER.
    has_amber_area_gap = (
        inputs.area_diff_pct is not None and green_max_diff < inputs.area_diff_pct <= amber_max_diff
    )
    if inputs.legality_tier == 3 or has_amber_area_gap:
        reasons: list[str] = []
        if inputs.legality_tier == 3:
            reasons.append("Tier 3 family land requires Form RC123 and GN land confirmation.")
        if has_amber_area_gap:
            reasons.append(
                f"Deed vs GPS area difference ({inputs.area_diff_pct:.2f}%) is between 15% and 30%."
            )
        return _from_row(table, "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW", reasons, rule_pack_id)

    # Case 6: Post-2020 New Planting on non-forest land with zero loss -> GREEN.
    if not inputs.jrc_2020_forest and is_post_cutoff_np:
        return _from_row(
            table,
            "CASE_6_POST_2020_NP_NON_FOREST",
            ["Legal post-2020 new planting on non-forest land with zero post-2020 clearing."],
            rule_pack_id,
        )

    # Case 7: Pre-cutoff rubber or Tier 1/2 clean plot with zero post-2020 loss -> GREEN.
    return _from_row(
        table,
        "CASE_7_PRE_CUTOFF_CLEAN",
        ["Zero post-2020 clearing with Tier 1/2 documentation and valid boundary."],
        rule_pack_id,
    )


def attach_explanation(
    locked_verdict: VerdictResult,
    explanation: dict[str, Any] | str,
) -> ExplainedVerdict:
    """Attach an explanation layer to a locked verdict without ever altering verdict fields."""
    if isinstance(explanation, str):
        explanation_text = explanation.strip()
        photo_note = None
    elif isinstance(explanation, dict):
        # Strip any attempted verdict/rule_id/ui_label override from external explainers.
        sanitized = {
            k: v
            for k, v in explanation.items()
            if k not in {"verdict", "rule_id", "ui_label", "rule_pack_id"}
        }
        explanation_text = str(
            sanitized.get("explanation_text")
            or sanitized.get("explanation")
            or sanitized.get("summary")
            or ""
        ).strip()
        raw_note = sanitized.get("photo_observation_note")
        photo_note = str(raw_note).strip() if raw_note else None
    else:
        raise TypeError("Explanation must be a string or dictionary.")

    return ExplainedVerdict(
        verdict=locked_verdict.verdict,
        rule_id=locked_verdict.rule_id,
        ui_label=locked_verdict.ui_label,
        reasons=locked_verdict.reasons,
        rule_pack_id=locked_verdict.rule_pack_id,
        explanation_text=explanation_text,
        photo_observation_note=photo_note,
    )
