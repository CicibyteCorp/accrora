import { z } from 'zod';
import {
  AcceptInvitationResponse,
  AuditEntry,
  ErrorBody,
  HealthResponse,
  Invitation,
  Me,
  Member,
  Organization,
  type CreateInvitationBody,
  type CreateOrganizationBody,
  type UpdateOrganizationBody,
  type Role,
} from './contract.ts';

export * from './contract.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ClientOptions {
  /** API kökü, ör. "/api" veya "http://127.0.0.1:8061". Sonunda "/" olmamalı. */
  baseUrl: string;
  fetch?: typeof fetch;
  /** Sunucu tarafı çağrılarda oturum çerezini iletmek için. */
  headers?: Record<string, string>;
}

export function createClient(options: ClientOptions) {
  const doFetch = options.fetch ?? fetch;

  async function call<T>(schema: z.ZodType<T>, method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const init: RequestInit = { method, headers, credentials: 'include' };
    if (body !== undefined) init.body = JSON.stringify(body);
    const response = await doFetch(`${options.baseUrl}${path}`, init);
    const text = await response.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new ApiError(response.status, 'invalid_response', 'response is not JSON');
      }
    }
    if (!response.ok) {
      const parsed = ErrorBody.safeParse(json);
      if (parsed.success) throw new ApiError(response.status, parsed.data.error.code, parsed.data.error.message);
      throw new ApiError(response.status, 'http_error', `HTTP ${response.status}`);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new ApiError(response.status, 'invalid_response', parsed.error.message);
    return parsed.data;
  }

  const org = (id: string) => `/v1/organizations/${encodeURIComponent(id)}`;
  const ok = z.object({ ok: z.literal(true) });

  return {
    health: () => call(HealthResponse, 'GET', '/v1/health'),
    me: () => call(Me, 'GET', '/v1/me'),
    listOrganizations: () => call(z.array(Organization), 'GET', '/v1/organizations'),
    createOrganization: (body: CreateOrganizationBody) => call(Organization, 'POST', '/v1/organizations', body),
    getOrganization: (id: string) => call(Organization, 'GET', org(id)),
    updateOrganization: (id: string, body: UpdateOrganizationBody) => call(Organization, 'PATCH', org(id), body),
    listMembers: (id: string) => call(z.array(Member), 'GET', `${org(id)}/members`),
    changeMemberRole: (id: string, userId: string, role: Role) =>
      call(ok, 'PATCH', `${org(id)}/members/${encodeURIComponent(userId)}`, { role }),
    removeMember: (id: string, userId: string) =>
      call(ok, 'DELETE', `${org(id)}/members/${encodeURIComponent(userId)}`),
    listInvitations: (id: string) => call(z.array(Invitation), 'GET', `${org(id)}/invitations`),
    createInvitation: (id: string, body: CreateInvitationBody) =>
      call(Invitation, 'POST', `${org(id)}/invitations`, body),
    revokeInvitation: (id: string, invitationId: string) =>
      call(ok, 'DELETE', `${org(id)}/invitations/${encodeURIComponent(invitationId)}`),
    acceptInvitation: (token: string) => call(AcceptInvitationResponse, 'POST', '/v1/invitations/accept', { token }),
    listAudit: (id: string) => call(z.array(AuditEntry), 'GET', `${org(id)}/audit`),
  };
}

export type AccroraClient = ReturnType<typeof createClient>;
