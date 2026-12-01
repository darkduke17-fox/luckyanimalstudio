import type { Category } from './types.ts';

export const ALL_TAB_PARAM = 'all';

type CategoryTab = Pick<Category, 'id' | 'slug'>;

export function toCategoryTabParam(slug: string): string {
  return slug === ALL_TAB_PARAM ? 'category:all' : slug;
}

export function resolveCatalogTabParam(
  categories: readonly CategoryTab[],
  param: string | null,
  fallback: string | null = ALL_TAB_PARAM,
): string | null {
  if (param === ALL_TAB_PARAM || categories.some(({ slug }) => toCategoryTabParam(slug) === param)) {
    return param;
  }
  return fallback;
}

export function catalogBackHref(
  categories: readonly CategoryTab[],
  param: string | null,
  productCategoryId?: string,
): string {
  const category = categories.find(({ id }) => id === productCategoryId);
  const fallback = category ? toCategoryTabParam(category.slug) : null;
  const tabParam = resolveCatalogTabParam(categories, param, fallback);
  return tabParam === null ? '/catalog' : '/catalog?cat=' + encodeURIComponent(tabParam);
}
