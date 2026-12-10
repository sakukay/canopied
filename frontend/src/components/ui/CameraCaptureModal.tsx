"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  Camera,
  Check,
  FolderOpen,
  ShieldCheck,
  X,
} from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { IconButton } from "@/components/kit/Button";
import { StatusBanner } from "@/components/kit/StatusBanner";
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
  const { messages } = useLanguage();
  const mergedLabels = useMemo<CameraCaptureLabels>(
    () => ({
      ...messages.camera,
      ...(labels ?? {}),
    }),
    [messages.camera, labels],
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
      className="modal on wide"
      style={{ zIndex: 1300 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-capture-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          handleClose();
        }
      }}
    >
      <div className="panel grid max-h-[92dvh] gap-3.5 overflow-y-auto">
        <div className="dh">
          <div className="min-w-0 flex-1">
            <b id="camera-capture-modal-title" className="block">
              {mergedLabels.title}
            </b>
            <p className="small mt-1">{mergedLabels.subtitle}</p>
          </div>
          <IconButton
            flat
            sm
            onClick={handleClose}
            aria-label={mergedLabels.closeLabel}
          >
            <X size={17} weight="light" aria-hidden="true" />
          </IconButton>
        </div>

        {errorKind ? (
          <div className="grid gap-3">
            <StatusBanner tone="review" role="alert">
              {errorKind === "permission_denied"
                ? mergedLabels.permissionDenied
                : mergedLabels.noCameraDevice}
            </StatusBanner>
            {onFallbackFileSelect ? (
              <button
                type="button"
                onClick={handleFallbackPicker}
                className="btn btn-line btn-block"
              >
                <FolderOpen size={18} weight="light" aria-hidden="true" />
                <span>{mergedLabels.fallbackChooseFileBtn}</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[16px] bg-[var(--surface-2)]">
            {previewUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={previewUrl}
                alt={mergedLabels.title}
                className="h-full w-full object-contain bg-[#0E1B14]"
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

            {starting && !previewUrl ? (
              <div className="absolute inset-0 flex items-center justify-center bg-[var(--surface-2)]/90 px-4 text-center text-sm font-medium text-[var(--ink-2)]">
                {mergedLabels.startingNote}
              </div>
            ) : null}
          </div>
        )}

        <div className="flex items-center gap-2 rounded-[12px] bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--muted)]">
          <ShieldCheck
            size={16}
            weight="light"
            className="shrink-0 text-[var(--forest-3)]"
            aria-hidden="true"
          />
          <span>{mergedLabels.ramPrivacyNote}</span>
        </div>

        {!errorKind ? (
          <div className="da">
            {capturedFile ? (
              <>
                <button
                  type="button"
                  onClick={handleRetake}
                  className="btn btn-line"
                >
                  <ArrowCounterClockwise size={17} weight="light" aria-hidden="true" />
                  <span>{mergedLabels.retakeBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={handleUsePhoto}
                  className="btn btn-lime"
                >
                  <Check size={17} weight="bold" aria-hidden="true" />
                  <span>{mergedLabels.usePhotoBtn}</span>
                </button>
              </>
            ) : (
              <>
                {canSwitchCamera ? (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    disabled={starting}
                    className="btn btn-line"
                  >
                    <ArrowsClockwise size={17} weight="light" aria-hidden="true" />
                    <span>{mergedLabels.switchCameraBtn}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    void handleCaptureFrame();
                  }}
                  disabled={starting || capturing || !videoReady}
                  className="btn btn-lime"
                >
                  <Camera size={17} weight="light" aria-hidden="true" />
                  <span>{mergedLabels.captureBtn}</span>
                </button>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
