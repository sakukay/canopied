export type CameraErrorKind = "permission_denied" | "no_camera";

export function classifyCameraError(err: unknown): CameraErrorKind {
  if (err && typeof err === "object" && "name" in err) {
    const name = String((err as { name?: unknown }).name || "");
    if (
      name === "NotAllowedError" ||
      name === "PermissionDeniedError" ||
      name === "SecurityError"
    ) {
      return "permission_denied";
    }
  }
  return "no_camera";
}

export async function requestCameraStream(
  mediaDevices: Pick<MediaDevices, "getUserMedia">,
  options?: { facingMode?: "environment" | "user"; deviceId?: string },
): Promise<MediaStream> {
  if (options?.deviceId) {
    return mediaDevices.getUserMedia({
      video: { deviceId: { exact: options.deviceId } },
      audio: false,
    });
  }

  try {
    return await mediaDevices.getUserMedia({
      video: { facingMode: { ideal: options?.facingMode ?? "environment" } },
      audio: false,
    });
  } catch (err) {
    if (classifyCameraError(err) === "permission_denied") {
      throw err;
    }
    return mediaDevices.getUserMedia({
      video: true,
      audio: false,
    });
  }
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore track stop errors during cleanup.
    }
  }
}

export function selectNextVideoDevice(
  devices: ReadonlyArray<{ deviceId: string; kind: string }>,
  currentDeviceId: string | null,
): string | null {
  const videoInputs = devices.filter(
    (d) => d.kind === "videoinput" && typeof d.deviceId === "string" && d.deviceId.length > 0,
  );
  if (videoInputs.length <= 1) {
    return null;
  }
  const idx = currentDeviceId
    ? videoInputs.findIndex((d) => d.deviceId === currentDeviceId)
    : -1;
  const nextIndex = idx >= 0 ? (idx + 1) % videoInputs.length : 1;
  return videoInputs[nextIndex].deviceId;
}

export function buildCapturedPhotoFile(
  blob: Blob,
  fileNamePrefix = "photo",
  timestamp = Date.now(),
): File {
  const safePrefix =
    fileNamePrefix
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "") || "photo";
  return new File([blob], `${safePrefix}-${timestamp}.jpg`, {
    type: "image/jpeg",
    lastModified: timestamp,
  });
}
