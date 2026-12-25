export const MAX_IMAGE_EDGE_PX = 2048;
const JPEG_QUALITY = 0.9;
const JPEG_MIME = "image/jpeg";

export type ImageSize = { readonly width: number; readonly height: number };

/** Scales down to fit `maxEdge` on the longer side, keeping the aspect ratio; never scales up. */
export function fitWithin(width: number, height: number, maxEdge: number): ImageSize {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// Colons and dots are not filename-safe on every platform.
export function photoFileName(now: Temporal.Instant): string {
  return `photo-${now.toString().replace(/[:.]/g, "-")}.jpg`;
}

function canvasToJpegFile(canvas: HTMLCanvasElement): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) {
          reject(new Error("JPEG encoding failed"));
          // skip: promise already rejected
          return;
        }
        resolve(new File([blob], photoFileName(Temporal.Now.instant()), { type: JPEG_MIME }));
      },
      JPEG_MIME,
      JPEG_QUALITY,
    );
  });
}

/** Draws `source` scaled to the size limit onto a canvas and encodes it as JPEG. */
export function imageSourceToJpegFile(
  source: CanvasImageSource,
  width: number,
  height: number,
): Promise<File> {
  const size = fitWithin(width, height, MAX_IMAGE_EDGE_PX);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (context === null) return Promise.reject(new Error("Canvas is not available"));
  // JPEG has no alpha channel: without a backdrop transparent pixels encode as black.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size.width, size.height);
  context.drawImage(source, 0, 0, size.width, size.height);
  return canvasToJpegFile(canvas);
}

/** Re-encodes a picked image only when it exceeds the limit; anything the browser cannot decode goes through untouched and the server validates it. */
export async function downscaleImageFile(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    try {
      if (Math.max(bitmap.width, bitmap.height) <= MAX_IMAGE_EDGE_PX) return file;
      const jpeg = await imageSourceToJpegFile(bitmap, bitmap.width, bitmap.height);
      const stem = file.name.replace(/\.[^.]*$/, "");
      return stem.length === 0 ? jpeg : new File([jpeg], `${stem}.jpg`, { type: JPEG_MIME });
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}
