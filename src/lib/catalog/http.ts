import { createSession, hasValidSession, passwordMatches, sessionCookie } from '../auth/session.ts';
import {
  BodyTooLargeError, categoryChanges, entryId, newCategory, newProduct, productChanges,
  readBody, readJson, requestContentType,
} from './http-input.ts';
import { hasWebpHeader, isImageKey, MAX_WEBP_BYTES, mediaUrl, WEBP_CONTENT_TYPE } from './media-store.ts';
import type { MediaStore } from './media-store.ts';
import { CatalogConflictError, CatalogNotFoundError, CatalogValidationError } from './repository.ts';
import type { CatalogRepository } from './repository.ts';

interface CatalogApiDependencies {
  adminPassword?: string;
  sessionSecret?: string;
  repository: () => CatalogRepository;
  mediaStore: () => MediaStore;
}

function json(value: object, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Cache-Control', 'no-store');
  return Response.json(value, { status, headers });
}

function failure(status: number, error: string): Response {
  return json({ error }, status);
}

function methodNotAllowed(methods: string): Response {
  return json({ error: '此操作不支援這個請求方法。' }, 405, { Allow: methods });
}

function isSameOrigin(request: Request): boolean {
  const expected = new URL(request.url).origin;
  const origin = request.headers.get('Origin');
  if (origin !== null) return origin === expected;
  const referer = request.headers.get('Referer');
  if (!referer) return false;
  try {
    return new URL(referer).origin === expected;
  } catch {
    return false;
  }
}

async function upload(request: Request, getMediaStore: () => MediaStore): Promise<Response> {
  if (request.method !== 'POST') return methodNotAllowed('POST');
  if (requestContentType(request) !== 'multipart/form-data') {
    return failure(400, '請提供 WebP 圖片檔案。');
  }
  const bytes = await readBody(request, MAX_WEBP_BYTES + 16 * 1024);
  let form: FormData;
  try {
    const headers = new Headers(request.headers);
    headers.delete('Content-Length');
    form = await new Response(bytes, { headers }).formData();
  } catch {
    return failure(400, '無法讀取上傳的檔案。');
  }
  const files = form.getAll('file');
  const [file] = files;
  if (files.length !== 1 || !(file instanceof File) || file.type !== WEBP_CONTENT_TYPE) {
    return failure(400, '請選擇一張 WebP 圖片。');
  }
  if (file.size > MAX_WEBP_BYTES) return failure(413, '圖片大小不可超過 2 MiB。');
  const image = new Uint8Array(await file.arrayBuffer());
  if (!hasWebpHeader(image)) return failure(400, '圖片檔頭不是有效的 WebP。');

  const imageKey = 'images/products/' + crypto.randomUUID() + '-' + Date.now() + '.webp';
  await getMediaStore().putWebp(imageKey, image);
  return json({ imageKey, url: mediaUrl(imageKey) }, 201);
}

async function manage(request: Request, table: 'categories' | 'products', getRepository: () => CatalogRepository): Promise<Response> {
  if (request.method === 'GET') return json((await getRepository().getCatalog())[table]);
  if (request.method !== 'POST' && request.method !== 'PATCH' && request.method !== 'DELETE') {
    return methodNotAllowed('GET, POST, PATCH, DELETE');
  }
  const body = await readJson(request);

  if (request.method === 'DELETE') {
    const id = entryId(body.id);
    if (table === 'categories') await getRepository().deleteCategory(id);
    else await getRepository().deleteProduct(id);
    return json({ ok: true });
  }
  if (table === 'categories') {
    if (request.method === 'POST') {
      const input = newCategory(body);
      return json(await getRepository().createCategory(input), 201);
    }
    const input = categoryChanges(body);
    return json(await getRepository().updateCategory(input));
  }
  if (request.method === 'POST') {
    const input = newProduct(body);
    return json(await getRepository().createProduct(input), 201);
  }
  const input = productChanges(body);
  return json((await getRepository().updateProduct(input)).product);
}

export function createCatalogApi(dependencies: CatalogApiDependencies) {
  const { adminPassword, sessionSecret, repository, mediaStore } = dependencies;
  return {
    async admin(request: Request, route: string | undefined): Promise<Response> {
      try {
        if (route !== 'login' && !await hasValidSession(request.headers.get('Cookie'), sessionSecret)) {
          return failure(401, '請先登入。');
        }
        if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !isSameOrigin(request)) {
          return failure(403, '請從本站送出操作。');
        }

        switch (route) {
          case 'login': {
            if (request.method !== 'POST') return methodNotAllowed('POST');
            if (!adminPassword || !sessionSecret) return failure(503, '管理功能尚未設定。');
            const { password } = await readJson(request);
            if (typeof password !== 'string' || !await passwordMatches(password, adminPassword, sessionSecret)) {
              return failure(401, '密碼不正確。');
            }
            const session = await createSession(sessionSecret);
            return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, session) });
          }
          case 'logout':
            if (request.method !== 'POST') return methodNotAllowed('POST');
            return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '') });
          case 'upload':
            return await upload(request, mediaStore);
          case 'categories':
          case 'products':
            return await manage(request, route, repository);
          default:
            return failure(404, '找不到這項操作。');
        }
      } catch (error) {
        if (error instanceof BodyTooLargeError) return failure(413, '上傳或請求大小超過限制。');
        if (error instanceof CatalogConflictError || error instanceof CatalogNotFoundError
          || error instanceof CatalogValidationError) return failure(error.status, error.message);
        console.error('Catalog admin request failed:', error);
        return failure(500, '暫時無法完成操作，請稍後再試。');
      }
    },

    async media(request: Request): Promise<Response> {
      const pathname = new URL(request.url).pathname;
      const prefix = '/api/media/';
      if (!pathname.startsWith(prefix)) return failure(400, '圖片路徑不正確。');
      const rawKey = pathname.slice(prefix.length);
      let key: string;
      try {
        key = decodeURIComponent(rawKey);
      } catch {
        return failure(400, '圖片路徑不正確。');
      }
      if (rawKey !== key || !isImageKey(key)) return failure(400, '圖片路徑不正確。');
      try {
        const image = await mediaStore().getWebp(key);
        if (!image) return failure(404, '找不到圖片。');
        const headers = new Headers({
          'Content-Type': WEBP_CONTENT_TYPE,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        });
        if (image.etag) headers.set('ETag', image.etag);
        return new Response(image.body, { headers });
      } catch (error) {
        console.error('Catalog media request failed:', error);
        return failure(500, '暫時無法載入圖片。');
      }
    },
  };
}
