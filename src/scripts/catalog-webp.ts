import { MAX_WEBP_BYTES, WEBP_CONTENT_TYPE } from '../lib/catalog/media-store.ts';

export async function convertToWebp(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    if (image.naturalWidth === 0 || image.naturalHeight === 0) throw new Error('無法讀取圖片尺寸。');
    const ratio = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('此瀏覽器無法處理圖片。');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, WEBP_CONTENT_TYPE, 0.82));
    if (!blob || blob.type !== WEBP_CONTENT_TYPE) throw new Error('瀏覽器無法產出 WebP。');
    if (blob.size > MAX_WEBP_BYTES) throw new Error('轉檔後仍超過 2 MiB。');
    return blob;
  } catch (error) {
    if (error instanceof DOMException) throw new Error('無法讀取這張圖片。');
    throw error;
  } finally {
    URL.revokeObjectURL(url);
  }
}
