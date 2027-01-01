"use client";

import { useImperativeHandle, useRef, useState } from "react";
import {
  Camera,
  CaretRight,
  CheckCircle,
  FolderOpen,
  PlusCircle,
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
import {
  hasNonEmptyFieldValue,
  MAX_MULTI_PAPER_FILES,
  mergeDocumentIntakeResults,
} from "@/lib/intakeMerge";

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
  compact?: boolean;
  hidePrivacyNote?: boolean;
  onOfflinePhotoReady: (compressed: CompressedPhotoResult | null) => void;
  onIntakeComplete: (result: DocumentIntakeResult) => void;
}

export default function DeedUploadCard({
  ref,
  language,
  legalityTier,
  isOffline,
  pendingOfflinePhoto,
  compact = false,
  hidePrivacyNote = false,
  onOfflinePhotoReady,
  onIntakeComplete,
}: DeedUploadCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const snapBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const accumulatedResultRef = useRef<DocumentIntakeResult | null>(null);
  const generationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [readingProgress, setReadingProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [papersReadCount, setPapersReadCount] = useState(0);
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
      void processSelectedFiles([file]);
    },
    reset: () => {
      generationRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      accumulatedResultRef.current = null;
      setIsReading(false);
      setPapersReadCount(0);
      setReadingProgress(null);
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
    permit_code: m.check.permitLabel,
    replanting_year: m.check.replantingYearLabel,
    rdd_reference_id: m.check.rddRefLabel,
    owner_nic_masked: m.check.maskedNicLabel,
    phone_masked: m.check.maskedPhoneLabel,
  };

  async function processSelectedFiles(rawFiles: File[]) {
    if (rawFiles.length === 0) return;

    setErrorMsg(null);

    if (rawFiles.length > MAX_MULTI_PAPER_FILES) {
      setErrorMsg(m.check.deedTooManyFiles);
      return;
    }

    const validFiles: File[] = [];
    let firstValidationError: string | null = null;
    for (const file of rawFiles) {
      if (file.size <= 0) {
        if (!firstValidationError) firstValidationError = `${file.name}: ${m.check.deedEmptyFile}`;
        continue;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        if (!firstValidationError) firstValidationError = `${file.name}: ${m.check.deedTooLarge}`;
        continue;
      }
      const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase();
      if (normalizedMime && !ALLOWED_DOCUMENT_MIMES.has(normalizedMime)) {
        if (!firstValidationError) {
          firstValidationError = `${file.name}: ${m.check.deedUnsupportedType}`;
        }
        continue;
      }
      validFiles.push(file);
    }

    if (firstValidationError) {
      setErrorMsg(firstValidationError);
    }
    if (validFiles.length === 0) {
      return;
    }

    setFileName(
      validFiles.length === 1
        ? validFiles[0].name
        : `${validFiles[0].name} (+${validFiles.length - 1})`,
    );

    if (isOffline) {
      const firstFile = validFiles[0];
      if (validFiles.length > 1) {
        setErrorMsg(
          `Offline mode: saved ${firstFile.name} for sync. Reconnect to read the remaining ${validFiles.length - 1} file(s).`,
        );
      }
      try {
        const compressedPhoto = await compressPhotoForOffline(firstFile, firstFile.name);
        onOfflinePhotoReady(compressedPhoto);
      } catch (compressErr) {
        onOfflinePhotoReady(null);
        setErrorMsg(
          compressErr instanceof Error ? compressErr.message : m.check.offlinePdfTooLarge,
        );
      }
      return;
    }

    const runGen = generationRef.current + 1;
    generationRef.current = runGen;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const compressedPhoto = await compressPhotoForOffline(validFiles[0], validFiles[0].name);
      if (generationRef.current !== runGen) return;
      onOfflinePhotoReady(compressedPhoto);
    } catch {
      if (generationRef.current !== runGen) return;
      onOfflinePhotoReady(null);
    }

    setIsReading(true);
    setReadingProgress({ current: 1, total: validFiles.length });
    let readSuccessDelta = 0;

    try {
      for (let i = 0; i < validFiles.length; i += 1) {
        if (generationRef.current !== runGen) return;
        const file = validFiles[i];
        setReadingProgress({ current: i + 1, total: validFiles.length });
        const hintTier = accumulatedResultRef.current?.legality_tier ?? legalityTier;
        const result = await intakeDocument(file, {
          language,
          legalityTierHint: hintTier,
          signal: controller.signal,
        });
        if (generationRef.current !== runGen) return;
        const merged = mergeDocumentIntakeResults(accumulatedResultRef.current, result);
        accumulatedResultRef.current = merged;
        if (!result.degraded) {
          readSuccessDelta += 1;
          onOfflinePhotoReady(null);
        }
        setIntakeResult(merged);
        onIntakeComplete(merged);
      }
      if (generationRef.current === runGen && readSuccessDelta > 0) {
        setPapersReadCount((prev) => prev + readSuccessDelta);
      }
    } catch (err) {
      if (generationRef.current !== runGen) return;
      if (readSuccessDelta > 0) {
        setPapersReadCount((prev) => prev + readSuccessDelta);
      }
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (err instanceof ApiError) {
        setErrorMsg(err.detail);
      } else if (err instanceof Error) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(m.check.deedDegraded);
      }
    } finally {
      if (generationRef.current === runGen) {
        abortRef.current = null;
        setIsReading(false);
        setReadingProgress(null);
      }
    }
  }

  const maskedNic = intakeResult?.fields.owner_nic_masked?.value;
  const maskedPhone = intakeResult?.fields.phone_masked?.value;
  const foundCount = intakeResult
    ? Object.values(intakeResult.fields).filter(
        (item) => item && hasNonEmptyFieldValue(item.value),
      ).length
    : 0;
  const showLowConfidenceList =
    intakeResult !== null &&
    intakeResult.low_confidence_fields.length > 0 &&
    !(intakeResult.degraded && foundCount === 0);
  const hasReadPapers = papersReadCount > 0;
  const showConfirmationCard =
    intakeResult !== null &&
    !isReading &&
    (hasReadPapers ||
      intakeResult.degraded ||
      Boolean(maskedNic) ||
      Boolean(maskedPhone) ||
      showLowConfidenceList ||
      Boolean(intakeResult.cross_check_status));

  const buttonTitle = isReading
    ? readingProgress && readingProgress.total > 1
      ? interpolate(m.check.deedReadingProgress, {
          current: readingProgress.current,
          total: readingProgress.total,
        })
      : m.check.deedReading
    : hasReadPapers
      ? m.check.deedAddAnotherTitle
      : m.check.deedTitle;

  const buttonSubtitle = hasReadPapers
    ? m.check.deedAddAnotherSubtitle
    : fileName
      ? `${m.check.deedSelected}: ${fileName}`
      : m.check.deedSubtitle;

  return (
    <div ref={cardRef} className="grid gap-2.5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        multiple
        disabled={isReading}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length > 0) {
            void processSelectedFiles(files);
          }
        }}
        className="sr-only"
        aria-label={hasReadPapers ? m.check.deedAddAnotherTitle : m.check.deedTitle}
      />

      <button
        ref={snapBtnRef}
        type="button"
        disabled={isReading}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((prev) => !prev)}
        className={`snap w-full text-left ${compact ? "compact" : ""}`.trim()}
      >
        <span className="si" aria-hidden="true">
          {hasReadPapers && !isReading ? (
            <PlusCircle size={compact ? 20 : 24} weight="light" />
          ) : (
            <Camera size={compact ? 20 : 24} weight="light" />
          )}
        </span>
        <span className="flex-1 min-w-0">
          <b className={`block text-[var(--ink)] ${compact ? "text-[13.5px]" : "text-[14.5px]"}`}>
            {buttonTitle}
          </b>
          {isReading ? (
            <span
              className="sk mt-1 inline-block h-[10px] w-[160px] align-middle"
              aria-live="polite"
            />
          ) : (
            <span className="small block">{buttonSubtitle}</span>
          )}
        </span>
        <CaretRight
          size={18}
          weight="light"
          className="shrink-0 text-[var(--faint)]"
          aria-hidden="true"
        />
      </button>

      {!hidePrivacyNote ? (
        <div className="privacy">
          <ShieldCheck
            size={17}
            weight="light"
            className="privacy-icon"
            aria-hidden="true"
          />
          <span>{m.check.deedPrivacyNote}</span>
        </div>
      ) : null}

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

      {showConfirmationCard && intakeResult ? (
        <div
          role="status"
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
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#3D5A00]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle size={15} weight="fill" className="shrink-0" aria-hidden="true" />
                  <span>
                    {papersReadCount <= 1
                      ? m.check.deedPapersReadOne
                      : interpolate(m.check.deedPapersReadMany, {
                          count: papersReadCount,
                        })}
                  </span>
                </span>
                <span className="font-medium opacity-85">{m.check.deedPrivacyTag}</span>
              </div>
              <div className="text-[var(--ink-2)]">
                {interpolate(m.check.deedFilled, { assistant: BRAND.assistantName })}{" "}
                {interpolate(m.check.deedReadingFoundCount, { count: foundCount })}
              </div>
            </>
          )}

          {maskedNic || maskedPhone ? (
            <div>
              {maskedNic ? `${m.check.maskedNicLabel}: ${String(maskedNic)}` : ""}
              {maskedNic && maskedPhone ? " | " : ""}
              {maskedPhone ? `${m.check.maskedPhoneLabel}: ${String(maskedPhone)}` : ""}
            </div>
          ) : null}

          {showLowConfidenceList ? (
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
          void processSelectedFiles([file]);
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
