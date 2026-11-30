import { env } from 'cloudflare:workers';
import { hasValidSession } from '../auth/session.ts';
import { createCatalogApi } from './http.ts';
import { R2MediaStore } from './r2-media-store.ts';
import { R2JsonCatalogRepository } from './r2-repository.ts';

function workerMediaStore() {
  return new R2MediaStore(env.CATALOG_BUCKET);
}

export function workerCatalog() {
  return new R2JsonCatalogRepository(env.CATALOG_BUCKET, workerMediaStore());
}

export function workerCatalogApi() {
  return createCatalogApi({
    adminPassword: env.ADMIN_PASSWORD,
    sessionSecret: env.SESSION_SECRET,
    repository: workerCatalog,
    mediaStore: workerMediaStore,
  });
}

export function isCatalogAdmin(request: Request): Promise<boolean> {
  return hasValidSession(request.headers.get('Cookie'), env.SESSION_SECRET);
}
