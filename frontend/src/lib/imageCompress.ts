export const OFFLINE_MAX_PHOTO_DIMENSION = 1600;
export const OFFLINE_INITIAL_JPEG_QUALITY = 0.78;
export const OFFLINE_MAX_PHOTO_BYTES = 250 * 1024;

export interface CompressedPhotoResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

function normalizeJpegFilename(originalName: string): string {
  const trimmed = originalName.trim() || "deed-photo";
  const withoutExt = trimmed.replace(/\.[^/.]+$/, "");
  return `${withoutExt || "deed-photo"}.jpg`;
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Could not encode JPEG photo on canvas."));
          return;
        }
        resolve(blob);
      },
      "image/jpeg",
      quality,
    );
  });
}

interface DecodedImageSource {
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, targetW: number, targetH: number) => void;
  cleanup: () => void;
}

async function decodeImageSource(input: Blob): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(input);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => {
          if (typeof bitmap.close === "function") {
            bitmap.close();
          }
        },
      };
    } catch {
      // Fall back to HTMLImageElement below.
    }
  }

  const objectUrl = URL.createObjectURL(input);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read selected image file."));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export async function compressPhotoForOffline(
  file: File | Blob,
  fileName = "deed-photo.jpg",
  options?: {
    maxDimension?: number;
    initialQuality?: number;
    maxBytes?: number;
  },
): Promise<CompressedPhotoResult> {
  const maxDimension = options?.maxDimension ?? OFFLINE_MAX_PHOTO_DIMENSION;
  const initialQuality = options?.initialQuality ?? OFFLINE_INITIAL_JPEG_QUALITY;
  const maxBytes = options?.maxBytes ?? OFFLINE_MAX_PHOTO_BYTES;
  const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase();

  if (normalizedMime === "application/pdf") {
    if (file.size <= maxBytes) {
      return {
        blob: file,
        fileName: fileName || "deed.pdf",
        mimeType: "application/pdf",
        originalBytes: file.size,
        compressedBytes: file.size,
        width: 0,
        height: 0,
      };
    }
    throw new Error(
      "PDF files over 250 KB cannot be saved offline. Please snap a JPEG or PNG photo instead.",
    );
  }

  if (typeof document === "undefined") {
    throw new Error("Image compression requires a browser environment.");
  }

  const decoded = await decodeImageSource(file);
  try {
    const srcW = Math.max(1, decoded.width);
    const srcH = Math.max(1, decoded.height);
    const initialScale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    let targetW = Math.max(1, Math.round(srcW * initialScale));
    let targetH = Math.max(1, Math.round(srcH * initialScale));

    const canvas = document.createElement("canvas");
    const qualitySteps = [initialQuality, 0.66, 0.54, 0.42, 0.32].filter(
      (q, idx, arr) => arr.indexOf(q) === idx && q <= initialQuality,
    );

    let bestBlob: Blob | null = null;
    let bestW = targetW;
    let bestH = targetH;

    for (let scalePass = 0; scalePass < 4; scalePass += 1) {
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Canvas 2D context is unavailable on this device.");
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, targetW, targetH);
      decoded.draw(ctx, targetW, targetH);

      for (const quality of qualitySteps) {
        const candidate = await canvasToJpegBlob(canvas, quality);
        bestBlob = candidate;
        bestW = targetW;
        bestH = targetH;
        if (candidate.size <= maxBytes) {
          return {
            blob: candidate,
            fileName: normalizeJpegFilename(fileName),
            mimeType: "image/jpeg",
            originalBytes: file.size,
            compressedBytes: candidate.size,
            width: targetW,
            height: targetH,
          };
        }
      }

      targetW = Math.max(320, Math.round(targetW * 0.75));
      targetH = Math.max(320, Math.round(targetH * 0.75));
    }

    if (bestBlob && bestBlob.size <= maxBytes) {
      return {
        blob: bestBlob,
        fileName: normalizeJpegFilename(fileName),
        mimeType: "image/jpeg",
        originalBytes: file.size,
        compressedBytes: bestBlob.size,
        width: bestW,
        height: bestH,
      };
    }

    throw new Error("Could not compress photo under 250 KB. Please capture a clearer close-up.");
  } finally {
    decoded.cleanup();
  }
}
