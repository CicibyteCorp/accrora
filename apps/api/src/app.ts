import Fastify, { type FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { fromNodeHeaders } from 'better-auth/node';
import { AUTH_BASE_PATH, CLIENT_IP_HEADER, PUBLIC_API_PREFIX, createAuth } from './auth.ts';
import { createDb } from './db/client.ts';
import { HttpError, sendError } from './http.ts';
import type { Mailer } from './mail.ts';
import { registerV1 } from './routes/v1.ts';

export interface AppOptions {
  /** Uygulama rolü (accrora_app) bağlantısı. */
  databaseUrl: string;
  mailer: Mailer;
  /** Tarayıcının gördüğü kök, ör. https://accrora.cicibyte.com (sonunda "/" yok). */
  publicWebUrl: string;
  authSecret: string;
  logger?: boolean;
  /** Fastify trustProxy: yalnız önündeki vekil (web/Next veya tünel) için ayarlanır. */
  trustProxy?: boolean | string | string[];
}

export interface RouteInfo {
  method: string;
  url: string;
}

const routeRegistry = new WeakMap<FastifyInstance, RouteInfo[]>();

/** Kayıtlı uç noktalar (HEAD hariç); testler her kiracı uç noktasını bununla dolaşır. */
export function registeredRoutes(app: FastifyInstance): RouteInfo[] {
  return routeRegistry.get(app) ?? [];
}

/** PostgreSQL hatasını (Drizzle sarmalı olsa da) bulur. */
function pgError(error: unknown): { code?: string; message?: string } | undefined {
  let current: unknown = error;
  for (let i = 0; i < 4 && current; i++) {
    const e = current as { code?: unknown; message?: string; cause?: unknown; severity?: unknown };
    if (typeof e.code === 'string' && e.severity !== undefined) {
      return { code: e.code, ...(e.message ? { message: e.message } : {}) };
    }
    current = e.cause;
  }
  return undefined;
}

const domainErrors: Record<string, [number, string]> = {
  last_owner: [409, 'the organization must keep at least one owner'],
  invitation_invalid: [400, 'this invitation is not valid for your account'],
  already_member: [409, 'you are already a member'],
  email_not_verified: [403, 'verify your email first'],
  invalid_timezone: [400, 'unknown timezone'],
  not_authenticated: [401, 'sign in required'],
};

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const publicWebUrl = options.publicWebUrl.replace(/\/+$/, '');
  const app = Fastify({
    logger: options.logger
      ? { redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'] }
      : false,
    bodyLimit: 1024 * 1024,
    trustProxy: options.trustProxy ?? false,
  });

  const routes: RouteInfo[] = [];
  routeRegistry.set(app, routes);
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) if (method !== 'HEAD') routes.push({ method, url: route.url });
  });

  const { db, pool } = createDb(options.databaseUrl);
  app.addHook('onClose', async () => {
    await pool.end();
  });
  const auth = createAuth({ db, mailer: options.mailer, publicWebUrl, secret: options.authSecret });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) return sendError(reply, error.status, error.code, error.message);
    const dbError = pgError(error);
    if (dbError?.code === 'P0001' && dbError.message && dbError.message in domainErrors) {
      const [status, message] = domainErrors[dbError.message]!;
      return sendError(reply, status, dbError.message, message);
    }
    // RLS veya yetki reddi: sunucu denetimini geçen bir istek veritabanında durduysa kapalı kal.
    if (dbError?.code === '42501') return sendError(reply, 404, 'not_found', 'not found');
    if (dbError?.code === '23505') return sendError(reply, 409, 'conflict', 'already exists');
    if (dbError?.code === '23514' || dbError?.code === '22P02') {
      return sendError(reply, 400, 'invalid_request', 'invalid request');
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) return sendError(reply, 429, 'rate_limited', 'too many requests');
    if (status !== undefined && status >= 400 && status < 500) {
      return sendError(reply, status, 'invalid_request', 'invalid request');
    }
    app.log.error(error);
    return sendError(reply, 500, 'internal', 'internal error');
  });
  app.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'not_found', 'not found'));

  app.get('/v1/health', async () => ({ status: 'ok' as const }));

  // Better Auth: web /api/auth/* isteğini /auth/* olarak iletir. Better Auth'a tarayıcının
  // gördüğü adres verilir; e-postadaki bağlantılar ve çerezler doğru köke yazılır.
  app.route({
    method: ['GET', 'POST'],
    url: '/auth/*',
    async handler(request, reply) {
      const url = new URL(`${publicWebUrl}${PUBLIC_API_PREFIX}${request.url}`);
      if (!url.pathname.startsWith(`${AUTH_BASE_PATH}/`)) return sendError(reply, 404, 'not_found', 'not found');
      const headers = fromNodeHeaders(request.headers);
      // İstemcinin gönderdiği değer ezilir: hız sınırı gerçek bağlantı adresine göre işler.
      headers.set(CLIENT_IP_HEADER, request.ip);
      const init: RequestInit = { method: request.method, headers };
      if (request.body !== undefined && request.method !== 'GET') init.body = JSON.stringify(request.body);
      const response = await auth.handler(new Request(url, init));
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key !== 'set-cookie') reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) reply.header('set-cookie', cookies);
      return reply.send(response.body ? await response.text() : null);
    },
  });

  await registerV1(app, { db, auth, mailer: options.mailer, publicWebUrl });
  return app;
}
