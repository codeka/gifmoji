export const MAX_IMAGE_DIMENSION = 1024;

export interface PreparedImage {
  file: File;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  wasResized: boolean;
}

/**
 * Loads an image File and scales it down proportionally if either dimension
 * exceeds maxDimension (default 1024px), preserving the original filename.
 * Images already within the limit are returned unchanged (preserving animated GIFs).
 */
export async function prepareInputImage(
  file: File,
  maxDimension: number = MAX_IMAGE_DIMENSION
): Promise<PreparedImage> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const originalWidth = img.naturalWidth;
    const originalHeight = img.naturalHeight;

    if (!originalWidth || !originalHeight) {
      throw new Error('Could not read image dimensions.');
    }

    if (originalWidth <= maxDimension && originalHeight <= maxDimension) {
      return {
        file,
        originalWidth,
        originalHeight,
        width: originalWidth,
        height: originalHeight,
        wasResized: false,
      };
    }

    const scale = Math.min(maxDimension / originalWidth, maxDimension / originalHeight);
    const width = Math.max(1, Math.round(originalWidth * scale));
    const height = Math.max(1, Math.round(originalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) {
          resolve(result);
        } else {
          reject(new Error('Failed to encode resized image.'));
        }
      }, 'image/png');
    });

    const resizedFile = new File([blob], file.name, {
      type: 'image/png',
      lastModified: file.lastModified,
    });

    return {
      file: resizedFile,
      originalWidth,
      originalHeight,
      width,
      height,
      wasResized: true,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The selected file is not a valid image.'));
    img.src = src;
  });
}

/**
 * Formats an output filename using the original file's base name, "-<style>", and extension.
 */
export function buildDownloadFilename(
  originalName: string | undefined,
  style: string,
  extension: string = 'gif'
): string {
  const safeStyle = style || 'gifmoji';
  const safeExt = (extension || 'gif').replace(/^\./, '');
  const rawName = (originalName || 'gifmoji').trim();
  const lastDot = rawName.lastIndexOf('.');
  const baseName = lastDot > 0 ? rawName.slice(0, lastDot) : rawName;
  return `${baseName || 'gifmoji'}-${safeStyle}.${safeExt}`;
}
