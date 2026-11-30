import { isRecord } from '../lib/catalog/types.ts';

class AdminRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function adminRequest(
  route: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  data?: FormData | object,
): Promise<unknown> {
  const multipart = data instanceof FormData;
  const response = await fetch('/api/admin/' + route, {
    method,
    body: multipart ? data : data === undefined ? undefined : JSON.stringify(data),
    headers: !multipart && data !== undefined ? { 'Content-Type': 'application/json' } : undefined,
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(payload) && typeof payload.error === 'string'
      ? payload.error : '暫時無法完成操作。';
    throw new AdminRequestError(response.status, message);
  }
  return payload;
}

export function describeAdminError(error: unknown, authenticated = true): string {
  if (error instanceof AdminRequestError) {
    if (error.status === 401 && authenticated) return '登入已逾時。可以另開管理頁登入，再回來重試。';
    return error.message;
  }
  return error instanceof Error && error.message !== 'Failed to fetch'
    ? error.message : '連線失敗，請稍後再試。';
}
