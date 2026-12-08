import {
  auditPlot,
  type DocumentIntakeResult,
  type GeoJsonGeometry,
  intakeDocument,
  type LanguageCode,
  type LegalityTier,
  type PlotAuditRequest,
  type PlotAuditResult,
  type VerdictType,
} from "@/lib/api";
import { OFFLINE_MAX_PHOTO_BYTES } from "@/lib/imageCompress";

export const OFFLINE_DB_NAME = "plot_check_offline_db";
export const OFFLINE_DB_VERSION = 1;
export const OFFLINE_STORE_NAME = "offline_drafts";
export const OFFLINE_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export interface OfflineDraftRecord {
  draft_id: string;
  created_at: number;
  expires_at: number;
  geometry_geojson: GeoJsonGeometry;
  declared_area_ha: number | null;
  deed_blob_compressed: Blob | null;
  deed_file_name: string | null;
  deed_compressed_bytes: number | null;
  intake_completed: boolean;
  legality_tier: LegalityTier;
  owner_name: string;
  acres: number | null;
  roods: number | null;
  perches: number | null;
  permit_code: string;
  rdd_reference_id: string;
  district: string;
  gn_division: string;
  language: LanguageCode;
  synced: boolean;
  synced_at: number | null;
  retry_count: number;
  last_error: string | null;
  last_verdict: VerdictType | null;
  last_rule_id: string | null;
  last_ui_label: string | null;
  last_audit_result: PlotAuditResult | null;
}

export interface SaveOfflineDraftInput {
  draft_id?: string;
  geometry_geojson: GeoJsonGeometry;
  declared_area_ha: number | null;
  deed_blob_compressed?: Blob | null;
  deed_file_name?: string | null;
  legality_tier: LegalityTier;
  owner_name?: string;
  acres?: number | null;
  roods?: number | null;
  perches?: number | null;
  permit_code?: string;
  rdd_reference_id?: string;
  district?: string;
  gn_division?: string;
  language: LanguageCode;
}

export interface OfflineSyncSummary {
  attempted: number;
  succeeded: number;
  failed: number;
  drafts: OfflineDraftRecord[];
}

export function isIndexedDbAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function generateDraftId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `draft-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function openOfflineDb(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) {
    return Promise.reject(new Error("Offline IndexedDB storage is unavailable in this browser."));
  }
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OFFLINE_STORE_NAME)) {
        const store = db.createObjectStore(OFFLINE_STORE_NAME, { keyPath: "draft_id" });
        store.createIndex("expires_at", "expires_at", { unique: false });
        store.createIndex("created_at", "created_at", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Could not open offline draft database."));
  });
}

function readAllRaw(db: IDBDatabase): Promise<OfflineDraftRecord[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_STORE_NAME, "readonly");
    const store = tx.objectStore(OFFLINE_STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as OfflineDraftRecord[]) || []);
    req.onerror = () => reject(req.error || new Error("Could not read offline drafts."));
  });
}

function putDraft(db: IDBDatabase, record: OfflineDraftRecord): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_STORE_NAME, "readwrite");
    const store = tx.objectStore(OFFLINE_STORE_NAME);
    const req = store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || req.error || new Error("Could not save offline draft."));
  });
}

function deleteDraftById(db: IDBDatabase, draftId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_STORE_NAME, "readwrite");
    const store = tx.objectStore(OFFLINE_STORE_NAME);
    const req = store.delete(draftId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || req.error || new Error("Could not delete offline draft."));
  });
}

export async function pruneExpiredDrafts(nowMs = Date.now()): Promise<number> {
  if (!isIndexedDbAvailable()) return 0;
  const db = await openOfflineDb();
  try {
    const records = await readAllRaw(db);
    const expiredIds = records
      .filter((item) => typeof item.expires_at === "number" && item.expires_at <= nowMs)
      .map((item) => item.draft_id);

    if (expiredIds.length === 0) return 0;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_STORE_NAME, "readwrite");
      const store = tx.objectStore(OFFLINE_STORE_NAME);
      for (const id of expiredIds) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Could not prune expired offline drafts."));
    });
    return expiredIds.length;
  } finally {
    db.close();
  }
}

export async function listOfflineDrafts(nowMs = Date.now()): Promise<OfflineDraftRecord[]> {
  if (!isIndexedDbAvailable()) return [];
  await pruneExpiredDrafts(nowMs);
  const db = await openOfflineDb();
  try {
    const records = await readAllRaw(db);
    return records.sort((a, b) => b.created_at - a.created_at);
  } finally {
    db.close();
  }
}

export async function saveOfflineDraft(input: SaveOfflineDraftInput): Promise<OfflineDraftRecord> {
  const blob = input.deed_blob_compressed ?? null;
  if (blob && blob.size > OFFLINE_MAX_PHOTO_BYTES) {
    throw new Error("Compressed offline photo exceeds 250 KB limit.");
  }

  const now = Date.now();
  const record: OfflineDraftRecord = {
    draft_id: input.draft_id || generateDraftId(),
    created_at: now,
    expires_at: now + OFFLINE_DRAFT_TTL_MS,
    geometry_geojson: input.geometry_geojson,
    declared_area_ha: input.declared_area_ha ?? null,
    deed_blob_compressed: blob,
    deed_file_name: blob ? input.deed_file_name || "deed-photo.jpg" : null,
    deed_compressed_bytes: blob ? blob.size : null,
    intake_completed: false,
    legality_tier: input.legality_tier,
    owner_name: (input.owner_name || "").trim(),
    acres: input.acres ?? null,
    roods: input.roods ?? null,
    perches: input.perches ?? null,
    permit_code: (input.permit_code || "").trim(),
    rdd_reference_id: (input.rdd_reference_id || "").trim(),
    district: (input.district || "").trim(),
    gn_division: (input.gn_division || "").trim(),
    language: input.language,
    synced: false,
    synced_at: null,
    retry_count: 0,
    last_error: null,
    last_verdict: null,
    last_rule_id: null,
    last_ui_label: null,
    last_audit_result: null,
  };

  const db = await openOfflineDb();
  try {
    await putDraft(db, record);
    return record;
  } finally {
    db.close();
  }
}

export async function deleteOfflineDraft(draftId: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openOfflineDb();
  try {
    await deleteDraftById(db, draftId);
  } finally {
    db.close();
  }
}

export async function clearAllOfflineDrafts(): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_STORE_NAME, "readwrite");
      const store = tx.objectStore(OFFLINE_STORE_NAME);
      store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Could not clear offline draft storage."));
    });
  } finally {
    db.close();
  }
}

function mergeIntakeIntoDraft(
  draft: OfflineDraftRecord,
  intake: DocumentIntakeResult,
): OfflineDraftRecord {
  const f = intake.fields;
  const pickStr = (existing: string, fieldKey: string): string => {
    if (existing.trim()) return existing;
    const raw = f[fieldKey]?.value;
    return raw !== null && raw !== undefined ? String(raw).trim() : "";
  };
  const pickNum = (existing: number | null, fieldKey: string): number | null => {
    if (existing !== null && existing !== undefined) return existing;
    const raw = f[fieldKey]?.value;
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    if (typeof raw === "string" && raw.trim()) {
      const parsed = Number.parseFloat(raw);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };

  return {
    ...draft,
    owner_name: pickStr(draft.owner_name, "owner_name"),
    acres: pickNum(draft.acres, "acres"),
    roods: pickNum(draft.roods, "roods"),
    perches: pickNum(draft.perches, "perches"),
    district: pickStr(draft.district, "district"),
    gn_division: pickStr(draft.gn_division, "gn_division"),
    permit_code: pickStr(draft.permit_code, "permit_number"),
    rdd_reference_id: pickStr(draft.rdd_reference_id, "rdd_reference_id"),
    legality_tier: draft.legality_tier || intake.legality_tier,
    intake_completed: true,
  };
}

export async function syncOfflineDrafts(options?: {
  intakeFn?: (
    file: File,
    opts: { language: LanguageCode; legalityTierHint: LegalityTier },
  ) => Promise<DocumentIntakeResult>;
  auditFn?: (payload: PlotAuditRequest) => Promise<PlotAuditResult>;
  onDraftProgress?: (draft: OfflineDraftRecord) => void;
}): Promise<OfflineSyncSummary> {
  const runIntake =
    options?.intakeFn ??
    ((file, opts) =>
      intakeDocument(file, {
        language: opts.language,
        legalityTierHint: opts.legalityTierHint,
      }));
  const runAudit = options?.auditFn ?? ((payload) => auditPlot(payload));

  const currentDrafts = await listOfflineDrafts();
  const pending = currentDrafts
    .filter((d) => !d.synced)
    .sort((a, b) => a.created_at - b.created_at);

  if (pending.length === 0) {
    return { attempted: 0, succeeded: 0, failed: 0, drafts: currentDrafts };
  }

  let succeeded = 0;
  let failed = 0;
  const db = await openOfflineDb();

  try {
    for (const initialDraft of pending) {
      let working = initialDraft;
      try {
        if (working.deed_blob_compressed && !working.intake_completed) {
          const mime = working.deed_blob_compressed.type || "image/jpeg";
          const fileName = working.deed_file_name || "deed-photo.jpg";
          const photoFile = new File([working.deed_blob_compressed], fileName, { type: mime });
          const intakeRes = await runIntake(photoFile, {
            language: working.language,
            legalityTierHint: working.legality_tier,
          });
          working = mergeIntakeIntoDraft(working, intakeRes);
        }

        const auditResult = await runAudit({
          geometry: working.geometry_geojson,
          declared_area_ha: working.declared_area_ha,
          auto_repair_geometry: false,
          acres: working.acres,
          roods: working.roods,
          perches: working.perches,
          deed_district: working.district.trim() || null,
          deed_gn: working.gn_division.trim() || null,
          owner_name: working.owner_name.trim() || null,
          permit_code: working.permit_code.trim() || null,
          rdd_reference_id: working.rdd_reference_id.trim() || null,
          legality_tier: working.legality_tier,
          language: working.language,
          include_ai_explanation: true,
        });

        const syncedRecord: OfflineDraftRecord = {
          ...working,
          synced: true,
          synced_at: Date.now(),
          deed_blob_compressed: null,
          deed_compressed_bytes: null,
          last_error: null,
          last_verdict: auditResult.verdict.verdict,
          last_rule_id: auditResult.verdict.rule_id,
          last_ui_label: auditResult.verdict.ui_label,
          last_audit_result: auditResult,
        };
        await putDraft(db, syncedRecord);
        options?.onDraftProgress?.(syncedRecord);
        succeeded += 1;
      } catch (err) {
        const message =
          err instanceof Error && err.message.trim()
            ? err.message.trim()
            : "Sync failed. Please retry when connection is steady.";
        const failedRecord: OfflineDraftRecord = {
          ...working,
          synced: false,
          retry_count: working.retry_count + 1,
          last_error: message,
        };
        await putDraft(db, failedRecord);
        options?.onDraftProgress?.(failedRecord);
        failed += 1;
      }
    }

    const updated = (await readAllRaw(db)).sort((a, b) => b.created_at - a.created_at);
    return {
      attempted: pending.length,
      succeeded,
      failed,
      drafts: updated,
    };
  } finally {
    db.close();
  }
}
