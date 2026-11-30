import { isImageKey } from './media-store.ts';
import { CatalogValidationError } from './repository.ts';
import { isRecord } from './types.ts';
import type { CreateCategoryInput, CreateProductInput, UpdateCategoryInput, UpdateProductInput } from './types.ts';

export class BodyTooLargeError extends Error {}

export async function readBody(request: Request, limit: number): Promise<ArrayBuffer> {
  if (Number(request.headers.get('Content-Length')) > limit) throw new BodyTooLargeError();
  const reader = request.body?.getReader();
  if (!reader) return new ArrayBuffer(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

export function requestContentType(request: Request): string | undefined {
  return request.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (requestContentType(request) !== 'application/json') {
    throw new CatalogValidationError('請提供 JSON 資料。');
  }
  const bytes = await readBody(request, 16 * 1024);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new CatalogValidationError('無法讀取 JSON 資料。');
  }
  if (!isRecord(value)) throw new CatalogValidationError('請提供 JSON 物件。');
  return value;
}

function text(value: unknown, field: string, min: number, max: number): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const length = Array.from(trimmed).length;
    if (length >= min && length <= max) return trimmed;
  }
  throw new CatalogValidationError(field + '的字數不符。');
}

export function entryId(value: unknown): string {
  return text(value, '項目識別碼', 1, 100);
}

function order(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new CatalogValidationError('排序必須為整數。');
  }
  return value;
}

function imageKey(value: unknown): string {
  if (!isImageKey(value)) throw new CatalogValidationError('商品圖片不正確。');
  return value;
}

function active(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new CatalogValidationError('上下架狀態不正確。');
  return value;
}

export function newCategory(value: Record<string, unknown>): CreateCategoryInput {
  const name = text(value.name, '分類名稱', 1, 30);
  const slug = name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  return { name, slug: slug || 'category', sort_order: order(value.sort_order ?? 0) };
}

export function categoryChanges(value: Record<string, unknown>): UpdateCategoryInput {
  const changes: UpdateCategoryInput = { id: entryId(value.id) };
  if ('name' in value) changes.name = text(value.name, '分類名稱', 1, 30);
  if ('sort_order' in value) changes.sort_order = order(value.sort_order);
  if (Object.keys(changes).length === 1) throw new CatalogValidationError('請提供要修改的分類欄位。');
  return changes;
}

export function newProduct(value: Record<string, unknown>): CreateProductInput {
  return {
    category_id: entryId(value.category_id),
    title: text(value.title, '商品標題', 1, 60),
    description: text(value.description ?? '', '商品說明', 0, 500),
    image_key: imageKey(value.image_key),
    sort_order: order(value.sort_order ?? 0),
    is_active: active(value.is_active ?? false),
    price_cents: null,
    sku: null,
  };
}

export function productChanges(value: Record<string, unknown>): UpdateProductInput {
  const changes: UpdateProductInput = { id: entryId(value.id) };
  if ('category_id' in value) changes.category_id = entryId(value.category_id);
  if ('title' in value) changes.title = text(value.title, '商品標題', 1, 60);
  if ('description' in value) changes.description = text(value.description, '商品說明', 0, 500);
  if ('image_key' in value) changes.image_key = imageKey(value.image_key);
  if ('sort_order' in value) changes.sort_order = order(value.sort_order);
  if ('is_active' in value) changes.is_active = active(value.is_active);
  if (Object.keys(changes).length === 1) throw new CatalogValidationError('請提供要修改的商品欄位。');
  return changes;
}
