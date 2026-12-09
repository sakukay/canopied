"use client";

import { useState } from "react";
import {
  ArrowUp,
  CheckCircle,
  Clock,
  Eye,
  FileText,
  Trash,
  WarningCircle,
  WifiHigh,
  WifiSlash,
  X,
} from "@phosphor-icons/react";
import { Button, IconButton } from "@/components/kit/Button";
import { Chip } from "@/components/kit/Chip";
import { DialogModal } from "@/components/kit/DialogModal";
import type { LanguageCode, PlotAuditResult } from "@/lib/api";
import { formatAreaHa, getGeometryCenter } from "@/lib/geo";
import { getMessages, interpolate } from "@/lib/i18n";
import type { OfflineDraftRecord } from "@/lib/offlineQueue";

interface OfflineDraftQueueCardProps {
  open: boolean;
  onClose: () => void;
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
  open,
  onClose,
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
  const [confirmWipeOpen, setConfirmWipeOpen] = useState(false);
  const m = getMessages(language);
  const pendingCount = drafts.filter((d) => !d.synced).length;

  return (
    <>
      <section
        className={`saved panel ${open ? "on" : ""}`.trim()}
        aria-label={m.check.offlineQueueTitle}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="grab" />

        <div className="flex items-center gap-2.5 px-4 pb-2 pt-4">
          <h2 className="h-m flex-1 text-[19px]">{m.check.offlineQueueTitle}</h2>
          <IconButton
            flat
            sm
            onClick={onClose}
            aria-label="Close saved plots"
            title="Close"
          >
            <X size={17} weight="light" aria-hidden="true" />
          </IconButton>
        </div>

        <div className="grid flex-1 content-start gap-3 overflow-auto px-4 pb-4">
          <div className="flex items-center gap-2">
            <Chip
              variant={isOffline ? "review" : "pass"}
              icon={
                isOffline ? (
                  <WifiSlash size={15} weight="light" />
                ) : (
                  <WifiHigh size={15} weight="light" />
                )
              }
            >
              {isOffline ? "Offline · saved on this phone" : "Online"}
            </Chip>
          </div>

          <p className="small m-0">
            Works without internet. Saved plots delete themselves after 24 hours,
            and photos are removed as soon as they are sent.
          </p>

          {statusMessage ? (
            <div className="rounded-[12px] bg-[var(--pass-bg)] px-3 py-2 text-xs font-medium text-[var(--pass)]">
              {statusMessage}
            </div>
          ) : null}

          {statusError ? (
            <div
              role="alert"
              className="rounded-[12px] bg-[var(--block-bg)] px-3 py-2 text-xs font-medium text-[var(--block)]"
            >
              {statusError}
            </div>
          ) : null}

          {drafts.length === 0 ? (
            <div className="rounded-[16px] bg-[var(--surface-2)] p-4 text-xs text-[var(--muted)]">
              {m.check.offlineEmpty}
            </div>
          ) : (
            <div className="grid gap-2.5">
              {drafts.map((draft) => {
                const center = getGeometryCenter(draft.geometry_geojson);
                const locationText = draft.gn_division
                  ? `${draft.gn_division}${draft.district ? `, ${draft.district}` : ""}`
                  : `${center.lat.toFixed(4)}, ${center.lon.toFixed(4)}`;
                const hoursLeft = Math.max(
                  1,
                  Math.ceil((draft.expires_at - Date.now()) / (60 * 60 * 1000)),
                );
                const isPoly = draft.geometry_geojson.type !== "Point";

                return (
                  <div key={draft.draft_id} className="sv flex-col items-stretch">
                    <div className="flex items-center gap-3">
                      <span className="shape" aria-hidden="true">
                        {isPoly ? (
                          <svg viewBox="0 0 40 40" width="34" height="34">
                            <polygon
                              points="8,10 32,7 34,30 10,33"
                              fill="#C9F24B"
                              fillOpacity=".35"
                              stroke="#C9F24B"
                              strokeWidth="2.5"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : (
                          <svg viewBox="0 0 40 40" width="34" height="34">
                            <circle
                              cx="20"
                              cy="20"
                              r="6"
                              fill="#C9F24B"
                              stroke="#123524"
                              strokeWidth="3"
                            />
                          </svg>
                        )}
                      </span>

                      <span className="flex-1">
                        <b className="block text-[14px] text-[var(--ink)]">
                          {locationText}
                        </b>
                        <span className="small num block">
                          {formatAreaHa(draft.declared_area_ha)} ·{" "}
                          {interpolate(m.check.offlineExpiresHours, {
                            hours: hoursLeft,
                          })}
                        </span>
                      </span>

                      {draft.synced ? (
                        <Chip
                          variant="pass"
                          icon={<CheckCircle size={13} weight="fill" />}
                        >
                          {m.check.offlineStatusSynced}
                        </Chip>
                      ) : draft.retry_count > 0 ? (
                        <Chip
                          variant="review"
                          icon={<WarningCircle size={13} weight="fill" />}
                        >
                          Retry ({draft.retry_count})
                        </Chip>
                      ) : (
                        <Chip icon={<Clock size={13} weight="light" />}>
                          Not sent
                        </Chip>
                      )}
                    </div>

                    {draft.last_error && !draft.synced ? (
                      <p className="m-0 text-xs text-[var(--block)]">
                        {draft.last_error}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap gap-2 pt-1">
                      {draft.last_audit_result ? (
                        <Button
                          variant="dark"
                          size="sm"
                          onClick={() => {
                            onViewResult(draft.last_audit_result!, draft);
                            onClose();
                          }}
                        >
                          <Eye size={14} weight="light" aria-hidden="true" />
                          <span>{m.check.offlineViewResult}</span>
                        </Button>
                      ) : null}
                      <Button
                        variant="line"
                        size="sm"
                        onClick={() => {
                          onLoadDraft(draft);
                          onClose();
                        }}
                      >
                        <FileText size={14} weight="light" aria-hidden="true" />
                        <span>{m.check.offlineLoadForm}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onRemoveDraft(draft.draft_id)}
                      >
                        <Trash size={14} weight="light" aria-hidden="true" />
                        <span>{m.check.offlineRemoveOne}</span>
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid gap-2 border-t border-[var(--line)] px-4 pb-4 pt-3.5">
          <Button
            variant="lime"
            split
            block
            noRot
            disabled={isOffline || isSyncing || pendingCount === 0}
            splitIcon={<ArrowUp size={17} weight="regular" />}
            onClick={onSyncAll}
          >
            {isSyncing
              ? m.check.syncingSavedBtn
              : pendingCount > 0
                ? `Send and check saved plots (${pendingCount})`
                : "Send and check saved plots"}
          </Button>
          <Button
            variant="ghost"
            block
            disabled={isSyncing || drafts.length === 0}
            className="text-[var(--block)]"
            onClick={() => setConfirmWipeOpen(true)}
          >
            <Trash size={17} weight="light" aria-hidden="true" />
            <span>Delete saved plots from this phone</span>
          </Button>
        </div>
      </section>

      <DialogModal
        open={confirmWipeOpen}
        onClose={() => setConfirmWipeOpen(false)}
        title="Delete all saved plots?"
        actions={
          <>
            <Button variant="line" onClick={() => setConfirmWipeOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmWipeOpen(false);
                onClearAll();
              }}
            >
              Delete from this phone
            </Button>
          </>
        }
      >
        <p className="m-0 text-sm text-[var(--ink-2)]">
          This removes all saved offline drafts and compressed deed photos stored
          on this device. Useful when sharing a phone.
        </p>
      </DialogModal>
    </>
  );
}
