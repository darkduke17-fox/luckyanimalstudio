import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogBackHref,
  resolveCatalogTabParam,
  toCategoryTabParam,
} from '../src/lib/catalog/tab-query.ts';

const allCategory = { id: 'real-all', slug: 'all' };
const crystals = { id: 'crystals', slug: '礦石' };
const categories = [allCategory, crystals];

test('maps only the real all category to the reserved category alias', () => {
  assert.equal(toCategoryTabParam('all'), 'category:all');
  assert.equal(toCategoryTabParam('all-2'), 'all-2');
  assert.equal(toCategoryTabParam(crystals.slug), crystals.slug);
});

test('resolves the virtual and real all bookmarks independently', () => {
  assert.equal(resolveCatalogTabParam(categories, 'all'), 'all');
  assert.equal(resolveCatalogTabParam(categories, 'category:all'), 'category:all');
  assert.equal(resolveCatalogTabParam(categories, crystals.slug), crystals.slug);
});

test('defaults the catalog to virtual all for missing or unavailable parameters', () => {
  for (const param of [null, '', 'unknown']) {
    assert.equal(resolveCatalogTabParam(categories, param), 'all');
  }
  assert.equal(resolveCatalogTabParam([crystals], 'category:all'), 'all');
});

test('links back to the requested bookmark with a single layer of URL encoding', () => {
  assert.equal(catalogBackHref(categories, 'all', allCategory.id), '/catalog?cat=all');
  assert.equal(catalogBackHref(categories, 'category:all', crystals.id), '/catalog?cat=category%3Aall');
  assert.equal(catalogBackHref(categories, crystals.slug, allCategory.id), '/catalog?cat=%E7%A4%A6%E7%9F%B3');
});

test('links back to the product category when the requested bookmark is unavailable', () => {
  assert.equal(catalogBackHref(categories, null, allCategory.id), '/catalog?cat=category%3Aall');
  assert.equal(catalogBackHref(categories, 'unknown', allCategory.id), '/catalog?cat=category%3Aall');
  assert.equal(catalogBackHref([crystals], 'category:all', crystals.id), '/catalog?cat=%E7%A4%A6%E7%9F%B3');
  assert.equal(catalogBackHref(categories, 'unknown'), '/catalog');
  assert.equal(catalogBackHref([], 'all'), '/catalog?cat=all');
});
