"""Ethical RDD permit decoder and 4-way consistency checker (F-05)."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

from app.domain.arp import AreaComparisonResult, compare_deed_vs_gps_area

DEFAULT_RDD_PERMIT_REGEX = (
    r"^(?P<year>\d{4})/(?P<cycle>\d+)/(?P<type>NP|RP)/"
    r"(?P<range>\d+)/(?P<class>S|E)/(?P<district>[A-Z]{2})/(?P<serial>\d+)$"
)

VERIFICATION_NOTICE = (
    "Permit structure decoded deterministically. Original ID and deed sighting remain "
    "with the human buyer; live government verification awaits an authorized RDD API."
)

# Static Sri Lankan 2-letter RDD district code mapping.
DISTRICT_CODE_MAP: dict[str, str] = {
    "AM": "Ampara",
    "AP": "Anuradhapura",
    "BD": "Badulla",
    "BT": "Batticaloa",
    "CB": "Colombo",
    "CO": "Colombo",
    "GL": "Galle",
    "GM": "Gampaha",
    "GP": "Gampaha",
    "HB": "Hambantota",
    "JF": "Jaffna",
    "KD": "Kandy",
    "KG": "Kegalle",
    "KL": "Kalutara",
    "KN": "Kilinochchi",
    "KR": "Kurunegala",
    "KU": "Kurunegala",
    "KY": "Kandy",
    "MB": "Mullaitivu",
    "MG": "Monaragala",
    "ML": "Matale",
    "MN": "Mannar",
    "MO": "Monaragala",
    "MT": "Matara",
    "NE": "Nuwara Eliya",
    "NW": "Nuwara Eliya",
    "PO": "Polonnaruwa",
    "PU": "Puttalam",
    "RP": "Ratnapura",
    "RT": "Ratnapura",
    "TR": "Trincomalee",
    "VA": "Vavuniya",
}

CheckStatus = Literal["MATCH", "WARN", "MISMATCH", "NOT_PROVIDED"]


class DecodedPermit(BaseModel):
    """Structured fields parsed deterministically from an RDD permit string."""

    model_config = ConfigDict(frozen=True)

    raw_code: str
    valid: bool
    year: int | None = None
    cycle: int | None = None
    permit_type: Literal["NP", "RP"] | None = None
    range_code: str | None = None
    land_class: Literal["S", "E"] | None = None
    land_class_label: Literal["Smallholder", "Estate"] | None = None
    district_code: str | None = None
    district_name: str | None = None
    serial: str | None = None
    rdd_reference_id: str | None = None
    is_post_cutoff: bool | None = None
    verification_notice: str = VERIFICATION_NOTICE
    error: str | None = None


class FourWayConsistencyResult(BaseModel):
    """Result of the 4-way consistency cross-check across deed, permit, and GIS."""

    model_config = ConfigDict(frozen=True)

    owner_vs_permit_name: CheckStatus
    deed_vs_gps_area: CheckStatus
    deed_vs_hdx_location: CheckStatus
    permit_vs_hdx_district: CheckStatus
    area_comparison: AreaComparisonResult | None = None
    overall_status: Literal["GREEN", "AMBER", "RED"]
    notes: tuple[str, ...]
    verification_notice: str = VERIFICATION_NOTICE


class LocationMismatchCheck(BaseModel):
    """Deterministic pre-save check comparing resolved GPS HDX location against deed/permit location."""

    model_config = ConfigDict(frozen=True)

    status: Literal["MATCH", "GN_DIFF", "DISTRICT_MISMATCH", "OUTSIDE_SRI_LANKA", "NOT_CHECKED"]
    blocked: bool = False
    deed_district: str | None = None
    deed_gn: str | None = None
    gps_district: str | None = None
    gps_gn: str | None = None
    permit_district: str | None = None
    message: str = ""
    next_steps: tuple[str, ...] = ()


def _normalize_text(value: str | None) -> str:
    if not value:
        return ""
    cleaned = re.sub(r"[^a-z0-9\s]", " ", value.casefold())
    return " ".join(cleaned.split())


def _normalize_district_name(value: str | None) -> str:
    norm = _normalize_text(value)
    if norm.endswith(" district"):
        norm = norm[: -len(" district")].strip()
    return norm


def validate_and_normalize_permit_code(
    permit_code: str | None,
    rule_pack: dict[str, Any] | None = None,
) -> tuple[str | None, DecodedPermit | None]:
    """Validate an RDD permit string against the 7-part regex; reject placeholders or prose."""
    raw = str(permit_code or "").strip()
    if not raw:
        return None, None
    decoded = decode_rdd_permit(raw, rule_pack=rule_pack)
    if decoded.valid:
        return decoded.raw_code, decoded
    return None, decoded


def is_valid_rdd_permit_code(
    permit_code: str | None,
    rule_pack: dict[str, Any] | None = None,
) -> bool:
    """Return True only when permit_code matches the strict 7-part RDD format."""
    valid_code, _ = validate_and_normalize_permit_code(permit_code, rule_pack=rule_pack)
    return valid_code is not None


def _format_location_label(gn: str | None, district: str | None) -> str:
    parts = [p.strip() for p in (gn or "", district or "") if p and p.strip()]
    return ", ".join(parts) if parts else "Unknown location"


def check_gps_vs_deed_location_guard(
    *,
    hdx_result: Any | None,
    deed_district: str | None = None,
    deed_gn: str | None = None,
    decoded_permit: DecodedPermit | None = None,
    inferred_deed_district: str | None = None,
) -> LocationMismatchCheck:
    """Block premature Add-Plot confirmation when GPS district conflicts with deed or permit district."""
    clean_deed_dist = deed_district.strip() if isinstance(deed_district, str) and deed_district.strip() else None
    clean_deed_gn = deed_gn.strip() if isinstance(deed_gn, str) and deed_gn.strip() else None
    clean_inferred_dist = (
        inferred_deed_district.strip()
        if isinstance(inferred_deed_district, str) and inferred_deed_district.strip()
        else None
    )
    permit_dist = (
        decoded_permit.district_name
        if decoded_permit is not None and decoded_permit.valid and decoded_permit.district_name
        else None
    )

    if hdx_result is None:
        return LocationMismatchCheck(
            status="NOT_CHECKED",
            blocked=False,
            deed_district=clean_deed_dist or clean_inferred_dist,
            deed_gn=clean_deed_gn,
            permit_district=permit_dist,
        )

    if not bool(getattr(hdx_result, "in_sri_lanka", False)):
        return LocationMismatchCheck(
            status="OUTSIDE_SRI_LANKA",
            blocked=True,
            deed_district=clean_deed_dist or clean_inferred_dist,
            deed_gn=clean_deed_gn,
            permit_district=permit_dist,
            message=str(
                getattr(hdx_result, "message", "")
                or "Selected coordinates fall outside Sri Lanka land boundaries."
            ),
            next_steps=(
                "Center the map on the deed village/GN",
                "Enter field coordinates from the plot",
                "Upload a GeoJSON or KML parcel boundary file",
            ),
        )

    gps_dist_raw = getattr(hdx_result, "district", None)
    gps_gn_raw = getattr(hdx_result, "gn_division", None)
    gps_dist = gps_dist_raw.strip() if isinstance(gps_dist_raw, str) and gps_dist_raw.strip() else None
    gps_gn = gps_gn_raw.strip() if isinstance(gps_gn_raw, str) and gps_gn_raw.strip() else None

    expected_dist = clean_deed_dist or clean_inferred_dist or permit_dist
    exp_dist_norm = _normalize_district_name(expected_dist)
    gps_dist_norm = _normalize_district_name(gps_dist)
    permit_dist_norm = _normalize_district_name(permit_dist)

    if exp_dist_norm and gps_dist_norm and exp_dist_norm != gps_dist_norm:
        deed_label = _format_location_label(clean_deed_gn, expected_dist)
        gps_label = _format_location_label(gps_gn, gps_dist)
        source_label = "deed" if (clean_deed_dist or clean_inferred_dist) else "RDD permit"
        return LocationMismatchCheck(
            status="DISTRICT_MISMATCH",
            blocked=True,
            deed_district=clean_deed_dist or clean_inferred_dist,
            deed_gn=clean_deed_gn,
            gps_district=gps_dist,
            gps_gn=gps_gn,
            permit_district=permit_dist,
            message=(
                f"Save blocked because the {source_label} location ({deed_label}) does not match "
                f"the GPS pin district ({gps_label}). I will not place a pin from the village name. "
                "You can center the map on the deed village/GN, enter field coordinates, or upload "
                "a parcel boundary file."
            ),
            next_steps=(
                f"Center the map on {deed_label}",
                "Enter field coordinates captured at the plot",
                "Upload a GeoJSON or KML parcel boundary file",
            ),
        )

    if permit_dist_norm and gps_dist_norm and permit_dist_norm != gps_dist_norm:
        gps_label = _format_location_label(gps_gn, gps_dist)
        return LocationMismatchCheck(
            status="DISTRICT_MISMATCH",
            blocked=True,
            deed_district=clean_deed_dist or clean_inferred_dist,
            deed_gn=clean_deed_gn,
            gps_district=gps_dist,
            gps_gn=gps_gn,
            permit_district=permit_dist,
            message=(
                f"Save blocked because the RDD permit district ({permit_dist}) does not match "
                f"the GPS pin district ({gps_label}). Please center the map on the plot village, "
                "enter field coordinates, or upload a parcel boundary file."
            ),
            next_steps=(
                "Center the map on the deed village/GN",
                "Enter field coordinates captured at the plot",
                "Upload a GeoJSON or KML parcel boundary file",
            ),
        )

    d_gn_norm = _normalize_text(clean_deed_gn)
    g_gn_norm = _normalize_text(gps_gn)
    if d_gn_norm and g_gn_norm and d_gn_norm != g_gn_norm:
        return LocationMismatchCheck(
            status="GN_DIFF",
            blocked=False,
            deed_district=clean_deed_dist or clean_inferred_dist,
            deed_gn=clean_deed_gn,
            gps_district=gps_dist,
            gps_gn=gps_gn,
            permit_district=permit_dist,
            message=(
                f"Deed GN ({clean_deed_gn}) differs from GPS GN ({gps_gn}) within {gps_dist or 'this district'}."
            ),
        )

    return LocationMismatchCheck(
        status="MATCH",
        blocked=False,
        deed_district=clean_deed_dist or clean_inferred_dist,
        deed_gn=clean_deed_gn,
        gps_district=gps_dist,
        gps_gn=gps_gn,
        permit_district=permit_dist,
        message=(
            f"GPS location ({_format_location_label(gps_gn, gps_dist)}) matches deed details."
            if (exp_dist_norm or d_gn_norm) and gps_dist
            else ""
        ),
    )


def decode_rdd_permit(
    permit_code: str,
    rdd_reference_id: str | None = None,
    rule_pack: dict[str, Any] | None = None,
) -> DecodedPermit:
    """Parse a voluntary RDD permit string using the rule-pack regex."""
    raw = (permit_code or "").strip().upper()
    ref_id = rdd_reference_id.strip() if isinstance(rdd_reference_id, str) and rdd_reference_id.strip() else None

    pattern_str = (rule_pack or {}).get("rdd_permit_regex") or DEFAULT_RDD_PERMIT_REGEX
    match = re.match(pattern_str, raw)
    if not match:
        return DecodedPermit(
            raw_code=raw,
            valid=False,
            rdd_reference_id=ref_id,
            error="Permit format does not match expected RDD pattern YYYY/cycle/(NP|RP)/range/(S|E)/XX/serial.",
        )

    groups = match.groupdict()
    year = int(groups["year"])
    cycle = int(groups["cycle"])
    permit_type: Literal["NP", "RP"] = "NP" if groups["type"] == "NP" else "RP"
    land_class: Literal["S", "E"] = "S" if groups["class"] == "S" else "E"
    land_class_label: Literal["Smallholder", "Estate"] = (
        "Smallholder" if land_class == "S" else "Estate"
    )
    district_code = groups["district"]
    district_name = DISTRICT_CODE_MAP.get(district_code)

    cutoff_str = str((rule_pack or {}).get("cutoff_date") or "2020-12-31")
    cutoff_year = int(cutoff_str.split("-")[0])

    return DecodedPermit(
        raw_code=raw,
        valid=True,
        year=year,
        cycle=cycle,
        permit_type=permit_type,
        range_code=groups["range"],
        land_class=land_class,
        land_class_label=land_class_label,
        district_code=district_code,
        district_name=district_name,
        serial=groups["serial"],
        rdd_reference_id=ref_id,
        is_post_cutoff=year > cutoff_year,
    )


def _check_names(deed_owner: str | None, permit_owner: str | None, notes: list[str]) -> CheckStatus:
    d_norm = _normalize_text(deed_owner)
    p_norm = _normalize_text(permit_owner)
    if not d_norm or not p_norm:
        return "NOT_PROVIDED"
    if d_norm == p_norm:
        return "MATCH"
    d_tokens = set(d_norm.split())
    p_tokens = set(p_norm.split())
    overlap = d_tokens & p_tokens
    if overlap and (len(overlap) / max(len(d_tokens), len(p_tokens))) >= 0.5:
        notes.append("Owner name and permit name partially match; verify initials.")
        return "WARN"
    notes.append("Owner name on deed does not match permit holder name.")
    return "MISMATCH"


def check_four_way_consistency(
    *,
    deed_owner_name: str | None = None,
    permit_owner_name: str | None = None,
    deed_ha: float | None = None,
    gps_ha: float | None = None,
    deed_district: str | None = None,
    deed_gn: str | None = None,
    hdx_district: str | None = None,
    hdx_gn: str | None = None,
    decoded_permit: DecodedPermit | None = None,
    rule_pack: dict[str, Any] | None = None,
) -> FourWayConsistencyResult:
    """Run the 4-way consistency check across deed, permit, and HDX GPS location."""
    notes: list[str] = []

    name_status = _check_names(deed_owner_name, permit_owner_name, notes)

    area_cmp: AreaComparisonResult | None = None
    area_status: CheckStatus = "NOT_PROVIDED"
    if deed_ha is not None and gps_ha is not None:
        area_cmp = compare_deed_vs_gps_area(deed_ha=deed_ha, gps_ha=gps_ha, rule_pack=rule_pack)
        if area_cmp.status == "GREEN":
            area_status = "MATCH"
        elif area_cmp.status == "AMBER":
            area_status = "WARN"
            notes.append(area_cmp.message)
        else:
            area_status = "MISMATCH"
            notes.append(area_cmp.message)

    deed_loc_status: CheckStatus = "NOT_PROVIDED"
    d_dist_norm = _normalize_district_name(deed_district)
    h_dist_norm = _normalize_district_name(hdx_district)
    d_gn_norm = _normalize_text(deed_gn)
    h_gn_norm = _normalize_text(hdx_gn)
    if (d_dist_norm and h_dist_norm) or (d_gn_norm and h_gn_norm):
        dist_mismatch = bool(d_dist_norm and h_dist_norm and d_dist_norm != h_dist_norm)
        gn_mismatch = bool(d_gn_norm and h_gn_norm and d_gn_norm != h_gn_norm)
        if dist_mismatch:
            deed_loc_status = "MISMATCH"
            notes.append(f"Deed district ({deed_district}) does not match GPS district ({hdx_district}).")
        elif gn_mismatch:
            deed_loc_status = "WARN"
            notes.append(f"Deed GN ({deed_gn}) differs from GPS GN ({hdx_gn}) within {hdx_district}.")
        else:
            deed_loc_status = "MATCH"

    permit_loc_status: CheckStatus = "NOT_PROVIDED"
    if decoded_permit is not None and decoded_permit.valid and h_dist_norm:
        p_dist_norm = _normalize_district_name(decoded_permit.district_name)
        if not p_dist_norm:
            permit_loc_status = "WARN"
            notes.append(f"Unrecognized permit district code: {decoded_permit.district_code}.")
        elif p_dist_norm != h_dist_norm:
            permit_loc_status = "MISMATCH"
            notes.append(
                f"Permit district ({decoded_permit.district_name}) does not match GPS district ({hdx_district})."
            )
        else:
            permit_loc_status = "MATCH"

    statuses = (name_status, area_status, deed_loc_status, permit_loc_status)
    if "MISMATCH" in statuses:
        overall: Literal["GREEN", "AMBER", "RED"] = "RED"
    elif "WARN" in statuses:
        overall = "AMBER"
    else:
        overall = "GREEN"

    return FourWayConsistencyResult(
        owner_vs_permit_name=name_status,
        deed_vs_gps_area=area_status,
        deed_vs_hdx_location=deed_loc_status,
        permit_vs_hdx_district=permit_loc_status,
        area_comparison=area_cmp,
        overall_status=overall,
        notes=tuple(notes),
    )
