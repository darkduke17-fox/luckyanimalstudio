import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogConflictError } from '../src/lib/catalog/repository.ts';
import { R2JsonCatalogRepository } from '../src/lib/catalog/r2-repository.ts';
import { R2MediaStore } from '../src/lib/catalog/r2-media-store.ts';

const catalogKey = 'data/catalog.json';
const firstImage = 'images/products/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa-1.webp';
const nextImage = 'images/products/bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb-2.webp';

function fixture() {
  let value;
  let version = 0;
  const events = [];
  const bucket = {
    async get(key) {
      assert.equal(key, catalogKey);
      const snapshot = value;
      return snapshot ? { etag: snapshot.etag, text: async () => snapshot.body } : null;
    },
    async put(key, body, { onlyIf }) {
      assert.equal(key, catalogKey);
      events.push(onlyIf);
      if (onlyIf.etagDoesNotMatch === '*' ? value !== undefined : onlyIf.etagMatches !== value?.etag) {
        return null;
      }
      value = { etag: String(++version), body };
      events.push('committed');
      return { etag: value.etag };
    },
  };
  const mediaStore = { delete: async (key) => { events.push(key); } };
  return { repo: new R2JsonCatalogRepository(bucket, mediaStore), events, bucket, mediaStore };
}

const category = (name = 'Crystal', slug = 'crystal') => ({ name, slug, sort_order: 0 });
const product = (categoryId, imageKey = firstImage) => ({
  category_id: categoryId, title: 'Quartz', description: '', image_key: imageKey,
  sort_order: 0, is_active: true, price_cents: null, sku: null,
});

test('reads an empty catalog and initializes only once under simultaneous creation', async () => {
  const { repo, bucket, mediaStore, events } = fixture();
  assert.deepEqual((await repo.getCatalog()).categories, []);
  const other = new R2JsonCatalogRepository(bucket, mediaStore);
  const results = await Promise.allSettled([
    repo.createCategory(category()), other.createCategory(category('Cards', 'cards')),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const failure = results.find((result) => result.status === 'rejected');
  assert.ok(failure.reason instanceof CatalogConflictError);
  assert.equal(failure.reason.status, 409);
  assert.deepEqual(events.filter((event) => typeof event === 'object'), [
    { etagDoesNotMatch: '*' }, { etagDoesNotMatch: '*' },
  ]);
  assert.equal((await repo.getCatalog()).categories.length, 1);
});

test('updates categories by ETag and preserves the winner of two concurrent writes', async () => {
  const { repo, bucket, mediaStore, events } = fixture();
  const { id } = await repo.createCategory(category());
  const other = new R2JsonCatalogRepository(bucket, mediaStore);
  const results = await Promise.allSettled([
    repo.updateCategory({ id, name: 'A' }), other.updateCategory({ id, name: 'B' }),
  ]);
  const winner = results.find((result) => result.status === 'fulfilled');
  const failure = results.find((result) => result.status === 'rejected');
  assert.ok(winner);
  assert.ok(failure.reason instanceof CatalogConflictError);
  assert.equal((await repo.getCatalog()).categories[0].name, winner.value.name);
  assert.equal(winner.value.slug, 'crystal');
  assert.deepEqual(events.filter((event) => event.etagMatches === '1'), [
    { etagMatches: '1' }, { etagMatches: '1' },
  ]);
});

test('filters inactive products and keeps categories referenced even by inactive products', async () => {
  const { repo } = fixture();
  const { id } = await repo.createCategory(category());
  const empty = await repo.createCategory(category('Empty', 'empty'));
  const saved = await repo.createProduct(product(id));
  assert.equal(saved.price_cents, null);
  assert.equal(saved.sku, null);
  assert.deepEqual((await repo.listPublicCatalog()).categories.map((entry) => entry.id), [id]);
  await repo.updateProduct({ id: saved.id, is_active: false });
  assert.deepEqual(await repo.listPublicCatalog(), { categories: [], products: [] });
  await assert.rejects(repo.deleteCategory(id), { status: 409 });
  await repo.deleteCategory(empty.id);
});

test('only cleans replaced or removed media after committing the catalog', async () => {
  const { repo, events } = fixture();
  const { id } = await repo.createCategory(category());
  const saved = await repo.createProduct(product(id));
  events.length = 0;
  const { replacedImageKey } = await repo.updateProduct({ id: saved.id, image_key: nextImage });
  assert.equal(replacedImageKey, firstImage);
  assert.deepEqual(events, [{ etagMatches: '2' }, 'committed', firstImage]);
  events.length = 0;
  const { deletedImageKey } = await repo.deleteProduct(saved.id);
  assert.equal(deletedImageKey, nextImage);
  assert.deepEqual(events, [{ etagMatches: '3' }, 'committed', nextImage]);
});

test('a conflicting or failed commit never deletes the previous image', async () => {
  const { repo, events } = fixture();
  const { id } = await repo.createCategory(category());
  const saved = await repo.createProduct(product(id));
  events.length = 0;
  const results = await Promise.allSettled([
    repo.updateProduct({ id: saved.id, title: 'New title' }),
    repo.updateProduct({ id: saved.id, image_key: nextImage }),
  ]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.deepEqual(events, [{ etagMatches: '2' }, 'committed', { etagMatches: '2' }]);
  assert.equal((await repo.getCatalog()).products[0].image_key, firstImage);
});

test('invalid catalog JSON is reported and left untouched', async () => {
  let attemptedPut = false;
  const repo = new R2JsonCatalogRepository({
    get: async () => ({ etag: '1', text: async () => '{"version":1}' }),
    put: async () => { attemptedPut = true; return null; },
  }, { delete: async () => {} });
  await assert.rejects(repo.createCategory(category()), { name: 'CatalogDataError' });
  assert.equal(attemptedPut, false);
});

test('media store writes WebP metadata and reads bytes and a quoted ETag', async () => {
  const bytes = new Uint8Array([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]);
  const body = bytes.buffer;
  const store = new R2MediaStore({
    async put(key, data, options) {
      assert.equal(key, firstImage);
      assert.deepEqual(data, bytes);
      assert.equal(options.httpMetadata.contentType, 'image/webp');
      return {};
    },
    async get() { return { size: bytes.length, arrayBuffer: async () => body, httpEtag: '"etag"' }; },
    async delete(key) { assert.equal(key, firstImage); },
  });
  await store.putWebp(firstImage, bytes);
  assert.deepEqual(await store.getWebp(firstImage), { body, contentType: 'image/webp', etag: '"etag"' });
  await store.delete(firstImage);
});
