import { hasWebpHeader, isImageKey, MAX_WEBP_BYTES, WEBP_CONTENT_TYPE } from './media-store.ts';
import type { MediaObject, MediaStore } from './media-store.ts';

type MediaBucket = Pick<R2Bucket, 'get' | 'put' | 'delete'>;

export class R2MediaStore implements MediaStore {
  private readonly bucket: MediaBucket;

  constructor(bucket: MediaBucket) {
    this.bucket = bucket;
  }

  async putWebp(key: string, bytes: Uint8Array): Promise<void> {
    if (!isImageKey(key) || bytes.length > MAX_WEBP_BYTES || !hasWebpHeader(bytes)) {
      throw new Error('Invalid WebP media');
    }
    const stored = await this.bucket.put(key, bytes, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: WEBP_CONTENT_TYPE },
    });
    if (!stored) throw new Error('Media key already exists');
  }

  async getWebp(key: string): Promise<MediaObject | null> {
    if (!isImageKey(key)) return null;
    const object = await this.bucket.get(key);
    if (!object || object.size > MAX_WEBP_BYTES) return null;
    return { body: await object.arrayBuffer(), contentType: WEBP_CONTENT_TYPE, etag: object.httpEtag };
  }

  async delete(key: string): Promise<void> {
    if (!isImageKey(key)) throw new Error('Invalid media key');
    await this.bucket.delete(key);
  }
}
