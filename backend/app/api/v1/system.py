"""System benchmark and compliance disclosure endpoints (F-20)."""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Request

from app.core.config import BACKEND_DIR, Settings
from app.core.rate_limit import (
    DistributedRateLimiter,
    RateLimitExceededError,
    extract_client_ip,
    raise_rate_limit_http_error,
)
from app.domain.benchmark_suite import (
    BenchmarkScorecard,
    SystemBenchmarkResponse,
    build_system_benchmark_response,
    load_baked_scorecard,
    run_50_plot_benchmark,
)
from app.domain.gis_index import GISIndex
from app.domain.rule_pack import load_rule_pack

router = APIRouter(prefix="/system", tags=["system"])

_BAKED_SCORECARD_PATH: Path = BACKEND_DIR / "app" / "data" / "benchmark_scorecard.json"


def _resolve_scorecard(request: Request, rule_pack: dict) -> BenchmarkScorecard:
    cached: BenchmarkScorecard | None = getattr(request.app.state, "benchmark_scorecard", None)
    if cached is not None:
        return cached

    gis_index: GISIndex | None = getattr(request.app.state, "gis_index", None)
    if gis_index is not None and gis_index.is_loaded:
        scorecard, _ = run_50_plot_benchmark(rule_pack, gis_index=gis_index)
        request.app.state.benchmark_scorecard = scorecard
        return scorecard

    baked = load_baked_scorecard(_BAKED_SCORECARD_PATH)
    if baked is not None:
        request.app.state.benchmark_scorecard = baked
        return baked

    scorecard, _ = run_50_plot_benchmark(rule_pack, gis_index=None)
    request.app.state.benchmark_scorecard = scorecard
    return scorecard


@router.get("/benchmark", response_model=SystemBenchmarkResponse)
async def get_system_benchmark(request: Request) -> SystemBenchmarkResponse:
    """Return latest 50-plot Sri Lankan benchmark scorecard, PDPA 2022 notice, and roadmap."""
    settings: Settings = request.app.state.settings
    rate_limiter: DistributedRateLimiter | None = getattr(request.app.state, "rate_limiter", None)
    if rate_limiter is not None:
        try:
            rate_limiter.reserve_hourly_quota(
                "public_read",
                extract_client_ip(request, settings.trusted_proxy_hops),
                settings.rate_limit_public_read_per_hour,
            )
        except RateLimitExceededError as exc:
            raise_rate_limit_http_error(exc)

    rule_pack = getattr(request.app.state, "rule_pack", None) or load_rule_pack(settings.rule_pack_path)
    scorecard = _resolve_scorecard(request, rule_pack)
    return build_system_benchmark_response(
        scorecard,
        rule_pack,
        billed_api_tier=settings.gemini_billed_tier,
    )
