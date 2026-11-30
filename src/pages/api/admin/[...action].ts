import type { APIRoute } from 'astro';
import { workerCatalogApi } from '../../../lib/catalog/worker.ts';

export const ALL: APIRoute = ({ request, params }) => workerCatalogApi().admin(request, params.action);
