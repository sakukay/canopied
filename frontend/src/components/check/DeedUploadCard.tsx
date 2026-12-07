"use client";

import { useImperativeHandle, useRef, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, FileText, ShieldCheck } from "lucide-react";
import { BRAND } from "@/config/brand";
import {
  ApiError,
  type DocumentIntakeResult,
  type LanguageCode,
  type LegalityTier,
  intakeDocument,
} from "@/lib/api";
import { getMessages, interpolate } from "@/lib/i18n";

export interface DeedUploadHandle {
  triggerPicker: () => void;
}

interface DeedUploadCardProps {
  ref?: React.Ref<DeedUploadHandle>;
  language: LanguageCode;
  legalityTier: LegalityTier;
  onIntakeComplete: (result: DocumentIntakeResult) => void;
}

export default function DeedUploadCard({
  ref,
  language,
  legalityTier,
  onIntakeComplete,
}: DeedUploadCardProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [intakeResult, setIntakeResult] = useState<DocumentIntakeResult | null>(null);

  useImperativeHandle(ref, () => ({
    triggerPicker: () => {
      inputRef.current?.click();
    },
  }));

  const m = getMessages(language);

  const fieldLabels: Record<string, string> = {
    acres: m.check.acresLabel,
    roods: m.check.roodsLabel,
    perches: m.check.perchesLabel,
    district: m.check.districtLabel,
    gn_division: m.check.gnLabel,
    owner_name: m.check.ownerLabel,
    permit_number: m.check.permitLabel,
    replanting_year: "Replanting year",
    rdd_reference_id: m.check.rddRefLabel,
    owner_nic_masked: "Masked NIC",
    phone_masked: "Masked phone",
  };

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setErrorMsg(null);
    setIsReading(true);

    try {
      const result = await intakeDocument(file, {
        language,
        legalityTierHint: legalityTier,
      });
      setIntakeResult(result);
      onIntakeComplete(result);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.detail);
      } else if (err instanceof Error) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(m.check.deedDegraded);
      }
    } finally {
      setIsReading(false);
      event.target.value = "";
    }
  }

  const maskedNic = intakeResult?.fields.owner_nic_masked?.value;
  const maskedPhone = intakeResult?.fields.phone_masked?.value;

  return (
    <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-surface p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-atlas-soft text-atlas">
            <Camera className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-0.5">
            <h3 className="text-[15px] font-medium text-ink-primary">{m.check.deedTitle}</h3>
            <p className="text-xs leading-[18px] text-ink-secondary">{m.check.deedSubtitle}</p>
          </div>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          capture="environment"
          onChange={handleFileChange}
          className="sr-only"
          aria-label={m.check.deedTitle}
        />

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={isReading}
          className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-60"
        >
          <FileText className="h-4 w-4 text-atlas" aria-hidden="true" />
          <span>{isReading ? m.check.deedReading : m.check.deedChoose}</span>
        </button>
      </div>

      {fileName && !isReading && (
        <p className="text-xs text-ink-muted">
          {m.check.deedSelected}: {fileName}
        </p>
      )}

      {isReading && (
        <div
          className="flex flex-col gap-2 rounded-[6px] border border-border bg-surface-subtle p-3"
          aria-live="polite"
        >
          <div className="h-4 w-48 animate-pulse rounded bg-border" />
          <div className="h-3 w-full animate-pulse rounded bg-border" />
          <p className="text-xs text-ink-secondary">
            {interpolate(m.check.deedReadingNote, { assistant: BRAND.assistantName })}
          </p>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-block-border bg-block-bg p-3 text-sm text-block-ink"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {intakeResult && !isReading && (
        <div
          className={`flex flex-col gap-2 rounded-[6px] border p-3 text-sm ${
            intakeResult.degraded
              ? "border-review-border bg-review-bg text-review-ink"
              : "border-pass-border bg-pass-bg text-pass-ink"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium">
              {intakeResult.degraded ? (
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {intakeResult.degraded
                  ? m.check.deedDegraded
                  : interpolate(m.check.deedFilled, { assistant: BRAND.assistantName })}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 text-xs">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{m.check.deedPrivacyTag}</span>
            </span>
          </div>

          {intakeResult.degraded && intakeResult.degraded_reason && (
            <p className="text-xs leading-[18px]">{intakeResult.degraded_reason}</p>
          )}

          {(maskedNic || maskedPhone) && (
            <p className="text-xs leading-[18px]">
              {maskedNic ? `NIC: ${String(maskedNic)}` : ""}
              {maskedNic && maskedPhone ? " | " : ""}
              {maskedPhone ? `Phone: ${String(maskedPhone)}` : ""}
            </p>
          )}

          {intakeResult.low_confidence_fields.length > 0 && (
            <p className="text-xs leading-[18px] text-review-ink">
              {m.check.deedLowConfPrefix}:{" "}
              {intakeResult.low_confidence_fields
                .map((key) => fieldLabels[key] || key)
                .join(", ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
