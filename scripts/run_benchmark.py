"""Run the 50-plot Sri Lankan benchmark suite and publish the summary scorecard JSON."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import get_settings  # noqa: E402
from app.domain.benchmark_suite import (  # noqa: E402
    build_benchmark_gis_fallback,
    run_50_plot_benchmark,
)
from app.domain.gis_index import GISIndex  # noqa: E402
from app.domain.rule_pack import load_rule_pack  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Execute the 50-plot Sri Lankan EUDR benchmark and write summary JSON."
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=BACKEND_DIR / "app" / "data" / "benchmark_scorecard.json",
        help="Path to write the PII-free summary scorecard JSON.",
    )
    parser.add_argument(
        "--allow-fallback",
        action="store_true",
        help="Allow synthetic fallback GIS index when local backend/data files are missing.",
    )
    args = parser.parse_args()

    settings = get_settings()
    rule_pack = load_rule_pack(settings.rule_pack_path)
    data_dir = settings.resolved_gis_data_dir

    gis_index: GISIndex | None = None
    try:
        gis_index = GISIndex.from_data_dir(data_dir)
    except (FileNotFoundError, RuntimeError) as exc:
        if not args.allow_fallback:
            print(
                f"ERROR: Real local HDX/WDPA datasets not found in {data_dir}: {exc}",
                file=sys.stderr,
            )
            return 1
        gis_index = build_benchmark_gis_fallback()
        print("WARNING: Using synthetic fallback GIS index (--allow-fallback).", file=sys.stderr)

    scorecard, case_results = run_50_plot_benchmark(rule_pack, gis_index=gis_index)
    print(
        f"Benchmark {scorecard.suite_name}: {scorecard.passed_cases}/{scorecard.total_cases} passed | "
        f"GIS={scorecard.gis_mode} ({scorecard.hdx_polygon_count} HDX, {scorecard.wdpa_polygon_count} WDPA) | "
        f"Precision={scorecard.precision_pct}% | Recall={scorecard.recall_pct}% | "
        f"MathErr={scorecard.math_error_rate_pct}% | PIILeak={scorecard.pii_leakage_rate_pct}% | "
        f"TenantIso={scorecard.cross_tenant_isolation_pct}% | "
        f"GISAvg={scorecard.gis_avg_latency_ms}ms | Total={scorecard.total_runtime_ms}ms"
    )
    for cat in scorecard.categories:
        print(
            f"  - {cat.label}: {cat.passed}/{cat.total} passed (avg {cat.avg_latency_ms} ms)"
        )

    failures = [item for item in case_results if not item.passed]
    for fail in failures:
        print(
            f"FAIL [{fail.case_id}] {fail.label}: expected {fail.expected}, got {fail.actual} ({fail.detail})",
            file=sys.stderr,
        )

    if (
        scorecard.failed_cases > 0
        or scorecard.math_error_rate_pct > 0.0
        or scorecard.pii_leakage_rate_pct > 0.0
        or scorecard.cross_tenant_isolation_pct < 100.0
    ):
        return 1

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(scorecard.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote summary scorecard to {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
