import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Cada archivo de prueba usa una base en memoria y una carpeta temporal propia.
process.env.FOLIO_DB = ':memory:';
process.env.FOLIO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'folio2-test-'));
process.env.FOLIO_AI = 'local';
// Las pruebas de flujo crean estudios por la web; la de administración la cierra.
process.env.FOLIO_SIGNUP ??= 'open';
process.env.FOLIO_ENV_FILE = path.join(process.env.FOLIO_DATA_DIR, 'sin-env');

export async function startServer() {
  const { createApp } = await import('../server/app.js');
  const app = createApp();
  const server = await new Promise<import('node:http').Server>(resolve => { const s = app.listen(0, () => resolve(s)); });
  const port = (server.address() as import('node:net').AddressInfo).port;
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>(r => server.close(() => r())) };
}

export class Client {
  cookie = '';
  constructor(public base: string) {}
  async req<T = any>(method: string, url: string, body?: unknown, raw = false): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.cookie) headers.cookie = this.cookie;
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(this.base + url, { method, headers, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    if (raw) return res as unknown as T;
    const json = await res.json();
    if (!res.ok) throw Object.assign(new Error(json.error || res.statusText), { status: res.status });
    return json as T;
  }
  upload(jobId: string, files: { name: string; buffer: Buffer }[], groupId?: string) {
    const form = new FormData();
    for (const f of files) form.append('files', new Blob([new Uint8Array(f.buffer)]), f.name);
    return this.req('POST', `/api/jobs/${jobId}/files${groupId ? `?groupId=${groupId}` : ''}`, form);
  }
}
