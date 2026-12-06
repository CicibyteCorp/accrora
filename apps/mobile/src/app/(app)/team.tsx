// Ekip: herkes üyeleri görür; davet, rol ve çıkarma yalnız sahip/yönetici. Sahiplik kurallarını sunucu uygular.
import { useState } from 'react';
import { View } from 'react-native';
import type { Member, Role } from '../../../../../packages/api-client/src/contract.ts';
import { useMe, useOrganization, useOrgMutation, useOrgQuery } from '../../api/hooks.ts';
import { useI18n } from '../../i18n/index.tsx';
import { date as formatDate } from '../../lib/format.ts';
import { todayIn } from '../../lib/dates.ts';
import { Banner, Button, Card, Icon, Pill, Row, Screen, SectionHeader, SelectField, Sheet, space, TextField } from '../../ui/index.tsx';
import { QueryView, useConfirm } from '../../ui/query.tsx';

const invitable = ['admin', 'accountant', 'member', 'viewer'] as const;

export default function Team() {
  const { t, lang, errorText } = useI18n();
  const confirm = useConfirm();
  const me = useMe();
  const organization = useOrganization();
  const manage = !!organization?.canManage;
  const members = useOrgQuery(['members'], (client, id) => client.listMembers(id));
  const invitations = useOrgQuery(['invitations'], (client, id) => client.listInvitations(id), { enabled: manage });
  const [selected, setSelected] = useState<Member | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<(typeof invitable)[number]>('accountant');
  const [emailError, setEmailError] = useState<string | null>(null);

  const invite = useOrgMutation((client, id, body: { email: string; role: (typeof invitable)[number] }) => client.createInvitation(id, body));
  const resend = useOrgMutation((client, id, invitationId: string) => client.resendInvitation(id, invitationId));
  const revoke = useOrgMutation((client, id, invitationId: string) => client.revokeInvitation(id, invitationId));
  const changeRole = useOrgMutation((client, id, v: { userId: string; role: Role }) => client.changeMemberRole(id, v.userId, v.role));
  const remove = useOrgMutation((client, id, userId: string) => client.removeMember(id, userId));
  if (!organization) return null;

  const error = invite.error ?? resend.error ?? revoke.error ?? changeRole.error ?? remove.error;
  const reset = () => { invite.reset(); resend.reset(); revoke.reset(); changeRole.reset(); remove.reset(); };

  /** Sahip satırına ve sahiplik rolüne yalnız sahip dokunabilir; kendi satırınız buradan değiştirilmez. */
  const editable = (m: Member) => manage && m.userId !== me.data?.user.id && (m.role !== 'owner' || organization.role === 'owner');
  const roleChoices: Role[] = organization.role === 'owner' ? ['owner', ...invitable] : [...invitable];

  const sendInvite = () => {
    const value = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return setEmailError(t('m.team.invalidEmail'));
    setEmailError(null);
    reset();
    invite.mutate({ email: value, role }, { onSuccess: () => setEmail('') });
  };

  const pickRole = async (member: Member, next: Role) => {
    setSelected(null);
    if (next === member.role) return;
    if (!(await confirm(t('m.team.changeRole'), t('m.team.roleBody', { name: member.name, role: t(`role.${next}`) })))) return;
    reset();
    changeRole.mutate({ userId: member.userId, role: next });
  };

  const removeMember = async (member: Member) => {
    setSelected(null);
    if (!(await confirm(t('m.team.remove'), t('m.team.removeBody', { name: member.name }), t('m.team.remove'), true))) return;
    reset();
    remove.mutate(member.userId);
  };

  const pending = invitations.data?.filter((i) => i.status === 'pending' || i.status === 'expired') ?? [];

  return (
    <Screen refreshing={members.isRefetching} onRefresh={() => { void members.refetch(); if (manage) void invitations.refetch(); }}>
      {error ? <Banner tone="negative" message={errorText(error)} /> : null}
      <SectionHeader title={t('org.members.title')} />
      <QueryView query={members}>
        {(list) => (
          <Card padded={false}>
            {list.map((m, i) => (
              <Row
                key={m.userId}
                title={m.userId === me.data?.user.id ? `${m.name} (${t('m.team.you')})` : m.name}
                subtitle={m.email}
                value={t(`role.${m.role}`)}
                divider={i < list.length - 1}
                {...(editable(m) ? { onPress: () => setSelected(m) } : {})}
              />
            ))}
          </Card>
        )}
      </QueryView>

      {manage ? (
        <>
          <SectionHeader title={t('org.invite.title')} />
          <Card>
            <TextField label={t('org.invite.email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} error={emailError} />
            <SelectField
              label={t('org.invite.role')}
              value={role}
              options={invitable.map((r) => ({ value: r, label: t(`role.${r}`) }))}
              onChange={(v) => setRole(v as (typeof invitable)[number])}
              placeholder={t('m.common.choose')}
              searchLabel={t('m.common.search')}
              closeLabel={t('m.common.close')}
              emptyLabel={t('m.common.noResults')}
            />
            <Button label={t('org.invite.submit')} icon="mail-outline" loading={invite.isPending} onPress={sendInvite} />
            {invite.data ? (
              invite.data.emailSent
                ? <Banner tone="positive" icon="checkmark-circle-outline" message={t('org.invite.sent', { email: invite.data.email })} />
                : <Banner message={t('m.team.mailFailed')} />
            ) : null}
          </Card>

          <SectionHeader title={t('org.invitations.title')} />
          <QueryView query={invitations} lines={2}>
            {() => (pending.length === 0 ? <Card><Row title={t('org.invitations.empty')} divider={false} /></Card> : (
              <>
                {resend.data && !resend.data.emailSent ? <Banner message={t('m.team.mailFailed')} /> : null}
                {pending.map((inv) => (
                  <Card key={inv.id}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                      <Icon name="mail-outline" tone="muted" />
                      <Pill label={t(`role.${inv.role}`)} />
                      {inv.status === 'expired' ? <Pill tone="warning" label={t('m.team.status.expired')} /> : null}
                    </View>
                    <Row title={inv.email} subtitle={t('m.team.expires', { date: formatDate(todayIn(organization.timezone, new Date(inv.expiresAt)), lang) })} divider={false} />
                    <Button kind="secondary" label={t('m.team.resend')} disabled={resend.isPending} onPress={() => { reset(); resend.mutate(inv.id); }} />
                    <Button
                      kind="ghost"
                      label={t('org.invitations.revoke')}
                      disabled={revoke.isPending}
                      onPress={() => void confirm(t('org.invitations.revoke'), t('m.team.revokeBody', { email: inv.email }), t('org.invitations.revoke'), true)
                        .then((ok) => { if (ok) { reset(); revoke.mutate(inv.id); } })}
                    />
                  </Card>
                ))}
              </>
            ))}
          </QueryView>
        </>
      ) : null}

      <Sheet visible={!!selected} onClose={() => setSelected(null)} title={selected?.name ?? ''} closeLabel={t('m.common.close')}>
        {selected ? (
          <View style={{ paddingBottom: space.lg }}>
            {roleChoices.map((r) => (
              <Row
                key={r}
                title={t(`role.${r}`)}
                onPress={() => void pickRole(selected, r)}
                right={r === selected.role ? <Icon name="checkmark" tone="accent" /> : <View style={{ width: 22 }} />}
              />
            ))}
            <View style={{ padding: space.lg }}>
              <Button kind="danger" label={t('m.team.remove')} onPress={() => void removeMember(selected)} />
            </View>
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}
