import { isImageKey } from './media-store.ts';
import type { MediaStore } from './media-store.ts';
import { CatalogConflictError, CatalogDataError, CatalogNotFoundError, CatalogValidationError } from './repository.ts';
import type { CatalogRepository } from './repository.ts';
import { compareCatalogEntries, isCategory, isProduct, isRecord, slugPattern } from './types.ts';
import type {
  CatalogData, Category, CreateCategoryInput, CreateProductInput,
  Product, UpdateCategoryInput, UpdateProductInput,
} from './types.ts';

const CATALOG_KEY = 'data/catalog.json';

type CatalogBucket = Pick<R2Bucket, 'get' | 'put'>;

interface Snapshot {
  catalog: CatalogData;
  etag: string | null;
}

function isCatalog(value: unknown): value is CatalogData {
  return isRecord(value) && value.version === 1 && typeof value.updated_at === 'string'
    && Array.isArray(value.categories) && value.categories.every(isCategory)
    && Array.isArray(value.products) && value.products.every(isProduct);
}

function uniqueSlug(categories: Category[], slug: string): string {
  if (!slugPattern.test(slug)) throw new CatalogValidationError('分類網址格式不正確。');
  const taken = new Set(categories.map((category) => category.slug));
  let candidate = slug;
  for (let suffix = 2; taken.has(candidate); suffix++) candidate = slug + '-' + suffix;
  return candidate;
}

function requireCategory(catalog: CatalogData, id: string): void {
  if (!catalog.categories.some((category) => category.id === id)) {
    throw new CatalogValidationError('找不到指定的商品分類。');
  }
}

export class R2JsonCatalogRepository implements CatalogRepository {
  private readonly bucket: CatalogBucket;
  private readonly mediaStore: Pick<MediaStore, 'delete'>;

  constructor(bucket: CatalogBucket, mediaStore: Pick<MediaStore, 'delete'>) {
    this.bucket = bucket;
    this.mediaStore = mediaStore;
  }

  private async read(): Promise<Snapshot> {
    const object = await this.bucket.get(CATALOG_KEY);
    if (!object) {
      return { catalog: { version: 1, updated_at: new Date(0).toISOString(), categories: [], products: [] }, etag: null };
    }
    const body = await object.text();
    try {
      const catalog: unknown = JSON.parse(body);
      if (!isCatalog(catalog)) throw new Error('Invalid catalog schema');
      catalog.categories.sort(compareCatalogEntries);
      catalog.products.sort(compareCatalogEntries);
      return { catalog, etag: object.etag };
    } catch (cause) {
      throw new CatalogDataError(cause);
    }
  }

  private async commit({ catalog, etag }: Snapshot): Promise<void> {
    catalog.updated_at = new Date().toISOString();
    const onlyIf = etag === null ? { etagDoesNotMatch: '*' } : { etagMatches: etag };
    const result = await this.bucket.put(CATALOG_KEY, JSON.stringify(catalog), {
      onlyIf,
      httpMetadata: { contentType: 'application/json' },
    });
    if (result === null) throw new CatalogConflictError();
  }

  private async cleanImage(catalog: CatalogData, key: string | null): Promise<void> {
    if (!key || catalog.products.some((product) => product.image_key === key)) return;
    try {
      await this.mediaStore.delete(key);
    } catch (error) {
      console.warn('Catalog committed but obsolete image could not be deleted:', key, error);
    }
  }

  async getCatalog(): Promise<CatalogData> {
    return (await this.read()).catalog;
  }

  async listPublicCatalog(): Promise<{ categories: Category[]; products: Product[] }> {
    const catalog = await this.getCatalog();
    const products = catalog.products.filter((product) => product.is_active);
    const categoryIds = new Set(products.map((product) => product.category_id));
    return { categories: catalog.categories.filter((category) => categoryIds.has(category.id)), products };
  }

  async createCategory(input: CreateCategoryInput): Promise<Category> {
    const snapshot = await this.read();
    const category: Category = {
      ...input,
      slug: uniqueSlug(snapshot.catalog.categories, input.slug),
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
    };
    snapshot.catalog.categories.push(category);
    await this.commit(snapshot);
    return category;
  }

  async updateCategory({ id, ...input }: UpdateCategoryInput): Promise<Category> {
    const snapshot = await this.read();
    const { categories } = snapshot.catalog;
    const index = categories.findIndex((category) => category.id === id);
    const current = categories[index];
    if (!current) throw new CatalogNotFoundError('找不到要編輯的分類。');
    const slug = input.slug === undefined
      ? current.slug
      : uniqueSlug(categories.filter((category) => category.id !== id), input.slug);
    const category = { ...current, ...input, slug };
    categories[index] = category;
    await this.commit(snapshot);
    return category;
  }

  async deleteCategory(id: string): Promise<void> {
    const snapshot = await this.read();
    const { catalog } = snapshot;
    if (!catalog.categories.some((category) => category.id === id)) {
      throw new CatalogNotFoundError('找不到要刪除的分類。');
    }
    if (catalog.products.some((product) => product.category_id === id)) {
      throw new CatalogConflictError('此分類還有商品，請先移轉或刪除商品。');
    }
    catalog.categories = catalog.categories.filter((category) => category.id !== id);
    await this.commit(snapshot);
  }

  async createProduct(input: CreateProductInput): Promise<Product> {
    const snapshot = await this.read();
    requireCategory(snapshot.catalog, input.category_id);
    if (!isImageKey(input.image_key)) throw new CatalogValidationError('商品圖片不正確。');
    const now = new Date().toISOString();
    const product: Product = {
      ...input, id: crypto.randomUUID(), price_cents: null, sku: null, created_at: now, updated_at: now,
    };
    snapshot.catalog.products.push(product);
    await this.commit(snapshot);
    return product;
  }

  async updateProduct({ id, ...input }: UpdateProductInput): Promise<{ product: Product; replacedImageKey: string | null }> {
    const snapshot = await this.read();
    const { products } = snapshot.catalog;
    const index = products.findIndex((product) => product.id === id);
    const current = products[index];
    if (!current) throw new CatalogNotFoundError('找不到要編輯的商品。');
    const product: Product = {
      ...current, ...input, price_cents: null, sku: null, updated_at: new Date().toISOString(),
    };
    requireCategory(snapshot.catalog, product.category_id);
    if (!isImageKey(product.image_key)) throw new CatalogValidationError('商品圖片不正確。');
    const replacedImageKey = current.image_key === product.image_key ? null : current.image_key;
    products[index] = product;
    await this.commit(snapshot);
    await this.cleanImage(snapshot.catalog, replacedImageKey);
    return { product, replacedImageKey };
  }

  async deleteProduct(id: string): Promise<{ deletedImageKey: string | null }> {
    const snapshot = await this.read();
    const { products } = snapshot.catalog;
    const index = products.findIndex((product) => product.id === id);
    const product = products[index];
    if (!product) throw new CatalogNotFoundError('找不到要刪除的商品。');
    products.splice(index, 1);
    await this.commit(snapshot);
    await this.cleanImage(snapshot.catalog, product.image_key);
    return { deletedImageKey: product.image_key };
  }
}
