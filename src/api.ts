import { useEffect, useState } from 'react';
import type { PublicConfig } from '../shared/types';

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export async function api<T = unknown>(url: string, options: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const init: RequestInit = { method: options.method || (options.body || options.form ? 'POST' : 'GET'), credentials: 'same-origin' };
  if (options.form) init.body = options.form;
  else if (options.body !== undefined) { init.body = JSON.stringify(options.body); init.headers = { 'Content-Type': 'application/json' }; }
  let res: Response;
  try { res = await fetch(url, init); }
  catch { throw new ApiError(0, 'No hay conexión con Folio. Revisá internet y probá de nuevo.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event('folio:logout'));
    throw new ApiError(res.status, (data as { error?: string }).error || proxyMessage(res.status));
  }
  return data as T;
}

/** Respuestas que no vienen de Folio sino del servidor web que está delante (nginx, Caddy, etc.). */
function proxyMessage(status: number) {
  if (status === 413) return 'Los archivos superan el tamaño que acepta el servidor. Probá subirlos de a uno; si sigue, hay que ampliar el límite de subida del servidor (ver docs/DEPLOY.md).';
  if (status === 502 || status === 503) return 'El servidor de Folio no respondió (puede haberse reiniciado). Esperá un minuto y volvé a intentar; si se repite, revisá los registros del servidor.';
  if (status === 504) return 'Folio tardó demasiado en responder. Puede que siga procesando: recargá la página en un minuto antes de volver a subir.';
  return `No pude completar la acción (error ${status}).`;
}


let configCache: Promise<PublicConfig> | null = null;
/** Configuración pública (alta abierta o cerrada, contacto). Se pide una sola vez. */
export function useConfig(): PublicConfig {
  const [config, setConfig] = useState<PublicConfig>({ signupOpen: false, contact: '' });
  useEffect(() => {
    configCache ||= api<PublicConfig>('/api/config').catch(() => ({ signupOpen: false, contact: '' }));
    void configCache.then(setConfig);
  }, []);
  return config;
}

/** Enlace para pedir acceso: correo, WhatsApp u otra URL configurada en FOLIO_CONTACT. */
export function contactHref(contact: string, subject = 'Quiero usar Folio') {
  if (!contact) return '#/ingresar';
  if (/^\S+@\S+\.\S+$/.test(contact)) return `mailto:${contact}?subject=${encodeURIComponent(subject)}`;
  if (/^https?:\/\//.test(contact)) return contact;
  return `https://wa.me/${contact.replace(/\D/g, '')}?text=${encodeURIComponent(subject)}`;
}
