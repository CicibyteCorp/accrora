// Ekranların ortak veri kancaları. Tüm kiracı sorgularının anahtarı organizasyon kimliğiyle başlar:
// organizasyon değişince bir kiracının verisi diğerinde görünmez.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Organization } from '../../../../packages/api-client/src/contract.ts';
import type { AccroraClient } from '../../../../packages/api-client/src/index.ts';
import { todayIn } from '../lib/dates.ts';
import { canApprove, canManage, canWrite } from '../lib/permissions.ts';
import { useSession } from './session.tsx';

export function useMe() {
  const { api, status } = useSession();
  return useQuery({ queryKey: ['me'], queryFn: () => api.client.me(), enabled: status === 'signed-in' });
}

export interface CurrentOrganization extends Organization {
  today: string;
  canWrite: boolean;
  canManage: boolean;
  canApprove: boolean;
}

export function useOrganization(): CurrentOrganization | null {
  const { organizationId } = useSession();
  const me = useMe();
  const organization = me.data?.organizations.find((o) => o.id === organizationId);
  if (!organization) return null;
  return {
    ...organization,
    today: todayIn(organization.timezone),
    canWrite: canWrite(organization.role),
    canManage: canManage(organization.role),
    canApprove: canApprove(organization.role),
  };
}

/** Geçerli organizasyona ait sorgu. `key` organizasyon içinde benzersiz olmalı. */
export function useOrgQuery<T>(key: readonly unknown[], fetcher: (client: AccroraClient, organizationId: string) => Promise<T>, options: { enabled?: boolean } = {}) {
  const { api, organizationId } = useSession();
  return useQuery({
    queryKey: ['org', organizationId, ...key],
    queryFn: () => fetcher(api.client, organizationId!),
    enabled: !!organizationId && options.enabled !== false,
  });
}

/** Geçerli organizasyonda değişiklik: başarıdan sonra o organizasyonun tüm verisi yenilenir (bakiyeler birbirine bağlı). */
export function useOrgMutation<V, T>(run: (client: AccroraClient, organizationId: string, variables: V) => Promise<T>) {
  const { api, organizationId } = useSession();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (variables: V) => run(api.client, organizationId!, variables),
    onSettled: () => queries.invalidateQueries({ queryKey: ['org', organizationId] }),
  });
}
