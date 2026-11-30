import type {
  CatalogData, Category, CreateCategoryInput, CreateProductInput,
  Product, UpdateCategoryInput, UpdateProductInput,
} from './types.ts';

export interface CatalogRepository {
  getCatalog(): Promise<CatalogData>;
  listPublicCatalog(): Promise<{ categories: Category[]; products: Product[] }>;
  createCategory(input: CreateCategoryInput): Promise<Category>;
  updateCategory(input: UpdateCategoryInput): Promise<Category>;
  deleteCategory(categoryId: string): Promise<void>;
  createProduct(input: CreateProductInput): Promise<Product>;
  updateProduct(input: UpdateProductInput): Promise<{ product: Product; replacedImageKey: string | null }>;
  deleteProduct(productId: string): Promise<{ deletedImageKey: string | null }>;
}

export class CatalogConflictError extends Error {
  readonly status = 409;

  constructor(message = '商品目錄有更新，請重新整理後再試一次。') {
    super(message);
    this.name = 'CatalogConflictError';
  }
}

export class CatalogNotFoundError extends Error {
  readonly status = 404;
}

export class CatalogValidationError extends Error {
  readonly status = 400;
}

export class CatalogDataError extends Error {
  constructor(cause?: unknown) {
    super('無法讀取商品目錄資料。', { cause });
    this.name = 'CatalogDataError';
  }
}
