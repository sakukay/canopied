"use client";

import { useImperativeHandle, useRef, useState } from "react";
import {
  Camera,
  CaretRight,
  CheckCircle,
  FolderOpen,
  ShieldCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { PopoverMenu } from "@/components/kit/PopoverMenu";
import CameraCaptureModal from "@/components/ui/CameraCaptureModal";
import { BRAND } from "@/config/brand";
import {
  ALLOWED_DOCUMENT_MIMES,
  ApiError,
  type DocumentIntakeResult,
  type LanguageCode,
  type LegalityTier,
  intakeDocument,
  MAX_UPLOAD_BYTES,
} from "@/lib/api";
import { getMessages, interpolate } from "@/lib/i18n";
import { type CompressedPhotoResult, compressPhotoForOffline } from "@/lib/imageCompress";

export interface DeedUploadHandle {
  openCamera: () => void;
  openFilePicker: () => void;
  processFile: (file: File) => void;
  reset: () => void;
}

interface DeedUploadCardProps {
  ref?: React.Ref<DeedUploadHandle>;
  language: LanguageCode;
  legalityTier: LegalityTier;
  isOffline: boolean;
  pendingOfflinePhoto: CompressedPhotoResult | null;
  onOfflinePhotoReady: (compressed: CompressedPhotoResult | null) => void;
  onIntakeComplete: (result: DocumentIntakeResult) => void;
}

export default function DeedUploadCard({
  ref,
  language,
  legalityTier,
  isOffline,
  pendingOfflinePhoto,
  onOfflinePhotoReady,
  onIntakeComplete,
}: DeedUploadCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const snapBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [intakeResult, setIntakeResult] = useState<DocumentIntakeResult | null>(null);

  useImperativeHandle(ref, () => ({
    openCamera: () => {
      if (!isReading) setCameraOpen(true);
    },
    openFilePicker: () => {
      if (!isReading) fileInputRef.current?.click();
    },
    processFile: (file: File) => {
      cardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      void processSelectedFile(file);
    },
    reset: () => {
      setErrorMsg(null);
      setFileName(null);
      setIntakeResult(null);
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
    replanting_year: m.check.replantingYearLabel,
    rdd_reference_id: m.check.rddRefLabel,
    owner_nic_masked: m.check.maskedNicLabel,
    phone_masked: m.check.maskedPhoneLabel,
  };

  async function processSelectedFile(file: File) {
    setFileName(file.name);
    setErrorMsg(null);
    setIntakeResult(null);

    if (file.size <= 0) {
      setErrorMsg(m.check.deedEmptyFile);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg(m.check.deedTooLarge);
      return;
    }
    const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase();
    if (normalizedMime && !ALLOWED_DOCUMENT_MIMES.has(normalizedMime)) {
      setErrorMsg(m.check.deedUnsupportedType);
      return;
    }

    let compressedPhoto: CompressedPhotoResult | null = null;
    try {
      compressedPhoto = await compressPhotoForOffline(file, file.name);
      onOfflinePhotoReady(compressedPhoto);
    } catch (compressErr) {
      onOfflinePhotoReady(null);
      if (isOffline) {
        setErrorMsg(
          compressErr instanceof Error ? compressErr.message : m.check.offlinePdfTooLarge,
        );
        return;
      }
    }

    if (isOffline) {
      return;
    }

    setIsReading(true);
    try {
      const result = await intakeDocument(file, {
        language,
        legalityTierHint: legalityTier,
      });
      setIntakeResult(result);
      if (!result.degraded) {
        onOfflinePhotoReady(null);
      }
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
    }
  }

  const maskedNic = intakeResult?.fields.owner_nic_masked?.value;
  const maskedPhone = intakeResult?.fields.phone_masked?.value;
  const foundCount = intakeResult
    ? Object.values(intakeResult.fields).filter(
        (item) => item && item.value !== null && item.value !== "",
      ).length
    : 0;
  const showLowConfidenceList =
    intakeResult !== null &&
    intakeResult.low_confidence_fields.length > 0 &&
    !(intakeResult.degraded && foundCount === 0);
  const isReadState = isReading || Boolean(intakeResult && !intakeResult.degraded);

  return (
    <div ref={cardRef} className="grid gap-2.5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        disabled={isReading}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            void processSelectedFile(file);
          }
        }}
        className="sr-only"
        aria-label={m.check.deedTitle}
      />

      <button
        ref={snapBtnRef}
        type="button"
        disabled={isReading}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((prev) => !prev)}
        className={`snap w-full text-left ${isReadState ? "read" : ""}`.trim()}
      >
        <span className="si" aria-hidden="true">
          {intakeResult && !intakeResult.degraded && !isReading ? (
            <CheckCircle size={24} weight="fill" />
          ) : (
            <Camera size={24} weight="light" />
          )}
        </span>
        <span className="flex-1">
          <b className="block text-[14.5px] text-[var(--ink)]">
            {isReading
              ? m.check.deedReading
              : intakeResult && !intakeResult.degraded
                ? m.check.deedReadingSuccess
                : m.check.deedTitle}
          </b>
          {isReading ? (
            <span
              className="sk mt-1 inline-block h-[10px] w-[160px] align-middle"
              aria-live="polite"
            />
          ) : (
            <span className="small block">
              {intakeResult && !intakeResult.degraded
                ? interpolate(m.check.deedReadingFoundCount, { count: foundCount })
                : fileName
                  ? `${m.check.deedSelected}: ${fileName}`
                  : m.check.deedSubtitle}
            </span>
          )}
        </span>
        <CaretRight
          size={18}
          weight="light"
          className="shrink-0 text-[var(--faint)]"
          aria-hidden="true"
        />
      </button>

      <div className="privacy">
        <ShieldCheck
          size={17}
          weight="light"
          className="privacy-icon"
          aria-hidden="true"
        />
        <span>{m.check.deedPrivacyNote}</span>
      </div>

      {pendingOfflinePhoto && !isReading && !intakeResult ? (
        <div className="rounded-[12px] bg-[var(--pass-bg)] px-3 py-2 text-xs font-medium text-[var(--pass)]">
          <span className="num">
            {interpolate(m.check.offlinePhotoCompressed, {
              kb: Math.max(1, Math.round(pendingOfflinePhoto.compressedBytes / 1024)),
            })}
          </span>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[12px] bg-[var(--block-bg)] p-3 text-xs text-[var(--block)]"
        >
          <WarningCircle size={16} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {intakeResult && !isReading && (intakeResult.degraded || maskedNic || maskedPhone || showLowConfidenceList || Boolean(intakeResult.cross_check_status)) ? (
        <div
          className={`grid gap-1.5 rounded-[12px] p-3 text-xs ${
            intakeResult.degraded
              ? "bg-[var(--review-bg)] text-[var(--review)]"
              : "bg-[var(--lime-soft)] text-[var(--ink-2)]"
          }`}
        >
          {intakeResult.degraded ? (
            <div className="flex items-center gap-1.5 font-semibold">
              <WarningCircle size={15} weight="fill" aria-hidden="true" />
              <span>{intakeResult.degraded_reason || m.check.deedDegraded}</span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 font-semibold text-[#3D5A00]">
              <span>
                {interpolate(m.check.deedFilled, { assistant: BRAND.assistantName })}
              </span>
              <span>{m.check.deedPrivacyTag}</span>
            </div>
          )}

          {maskedNic || maskedPhone ? (
            <div>
              {maskedNic ? `${m.check.maskedNicLabel}: ${String(maskedNic)}` : ""}
              {maskedNic && maskedPhone ? " | " : ""}
              {maskedPhone ? `${m.check.maskedPhoneLabel}: ${String(maskedPhone)}` : ""}
            </div>
          ) : null}

          {showLowConfidenceList && intakeResult ? (
            <div className="text-[var(--review)]">
              {m.check.deedLowConfPrefix}:{" "}
              {intakeResult.low_confidence_fields
                .map((key) => fieldLabels[key] || key)
                .join(", ")}
            </div>
          ) : null}

          {intakeResult.cross_check_status === "matched" ? (
            <div className="flex items-center gap-1.5 text-[var(--pass)]">
              <ShieldCheck size={14} weight="light" className="shrink-0" aria-hidden="true" />
              <span>{m.check.crossCheckMatched}</span>
            </div>
          ) : null}

          {intakeResult.cross_check_status === "discrepancy" ? (
            <div className="flex items-start gap-1.5 font-medium text-[var(--review)]">
              <WarningCircle size={14} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{m.check.crossCheckDiscrepancy}</span>
            </div>
          ) : null}

          {intakeResult.cross_check_status === "fallback_used" ? (
            <div className="flex items-start gap-1.5 text-[var(--ink-2)]">
              <WarningCircle size={14} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{m.check.crossCheckFallback}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      <PopoverMenu
        open={menuOpen}
        anchorRef={snapBtnRef}
        onClose={() => setMenuOpen(false)}
        side="bottom-left"
        ariaLabel="Deed capture options"
      >
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            setCameraOpen(true);
          }}
        >
          <Camera size={18} weight="light" aria-hidden="true" />
          <span>{m.check.takePhotoBtn}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            fileInputRef.current?.click();
          }}
        >
          <FolderOpen size={18} weight="light" aria-hidden="true" />
          <span>{m.check.chooseFileGalleryBtn}</span>
        </button>
      </PopoverMenu>

      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => {
          setCameraOpen(false);
          void processSelectedFile(file);
        }}
        onFallbackFileSelect={() => {
          fileInputRef.current?.click();
        }}
        fileNamePrefix="deed-photo"
        labels={m.camera}
      />
    </div>
  );
}
