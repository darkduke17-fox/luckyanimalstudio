import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogApi } from '../src/lib/catalog/http.ts';
import { createSession, hasValidSession, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { CatalogConflictError } from '../src/lib/catalog/repository.ts';

const origin = 'https://www.luckyanimal.workers.dev';
const secret = 'isolated-test-key';
const password = 'test-password';
const key = 'images/products/abc-123.webp';
const validBytes = Uint8Array.of(82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80);

function setup(overrides = {}) {
  const calls = [];
  const api = createCatalogApi({
    adminPassword: password, sessionSecret: secret,
    repository: () => {
      calls.push('repository');
      return {
        getCatalog: async () => ({ products: [], categories: [] }),
        createCategory: async (input) => ({ id: 'category', ...input }),
        deleteCategory: async () => { throw new CatalogConflictError('分類尚有商品'); },
        updateCategory: async () => { throw new CatalogConflictError(); },
        ...overrides,
      };
    },
    mediaStore: () => {
      calls.push('media');
      return {
        putWebp: async (key, bytes) => { calls.push({ key, bytes }); },
        getWebp: async () => ({ body: validBytes.buffer, contentType: 'image/webp', etag: '"etag"' }),
      };
    },
  });
  return { api, calls };
}

function request(path, method = 'GET', options = {}) {
  const { body, cookie, from = origin } = options;
  const headers = { Origin: from };
  if (cookie) headers.Cookie = cookie;
  if (typeof body === 'string') headers['Content-Type'] = 'application/json';
  return new Request(origin + path, { method, headers, body });
}

async function cookie() {
  return SESSION_COOKIE + '=' + await createSession(secret);
}

test('admin routes require authentication before any storage is obtained', async () => {
  const { api, calls } = setup();
  for (const [route, method] of [
    ['logout', 'POST'], ['upload', 'POST'], ['products', 'GET'], ['products', 'PATCH'],
    ['categories', 'GET'], ['categories', 'POST'], ['categories', 'DELETE'], ['unknown', 'GET'],
  ]) {
    const result = await api.admin(request('/api/admin/' + route, method), route);
    assert.equal(result.status, 401);
    assert.equal(result.headers.get('Cache-Control'), 'no-store');
  }
  assert.deepEqual(calls, []);
});

test('login issues a secure HttpOnly cookie and logout clears it', async () => {
  const { api, calls } = setup();
  const path = '/api/admin/login';
  const wrong = await api.admin(request(path, 'POST', { body: JSON.stringify({ password: 'wrong' }) }), 'login');
  assert.equal(wrong.status, 401);
  const result = await api.admin(request(path, 'POST', { body: JSON.stringify({ password }) }), 'login');
  assert.equal(result.status, 200);
  const header = result.headers.get('Set-Cookie');
  assert.match(header, /HttpOnly/);
  assert.match(header, /Secure/);
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Max-Age=86400/);
  assert.equal(await hasValidSession(header.split(';')[0], secret), true);
  const logout = await api.admin(request('/api/admin/logout', 'POST', { cookie: header.split(';')[0] }), 'logout');
  assert.match(logout.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.deepEqual(calls, []);
});

test('expired or invalid HMAC cookies and cross-origin writes are rejected', async () => {
  const { api, calls } = setup();
  const path = '/api/admin/categories';
  const expired = SESSION_COOKIE + '=' + await createSession(secret, Date.now() - 86_400_001);
  assert.equal((await api.admin(request(path, 'GET', { cookie: expired }), 'categories')).status, 401);
  const invalid = SESSION_COOKIE + '=' + await createSession('another-test-key');
  assert.equal((await api.admin(request(path, 'GET', { cookie: invalid }), 'categories')).status, 401);
  const result = await api.admin(request(path, 'POST', { cookie: await cookie(), from: 'https://example.invalid' }), 'categories');
  assert.equal(result.status, 403);
  assert.deepEqual(calls, []);
});

test('upload accepts only WebP under the 2 MiB file limit', async () => {
  const { api, calls } = setup();
  const auth = await cookie();
  const upload = async (bytes, type = 'image/webp') => {
    const form = new FormData();
    form.set('file', new Blob([bytes], { type }), 'image.webp');
    return api.admin(request('/api/admin/upload', 'POST', { body: form, cookie: auth }), 'upload');
  };
  assert.equal((await upload(new Uint8Array(12))).status, 400);
  assert.equal((await upload(validBytes, 'image/png')).status, 400);
  assert.equal((await upload(new Uint8Array(2 * 1024 * 1024 + 1))).status, 413);
  assert.deepEqual(calls, []);
  const accepted = await upload(validBytes);
  assert.equal(accepted.status, 201);
  const media = await accepted.json();
  assert.match(media.imageKey, /^images\/products\/[0-9a-f-]+-\d+\.webp$/);
  assert.equal(media.url, '/api/media/' + media.imageKey);
  assert.deepEqual(calls, ['media', { key: media.imageKey, bytes: validBytes }]);
});

test('invalid media paths perform zero R2 calls and a valid key receives immutable caching', async () => {
  const { api, calls } = setup();
  for (const path of [
    'images/products/nested/file.webp',
    'images/products/%2e%2e%2fdata/catalog.json',
    'images//products/abc-123.webp',
    'data/catalog.json',
  ]) {
    assert.equal((await api.media(request('/api/media/' + path))).status, 400);
  }
  assert.deepEqual(calls, []);
  const result = await api.media(request('/api/media/' + key));
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('Content-Type'), 'image/webp');
  assert.equal(result.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.equal(result.headers.get('ETag'), '"etag"');
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), validBytes);
});

test('HTTP preserves repository conflicts and generates the category slug from the name', async () => {
  const { api } = setup();
  const auth = await cookie();
  const path = '/api/admin/categories';
  const created = await api.admin(request(path, 'POST', {
    cookie: auth, body: JSON.stringify({ name: '  符文 手札  ', sort_order: 1 }),
  }), 'categories');
  assert.equal(created.status, 201);
  assert.equal((await created.json()).slug, '符文-手札');
  for (const method of ['PATCH', 'DELETE']) {
    const result = await api.admin(request(path, method, {
      cookie: auth, body: JSON.stringify({ id: 'category', name: '修改' }),
    }), 'categories');
    assert.equal(result.status, 409);
  }
});
