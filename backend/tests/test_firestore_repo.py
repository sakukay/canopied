"""Cross-tenant isolation, immutability, and Firestore security rules tests."""

from __future__ import annotations

import pytest
from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import (
    CloudFirestoreRepository,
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


def test_cloud_firestore_delete_batch_uses_transactional_reads_before_writes() -> None:
    events: list[tuple[str, str, bool]] = []

    class _FakeSnap:
        def __init__(self, doc_ref: object, data: dict[str, str] | None, exists: bool = True) -> None:
            self.reference = doc_ref
            self._data = data
            self.exists = exists

        def to_dict(self) -> dict[str, str] | None:
            return self._data

    class _FakeTxn:
        def __init__(self) -> None:
            self._read_only = False
            self._id = b"fake-txn"
            self._max_attempts = 1
            self.deleted_refs: list[object] = []

        def _begin(self, retry_id: object = None) -> None:
            _ = retry_id

        def _clean_up(self) -> None:
            return None

        def _commit(self) -> list[object]:
            return []

        def _rollback(self) -> None:
            return None

        def delete(self, doc_ref: object) -> None:
            events.append(("delete", str(doc_ref), True))
            self.deleted_refs.append(doc_ref)

    class _FakePlotsCollection:
        def __init__(self, batch_id: str, plot_ids: list[str]) -> None:
            self._batch_id = batch_id
            self._plot_ids = plot_ids

        def stream(self, *, transaction: object = None) -> list[_FakeSnap]:
            events.append(("plots_stream", self._batch_id, transaction is not None))
            return [
                _FakeSnap(f"plot:{self._batch_id}:{pid}", {"plot_id": pid})
                for pid in self._plot_ids
            ]

    class _FakeBatchRef:
        def __init__(self, batch_id: str, status_val: str | None, plot_ids: list[str]) -> None:
            self._batch_id = batch_id
            self._status_val = status_val
            self._plot_ids = plot_ids

        def __str__(self) -> str:
            return f"batch:{self._batch_id}"

        def get(self, *, transaction: object = None) -> _FakeSnap:
            events.append(("batch_get", self._batch_id, transaction is not None))
            if self._status_val is None:
                return _FakeSnap(self, None, exists=False)
            return _FakeSnap(self, {"batch_id": self._batch_id, "status": self._status_val}, exists=True)

        def collection(self, name: str) -> _FakePlotsCollection:
            assert name == "plots"
            return _FakePlotsCollection(self._batch_id, self._plot_ids)

    class _FakeClient:
        def __init__(self, batch_refs: dict[str, _FakeBatchRef]) -> None:
            self._batch_refs = batch_refs
            self.last_txn: _FakeTxn | None = None

        def transaction(self) -> _FakeTxn:
            self.last_txn = _FakeTxn()
            return self.last_txn

        def collection(self, name: str) -> object:
            assert name == "workspaces"
            batch_refs = self._batch_refs

            class _Workspaces:
                def document(self, tenant_uid: str) -> object:
                    assert tenant_uid == "tenant_a"

                    class _TenantDoc:
                        def collection(self, sub: str) -> object:
                            assert sub == "batches"

                            class _Batches:
                                def document(self, batch_id: str) -> _FakeBatchRef:
                                    return batch_refs[batch_id]

                            return _Batches()

                    return _TenantDoc()

            return _Workspaces()

    settings = Settings(_env_file=None, environment="test", auth_mode="test")
    repo = CloudFirestoreRepository(settings)

    # 1. Draft batch reads batch & plots transactionally before any delete
    draft_ref = _FakeBatchRef("b-draft", "READY", ["p1", "p2"])
    approved_ref = _FakeBatchRef("b-approved", "APPROVED", ["p3"])
    missing_ref = _FakeBatchRef("b-missing", None, [])
    fake_client = _FakeClient(
        {
            "b-draft": draft_ref,
            "b-approved": approved_ref,
            "b-missing": missing_ref,
        }
    )
    repo._client = fake_client

    assert repo.delete_batch("tenant_a", "b-draft") is True
    assert events == [
        ("batch_get", "b-draft", True),
        ("plots_stream", "b-draft", True),
        ("delete", "plot:b-draft:p1", True),
        ("delete", "plot:b-draft:p2", True),
        ("delete", "batch:b-draft", True),
    ]

    # 2. Missing batch returns False with zero deletes
    events.clear()
    assert repo.delete_batch("tenant_a", "b-missing") is False
    assert events == [("batch_get", "b-missing", True)]

    # 3. APPROVED batch raises ImmutableBatchError with zero deletes
    events.clear()
    with pytest.raises(ImmutableBatchError):
        repo.delete_batch("tenant_a", "b-approved")
    assert events == [("batch_get", "b-approved", True)]
