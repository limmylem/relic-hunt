/**
 * Thin fetch client. Adds the CSRF token, a per-request idempotency key and a
 * device id (for multi-account heuristics). Game rules never live here: the
 * server decides every outcome.
 */
let csrfToken: string | null = null;
export const setCsrf = (t: string | null) => {
  csrfToken = t;
};

function deviceId(): string {
  const key = 'relic_device';
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'x-device-id': deviceId() };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') {
    headers['idempotency-key'] = crypto.randomUUID();
    if (csrfToken) headers['x-csrf-token'] = csrfToken;
  }
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok)
    throw new ApiError(
      res.status,
      data?.error ?? 'error',
      data?.message ?? res.statusText,
      data?.details,
    );
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  patch: <T>(url: string, body: unknown = {}) => request<T>('PATCH', url, body),
  del: <T>(url: string) => request<T>('DELETE', url),
};
