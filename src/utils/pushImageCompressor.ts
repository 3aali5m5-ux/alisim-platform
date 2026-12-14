export interface CompressedPushImageResult {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  savedPercent: number;
  width: number;
  height: number;
  mimeType: 'image/webp' | 'image/jpeg';
}

const MAX_BANNER_WIDTH = 1024;
const MAX_BANNER_HEIGHT = 512;
const TARGET_MAX_BYTES = 135 * 1024; // ~135 KB crisp banner ceiling
const HARD_MAX_BYTES = 260 * 1024; // Hard safety ceiling for fast push delivery
const MAX_INPUT_FILE_BYTES = 15 * 1024 * 1024; // 15 MB max raw upload

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64Len = dataUrl.length - commaIdx - 1;
  return Math.floor((base64Len * 3) / 4);
}

function loadImageElement(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('تعذر قراءة ملف الصورة. تأكد من أن الملف صورة صالحة (PNG / JPG / WebP).'));
    };
    img.src = objectUrl;
  });
}

function detectWebpEncodingSupport(): boolean {
  try {
    const testCanvas = document.createElement('canvas');
    testCanvas.width = 2;
    testCanvas.height = 2;
    return testCanvas.toDataURL('image/webp', 0.85).startsWith('data:image/webp');
  } catch {
    return false;
  }
}

function renderScaledCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxW: number,
  maxH: number,
  fillBackground: boolean
): { canvas: HTMLCanvasElement; width: number; height: number } {
  const scale = Math.min(1, maxW / Math.max(1, srcW), maxH / Math.max(1, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر تهيئة محرك معالجة الصور في المتصفح.');
  }

  if (fillBackground) {
    ctx.fillStyle = '#070A12';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);

  return { canvas, width, height };
}

/**
 * Smart perceptual image compressor optimized for Rich Web Push Notifications (BigPicture).
 * Preserves sharp visual fidelity (high-quality Lanczos-like resampling + WebP primary)
 * while shrinking multi-megabyte photos down to ~40–135 KB for instant delivery on mobile data.
 */
export async function compressPushNotificationImage(
  file: File
): Promise<CompressedPushImageResult> {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح (PNG أو JPG أو WebP).');
  }
  if (file.type === 'image/svg+xml') {
    throw new Error('صيغة SVG غير مدعومة في إشعارات الدفع. يرجى اختيار PNG أو JPG أو WebP.');
  }
  if (file.size > MAX_INPUT_FILE_BYTES) {
    throw new Error('حجم الصورة الأصلي كبير جداً (الحد الأقصى 15 ميجابايت).');
  }

  const loaded = await loadImageElement(file);
  try {
    const useWebp = detectWebpEncodingSupport();
    const mimeType: 'image/webp' | 'image/jpeg' = useWebp ? 'image/webp' : 'image/jpeg';

    const encodeAtDimensions = (maxW: number, maxH: number, qualities: number[]) => {
      const { canvas, width, height } = renderScaledCanvas(
        loaded.source,
        loaded.width,
        loaded.height,
        maxW,
        maxH,
        mimeType === 'image/jpeg'
      );

      let bestDataUrl = '';
      let bestBytes = Infinity;

      for (const q of qualities) {
        const candidate = canvas.toDataURL(mimeType, q);
        const bytes = estimateDataUrlBytes(candidate);
        bestDataUrl = candidate;
        bestBytes = bytes;
        if (bytes <= TARGET_MAX_BYTES) {
          break;
        }
      }

      return { dataUrl: bestDataUrl, bytes: bestBytes, width, height };
    };

    // Pass 1: High-definition notification banner (up to 1024x512) with adaptive quality
    let result = encodeAtDimensions(
      MAX_BANNER_WIDTH,
      MAX_BANNER_HEIGHT,
      [0.88, 0.82, 0.76, 0.70, 0.64]
    );

    // Pass 2: If still above hard threshold (e.g., dense noise/texture photo), cleanly downscale once to 800x400 with crisp quality
    if (result.bytes > HARD_MAX_BYTES) {
      result = encodeAtDimensions(800, 400, [0.80, 0.74, 0.66, 0.58]);
    }

    if (result.bytes > 350 * 1024) {
      throw new Error('تعذر ضغط الصورة تحت الحد المسموح. يرجى اختيار صورة أبسط أو أبعاد أصغر.');
    }

    const originalBytes = Math.max(1, file.size);
    const savedPercent = Math.max(
      0,
      Math.min(99, Math.round(((originalBytes - result.bytes) / originalBytes) * 100))
    );

    return {
      dataUrl: result.dataUrl,
      originalBytes,
      compressedBytes: result.bytes,
      savedPercent,
      width: result.width,
      height: result.height,
      mimeType,
    };
  } finally {
    loaded.cleanup();
  }
}

export function formatBytesReadable(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
