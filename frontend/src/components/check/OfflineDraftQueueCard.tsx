"use client";

import {
  CheckCircle2,
  Clock,
  CloudUpload,
  Eye,
  FileText,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { LanguageCode, PlotAuditResult } from "@/lib/api";
import { formatAreaHa, getGeometryCenter } from "@/lib/geo";
import { getMessages, interpolate } from "@/lib/i18n";
import type { OfflineDraftRecord } from "@/lib/offlineQueue";

interface OfflineDraftQueueCardProps {
  language: LanguageCode;
  isOffline: boolean;
  isSyncing: boolean;
  drafts: OfflineDraftRecord[];
  statusMessage: string | null;
  statusError: string | null;
  onSyncAll: () => void;
  onClearAll: () => void;
  onRemoveDraft: (draftId: string) => void;
  onLoadDraft: (draft: OfflineDraftRecord) => void;
  onViewResult: (result: PlotAuditResult, draft: OfflineDraftRecord) => void;
}

export default function OfflineDraftQueueCard({
  language,
  isOffline,
  isSyncing,
  drafts,
  statusMessage,
  statusError,
  onSyncAll,
  onClearAll,
  onRemoveDraft,
  onLoadDraft,
  onViewResult,
}: OfflineDraftQueueCardProps) {
  const m = getMessages(language);
  const pendingCount = drafts.filter((d) => !d.synced).length;

  return (
    <section
      aria-label={m.check.offlineQueueTitle}
      className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[18px] font-semibold text-ink-primary">
              {m.check.offlineQueueTitle}
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-0.5 text-xs font-medium ${
                isOffline
                  ? "border-review-border bg-review-bg text-review-ink"
                  : "border-pass-border bg-pass-bg text-pass-ink"
              }`}
            >
              {isOffline ? (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isOffline ? m.check.offlineBadge : m.check.onlineBadge}</span>
            </span>
          </div>
          <p className="text-xs leading-[18px] text-ink-secondary">
            {m.check.offlineQueueSubtitle}
          </p>
        </div>

        {drafts.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onSyncAll}
              disabled={isOffline || isSyncing || pendingCount === 0}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-50"
            >
              <CloudUpload className="h-4 w-4" aria-hidden="true" />
              <span>
                {isSyncing
                  ? m.check.syncingSavedBtn
                  : pendingCount > 0
                    ? `${m.check.uploadSavedBtn} (${pendingCount})`
                    : m.check.uploadSavedBtn}
              </span>
            </button>

            <button
              type="button"
              onClick={onClearAll}
              disabled={isSyncing}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-block-border bg-block-bg px-4 text-sm font-medium text-block-ink transition-colors hover:opacity-90 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>{m.check.deleteSavedBtn}</span>
            </button>
          </div>
        )}
      </div>

      {statusMessage && (
        <div className="rounded-[6px] border border-pass-border bg-pass-bg px-3 py-2 text-xs font-medium text-pass-ink">
          {statusMessage}
        </div>
      )}

      {statusError && (
        <div
          role="alert"
          className="rounded-[6px] border border-block-border bg-block-bg px-3 py-2 text-xs font-medium text-block-ink"
        >
          {statusError}
        </div>
      )}

      {drafts.length === 0 ? (
        <p className="rounded-[6px] border border-border bg-surface-subtle px-3 py-2.5 text-xs text-ink-secondary">
          {m.check.offlineEmpty}
        </p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {drafts.map((draft) => {
            const center = getGeometryCenter(draft.geometry_geojson);
            const locationText = draft.gn_division
              ? `${draft.gn_division}${draft.district ? `, ${draft.district}` : ""}`
              : `${center.lat.toFixed(4)}, ${center.lon.toFixed(4)}`;
            const hoursLeft = Math.max(
              1,
              Math.ceil((draft.expires_at - Date.now()) / (60 * 60 * 1000)),
            );
            const photoText = draft.deed_compressed_bytes
              ? interpolate(m.check.offlinePhotoAttached, {
                  kb: Math.max(1, Math.round(draft.deed_compressed_bytes / 1024)),
                })
              : draft.synced
                ? m.check.offlinePhotoPurged
                : m.check.offlinePhotoNone;

            return (
              <li
                key={draft.draft_id}
                className="flex flex-col gap-2.5 rounded-[6px] border border-border bg-surface-subtle p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-ink-primary">{locationText}</span>
                    <span className="tabular-nums text-xs text-ink-secondary">
                      {formatAreaHa(draft.declared_area_ha)}
                    </span>
                    {draft.synced ? (
                      <span className="inline-flex items-center gap-1 rounded-[4px] border border-pass-border bg-pass-bg px-2 py-0.5 text-[11px] font-semibold text-pass-ink">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {m.check.offlineStatusSynced}
                          {draft.last_verdict ? `: ${draft.last_verdict}` : ""}
                        </span>
                      </span>
                    ) : draft.retry_count > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-[4px] border border-review-border bg-review-bg px-2 py-0.5 text-[11px] font-semibold text-review-ink">
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {interpolate(m.check.offlineStatusRetry, { count: draft.retry_count })}
                        </span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-[4px] border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        <span>{m.check.offlineStatusPending}</span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 tabular-nums text-xs text-ink-muted">
                    <span>{photoText}</span>
                    <span>{interpolate(m.check.offlineExpiresHours, { hours: hoursLeft })}</span>
                  </div>

                  {draft.last_error && !draft.synced && (
                    <p className="text-xs text-block-ink">{draft.last_error}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {draft.last_audit_result && (
                    <button
                      type="button"
                      onClick={() => onViewResult(draft.last_audit_result!, draft)}
                      className="inline-flex min-h-[48px] items-center gap-1.5 rounded-[6px] border border-brand bg-brand-soft px-3 text-xs font-medium text-brand hover:opacity-90"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{m.check.offlineViewResult}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onLoadDraft(draft)}
                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-[6px] border border-border-strong bg-surface px-3 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
                  >
                    <FileText className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                    <span>{m.check.offlineLoadForm}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveDraft(draft.draft_id)}
                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-[6px] border border-border bg-surface px-3 text-xs font-medium text-ink-secondary hover:text-block-ink"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{m.check.offlineRemoveOne}</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
