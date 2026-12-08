"use client";

import { useImperativeHandle, useRef, useState } from "react";
import { Camera, FolderOpen } from "lucide-react";
import CameraCaptureModal, { type CameraCaptureLabels } from "@/components/ui/CameraCaptureModal";

export interface MediaCaptureButtonsHandle {
  openCamera: () => void;
  openFilePicker: () => void;
}

export interface MediaCaptureButtonsProps {
  ref?: React.Ref<MediaCaptureButtonsHandle>;
  accept: string;
  disabled?: boolean;
  busy?: boolean;
  takePhotoLabel: string;
  chooseFileLabel: string;
  busyLabel?: string;
  fileInputAriaLabel: string;
  fileNamePrefix?: string;
  cameraLabels?: Partial<CameraCaptureLabels>;
  onFileSelected: (file: File) => void;
  variant?: "default" | "atlas";
  className?: string;
}

export default function MediaCaptureButtons({
  ref,
  accept,
  disabled = false,
  busy = false,
  takePhotoLabel,
  chooseFileLabel,
  busyLabel,
  fileInputAriaLabel,
  fileNamePrefix = "photo",
  cameraLabels,
  onFileSelected,
  variant = "default",
  className = "",
}: MediaCaptureButtonsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);

  const isDisabled = disabled || busy;

  useImperativeHandle(ref, () => ({
    openCamera: () => {
      if (!isDisabled) {
        setCameraOpen(true);
      }
    },
    openFilePicker: () => {
      if (!isDisabled) {
        fileInputRef.current?.click();
      }
    },
  }));

  function handleInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    onFileSelected(file);
  }

  const cameraBtnClass =
    variant === "atlas"
      ? "inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-[6px] bg-atlas px-4 text-sm font-medium text-white transition-colors hover:opacity-95 disabled:opacity-60"
      : "inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-60";

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept={accept}
        disabled={isDisabled}
        onChange={handleInputChange}
        className="sr-only"
        aria-label={fileInputAriaLabel}
      />

      <div className={`flex flex-wrap items-center gap-2 ${className}`}>
        <button
          type="button"
          onClick={() => setCameraOpen(true)}
          disabled={isDisabled}
          className={cameraBtnClass}
        >
          <Camera
            className={`h-4 w-4 shrink-0 ${variant === "atlas" ? "" : "text-atlas"}`}
            aria-hidden="true"
          />
          <span>{busy && busyLabel ? busyLabel : takePhotoLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isDisabled}
          className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-60"
        >
          <FolderOpen className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          <span>{chooseFileLabel}</span>
        </button>
      </div>

      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => {
          setCameraOpen(false);
          onFileSelected(file);
        }}
        onFallbackFileSelect={() => {
          fileInputRef.current?.click();
        }}
        fileNamePrefix={fileNamePrefix}
        labels={cameraLabels}
      />
    </>
  );
}
