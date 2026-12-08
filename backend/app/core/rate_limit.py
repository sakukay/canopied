"""Distributed Firestore-backed per-IP hourly rate limits and daily Gemini budget guard (F-17)."""

from __future__ import annotations

import hashlib
import logging
from datetime import datetime, timedelta, timezone
from typing import NoReturn

from fastapi import HTTPException, Request, status

from app.core.config import Settings
from app.db.firestore_repo import FirestoreRepository
from app.services.ai_gateway import DailyQuotaExceededError

logger = logging.getLogger(__name__)


class RateLimitExceededError(RuntimeError):
    """Raised when a per-IP hourly endpoint quota has been exhausted."""

    def __init__(self, detail: str, *, retry_after_seconds: int) -> None:
        super().__init__(detail)
        self.detail = detail
        self.retry_after_seconds = max(1, int(retry_after_seconds))


def extract_client_ip(request: Request, trusted_proxy_hops: int = 1) -> str:
    """Resolve client IP from rightmost trusted X-Forwarded-For hop or socket peer."""
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        parts = [part.strip() for part in xff.split(",") if part.strip()]
        if parts:
            hops = max(1, int(trusted_proxy_hops))
            if len(parts) >= hops:
                return parts[-hops]
            return parts[0]
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def hourly_bucket_key(scope: str, client_ip: str, now: datetime | None = None) -> str:
    """Build privacy-safe Firestore bucket key hashing client IP to 16 hex chars."""
    current = now or datetime.now(timezone.utc)
    utc_hour = current.astimezone(timezone.utc).strftime("%Y%m%d%H")
    ip_hash = hashlib.sha256((client_ip or "unknown").encode("utf-8")).hexdigest()[:16]
    safe_scope = "".join(ch for ch in scope if ch.isalnum() or ch in {"_", "-"}) or "default"
    return f"rl_{safe_scope}_{utc_hour}_{ip_hash}"


def daily_gemini_bucket_key(now: datetime | None = None) -> str:
    """Build UTC date bucket key matching AIGateway daily cap counter."""
    current = now or datetime.now(timezone.utc)
    return f"daily_gemini:{current.astimezone(timezone.utc).date().isoformat()}"


def seconds_until_next_utc_hour(now: datetime | None = None) -> int:
    """Return whole seconds remaining until the top of the next UTC hour."""
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    next_hour = current.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    return max(1, int((next_hour - current).total_seconds()))


def seconds_until_next_utc_day(now: datetime | None = None) -> int:
    """Return whole seconds remaining until 00:00 UTC tomorrow."""
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    next_day = current.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
    return max(1, int((next_day - current).total_seconds()))


class DistributedRateLimiter:
    """Firestore-backed distributed quota enforcer with refund support for upstream failures."""

    def __init__(self, repo: FirestoreRepository, settings: Settings) -> None:
        self._repo = repo
        self._settings = settings

    def reserve_hourly_quota(
        self,
        scope: str,
        client_ip: str,
        limit: int,
        *,
        now: datetime | None = None,
    ) -> tuple[str, int]:
        """Atomically check and reserve 1 slot in the distributed hourly bucket."""
        effective_limit = max(0, int(limit))
        bucket_key = hourly_bucket_key(scope, client_ip, now=now)
        if effective_limit <= 0:
            raise RateLimitExceededError(
                "Hourly request limit reached for this feature. Please try again later.",
                retry_after_seconds=seconds_until_next_utc_hour(now=now),
            )
        allowed, count = self._repo.check_and_increment_rate_limit(bucket_key, effective_limit)
        if not allowed:
            raise RateLimitExceededError(
                (
                    f"Hourly request limit ({effective_limit}/hr) reached. "
                    "Deterministic map and manual entry remain available; please try again shortly."
                ),
                retry_after_seconds=seconds_until_next_utc_hour(now=now),
            )
        return bucket_key, count

    def refund_hourly_quota(self, bucket_key: str) -> None:
        """Refund a reserved hourly slot when an upstream AI or satellite call fails."""
        if not bucket_key:
            return
        try:
            self._repo.decrement_rate_limit(bucket_key)
        except Exception as exc:
            logger.warning("Hourly quota refund failed for %s: %s", bucket_key, type(exc).__name__)

    def check_daily_gemini_cap(self, *, now: datetime | None = None) -> None:
        """Verify global DAILY_GEMINI_CAP has not been exhausted."""
        cap = int(self._settings.daily_gemini_cap)
        if cap <= 0:
            raise DailyQuotaExceededError(
                "Daily AI document budget reached. Deterministic map, WDPA, and manual checks remain available."
            )
        used = self._repo.get_rate_limit_count(daily_gemini_bucket_key(now=now))
        if used >= cap:
            raise DailyQuotaExceededError(
                "Daily AI document budget reached. Deterministic map, WDPA, and manual checks remain available."
            )

    def get_daily_gemini_usage(self, *, now: datetime | None = None) -> dict[str, int]:
        """Return used, cap, and remaining daily AI call budget."""
        cap = max(0, int(self._settings.daily_gemini_cap))
        used = max(0, int(self._repo.get_rate_limit_count(daily_gemini_bucket_key(now=now))))
        return {
            "used": used,
            "cap": cap,
            "remaining": max(0, cap - used),
        }


def raise_rate_limit_http_error(
    exc: RateLimitExceededError | DailyQuotaExceededError,
) -> NoReturn:
    """Convert quota exhaustion errors into calm 429 HTTPException with Retry-After."""
    if isinstance(exc, RateLimitExceededError):
        retry_after = exc.retry_after_seconds
    else:
        retry_after = seconds_until_next_utc_day()
    raise HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail=str(exc),
        headers={"Retry-After": str(retry_after)},
    ) from exc
