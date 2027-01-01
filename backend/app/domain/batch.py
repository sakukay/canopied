"""Pure deterministic batch integrity, KPI, RRISL ledger, and Watchdog Sweep helpers (F-12, F-13, F-14, F-23)."""

from __future__ import annotations

import json
import math
import re
from typing import Any
from urllib.parse import quote

from shapely import STRtree
from shapely.errors import GEOSException
from shapely.geometry import MultiPolygon, Polygon, shape

from app.domain.pii import redact_pii, redact_pii_in_text
from app.domain.rrisl import (
    DEFAULT_AMBER_MAX,
    DEFAULT_GREEN_MAX,
    check_nar_requirement,
    evaluate_rrisl_yield,
)

_SAFE_PLOT_ID_RE = re.compile(r"[^A-Za-z0-9_-]+")


def derive_plot_ledger_key(plot: dict[str, Any]) -> str:
    """Return canonical Firestore annual ledger key matching sign-off accounting."""
    raw_key = str(
        plot.get("permit_code")
        or plot.get("geometry_hash")
        or plot.get("plot_ref")
        or plot.get("plot_id")
        or "plot"
    ).strip()
    return (raw_key or "plot").replace("/", "_")


def _safe_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num):
        return None
    return num


def _safe_int(value: Any) -> int | None:
    num = _safe_float(value)
    if num is None:
        return None
    return int(round(num))


def _sanitize_plot_id(raw: Any, idx: int) -> str:
    candidate = _SAFE_PLOT_ID_RE.sub("-", str(raw or "").strip()).strip("-_")
    if candidate and len(candidate) <= 64:
        return candidate
    return f"plot-{idx + 1:03d}"


def _clean_text(value: Any) -> str | None:
    if value is None:
        return None
    cleaned = redact_pii_in_text(" ".join(str(value).split())).strip()
    return cleaned or None


def _extract_declared_area(props: dict[str, Any]) -> float | None:
    for key in ("declared_area_ha", "area_ha", "Area", "hectares", "area"):
        num = _safe_float(props.get(key))
        if num is not None and num > 0:
            return round(num, 6)
    return None


def _extract_country_iso(props: dict[str, Any]) -> str:
    for key in ("country_iso", "CountryOfProduction", "country_code", "country"):
        raw = props.get(key)
        if raw is not None and str(raw).strip():
            val = str(raw).strip().upper()
            if val in {"LK", "LKA", "SRI LANKA"}:
                return "LK"
            return val[:16]
    return "LK"


def parse_feature_collection_plots(
    plots_geojson: dict[str, Any],
    *,
    max_plots: int = 50,
    existing_plot_ids: set[str] | None = None,
    index_offset: int = 0,
) -> list[dict[str, Any]]:
    """Validate and extract up to max_plots plot payloads from a GeoJSON FeatureCollection."""
    if not isinstance(plots_geojson, dict) or plots_geojson.get("type") != "FeatureCollection":
        raise ValueError("plots_geojson must be a GeoJSON FeatureCollection.")

    features = plots_geojson.get("features")
    if not isinstance(features, list) or len(features) == 0:
        raise ValueError("plots_geojson must contain at least 1 Feature.")
    if len(features) > max_plots:
        raise ValueError(f"Batch exceeds the Phase 1 maximum of {max_plots} plots per batch.")

    parsed: list[dict[str, Any]] = []
    seen_ids: set[str] = set(existing_plot_ids or ())
    for idx, feat in enumerate(features):
        global_idx = index_offset + idx
        if not isinstance(feat, dict):
            raise ValueError(f"Feature at index {idx} must be a GeoJSON Feature object.")
        geometry = feat.get("geometry")
        if not isinstance(geometry, dict) or not geometry.get("type"):
            raise ValueError(f"Feature at index {idx} is missing a valid geometry.")

        props = feat.get("properties")
        props_dict = props if isinstance(props, dict) else {}

        base_id = _sanitize_plot_id(
            props_dict.get("plot_id") or props_dict.get("id") or props_dict.get("plot_ref"),
            global_idx,
        )
        plot_id = base_id
        suffix = global_idx + 1
        while plot_id in seen_ids:
            plot_id = f"{base_id}-{suffix}"
            suffix += 1
        seen_ids.add(plot_id)

        plot_ref = _clean_text(props_dict.get("plot_ref") or props_dict.get("name")) or f"PLOT-{global_idx + 1:03d}"
        permit_code = _clean_text(props_dict.get("permit_code") or props_dict.get("permit_number"))
        deed_arp = _clean_text(props_dict.get("deed_arp") or props_dict.get("arp"))
        owner_name = _clean_text(props_dict.get("owner_name") or props_dict.get("farmer_name"))
        deed_district = _clean_text(props_dict.get("deed_district") or props_dict.get("district"))
        deed_gn = _clean_text(props_dict.get("deed_gn") or props_dict.get("gn_division"))
        rdd_reference_id = _clean_text(props_dict.get("rdd_reference_id"))

        raw_tier = _safe_int(props_dict.get("legality_tier"))
        if raw_tier in (1, 2, 3):
            legality_tier = raw_tier
        elif deed_arp and permit_code:
            legality_tier = 1
        elif permit_code:
            legality_tier = 2
        elif deed_arp:
            legality_tier = 1
        else:
            legality_tier = 2

        alloc_kg = _safe_float(
            props_dict.get("allocated_commodity_mass_kg")
            or props_dict.get("allocated_mass_kg")
        )
        if alloc_kg is not None and alloc_kg < 0:
            alloc_kg = 0.0

        raw_replanting_year = _safe_int(props_dict.get("replanting_year"))
        replanting_year = (
            raw_replanting_year
            if raw_replanting_year is not None and 1950 <= raw_replanting_year <= 2100
            else None
        )

        parsed.append(
            {
                "plot_index": global_idx,
                "plot_id": plot_id,
                "plot_ref": plot_ref,
                "geometry": geometry,
                "declared_area_ha": _extract_declared_area(props_dict),
                "deed_arp": deed_arp,
                "acres": _safe_float(props_dict.get("acres")),
                "roods": _safe_float(props_dict.get("roods")),
                "perches": _safe_float(props_dict.get("perches")),
                "permit_code": permit_code,
                "replanting_year": replanting_year,
                "owner_name": owner_name,
                "permit_owner_name": _clean_text(props_dict.get("permit_owner_name")),
                "deed_district": deed_district,
                "deed_gn": deed_gn,
                "rdd_reference_id": rdd_reference_id,
                "legality_tier": legality_tier,
                "country_iso": _extract_country_iso(props_dict),
                "allocated_commodity_mass_kg": alloc_kg,
            }
        )

    return parsed


def _deserialize_geometry(plot: dict[str, Any]) -> dict[str, Any] | None:
    raw = plot.get("geometry")
    if isinstance(raw, dict) and raw.get("type") and raw.get("coordinates"):
        return raw
    text = plot.get("geojson_text")
    if isinstance(text, str) and text.strip():
        try:
            parsed = json.loads(text)
            if isinstance(parsed, dict) and parsed.get("type") and parsed.get("coordinates"):
                return parsed
        except json.JSONDecodeError:
            return None
    return None


def detect_batch_integrity_issues(plots: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Detect duplicate permits, overlapping boundaries, and country mixing across active plots."""
    active = [p for p in plots if not p.get("removed_from_shipment")]
    issues: list[dict[str, Any]] = []

    # 1. Duplicate permit codes
    by_permit: dict[str, list[str]] = {}
    for plot in active:
        permit = str(plot.get("permit_code") or "").strip().upper()
        if permit:
            by_permit.setdefault(permit, []).append(str(plot.get("plot_ref") or plot.get("plot_id") or ""))
    for permit, refs in sorted(by_permit.items()):
        if len(refs) > 1:
            issues.append(
                {
                    "code": "DUPLICATE_PERMIT",
                    "severity": "WARNING",
                    "plot_refs": refs,
                    "message": (
                        f"Duplicate RDD permit {permit} appears on {len(refs)} active plots: "
                        f"{', '.join(refs)}."
                    ),
                }
            )

    # 2. Country mixing / non-LK coordinates
    non_lk_refs: list[str] = []
    for plot in active:
        country = str(plot.get("country_iso") or "LK").strip().upper()
        in_sl = plot.get("in_sri_lanka")
        if country not in {"", "LK", "LKA", "SRI LANKA"} or in_sl is False:
            non_lk_refs.append(str(plot.get("plot_ref") or plot.get("plot_id") or ""))
    if non_lk_refs:
        issues.append(
            {
                "code": "COUNTRY_MIXING",
                "severity": "ERROR",
                "plot_refs": non_lk_refs,
                "message": (
                    "Separate EU TRACES GeoJSON files are required per Country of Production "
                    f"(flagged plots outside LK: {', '.join(non_lk_refs)})."
                ),
            }
        )

    # 3. Duplicate geometries and overlapping polygon boundaries
    by_hash: dict[str, list[str]] = {}
    poly_geoms: list[Polygon | MultiPolygon] = []
    poly_refs: list[str] = []
    for plot in active:
        ref = str(plot.get("plot_ref") or plot.get("plot_id") or "")
        ghash = str(plot.get("geometry_hash") or "").strip()
        if ghash:
            by_hash.setdefault(ghash, []).append(ref)

        geom_dict = _deserialize_geometry(plot)
        if geom_dict and geom_dict.get("type") in {"Polygon", "MultiPolygon"}:
            try:
                shp = shape(geom_dict)
                if isinstance(shp, (Polygon, MultiPolygon)) and shp.is_valid and not shp.is_empty:
                    poly_geoms.append(shp)
                    poly_refs.append(ref)
            except Exception:
                continue

    reported_pairs: set[tuple[str, str]] = set()
    for _ghash, refs in sorted(by_hash.items()):
        if len(refs) > 1:
            issues.append(
                {
                    "code": "OVERLAPPING_BOUNDARY",
                    "severity": "WARNING",
                    "plot_refs": refs,
                    "message": (
                        f"Identical mapped coordinates shared across {len(refs)} active plots: "
                        f"{', '.join(refs)}."
                    ),
                }
            )
            for i in range(len(refs)):
                for j in range(i + 1, len(refs)):
                    pair = tuple(sorted((refs[i], refs[j])))
                    reported_pairs.add((pair[0], pair[1]))

    if len(poly_geoms) > 1:
        tree = STRtree(poly_geoms)
        for idx_a, geom_a in enumerate(poly_geoms):
            for raw_idx_b in tree.query(geom_a, predicate="intersects"):
                idx_b = int(raw_idx_b)
                if idx_b <= idx_a:
                    continue
                ref_a = poly_refs[idx_a]
                ref_b = poly_refs[idx_b]
                pair = tuple(sorted((ref_a, ref_b)))
                if (pair[0], pair[1]) in reported_pairs:
                    continue
                try:
                    inter = geom_a.intersection(poly_geoms[idx_b])
                    if inter.area <= 1e-11:
                        continue
                except GEOSException:
                    continue
                reported_pairs.add((pair[0], pair[1]))
                issues.append(
                    {
                        "code": "OVERLAPPING_BOUNDARY",
                        "severity": "WARNING",
                        "plot_refs": [ref_a, ref_b],
                        "message": f"Plot boundaries overlap between {ref_a} and {ref_b}.",
                    }
                )

    return issues


def effective_plot_verdict(plot: dict[str, Any]) -> str:
    """Return effective plot status after human replanting confirmation (never softens RED)."""
    verdict = str(plot.get("verdict") or "RED").upper()
    if verdict == "AMBER" and plot.get("officer_override") == "CONFIRMED_REPLANTING":
        return "GREEN"
    return verdict


def compute_batch_kpis(plots: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute the 3 directly measured headline metrics (F-12) strictly from deterministic outputs."""
    active = [p for p in plots if not p.get("removed_from_shipment")]

    forest_free_ha = 0.0
    clearing_found_ha = 0.0
    inside_protected_forest_ha = 0.0
    farmers_kept_selling = 0
    replanting_pending = 0
    unresolved_red = 0
    unresolved_amber = 0
    total_active_ha = 0.0
    nearest_flagged_km: float | None = None
    nearest_flagged_name: str | None = None

    for plot in active:
        area_ha = max(0.0, float(plot.get("area_ha") or 0.0))
        total_active_ha += area_ha
        eff = effective_plot_verdict(plot)
        raw_verdict = str(plot.get("verdict") or "RED").upper()
        loss_ha = max(0.0, float(plot.get("post_2020_loss_ha") or 0.0))

        if plot.get("wdpa_overlap"):
            inside_protected_forest_ha += area_ha

        if eff == "GREEN":
            forest_free_ha += area_ha
        elif eff == "RED":
            unresolved_red += 1
            clearing_found_ha += loss_ha if loss_ha > 0 else area_ha
        elif eff == "AMBER":
            unresolved_amber += 1
            if loss_ha > 0:
                clearing_found_ha += loss_ha

        if raw_verdict == "AMBER" and plot.get("officer_override") == "CONFIRMED_REPLANTING":
            farmers_kept_selling += 1
        elif eff == "AMBER" and plot.get("verdict_rule_id") == "CASE_4_RP_REPLANTING_REVIEW":
            replanting_pending += 1

        if eff != "GREEN" or plot.get("wdpa_overlap") or loss_ha > 0:
            dist = _safe_float(plot.get("nearest_reserve_km"))
            if dist is not None and (nearest_flagged_km is None or dist < nearest_flagged_km):
                nearest_flagged_km = round(dist, 2)
                nearest_flagged_name = plot.get("nearest_reserve_name")

    return {
        "forest_free_verified_ha": round(forest_free_ha, 2),
        "forest_clearing_found_ha": round(clearing_found_ha, 2),
        "inside_protected_forest_ha": round(inside_protected_forest_ha, 2),
        "farmers_kept_selling": farmers_kept_selling,
        "replanting_pending_review": replanting_pending,
        "nearest_flagged_reserve_km": nearest_flagged_km,
        "nearest_flagged_reserve_name": nearest_flagged_name,
        "unresolved_red_count": unresolved_red,
        "unresolved_amber_count": unresolved_amber,
        "active_plot_count": len(active),
        "total_active_area_ha": round(total_active_ha, 4),
    }


def evaluate_batch_volume_and_ledger(
    batch: dict[str, Any],
    active_plots: list[dict[str, Any]],
    annual_ledger: list[dict[str, Any]],
    *,
    rule_pack: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute deterministic RRISL 3-zone yield, NAR check, and cumulative per-plot ledger checks."""
    hs_code = str(batch.get("hs_code") or "4001").strip() or "4001"
    net_mass_kg = max(0.0, float(batch.get("net_mass_kg") or 0.0))
    ratio = float(batch.get("commodity_content_ratio") or 1.0)
    if ratio <= 0.0 or ratio > 1.0:
        ratio = 1.0
    harvest_days = int(batch.get("harvest_days") or 365)
    harvest_days = max(1, min(366, harvest_days))
    sup_val = batch.get("supplementary_unit_value")
    sup_int = int(sup_val) if sup_val is not None else None

    yield_cfg = (rule_pack or {}).get("rrisl_yield_kg_per_ha_yr") or {}
    green_max = float(yield_cfg.get("green_max", DEFAULT_GREEN_MAX))
    amber_max = float(yield_cfg.get("amber_max", DEFAULT_AMBER_MAX))

    total_area_ha = sum(max(0.0, float(p.get("area_ha") or 0.0)) for p in active_plots)
    nar_check = check_nar_requirement(hs_code, sup_int, rule_pack=rule_pack)
    implied_dry_kg = round(net_mass_kg * ratio, 3)

    ledger_by_key = {
        str(entry.get("plot_key") or ""): entry
        for entry in annual_ledger
        if entry.get("plot_key")
    }

    if total_area_ha <= 0 or net_mass_kg <= 0:
        export_blocked = (not nar_check.valid) or (net_mass_kg > 0 and total_area_ha <= 0)
        message = (
            "Add active mapped plots with positive area to evaluate RRISL annual yield."
            if total_area_ha <= 0
            else "Enter a positive shipment net mass (kg) to evaluate RRISL yield."
        )
        if not nar_check.valid:
            message = f"{message} {nar_check.message}"
        return {
            "hs_code": hs_code,
            "net_mass_kg": round(net_mass_kg, 3),
            "commodity_content_ratio": round(ratio, 4),
            "implied_dry_nr_kg": implied_dry_kg,
            "total_area_ha": round(total_area_ha, 6),
            "harvest_days": harvest_days,
            "annualized_yield_kg_ha_yr": 0.0,
            "prior_approved_dry_kg": 0.0,
            "cumulative_dry_nr_kg": implied_dry_kg,
            "cumulative_yield_kg_ha_yr": 0.0,
            "effective_yield_kg_ha_yr": 0.0,
            "normal_annual_capacity_kg": round(green_max * total_area_ha, 2),
            "ceiling_annual_capacity_kg": round(amber_max * total_area_ha, 2),
            "zone": "RED" if (net_mass_kg > 0 and total_area_ha <= 0) else "GREEN",
            "nar_check": nar_check.model_dump(mode="json"),
            "export_blocked": export_blocked,
            "cumulative_reuse_blocked": False,
            "flagged_plot_keys": [],
            "plot_allocations": [],
            "message": message,
        }

    # Compute per-plot allocation and aggregate per plot_key before checking cumulative annual ledger
    plot_allocations: list[dict[str, Any]] = []
    flagged_plot_keys: list[str] = []
    total_prior_approved = 0.0
    seen_prior_keys: set[str] = set()
    batch_dry_by_key: dict[str, float] = {}
    key_area_by_key: dict[str, float] = {}
    pending_rows: list[tuple[dict[str, Any], str, float, float, float]] = []

    for plot in active_plots:
        area_ha = max(0.0, float(plot.get("area_ha") or 0.0))
        explicit_alloc = _safe_float(plot.get("allocated_commodity_mass_kg"))
        if explicit_alloc is not None and explicit_alloc > 0:
            batch_plot_dry_kg = round(explicit_alloc * ratio, 3)
        else:
            batch_plot_dry_kg = round(implied_dry_kg * (area_ha / total_area_ha), 3)

        plot_key = derive_plot_ledger_key(plot)
        ledger_entry = ledger_by_key.get(plot_key)
        prior_dry_kg = float((ledger_entry or {}).get("total_approved_dry_kg") or 0.0)
        if plot_key not in seen_prior_keys:
            total_prior_approved += prior_dry_kg
            seen_prior_keys.add(plot_key)

        batch_dry_by_key[plot_key] = batch_dry_by_key.get(plot_key, 0.0) + batch_plot_dry_kg
        if plot_key not in key_area_by_key or area_ha > key_area_by_key[plot_key]:
            key_area_by_key[plot_key] = area_ha
        pending_rows.append((plot, plot_key, area_ha, batch_plot_dry_kg, prior_dry_kg))

    max_plot_cumulative_yield = 0.0
    for plot, plot_key, area_ha, batch_plot_dry_kg, prior_dry_kg in pending_rows:
        agg_batch_dry_kg = round(batch_dry_by_key[plot_key], 3)
        effective_plot_area = key_area_by_key.get(plot_key, area_ha) or area_ha
        cumulative_dry_kg = round(prior_dry_kg + agg_batch_dry_kg, 3)
        cumulative_yield = (
            round(cumulative_dry_kg / effective_plot_area, 2) if effective_plot_area > 0 else 0.0
        )
        if cumulative_yield > max_plot_cumulative_yield:
            max_plot_cumulative_yield = cumulative_yield

        if cumulative_yield > amber_max:
            plot_zone = "RED"
            if plot_key not in flagged_plot_keys:
                flagged_plot_keys.append(plot_key)
        elif cumulative_yield > green_max:
            plot_zone = "AMBER"
        else:
            plot_zone = "GREEN"

        plot_allocations.append(
            {
                "plot_id": plot.get("plot_id"),
                "plot_ref": plot.get("plot_ref"),
                "plot_key": plot_key,
                "area_ha": round(area_ha, 4),
                "batch_allocated_dry_kg": batch_plot_dry_kg,
                "prior_approved_dry_kg": round(prior_dry_kg, 3),
                "cumulative_dry_kg": cumulative_dry_kg,
                "cumulative_yield_kg_ha_yr": cumulative_yield,
                "zone": plot_zone,
            }
        )

    batch_rrisl = evaluate_rrisl_yield(
        net_mass_kg=net_mass_kg,
        commodity_content_ratio=ratio,
        total_area_ha=total_area_ha,
        harvest_days=harvest_days,
        hs_code=hs_code,
        supplementary_unit_value=sup_int,
        prior_approved_dry_kg=total_prior_approved,
        rule_pack=rule_pack,
    )

    result = batch_rrisl.model_dump(mode="json")
    cumulative_reuse_blocked = len(flagged_plot_keys) > 0
    if cumulative_reuse_blocked:
        result["zone"] = "RED"
        result["export_blocked"] = True
        result["effective_yield_kg_ha_yr"] = max(
            float(result["effective_yield_kg_ha_yr"]),
            max_plot_cumulative_yield,
        )
        result["message"] = (
            f"Cumulative annual ledger check blocked export: plot(s) {', '.join(flagged_plot_keys)} "
            f"reach {max_plot_cumulative_yield:.2f} kg/ha/yr, exceeding the {amber_max:.0f} kg/ha/yr "
            "RRISL annual ceiling across shipments."
        )
        if not nar_check.valid:
            result["message"] = f"{result['message']} {nar_check.message}"

    result["cumulative_reuse_blocked"] = cumulative_reuse_blocked
    result["flagged_plot_keys"] = flagged_plot_keys
    result["plot_allocations"] = plot_allocations
    return result


def build_watchdog_sweep(
    batch_plot_pairs: list[tuple[dict[str, Any], list[dict[str, Any]]]],
) -> dict[str, Any]:
    """Rank WDPA reserve overlaps and post-2020 clearing alerts with anonymized incident cards (F-23)."""
    candidates: list[tuple[tuple[int, int, float, float], dict[str, Any]]] = []

    for batch, plots in batch_plot_pairs:
        batch_id = str(batch.get("batch_id") or "")
        batch_label = str(batch.get("label") or batch_id)
        for plot in plots:
            if plot.get("removed_from_shipment"):
                continue

            verdict = effective_plot_verdict(plot)
            wdpa_overlap = bool(plot.get("wdpa_overlap"))
            loss_ha = max(0.0, float(plot.get("post_2020_loss_ha") or 0.0))
            dist_km = _safe_float(plot.get("nearest_reserve_km"))
            within_buffer = dist_km is not None and dist_km <= 3.0

            if not (wdpa_overlap or verdict == "RED" or loss_ha > 0 or within_buffer):
                continue

            reserve_name = str(plot.get("nearest_reserve_name") or "Sri Lanka Protected Reserve")
            district = str(plot.get("district") or "Unknown District")
            gn_division = str(plot.get("admin_unit") or plot.get("gn_division") or "Unknown GN")
            ds_division = str(plot.get("ds_division") or "")
            plot_ref = str(plot.get("plot_ref") or plot.get("plot_id") or "PLOT")
            area_ha = round(max(0.0, float(plot.get("area_ha") or 0.0)), 2)
            loss_year = plot.get("loss_year")

            severity = "RED" if (wdpa_overlap or verdict == "RED") else "AMBER"
            if wdpa_overlap:
                summary = (
                    f"{plot_ref} ({gn_division}, {district}) overlaps {reserve_name} "
                    f"with {loss_ha:.2f} ha post-2020 clearing."
                )
            elif verdict == "RED":
                summary = (
                    f"{plot_ref} ({gn_division}, {district}) flagged RED ({plot.get('verdict_rule_id')}) "
                    f"with {loss_ha:.2f} ha post-2020 canopy loss."
                )
            elif loss_ha > 0:
                summary = (
                    f"{plot_ref} ({gn_division}, {district}) shows {loss_ha:.2f} ha post-2020 canopy change "
                    f"({plot.get('permit_type') or 'permit review'})."
                )
            else:
                km_val = dist_km if dist_km is not None else 0.0
                summary = (
                    f"{plot_ref} ({gn_division}, {district}) sits {km_val:.1f} km from {reserve_name} "
                    "(3.0 km monitoring buffer)."
                )

            wa_text = (
                f"Forest Watch Alert ({severity}): {summary} "
                "No farmer personal data included."
            )
            wa_me_url = f"https://wa.me/?text={quote(wa_text)}"

            anonymized_incident_card = {
                "alert_id": f"alert-{batch_id}-{plot.get('plot_id')}",
                "severity": severity,
                "rule_id": plot.get("verdict_rule_id"),
                "district": district,
                "ds_division": ds_division or None,
                "gn_division": gn_division,
                "area_ha": area_ha,
                "wdpa_overlap": wdpa_overlap,
                "nearest_reserve_name": reserve_name,
                "nearest_reserve_km": round(dist_km, 2) if dist_km is not None else None,
                "post_2020_loss_ha": round(loss_ha, 4),
                "loss_year": loss_year,
                "pii_redacted": True,
                "excluded_fields": ["farmer_name", "nic", "phone", "permit_code", "commercial_pricing"],
            }

            alert_obj = {
                "alert_id": f"alert-{batch_id}-{plot.get('plot_id')}",
                "batch_id": batch_id,
                "batch_label": batch_label,
                "plot_id": plot.get("plot_id"),
                "plot_ref": plot_ref,
                "severity": severity,
                "is_buffer_monitoring": bool(
                    verdict == "GREEN" and not wdpa_overlap and loss_ha <= 0 and within_buffer
                ),
                "district": district,
                "gn_division": gn_division,
                "wdpa_overlap": wdpa_overlap,
                "nearest_reserve_name": reserve_name,
                "nearest_reserve_km": round(dist_km, 2) if dist_km is not None else None,
                "post_2020_loss_ha": round(loss_ha, 4),
                "loss_year": loss_year,
                "summary": summary,
                "wa_me_url": wa_me_url,
                "anonymized_incident_card": anonymized_incident_card,
            }

            sort_key = (
                0 if wdpa_overlap else 1,
                0 if severity == "RED" else 1,
                -loss_ha,
                dist_km if dist_km is not None else 9999.0,
            )
            candidates.append((sort_key, alert_obj))

    candidates.sort(key=lambda item: item[0])
    alerts = [item[1] for item in candidates]
    return redact_pii(
        {
            "total_alerts": len(alerts),
            "red_alerts": sum(1 for a in alerts if a["severity"] == "RED"),
            "amber_alerts": sum(1 for a in alerts if a["severity"] == "AMBER"),
            "alerts": alerts,
        }
    )
