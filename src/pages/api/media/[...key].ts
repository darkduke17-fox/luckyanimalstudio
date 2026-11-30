import type { APIRoute } from 'astro';
import { workerCatalogApi } from '../../../lib/catalog/worker.ts';

export const GET: APIRoute = ({ request }) => workerCatalogApi().media(request);
