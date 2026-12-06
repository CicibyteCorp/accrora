// Yalnız arayüzde neyin gösterileceği için; yetkiyi sunucu uygular. apps/api/src/permissions.ts ile eşliği testte.
import type { Role } from '../../../../packages/api-client/src/contract.ts';

export const canWrite = (role: Role) => role === 'owner' || role === 'admin' || role === 'accountant';
export const canManage = (role: Role) => role === 'owner' || role === 'admin';
export const canApprove = canManage;
