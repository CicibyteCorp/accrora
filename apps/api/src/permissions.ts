// Rol matrisi: sunucu tarafındaki tek yetki kaynağı. RLS politikaları aynı kuralları ikinci kez zorlar.
import type { Role } from '@accrora/api-client/contract';

const everyone: readonly Role[] = ['owner', 'admin', 'accountant', 'member', 'viewer'];
const managers: readonly Role[] = ['owner', 'admin'];
const bookkeepers: readonly Role[] = ['owner', 'admin', 'accountant'];

export const permissionMatrix = {
  'organization.read': everyone,
  'organization.update': managers,
  'members.read': everyone,
  'members.manage': managers,
  'invitations.manage': managers,
  'audit.read': managers,
  'ledger.read': everyone,
  'ledger.write': bookkeepers,
  'ledger.approve': managers,
  'ledger.settings': managers,
  'import.manage': managers,
  // M5 (K206): banka ekstresi aktarımı, eşleştirme, satırdan kayıt, mutabakat kilidi ve kilit açma. Muhasebeci açılmadı (kurucu sorusu).
  'bank.manage': managers,
  // M6 (K211): plan, deneme ve kullanım kartı yalnız sahip ve yöneticiye; değiştirmek kiracıda hiç kimseye açık değil
  // (yalnız platform yöneticisi).
  'subscription.read': managers,
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof permissionMatrix;

export function can(role: Role, permission: Permission): boolean {
  return (permissionMatrix[permission] as readonly Role[]).includes(role);
}

/** Sahip rolünü yalnız sahip verebilir veya alabilir; yönetici sahip satırına dokunamaz. */
export function canChangeRole(actor: Role, from: Role, to: Role): boolean {
  if (!can(actor, 'members.manage')) return false;
  if (from === 'owner' || to === 'owner') return actor === 'owner';
  return true;
}
