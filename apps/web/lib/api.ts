import { createClient } from '@accrora/api-client';

/** Tarayıcıdan API: aynı köken, /api yeniden yazımı (next.config.ts). */
export const api = createClient({ baseUrl: '/api' });

export interface AuthResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown> | null;
}

/** Better Auth uç noktalarına küçük bir sarmalayıcı (ek istemci bağımlılığı olmadan). */
export async function authPost(path: string, body: Record<string, unknown>): Promise<AuthResult> {
  const response = await fetch(`/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  let data: Record<string, unknown> | null = null;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}
