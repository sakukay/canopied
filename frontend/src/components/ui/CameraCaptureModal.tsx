"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Camera,
  Check,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  buildCapturedPhotoFile,
  classifyCameraError,
  requestCameraStream,
  selectNextVideoDevice,
  stopMediaStream,
  type CameraErrorKind,
} from "@/lib/cameraCapture";

export interface CameraCaptureLabels {
  title: string;
  subtitle: string;
  captureBtn: string;
  retakeBtn: string;
  usePhotoBtn: string;
  switchCameraBtn: string;
  startingNote: string;
  permissionDenied: string;
  noCameraDevice: string;
  fallbackChooseFileBtn: string;
  closeLabel: string;
  ramPrivacyNote: string;
}

export const DEFAULT_CAMERA_CAPTURE_LABELS: CameraCaptureLabels = {
  title: "Take photo",
  subtitle: "Align the document or canopy clearly inside the frame.",
  captureBtn: "Capture",
  retakeBtn: "Retake",
  usePhotoBtn: "Use photo",
  switchCameraBtn: "Switch camera",
  startingNote: "Starting camera...",
  permissionDenied:
    "Camera permission was denied or blocked by your browser. Choose an existing photo or PDF from your device instead.",
  noCameraDevice:
    "No camera device is available on this device. Choose an existing photo or PDF from your device instead.",
  fallbackChooseFileBtn: "Choose file / Gallery",
  closeLabel: "Close camera dialog",
  ramPrivacyNote: "Captured photos stay in RAM until you submit or save offline.",
};

export interface CameraCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
  onFallbackFileSelect?: () => void;
  fileNamePrefix?: string;
  labels?: Partial<CameraCaptureLabels>;
}

export default function CameraCaptureModal({
  open,
  onClose,
  onCapture,
  onFallbackFileSelect,
  fileNamePrefix = "photo",
  labels,
}: CameraCaptureModalProps) {
  const mergedLabels = useMemo<CameraCaptureLabels>(
    () => ({
      ...DEFAULT_CAMERA_CAPTURE_LABELS,
      ...(labels ?? {}),
    }),
    [labels],
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestIdRef = useRef(0);
  const previewUrlRef = useRef<string | null>(null);
  const detectedDeviceIdRef = useRef<string | null>(null);

  const [starting, setStarting] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [errorKind, setErrorKind] = useState<CameraErrorKind | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [requestedDeviceId, setRequestedDeviceId] = useState<string | null>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  const revokePreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
  }, []);

  const stopActiveStream = useCallback(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    setVideoReady(false);
  }, []);

  const handleClose = useCallback(() => {
    requestIdRef.current += 1;
    stopActiveStream();
    revokePreviewUrl();
    detectedDeviceIdRef.current = null;
    setCapturedFile(null);
    setErrorKind(null);
    setStarting(false);
    setCapturing(false);
    setRequestedDeviceId(null);
    onClose();
  }, [onClose, revokePreviewUrl, stopActiveStream]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        handleClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, handleClose]);

  useEffect(() => {
    if (!open) {
      requestIdRef.current += 1;
      stopActiveStream();
      revokePreviewUrl();
      detectedDeviceIdRef.current = null;
      setCapturedFile(null);
      setErrorKind(null);
      setStarting(false);
      setCapturing(false);
      setRequestedDeviceId(null);
      setVideoDevices([]);
      return;
    }

    if (capturedFile) {
      return;
    }

    let cancelled = false;
    const myRequestId = requestIdRef.current + 1;
    requestIdRef.current = myRequestId;

    async function startCamera() {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setErrorKind("no_camera");
        setStarting(false);
        return;
      }

      setStarting(true);
      setVideoReady(false);
      setErrorKind(null);
      stopActiveStream();

      try {
        const stream = await requestCameraStream(navigator.mediaDevices, {
          facingMode: "environment",
          deviceId: requestedDeviceId ?? undefined,
        });

        if (cancelled || requestIdRef.current !== myRequestId) {
          stopMediaStream(stream);
          return;
        }

        streamRef.current = stream;
        const videoTrack = stream.getVideoTracks()[0];
        const trackDeviceId = videoTrack?.getSettings?.().deviceId ?? null;
        if (trackDeviceId) {
          detectedDeviceIdRef.current = trackDeviceId;
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          if (videoRef.current.videoWidth > 0 && videoRef.current.videoHeight > 0) {
            setVideoReady(true);
          }
          void videoRef.current.play().catch(() => {
            // Autoplay fallback handled by playsInline + muted.
          });
        }

        if (typeof navigator.mediaDevices.enumerateDevices === "function") {
          try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            if (!cancelled && requestIdRef.current === myRequestId) {
              setVideoDevices(devices.filter((d) => d.kind === "videoinput"));
            }
          } catch {
            // Device enumeration is optional; primary stream still works.
          }
        }
      } catch (err) {
        if (!cancelled && requestIdRef.current === myRequestId) {
          setErrorKind(classifyCameraError(err));
        }
      } finally {
        if (!cancelled && requestIdRef.current === myRequestId) {
          setStarting(false);
        }
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      requestIdRef.current += 1;
      stopActiveStream();
    };
  }, [open, requestedDeviceId, capturedFile, stopActiveStream, revokePreviewUrl]);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      stopActiveStream();
      revokePreviewUrl();
    };
  }, [stopActiveStream, revokePreviewUrl]);

  async function handleCaptureFrame() {
    const video = videoRef.current;
    if (!video || capturing) return;

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (width <= 0 || height <= 0) {
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setErrorKind("no_camera");
      return;
    }

    setCapturing(true);
    try {
      ctx.drawImage(video, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), "image/jpeg", 0.9);
      });
      if (!blob) {
        setErrorKind("no_camera");
        return;
      }

      const file = buildCapturedPhotoFile(blob, fileNamePrefix);
      const nextPreviewUrl = URL.createObjectURL(file);
      revokePreviewUrl();
      previewUrlRef.current = nextPreviewUrl;
      setCapturedFile(file);
      setPreviewUrl(nextPreviewUrl);
      stopActiveStream();
    } finally {
      setCapturing(false);
    }
  }

  function handleRetake() {
    revokePreviewUrl();
    setCapturedFile(null);
    setErrorKind(null);
  }

  function handleUsePhoto() {
    if (!capturedFile) return;
    const fileToSend = capturedFile;
    requestIdRef.current += 1;
    stopActiveStream();
    revokePreviewUrl();
    setCapturedFile(null);
    setErrorKind(null);
    onCapture(fileToSend);
    onClose();
  }

  function handleSwitchCamera() {
    const currentId = requestedDeviceId ?? detectedDeviceIdRef.current;
    const nextId = selectNextVideoDevice(videoDevices, currentId);
    if (nextId) {
      setRequestedDeviceId(nextId);
    }
  }

  function handleFallbackPicker() {
    handleClose();
    onFallbackFileSelect?.();
  }

  if (!open || typeof document === "undefined") return null;

  const canSwitchCamera = !capturedFile && !errorKind && videoDevices.length > 1;

  return createPortal(
    <div
      className="fixed inset-0 z-[1300] flex items-end justify-center bg-ink-primary/50 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-capture-modal-title"
    >
      <div className="fixed inset-0" onClick={handleClose} aria-hidden="true" />
      <div className="relative z-10 flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[16px] border border-border bg-surface sm:rounded-[12px]">
        <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
          <div className="flex flex-col gap-0.5">
            <h2
              id="camera-capture-modal-title"
              className="text-[18px] font-semibold leading-[26px] text-ink-primary"
            >
              {mergedLabels.title}
            </h2>
            <p className="text-xs leading-[18px] text-ink-secondary">{mergedLabels.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={mergedLabels.closeLabel}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[6px] border border-border bg-surface text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-col gap-3 overflow-y-auto px-4 py-4 pb-[max(16px,env(safe-area-inset-bottom))] sm:px-5">
          {errorKind ? (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-[8px] border border-review-border bg-review-bg p-4 text-sm text-review-ink"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p className="leading-5">
                  {errorKind === "permission_denied"
                    ? mergedLabels.permissionDenied
                    : mergedLabels.noCameraDevice}
                </p>
              </div>
              {onFallbackFileSelect && (
                <button
                  type="button"
                  onClick={handleFallbackPicker}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle"
                >
                  <FolderOpen className="h-4 w-4 text-atlas" aria-hidden="true" />
                  <span>{mergedLabels.fallbackChooseFileBtn}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[8px] border border-border bg-surface-subtle">
              {previewUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={previewUrl}
                  alt={mergedLabels.title}
                  className="h-full w-full object-contain bg-surface-subtle"
                />
              ) : (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  onLoadedMetadata={(e) => {
                    if (e.currentTarget.videoWidth > 0 && e.currentTarget.videoHeight > 0) {
                      setVideoReady(true);
                    }
                  }}
                  onCanPlay={(e) => {
                    if (e.currentTarget.videoWidth > 0 && e.currentTarget.videoHeight > 0) {
                      setVideoReady(true);
                    }
                  }}
                  className="h-full w-full object-cover"
                />
              )}

              {starting && !previewUrl && (
                <div className="absolute inset-0 flex items-center justify-center bg-surface-subtle/90 px-4 text-center text-sm font-medium text-ink-secondary">
                  {mergedLabels.startingNote}
                </div>
              )}
            </div>
          )}

          <p className="flex items-center gap-1.5 text-xs leading-[18px] text-ink-muted">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
            <span>{mergedLabels.ramPrivacyNote}</span>
          </p>

          {!errorKind && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {capturedFile ? (
                <>
                  <button
                    type="button"
                    onClick={handleRetake}
                    className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle"
                  >
                    <RotateCcw className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                    <span>{mergedLabels.retakeBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleUsePhoto}
                    className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>{mergedLabels.usePhotoBtn}</span>
                  </button>
                </>
              ) : (
                <>
                  {canSwitchCamera && (
                    <button
                      type="button"
                      onClick={handleSwitchCamera}
                      disabled={starting}
                      className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-60"
                    >
                      <RefreshCw className="h-4 w-4 text-atlas" aria-hidden="true" />
                      <span>{mergedLabels.switchCameraBtn}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void handleCaptureFrame();
                    }}
                    disabled={starting || capturing || !videoReady}
                    className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
                  >
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    <span>{mergedLabels.captureBtn}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
