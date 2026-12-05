export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export async function api<T = unknown>(url: string, options: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const init: RequestInit = { method: options.method || (options.body || options.form ? 'POST' : 'GET'), credentials: 'same-origin' };
  if (options.form) init.body = options.form;
  else if (options.body !== undefined) { init.body = JSON.stringify(options.body); init.headers = { 'Content-Type': 'application/json' }; }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event('folio:logout'));
    throw new ApiError(res.status, (data as { error?: string }).error || 'No pude completar la acción.');
  }
  return data as T;
}
