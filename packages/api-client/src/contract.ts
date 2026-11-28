// /v1 API sözleşmesi: sunucu (apps/api) ve istemciler aynı şemaları kullanır.
import { z } from 'zod';
import { supportedCurrencies } from '@accrora/core';

export const roles = ['owner', 'admin', 'accountant', 'member', 'viewer'] as const;
export const Role = z.enum(roles);
export type Role = z.infer<typeof Role>;

/** Davetle verilebilen roller: sahiplik davetle devredilmez. */
export const InvitableRole = z.enum(['admin', 'accountant', 'member', 'viewer']);
export type InvitableRole = z.infer<typeof InvitableRole>;

export const ErrorBody = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

export const HealthResponse = z.object({ status: z.literal('ok') });

/** Yalnız muhasebe çekirdeğinin tanıdığı para birimleri (packages/core). */
export const CurrencyCode = z
  .string()
  .refine((code) => supportedCurrencies.includes(code), { message: 'unsupported currency' });

export const Organization = z.object({
  id: z.uuid(),
  displayName: z.string(),
  legalName: z.string().nullable(),
  baseCurrency: z.string().regex(/^[A-Z]{3}$/),
  locale: z.string(),
  timezone: z.string(),
  role: Role,
});
export type Organization = z.infer<typeof Organization>;

export const CreateOrganizationBody = z.object({
  displayName: z.string().trim().min(1).max(200),
  legalName: z.string().trim().min(1).max(300).optional(),
  baseCurrency: CurrencyCode,
  locale: z.enum(['tr', 'en']),
  timezone: z.string().min(1).max(64),
});
export type CreateOrganizationBody = z.infer<typeof CreateOrganizationBody>;

export const UpdateOrganizationBody = z
  .object({
    displayName: z.string().trim().min(1).max(200).optional(),
    legalName: z.string().trim().min(1).max(300).nullable().optional(),
  })
  .refine((v) => v.displayName !== undefined || v.legalName !== undefined, 'nothing to update');
export type UpdateOrganizationBody = z.infer<typeof UpdateOrganizationBody>;

export const Me = z.object({
  user: z.object({ id: z.string(), email: z.email(), name: z.string(), emailVerified: z.boolean() }),
  organizations: z.array(Organization),
});
export type Me = z.infer<typeof Me>;

export const Member = z.object({
  userId: z.string(),
  email: z.email(),
  name: z.string(),
  role: Role,
  joinedAt: z.iso.datetime(),
});
export type Member = z.infer<typeof Member>;

export const CreateInvitationBody = z.object({
  email: z.email().max(320),
  role: InvitableRole,
});
export type CreateInvitationBody = z.infer<typeof CreateInvitationBody>;

export const Invitation = z.object({
  id: z.uuid(),
  email: z.email(),
  role: InvitableRole,
  expiresAt: z.iso.datetime(),
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']),
});
export type Invitation = z.infer<typeof Invitation>;

export const AcceptInvitationBody = z.object({ token: z.string().min(20).max(200) });
export const AcceptInvitationResponse = z.object({ organizationId: z.uuid(), role: Role });

export const ChangeRoleBody = z.object({ role: Role });

export const AuditEntry = z.object({
  id: z.string(),
  action: z.string(),
  actorUserId: z.string().nullable(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;
