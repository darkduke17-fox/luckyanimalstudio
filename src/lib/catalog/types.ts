import { isImageKey } from './media-store.ts';

export interface Category {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
  created_at: string;
}

export interface Product {
  id: string;
  category_id: string;
  title: string;
  description: string;
  image_key: string;
  sort_order: number;
  is_active: boolean;
  price_cents: number | null;
  sku: string | null;
  created_at: string;
  updated_at: string;
}

export interface CatalogData {
  version: 1;
  updated_at: string;
  categories: Category[];
  products: Product[];
}

export type CreateCategoryInput = Omit<Category, 'id' | 'created_at'>;
export type UpdateCategoryInput = Partial<CreateCategoryInput> & { id: string };
export type CreateProductInput = Omit<Product, 'id' | 'created_at' | 'updated_at'>;
export type UpdateProductInput = Partial<CreateProductInput> & { id: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const slugPattern = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;

export function isCategory(value: unknown): value is Category {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string'
    && typeof value.slug === 'string' && slugPattern.test(value.slug)
    && typeof value.sort_order === 'number' && Number.isSafeInteger(value.sort_order)
    && typeof value.created_at === 'string';
}

export function isProduct(value: unknown): value is Product {
  return isRecord(value) && typeof value.id === 'string' && typeof value.category_id === 'string'
    && typeof value.title === 'string' && typeof value.description === 'string'
    && isImageKey(value.image_key) && typeof value.is_active === 'boolean'
    && typeof value.sort_order === 'number' && Number.isSafeInteger(value.sort_order)
    && (value.price_cents === null || (typeof value.price_cents === 'number' && Number.isSafeInteger(value.price_cents)))
    && (value.sku === null || typeof value.sku === 'string')
    && typeof value.created_at === 'string' && typeof value.updated_at === 'string';
}

export function compareCatalogEntries(a: Category | Product, b: Category | Product): number {
  return a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}
