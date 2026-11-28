import Fastify, { type FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import { HttpError, sendError } from './http.ts';

export interface AppOptions {
  logger?: boolean;
}

export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger
      ? { redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'] }
      : false,
    bodyLimit: 1024 * 1024,
    trustProxy: false,
  });

  await app.register(helmet, { contentSecurityPolicy: false });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) return sendError(reply, error.status, error.code, error.message);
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

  return app;
}
