"""Cross-tenant isolation, immutability, and Firestore security rules tests."""

from __future__ import annotations

import pytest
from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import (
    DuplicateIdempotencyKeyError,
    ImmutableBatchError,
    InMemoryFirestoreRepository,
)
from app.main import create_app
from fastapi.testclient import TestClient


def _make_test_app() -> tuple[TestClient, InMemoryFirestoreRepository]:
    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    repo = InMemoryFirestoreRepository()
    app = create_app(settings=settings, repo=repo)
    return TestClient(app), repo


def test_cross_tenant_isolation_via_api_and_repo() -> None:
    client, repo = _make_test_app()
    batch = repo.create_batch(
        "tenant_a",
        {"label": "Kalutara Lot A", "idempotency_key": "idem-a-1"},
    )

    with client:
        unauth = client.get(f"/api/v1/workspace/batches/{batch['batch_id']}")
        assert unauth.status_code == 401

        tenant_b_get = client.get(
            f"/api/v1/workspace/batches/{batch['batch_id']}",
            headers={"Authorization": "Bearer test-uid:tenant_b"},
        )
        assert tenant_b_get.status_code == 404

        tenant_b_list = client.get(
            "/api/v1/workspace/batches",
            headers={"Authorization": "Bearer test-uid:tenant_b"},
        )
        assert tenant_b_list.status_code == 200
        assert tenant_b_list.json()["batches"] == []

        tenant_a_get = client.get(
            f"/api/v1/workspace/batches/{batch['batch_id']}",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
        assert tenant_a_get.status_code == 200
        assert tenant_a_get.json()["label"] == "Kalutara Lot A"

    assert repo.get_batch("tenant_b", batch["batch_id"]) is None


def test_idempotency_and_approved_batch_immutability() -> None:
    client, repo = _make_test_app()
    draft = repo.create_batch("tenant_a", {"label": "Draft Lot", "idempotency_key": "k-1"})
    approved = repo.create_batch("tenant_a", {"label": "Signed Lot", "idempotency_key": "k-2"})

    with pytest.raises(DuplicateIdempotencyKeyError):
        repo.create_batch("tenant_a", {"label": "Dup", "idempotency_key": "k-1"})

    # Another tenant may reuse the same idempotency_key safely
    other = repo.create_batch("tenant_b", {"label": "Tenant B Lot", "idempotency_key": "k-1"})
    assert other["tenant_uid"] == "tenant_b"

    repo.approve_batch("tenant_a", approved["batch_id"], "Officer Perera", "sha256-abc")

    with pytest.raises(ImmutableBatchError):
        repo.update_batch("tenant_a", approved["batch_id"], {"label": "Tampered"})

    with pytest.raises(ImmutableBatchError):
        repo.upsert_plot("tenant_a", approved["batch_id"], "p1", {"area_ha": 1.2})

    # Reset deletes only draft batches and preserves APPROVED batches
    with client:
        # Tenant B reset must not touch Tenant A's draft or approved batches
        res_b = client.post(
            "/api/v1/workspace/reset",
            headers={"Authorization": "Bearer test-uid:tenant_b"},
        )
        assert res_b.status_code == 200
        assert repo.get_batch("tenant_a", draft["batch_id"]) is not None

        res_a = client.post(
            "/api/v1/workspace/reset",
            headers={"Authorization": "Bearer test-uid:tenant_a"},
        )
        assert res_a.status_code == 200
        assert res_a.json() == {"deleted_draft_batches": 1, "preserved_approved_batches": 1}

    assert repo.get_batch("tenant_a", draft["batch_id"]) is None
    assert repo.get_batch("tenant_a", approved["batch_id"]) is not None


def test_firestore_rules_enforce_tenant_isolation_and_deny_client_writes() -> None:
    rules = (REPO_ROOT / "firestore.rules").read_text(encoding="utf-8")
    assert "allow read, write: if false;" in rules
    assert "allow read: if request.auth != null && request.auth.uid == tenantUid;" in rules
    assert "allow write: if false;" in rules
