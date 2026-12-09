/** Longest side kept for fitting photos: sharp on any screen and in print, far smaller than a raw phone photo. */
export const photoMaxEdge = 3000;
/** JPEG quality for re-encoded photos; 0.85 is visually indistinguishable from the original for photographs. */
export const photoQuality = 0.85;

const compressible = /^image\/(jpeg|png|webp|gif|heic|heif)$/;
/** Longest side kept for website hero photos: sharp on large screens. */
export const heroMaxEdge = 2560;

/** Target size for a photo: never enlarged, scaled down so its longest side is at most maxEdge. */
export function photoTargetSize(width: number, height: number, maxEdge = photoMaxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), resized: scale < 1 };
}

/** Name for the re-encoded file: the same name with a .jpg extension. */
export function compressedPhotoName(name: string) {
  const base = name.replace(/\.[^./\\]+$/, '') || 'photo';
  return `${base}.jpg`;
}


/**
 * Re-encodes every photo in the browser before upload: redraws it, scales it down to maxEdge and saves a fresh
 * high-quality JPEG, so only clean pixels are stored. Orientation is applied from the camera data; location, other
 * metadata and anything hidden in the original file are dropped. Videos, and photos the browser cannot decode
 * (for example HEIC outside Safari), are sent as they are; the server then checks their whole structure.
 */
export async function compressPhoto(file: File, maxEdge = photoMaxEdge): Promise<File> {
  if (!compressible.test(file.type) || typeof createImageBitmap !== 'function') return file;
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { return file; }
  try {
    const target = photoTargetSize(bitmap.width, bitmap.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = target.width; canvas.height = target.height;
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.fillStyle = '#ffffff'; // JPEG has no transparency; PNG cut-outs get a white background.
    context.fillRect(0, 0, target.width, target.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, target.width, target.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', photoQuality));
    if (!blob) return file;
    return new File([blob], compressedPhotoName(file.name), { type: 'image/jpeg', lastModified: file.lastModified });
  } finally {
    bitmap.close();
  }
}
