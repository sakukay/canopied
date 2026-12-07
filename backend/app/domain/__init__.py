"""Deterministic compliance domain rules and geometry helpers."""

from app.domain.arp import (
    AreaComparisonResult,
    compare_deed_vs_gps_area,
    convert_arp_to_ha,
    convert_ha_to_arp,
    parse_arp_string,
)
from app.domain.geometry import (
    FeatureCollectionValidationResult,
    GeometryIssue,
    GeometryValidationResult,
    compute_geodesic_area_ha,
    compute_geometry_hash,
    validate_traces_feature_collection,
    validate_traces_geometry,
)
from app.domain.gis_index import (
    GISIndex,
    HDXLookupResult,
    WDPACheckResult,
    WDPAReserveMatch,
)
from app.domain.permit import (
    DecodedPermit,
    FourWayConsistencyResult,
    check_four_way_consistency,
    decode_rdd_permit,
)
from app.domain.pii import (
    PIIRedactingLogFilter,
    contains_unmasked_pii,
    redact_pii,
    redact_pii_in_text,
)
from app.domain.remediation import (
    ChecklistItem,
    FixCard,
    RC123Checklist,
    build_fix_card,
    build_rc123_checklist,
)
from app.domain.rrisl import (
    NARCheckResult,
    RRISLYieldResult,
    check_nar_requirement,
    evaluate_rrisl_yield,
    resolve_bom_ratio,
)
from app.domain.rule_pack import load_rule_pack
from app.domain.verdict import (
    ExplainedVerdict,
    VerdictInput,
    VerdictResult,
    attach_explanation,
    evaluate_deterministic_verdict,
)

__all__ = [
    "AreaComparisonResult",
    "ChecklistItem",
    "DecodedPermit",
    "ExplainedVerdict",
    "FeatureCollectionValidationResult",
    "FixCard",
    "FourWayConsistencyResult",
    "GISIndex",
    "GeometryIssue",
    "GeometryValidationResult",
    "HDXLookupResult",
    "NARCheckResult",
    "PIIRedactingLogFilter",
    "RC123Checklist",
    "RRISLYieldResult",
    "VerdictInput",
    "VerdictResult",
    "WDPACheckResult",
    "WDPAReserveMatch",
    "attach_explanation",
    "build_fix_card",
    "build_rc123_checklist",
    "check_four_way_consistency",
    "check_nar_requirement",
    "compare_deed_vs_gps_area",
    "compute_geodesic_area_ha",
    "compute_geometry_hash",
    "contains_unmasked_pii",
    "convert_arp_to_ha",
    "convert_ha_to_arp",
    "decode_rdd_permit",
    "evaluate_deterministic_verdict",
    "evaluate_rrisl_yield",
    "load_rule_pack",
    "parse_arp_string",
    "redact_pii",
    "redact_pii_in_text",
    "resolve_bom_ratio",
    "validate_traces_feature_collection",
    "validate_traces_geometry",
]
