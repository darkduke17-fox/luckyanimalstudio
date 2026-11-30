export const MAX_WEBP_BYTES = 2 * 1024 * 1024;
export const WEBP_CONTENT_TYPE = 'image/webp';

export interface MediaObject {
  body: ReadableStream<Uint8Array> | ArrayBuffer;
  contentType: string;
  etag?: string;
}

export interface MediaStore {
  putWebp(key: string, bytes: Uint8Array): Promise<void>;
  getWebp(key: string): Promise<MediaObject | null>;
  delete(key: string): Promise<void>;
}

export function isImageKey(key: unknown): key is string {
  return typeof key === 'string' && key.length <= 96
    && /^images\/products\/[0-9a-f-]+-\d+\.webp$/.exec(key)?.[0] === key;
}

export function mediaUrl(key: string): string {
  return '/api/media/' + key;
}

export function hasWebpHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
}
