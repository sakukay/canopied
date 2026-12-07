"""Server-side authentication and runtime security guards."""

from __future__ import annotations

import firebase_admin
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from firebase_admin import auth as firebase_auth
from firebase_admin import credentials
from pydantic import BaseModel

from app.core.config import Settings, get_settings

_bearer_scheme = HTTPBearer(auto_error=False)


class AuthenticatedUser(BaseModel):
    """Verified caller identity extracted from Firebase ID token or test bearer."""

    uid: str
    email: str | None = None


def validate_runtime_security(settings: Settings) -> None:
    """Block unsafe auth configurations in production environments."""
    if settings.environment == "production" and settings.auth_mode == "test":
        raise RuntimeError("AUTH_MODE=test is strictly forbidden when ENVIRONMENT=production.")


def ensure_firebase_app(settings: Settings) -> firebase_admin.App:
    """Return initialized Firebase Admin app, initializing lazily if needed."""
    try:
        return firebase_admin.get_app()
    except ValueError:
        options = {"projectId": settings.firebase_project_id} if settings.firebase_project_id else None
        if settings.google_application_credentials:
            cred = credentials.Certificate(settings.google_application_credentials)
            return firebase_admin.initialize_app(cred, options=options)
        return firebase_admin.initialize_app(options=options)


def _verify_test_token(token: str) -> AuthenticatedUser:
    if not token.startswith("test-uid:"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid test authorization token.",
        )
    uid = token.removeprefix("test-uid:").strip()
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Empty tenant UID in test authorization token.",
        )
    return AuthenticatedUser(uid=uid, email=f"{uid}@test.local")


def _verify_firebase_token(token: str, settings: Settings) -> AuthenticatedUser:
    try:
        app = ensure_firebase_app(settings)
        decoded = firebase_auth.verify_id_token(token, app=app)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Firebase authentication token.",
        ) from exc

    uid = str(decoded.get("uid") or "").strip()
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authenticated token missing uid claim.",
        )
    return AuthenticatedUser(uid=uid, email=decoded.get("email"))


async def get_current_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> AuthenticatedUser:
    """Resolve and verify the authenticated tenant user from Bearer token."""
    settings: Settings = getattr(request.app.state, "settings", None) or get_settings()
    if creds is None or not creds.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    if settings.auth_mode == "test":
        return _verify_test_token(creds.credentials)
    return _verify_firebase_token(creds.credentials, settings)
