"""Tenant-isolated Firestore repository and in-memory test implementation."""

from __future__ import annotations

from abc import ABC, abstractmethod
from copy import deepcopy
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from app.core.auth import ensure_firebase_app
from app.core.config import Settings
from app.domain.pii import redact_pii_in_text

_ALLOWED_ORG_TYPES = frozenset({"exporter", "auditor", "ngo", "government"})
_PHASE1_RULE_PACKS = ["EUDR_SL_RUBBER_2026"]
_PHASE1_MODULES = ["forest_map", "volume_checks", "traces_export", "watchdog_sweep"]


def _sanitize_org_name(org_name: str | None) -> str:
    cleaned = redact_pii_in_text(" ".join((org_name or "").split())).strip()
    if not cleaned:
        return "Workspace"
    return cleaned[:120]


def _normalize_org_type(org_type: str | None) -> str:
    candidate = (org_type or "").strip().lower()
    return candidate if candidate in _ALLOWED_ORG_TYPES else "exporter"


class ImmutableBatchError(Exception):
    """Raised when attempting to modify or delete a signed APPROVED batch."""


class DuplicateIdempotencyKeyError(Exception):
    """Raised when a duplicate idempotency_key is submitted for the same tenant."""


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class FirestoreRepository(ABC):
    """Repository interface matching Cloud Firestore multi-tenant schema."""

    @abstractmethod
    def ping(self) -> bool:
        """Check whether persistence storage is reachable."""

    @abstractmethod
    def get_workspace(self, tenant_uid: str) -> dict[str, Any] | None:
        """Fetch /workspaces/{tenant_uid} metadata if it exists."""

    @abstractmethod
    def ensure_workspace(
        self,
        tenant_uid: str,
        org_name: str = "Workspace",
        org_type: str = "exporter",
    ) -> dict[str, Any]:
        """Get or initialize /workspaces/{tenant_uid} with safe Phase 1 defaults."""

    @abstractmethod
    def update_workspace_profile(
        self,
        tenant_uid: str,
        *,
        org_name: str | None = None,
        org_type: str | None = None,
    ) -> dict[str, Any]:
        """Update mutable organisation profile fields on /workspaces/{tenant_uid}."""

    @abstractmethod
    def create_batch(self, tenant_uid: str, batch_data: dict[str, Any]) -> dict[str, Any]:
        """Create a tenant-scoped batch, enforcing idempotency_key uniqueness."""

    @abstractmethod
    def get_batch(self, tenant_uid: str, batch_id: str) -> dict[str, Any] | None:
        """Fetch a batch strictly scoped to tenant_uid."""

    @abstractmethod
    def get_batch_by_idempotency_key(
        self,
        tenant_uid: str,
        idempotency_key: str,
    ) -> dict[str, Any] | None:
        """Fetch an existing tenant batch matching idempotency_key, if any."""

    @abstractmethod
    def list_batches(
        self,
        tenant_uid: str,
        limit: int = 25,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        """List paginated batches belonging strictly to tenant_uid."""

    @abstractmethod
    def approve_batch(
        self,
        tenant_uid: str,
        batch_id: str,
        signed_by_name: str,
        dossier_sha256: str,
    ) -> dict[str, Any] | None:
        """Mark a batch APPROVED so subsequent edits or resets cannot mutate it."""

    @abstractmethod
    def update_batch(
        self,
        tenant_uid: str,
        batch_id: str,
        updates: dict[str, Any],
    ) -> dict[str, Any] | None:
        """Update an unsigned DRAFT/PROCESSING/READY batch; reject APPROVED batches."""

    @abstractmethod
    def delete_batch(self, tenant_uid: str, batch_id: str) -> bool:
        """Delete an unsigned batch and its plots; reject APPROVED batches."""

    @abstractmethod
    def reset_workspace_drafts(self, tenant_uid: str) -> dict[str, int]:
        """Delete only unsigned/demo batches for tenant_uid; preserve APPROVED batches."""

    @abstractmethod
    def upsert_plot(
        self,
        tenant_uid: str,
        batch_id: str,
        plot_id: str,
        plot_data: dict[str, Any],
    ) -> dict[str, Any]:
        """Write a plot document under /workspaces/{tenant_uid}/batches/{batch_id}/plots."""

    @abstractmethod
    def get_plot(self, tenant_uid: str, batch_id: str, plot_id: str) -> dict[str, Any] | None:
        """Fetch a single plot document strictly scoped to tenant_uid and batch_id."""

    @abstractmethod
    def update_plot_thumbnails(
        self,
        tenant_uid: str,
        batch_id: str,
        plot_id: str,
        *,
        thumb_2020_url: str | None = None,
        thumb_2026_url: str | None = None,
    ) -> dict[str, Any] | None:
        """Merge non-null thumbnail URLs onto an unsigned plot document without altering verdicts."""

    @abstractmethod
    def list_plots(self, tenant_uid: str, batch_id: str) -> list[dict[str, Any]]:
        """List plots under a tenant-owned batch."""

    @abstractmethod
    def get_annual_ledger(self, tenant_uid: str, year: int) -> list[dict[str, Any]]:
        """Return annual ledger entries strictly scoped to tenant_uid."""

    @abstractmethod
    def record_annual_ledger(
        self,
        tenant_uid: str,
        year: int,
        plot_key: str,
        added_dry_kg: float,
        area_ha: float,
        batch_id: str,
    ) -> dict[str, Any]:
        """Atomically accumulate approved dry rubber kg in tenant annual ledger."""

    @abstractmethod
    def get_satellite_cache(self, geometry_hash: str) -> dict[str, Any] | None:
        """Read cached satellite metadata from /satellite_cache/{geometry_hash}."""

    @abstractmethod
    def set_satellite_cache(self, geometry_hash: str, payload: dict[str, Any]) -> None:
        """Store cached satellite metadata in /satellite_cache/{geometry_hash}."""

    @abstractmethod
    def merge_satellite_cache_thumbnails(
        self,
        geometry_hash: str,
        *,
        thumb_2020_url: str | None = None,
        thumb_2026_url: str | None = None,
    ) -> bool:
        """Merge non-null thumbnail URLs into an existing satellite_cache entry without clobbering."""

    def get_rate_limit_count(self, bucket_key: str) -> int:
        """Read current distributed counter value without incrementing."""
        return 0

    @abstractmethod
    def check_and_increment_rate_limit(
        self,
        bucket_key: str,
        limit: int,
    ) -> tuple[bool, int]:
        """Check and increment a distributed counter; returns (allowed, new_count)."""

    @abstractmethod
    def decrement_rate_limit(self, bucket_key: str) -> int:
        """Atomically decrement a distributed counter (clamped >= 0); returns new count."""


class InMemoryFirestoreRepository(FirestoreRepository):
    """Deterministic tenant-isolated in-memory repository for AUTH_MODE=test."""

    def __init__(self) -> None:
        self._workspaces: dict[str, dict[str, Any]] = {}
        self._batches: dict[str, dict[str, dict[str, Any]]] = {}
        self._plots: dict[str, dict[str, dict[str, dict[str, Any]]]] = {}
        self._ledger: dict[str, dict[str, dict[str, Any]]] = {}
        self._satellite_cache: dict[str, dict[str, Any]] = {}
        self._rate_limits: dict[str, int] = {}

    def ping(self) -> bool:
        return True

    def get_workspace(self, tenant_uid: str) -> dict[str, Any] | None:
        ws = self._workspaces.get(tenant_uid)
        return deepcopy(ws) if ws is not None else None

    def ensure_workspace(
        self,
        tenant_uid: str,
        org_name: str = "Workspace",
        org_type: str = "exporter",
    ) -> dict[str, Any]:
        if tenant_uid not in self._workspaces:
            self._workspaces[tenant_uid] = {
                "tenant_uid": tenant_uid,
                "org_name": _sanitize_org_name(org_name),
                "org_type": _normalize_org_type(org_type),
                "role": "member",
                "active_rule_packs": list(_PHASE1_RULE_PACKS),
                "enabled_modules": list(_PHASE1_MODULES),
                "created_at": _utc_now_iso(),
            }
        return deepcopy(self._workspaces[tenant_uid])

    def update_workspace_profile(
        self,
        tenant_uid: str,
        *,
        org_name: str | None = None,
        org_type: str | None = None,
    ) -> dict[str, Any]:
        ws = self.ensure_workspace(tenant_uid)
        record = self._workspaces[tenant_uid]
        if org_name is not None:
            record["org_name"] = _sanitize_org_name(org_name)
        if org_type is not None:
            record["org_type"] = _normalize_org_type(org_type)
        record["updated_at"] = _utc_now_iso()
        ws.update(record)
        return deepcopy(record)

    def create_batch(self, tenant_uid: str, batch_data: dict[str, Any]) -> dict[str, Any]:
        self.ensure_workspace(tenant_uid)
        tenant_batches = self._batches.setdefault(tenant_uid, {})
        idempotency_key = batch_data.get("idempotency_key")
        if idempotency_key:
            for existing in tenant_batches.values():
                if existing.get("idempotency_key") == idempotency_key:
                    raise DuplicateIdempotencyKeyError(
                        f"Duplicate idempotency_key for tenant: {idempotency_key}"
                    )

        batch_id = str(batch_data.get("batch_id") or uuid4().hex[:12])
        record = {
            "batch_id": batch_id,
            "tenant_uid": tenant_uid,
            "status": "DRAFT",
            "is_sample": False,
            "created_at": _utc_now_iso(),
            **deepcopy(batch_data),
        }
        record["batch_id"] = batch_id
        record["tenant_uid"] = tenant_uid
        tenant_batches[batch_id] = record
        return deepcopy(record)

    def get_batch(self, tenant_uid: str, batch_id: str) -> dict[str, Any] | None:
        record = self._batches.get(tenant_uid, {}).get(batch_id)
        return deepcopy(record) if record is not None else None

    def get_batch_by_idempotency_key(
        self,
        tenant_uid: str,
        idempotency_key: str,
    ) -> dict[str, Any] | None:
        if not idempotency_key:
            return None
        for existing in self._batches.get(tenant_uid, {}).values():
            if existing.get("idempotency_key") == idempotency_key:
                return deepcopy(existing)
        return None

    def list_batches(
        self,
        tenant_uid: str,
        limit: int = 25,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        records = list(self._batches.get(tenant_uid, {}).values())
        records.sort(key=lambda item: item.get("created_at", ""), reverse=True)
        return [deepcopy(item) for item in records[offset : offset + limit]]

    def approve_batch(
        self,
        tenant_uid: str,
        batch_id: str,
        signed_by_name: str,
        dossier_sha256: str,
    ) -> dict[str, Any] | None:
        record = self._batches.get(tenant_uid, {}).get(batch_id)
        if record is None:
            return None
        if record.get("status") == "APPROVED":
            raise ImmutableBatchError(f"Batch {batch_id} is already APPROVED and immutable.")
        record["status"] = "APPROVED"
        record["signed_by_name"] = signed_by_name
        record["signed_at"] = _utc_now_iso()
        record["dossier_sha256"] = dossier_sha256
        return deepcopy(record)

    def update_batch(
        self,
        tenant_uid: str,
        batch_id: str,
        updates: dict[str, Any],
    ) -> dict[str, Any] | None:
        record = self._batches.get(tenant_uid, {}).get(batch_id)
        if record is None:
            return None
        if record.get("status") == "APPROVED":
            raise ImmutableBatchError(f"Batch {batch_id} is APPROVED and immutable.")
        safe_updates = {k: deepcopy(v) for k, v in updates.items() if k not in {"tenant_uid", "batch_id"}}
        record.update(safe_updates)
        return deepcopy(record)

    def delete_batch(self, tenant_uid: str, batch_id: str) -> bool:
        tenant_batches = self._batches.get(tenant_uid, {})
        record = tenant_batches.get(batch_id)
        if record is None:
            return False
        if record.get("status") == "APPROVED":
            raise ImmutableBatchError(f"Batch {batch_id} is APPROVED and immutable.")
        tenant_batches.pop(batch_id, None)
        self._plots.get(tenant_uid, {}).pop(batch_id, None)
        return True

    def reset_workspace_drafts(self, tenant_uid: str) -> dict[str, int]:
        tenant_batches = self._batches.get(tenant_uid, {})
        to_delete = [
            bid
            for bid, rec in tenant_batches.items()
            if rec.get("status") != "APPROVED"
        ]
        for bid in to_delete:
            tenant_batches.pop(bid, None)
            self._plots.get(tenant_uid, {}).pop(bid, None)

        preserved = sum(1 for rec in tenant_batches.values() if rec.get("status") == "APPROVED")
        return {"deleted_draft_batches": len(to_delete), "preserved_approved_batches": preserved}

    def upsert_plot(
        self,
        tenant_uid: str,
        batch_id: str,
        plot_id: str,
        plot_data: dict[str, Any],
    ) -> dict[str, Any]:
        batch = self._batches.get(tenant_uid, {}).get(batch_id)
        if batch is None:
            raise KeyError(f"Batch {batch_id} not found for tenant {tenant_uid}")
        if batch.get("status") == "APPROVED":
            raise ImmutableBatchError(f"Cannot modify plots on APPROVED batch {batch_id}.")

        batch_plots = self._plots.setdefault(tenant_uid, {}).setdefault(batch_id, {})
        record = {"plot_id": plot_id, **deepcopy(plot_data)}
        batch_plots[plot_id] = record
        return deepcopy(record)

    def get_plot(self, tenant_uid: str, batch_id: str, plot_id: str) -> dict[str, Any] | None:
        if batch_id not in self._batches.get(tenant_uid, {}):
            return None
        record = self._plots.get(tenant_uid, {}).get(batch_id, {}).get(plot_id)
        return deepcopy(record) if record is not None else None

    def update_plot_thumbnails(
        self,
        tenant_uid: str,
        batch_id: str,
        plot_id: str,
        *,
        thumb_2020_url: str | None = None,
        thumb_2026_url: str | None = None,
    ) -> dict[str, Any] | None:
        batch = self._batches.get(tenant_uid, {}).get(batch_id)
        if batch is None:
            return None
        if batch.get("status") == "APPROVED":
            raise ImmutableBatchError(f"Cannot modify plots on APPROVED batch {batch_id}.")
        record = self._plots.get(tenant_uid, {}).get(batch_id, {}).get(plot_id)
        if record is None:
            return None
        if thumb_2020_url:
            record["thumb_2020_url"] = thumb_2020_url
        if thumb_2026_url:
            record["thumb_2026_url"] = thumb_2026_url
        return deepcopy(record)

    def list_plots(self, tenant_uid: str, batch_id: str) -> list[dict[str, Any]]:
        if batch_id not in self._batches.get(tenant_uid, {}):
            return []
        return [deepcopy(p) for p in self._plots.get(tenant_uid, {}).get(batch_id, {}).values()]

    def get_annual_ledger(self, tenant_uid: str, year: int) -> list[dict[str, Any]]:
        entries = [
            deepcopy(item)
            for item in self._ledger.get(tenant_uid, {}).values()
            if item.get("year") == year
        ]
        return entries

    def record_annual_ledger(
        self,
        tenant_uid: str,
        year: int,
        plot_key: str,
        added_dry_kg: float,
        area_ha: float,
        batch_id: str,
    ) -> dict[str, Any]:
        tenant_ledger = self._ledger.setdefault(tenant_uid, {})
        doc_id = f"{year}_{plot_key}"
        existing = tenant_ledger.get(doc_id)
        if existing is None:
            existing = {
                "year": year,
                "plot_key": plot_key,
                "total_approved_dry_kg": 0.0,
                "area_ha": area_ha,
                "batch_ids": [],
                "updated_at": _utc_now_iso(),
            }
            tenant_ledger[doc_id] = existing
        existing["total_approved_dry_kg"] = float(existing["total_approved_dry_kg"]) + float(
            added_dry_kg
        )
        if batch_id not in existing["batch_ids"]:
            existing["batch_ids"].append(batch_id)
        existing["updated_at"] = _utc_now_iso()
        return deepcopy(existing)

    def get_satellite_cache(self, geometry_hash: str) -> dict[str, Any] | None:
        item = self._satellite_cache.get(geometry_hash)
        return deepcopy(item) if item is not None else None

    def set_satellite_cache(self, geometry_hash: str, payload: dict[str, Any]) -> None:
        self._satellite_cache[geometry_hash] = {
            **deepcopy(payload),
            "cached_at": _utc_now_iso(),
        }

    def merge_satellite_cache_thumbnails(
        self,
        geometry_hash: str,
        *,
        thumb_2020_url: str | None = None,
        thumb_2026_url: str | None = None,
    ) -> bool:
        entry = self._satellite_cache.get(geometry_hash)
        if entry is None:
            return False
        payload = entry.get("payload")
        if thumb_2020_url:
            entry["thumb_2020_url"] = thumb_2020_url
            if isinstance(payload, dict):
                payload["thumb_2020_url"] = thumb_2020_url
        if thumb_2026_url:
            entry["thumb_2026_url"] = thumb_2026_url
            if isinstance(payload, dict):
                payload["thumb_2026_url"] = thumb_2026_url
        return True

    def get_rate_limit_count(self, bucket_key: str) -> int:
        return self._rate_limits.get(bucket_key, 0)

    def check_and_increment_rate_limit(
        self,
        bucket_key: str,
        limit: int,
    ) -> tuple[bool, int]:
        current = self._rate_limits.get(bucket_key, 0)
        if current >= limit:
            return False, current
        new_count = current + 1
        self._rate_limits[bucket_key] = new_count
        return True, new_count

    def decrement_rate_limit(self, bucket_key: str) -> int:
        current = self._rate_limits.get(bucket_key, 0)
        new_count = max(0, current - 1)
        self._rate_limits[bucket_key] = new_count
        return new_count


class CloudFirestoreRepository(FirestoreRepository):
    """Production Cloud Firestore repository via firebase-admin."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._client: Any = None

    def _get_client(self) -> Any:
        if self._client is None:
            from firebase_admin import firestore as fb_firestore

            app = ensure_firebase_app(self._settings)
            self._client = fb_firestore.client(app=app)
        return self._client

    def ping(self) -> bool:
        try:
            client = self._get_client()
            list(client.collection("workspaces").limit(1).stream())
            return True
        except Exception:
            return False

    def get_workspace(self, tenant_uid: str) -> dict[str, Any] | None:
        client = self._get_client()
        snap = client.collection("workspaces").document(tenant_uid).get()
        return snap.to_dict() if snap.exists else None

    def ensure_workspace(
        self,
        tenant_uid: str,
        org_name: str = "Workspace",
        org_type: str = "exporter",
    ) -> dict[str, Any]:
        client = self._get_client()
        ref = client.collection("workspaces").document(tenant_uid)
        snap = ref.get()
        if snap.exists:
            return snap.to_dict() or {}
        payload = {
            "tenant_uid": tenant_uid,
            "org_name": _sanitize_org_name(org_name),
            "org_type": _normalize_org_type(org_type),
            "role": "member",
            "active_rule_packs": list(_PHASE1_RULE_PACKS),
            "enabled_modules": list(_PHASE1_MODULES),
            "created_at": _utc_now_iso(),
        }
        ref.set(payload)
        return payload

    def update_workspace_profile(
        self,
        tenant_uid: str,
        *,
        org_name: str | None = None,
        org_type: str | None = None,
    ) -> dict[str, Any]:
        self.ensure_workspace(tenant_uid)
        client = self._get_client()
        ref = client.collection("workspaces").document(tenant_uid)
        updates: dict[str, Any] = {"updated_at": _utc_now_iso()}
        if org_name is not None:
            updates["org_name"] = _sanitize_org_name(org_name)
        if org_type is not None:
            updates["org_type"] = _normalize_org_type(org_type)
        ref.update(updates)
        snap = ref.get()
        return snap.to_dict() or {}

    def create_batch(self, tenant_uid: str, batch_data: dict[str, Any]) -> dict[str, Any]:
        self.ensure_workspace(tenant_uid)
        client = self._get_client()
        batches_ref = client.collection("workspaces").document(tenant_uid).collection("batches")
        idempotency_key = batch_data.get("idempotency_key")
        if idempotency_key:
            existing = list(
                batches_ref.where("idempotency_key", "==", idempotency_key).limit(1).stream()
            )
            if existing:
                raise DuplicateIdempotencyKeyError(
                    f"Duplicate idempotency_key for tenant: {idempotency_key}"
                )

        batch_id = str(batch_data.get("batch_id") or uuid4().hex[:12])
        record = {
            "batch_id": batch_id,
            "tenant_uid": tenant_uid,
            "status": "DRAFT",
            "is_sample": False,
            "created_at": _utc_now_iso(),
            **batch_data,
        }
        record["batch_id"] = batch_id
        record["tenant_uid"] = tenant_uid
        batches_ref.document(batch_id).set(record)
        return record

    def get_batch(self, tenant_uid: str, batch_id: str) -> dict[str, Any] | None:
        client = self._get_client()
        snap = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .document(batch_id)
            .get()
        )
        return snap.to_dict() if snap.exists else None

    def get_batch_by_idempotency_key(
        self,
        tenant_uid: str,
        idempotency_key: str,
    ) -> dict[str, Any] | None:
        if not idempotency_key:
            return None
        client = self._get_client()
        matches = list(
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .where("idempotency_key", "==", idempotency_key)
            .limit(1)
            .stream()
        )
        return matches[0].to_dict() if matches and matches[0].exists else None

    def list_batches(
        self,
        tenant_uid: str,
        limit: int = 25,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        client = self._get_client()
        from google.cloud import firestore as gcf

        query = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .order_by("created_at", direction=gcf.Query.DESCENDING)
            .offset(offset)
            .limit(limit)
        )
        return [snap.to_dict() for snap in query.stream() if snap.exists]

    def approve_batch(
        self,
        tenant_uid: str,
        batch_id: str,
        signed_by_name: str,
        dossier_sha256: str,
    ) -> dict[str, Any] | None:
        from google.cloud import firestore as gcf

        client = self._get_client()
        ref = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .document(batch_id)
        )

        @gcf.transactional
        def _txn(transaction: gcf.Transaction) -> dict[str, Any] | None:
            snap = ref.get(transaction=transaction)
            if not snap.exists:
                return None
            data = snap.to_dict() or {}
            if data.get("status") == "APPROVED":
                raise ImmutableBatchError(f"Batch {batch_id} is already APPROVED and immutable.")
            updates = {
                "status": "APPROVED",
                "signed_by_name": signed_by_name,
                "signed_at": _utc_now_iso(),
                "dossier_sha256": dossier_sha256,
            }
            transaction.update(ref, updates)
            data.update(updates)
            return data

        return _txn(client.transaction())

    def update_batch(
        self,
        tenant_uid: str,
        batch_id: str,
        updates: dict[str, Any],
    ) -> dict[str, Any] | None:
        from google.cloud import firestore as gcf

        client = self._get_client()
        ref = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .document(batch_id)
        )
        safe_updates = {k: v for k, v in updates.items() if k not in {"tenant_uid", "batch_id"}}

        @gcf.transactional
        def _txn(transaction: gcf.Transaction) -> dict[str, Any] | None:
            snap = ref.get(transaction=transaction)
            if not snap.exists:
                return None
            data = snap.to_dict() or {}
            if data.get("status") == "APPROVED":
                raise ImmutableBatchError(f"Batch {batch_id} is APPROVED and immutable.")
            transaction.update(ref, safe_updates)
            data.update(safe_updates)
            return data

        return _txn(client.transaction())

    def delete_batch(self, tenant_uid: str, batch_id: str) -> bool:
        from google.cloud import firestore as gcf

        client = self._get_client()
        ref = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .document(batch_id)
        )

        @gcf.transactional
        def _txn(transaction: gcf.Transaction) -> bool:
            snap = ref.get(transaction=transaction)
            if not snap.exists:
                return False
            data = snap.to_dict() or {}
            if data.get("status") == "APPROVED":
                raise ImmutableBatchError(f"Batch {batch_id} is APPROVED and immutable.")
            plot_snaps = list(ref.collection("plots").stream(transaction=transaction))
            for plot_snap in plot_snaps:
                transaction.delete(plot_snap.reference)
            transaction.delete(ref)
            return True

        return _txn(client.transaction())

    def reset_workspace_drafts(self, tenant_uid: str) -> dict[str, int]:
        client = self._get_client()
        batches_ref = client.collection("workspaces").document(tenant_uid).collection("batches")
        deleted = 0
        preserved = 0
        for snap in batches_ref.stream():
            data = snap.to_dict() or {}
            if data.get("status") == "APPROVED":
                preserved += 1
                continue
            for plot_snap in snap.reference.collection("plots").stream():
                plot_snap.reference.delete()
            snap.reference.delete()
            deleted += 1
        return {"deleted_draft_batches": deleted, "preserved_approved_batches": preserved}

    def upsert_plot(
        self,
        tenant_uid: str,
        batch_id: str,
        plot_id: str,
        plot_data: dict[str, Any],
    ) -> dict[str, Any]:
        client = self._get_client()
        batch_ref = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .document(batch_id)
        )
        batch_snap = batch_ref.get()
        if not batch_snap.exists:
            raise KeyError(f"Batch {batch_id} not found for tenant {tenant_uid}")
        if (batch_snap.to_dict() or {}).get("status") == "APPROVED":
            raise ImmutableBatchError(f"Cannot modify plots on APPROVED batch {batch_id}.")

        record = {"plot_id": plot_id, **plot_data}
        batch_ref.collection("plots").document(plot_id).set(record)
        return record

    def get_plot(self, tenant_uid: str, batch_id: str, plot_id: str) -> dict[str, Any] | None:
        client = self._get_client()
        snap = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .document(batch_id)
            .collection("plots")
            .document(plot_id)
            .get()
        )
        return snap.to_dict() if snap.exists else None

    def update_plot_thumbnails(
        self,
        tenant_uid: str,
        batch_id: str,
        plot_id: str,
        *,
        thumb_2020_url: str | None = None,
        thumb_2026_url: str | None = None,
    ) -> dict[str, Any] | None:
        from google.cloud import firestore as gcf

        client = self._get_client()
        batch_ref = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .document(batch_id)
        )
        plot_ref = batch_ref.collection("plots").document(plot_id)

        @gcf.transactional
        def _txn(transaction: gcf.Transaction) -> dict[str, Any] | None:
            batch_snap = batch_ref.get(transaction=transaction)
            if not batch_snap.exists:
                return None
            if (batch_snap.to_dict() or {}).get("status") == "APPROVED":
                raise ImmutableBatchError(f"Cannot modify plots on APPROVED batch {batch_id}.")
            plot_snap = plot_ref.get(transaction=transaction)
            if not plot_snap.exists:
                return None
            existing = plot_snap.to_dict() or {}
            updates: dict[str, Any] = {}
            if thumb_2020_url:
                updates["thumb_2020_url"] = thumb_2020_url
            if thumb_2026_url:
                updates["thumb_2026_url"] = thumb_2026_url
            if updates:
                transaction.update(plot_ref, updates)
                existing.update(updates)
            return existing

        return _txn(client.transaction())

    def list_plots(self, tenant_uid: str, batch_id: str) -> list[dict[str, Any]]:
        client = self._get_client()
        plots_ref = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("batches")
            .document(batch_id)
            .collection("plots")
        )
        return [snap.to_dict() for snap in plots_ref.stream() if snap.exists]

    def get_annual_ledger(self, tenant_uid: str, year: int) -> list[dict[str, Any]]:
        client = self._get_client()
        query = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("annual_ledger")
            .where("year", "==", year)
        )
        return [snap.to_dict() for snap in query.stream() if snap.exists]

    def record_annual_ledger(
        self,
        tenant_uid: str,
        year: int,
        plot_key: str,
        added_dry_kg: float,
        area_ha: float,
        batch_id: str,
    ) -> dict[str, Any]:
        from google.cloud import firestore as gcf

        client = self._get_client()
        doc_ref = (
            client.collection("workspaces")
            .document(tenant_uid)
            .collection("annual_ledger")
            .document(f"{year}_{plot_key}")
        )

        @gcf.transactional
        def _txn(transaction: gcf.Transaction) -> dict[str, Any]:
            snap = doc_ref.get(transaction=transaction)
            if snap.exists:
                data = snap.to_dict() or {}
            else:
                data = {
                    "year": year,
                    "plot_key": plot_key,
                    "total_approved_dry_kg": 0.0,
                    "area_ha": area_ha,
                    "batch_ids": [],
                }
            data["total_approved_dry_kg"] = float(data.get("total_approved_dry_kg", 0.0)) + float(
                added_dry_kg
            )
            batch_ids = list(data.get("batch_ids", []))
            if batch_id not in batch_ids:
                batch_ids.append(batch_id)
            data["batch_ids"] = batch_ids
            data["updated_at"] = _utc_now_iso()
            transaction.set(doc_ref, data)
            return data

        return _txn(client.transaction())

    def get_satellite_cache(self, geometry_hash: str) -> dict[str, Any] | None:
        client = self._get_client()
        snap = client.collection("satellite_cache").document(geometry_hash).get()
        return snap.to_dict() if snap.exists else None

    def set_satellite_cache(self, geometry_hash: str, payload: dict[str, Any]) -> None:
        client = self._get_client()
        client.collection("satellite_cache").document(geometry_hash).set(
            {**payload, "cached_at": _utc_now_iso()}
        )

    def merge_satellite_cache_thumbnails(
        self,
        geometry_hash: str,
        *,
        thumb_2020_url: str | None = None,
        thumb_2026_url: str | None = None,
    ) -> bool:
        from google.cloud import firestore as gcf

        client = self._get_client()
        doc_ref = client.collection("satellite_cache").document(geometry_hash)

        @gcf.transactional
        def _txn(transaction: gcf.Transaction) -> bool:
            snap = doc_ref.get(transaction=transaction)
            if not snap.exists:
                return False
            data = snap.to_dict() or {}
            payload = data.get("payload")
            has_payload = isinstance(payload, dict)
            updates: dict[str, Any] = {}
            if thumb_2020_url:
                updates["thumb_2020_url"] = thumb_2020_url
                if has_payload:
                    updates["payload.thumb_2020_url"] = thumb_2020_url
            if thumb_2026_url:
                updates["thumb_2026_url"] = thumb_2026_url
                if has_payload:
                    updates["payload.thumb_2026_url"] = thumb_2026_url
            if updates:
                transaction.update(doc_ref, updates)
            return True

        return _txn(client.transaction())

    def get_rate_limit_count(self, bucket_key: str) -> int:
        client = self._get_client()
        snap = (
            client.collection("system_telemetry")
            .document("rate_limits")
            .collection("buckets")
            .document(bucket_key)
            .get()
        )
        return int((snap.to_dict() or {}).get("count", 0)) if snap.exists else 0

    def check_and_increment_rate_limit(
        self,
        bucket_key: str,
        limit: int,
    ) -> tuple[bool, int]:
        from google.cloud import firestore as gcf

        client = self._get_client()
        doc_ref = (
            client.collection("system_telemetry")
            .document("rate_limits")
            .collection("buckets")
            .document(bucket_key)
        )

        @gcf.transactional
        def _txn(transaction: gcf.Transaction) -> tuple[bool, int]:
            snap = doc_ref.get(transaction=transaction)
            current = int((snap.to_dict() or {}).get("count", 0)) if snap.exists else 0
            if current >= limit:
                return False, current
            new_count = current + 1
            transaction.set(doc_ref, {"count": new_count, "updated_at": _utc_now_iso()})
            return True, new_count

        return _txn(client.transaction())

    def decrement_rate_limit(self, bucket_key: str) -> int:
        from google.cloud import firestore as gcf

        client = self._get_client()
        doc_ref = (
            client.collection("system_telemetry")
            .document("rate_limits")
            .collection("buckets")
            .document(bucket_key)
        )

        @gcf.transactional
        def _txn(transaction: gcf.Transaction) -> int:
            snap = doc_ref.get(transaction=transaction)
            current = int((snap.to_dict() or {}).get("count", 0)) if snap.exists else 0
            new_count = max(0, current - 1)
            transaction.set(doc_ref, {"count": new_count, "updated_at": _utc_now_iso()})
            return new_count

        return _txn(client.transaction())


def build_firestore_repo(settings: Settings) -> FirestoreRepository:
    """Select the repository backend appropriate for the current auth mode."""
    if settings.auth_mode == "test":
        return InMemoryFirestoreRepository()
    return CloudFirestoreRepository(settings)
